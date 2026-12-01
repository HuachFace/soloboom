// Servidor del overlay SoloBoom. Sin dependencias: solo necesita Node 18+.
// Uso: node server.js   (o doble clic en iniciar.bat)
// Todo corre en este PC: OBS y el panel se conectan a http://localhost:3000.
// En modo automático consulta la API oficial de Riot (solo datos públicos, no toca el juego).
'use strict';

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const { execFile } = require('node:child_process');

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const DATA_DIR = path.join(ROOT, 'data');
const STATE_FILE = path.join(DATA_DIR, 'estado.json');
const CONFIG_FILE = path.join(DATA_DIR, 'config.json');

fs.mkdirSync(DATA_DIR, { recursive: true });

function writeJson(file, obj) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2));
  fs.renameSync(tmp, file);
}

// ---------- Configuración ----------
const DEFAULT_CONFIG = { port: 3000, riotId: '', servidor: 'LAS', apiKey: '', auto: false, aureaSlug: 'cuish', aureaActivo: true, rivalesAuto: true,
  twitchClientId: '', twitchActivo: false, twitchResubs: false, twitchDesde: '2026-11-30T20:00:00.000Z', // twitchDesde: inicio del torneo (30 nov, 17:00 de Argentina)
  // Sonidos del chat: probabilidad (%) de que suene uno al morir sin canjes, volumen (%), pesos por sonido,
  // probabilidad (%) del evento de teamfight perdida y de que salga la versión falsa
  memes: { probabilidad: 10, volumen: 70, pesos: {}, inicios: {}, teamfight: 33, falsa: 30, canjes: true },
  memesRecompensas: {} }; // ids de las recompensas de puntos que creó el overlay en Twitch
let config = { ...DEFAULT_CONFIG };
try { config = { ...DEFAULT_CONFIG, ...JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')) }; } catch {}
config.memes = { ...DEFAULT_CONFIG.memes, ...(config.memes || {}) };
if (!config.memes.pesos || typeof config.memes.pesos !== 'object') config.memes.pesos = {};
if (!config.memes.inicios || typeof config.memes.inicios !== 'object') config.memes.inicios = {};
writeJson(CONFIG_FILE, config);
const PORT = Number(process.env.PORT) || config.port;
const PANTALLAS_WIDGET = ['sTabla', 'sBrechas', 'sAvance', 'sSeg', 'sSubs', 'sMuro', 'sResumen'];

// ---------- Rangos ----------
const TIERS = ['HIERRO', 'BRONCE', 'PLATA', 'ORO', 'PLATINO', 'ESMERALDA', 'DIAMANTE', 'MAESTRO', 'GRAN MAESTRO', 'RETADOR'];
const RIOT_TIERS = ['IRON', 'BRONZE', 'SILVER', 'GOLD', 'PLATINUM', 'EMERALD', 'DIAMOND', 'MASTER', 'GRANDMASTER', 'CHALLENGER'];
const DIVISIONS = ['IV', 'III', 'II', 'I'];
const hasDivisions = (tier) => TIERS.indexOf(tier) <= TIERS.indexOf('DIAMANTE');
// Valor absoluto en la escalera: sirve para calcular cuántos LP cambió aunque suba o baje de división.
function ladderValue(tier, division, lp) {
  const t = TIERS.indexOf(tier);
  if (t < 0) return 0;
  if (!hasDivisions(tier)) return 7 * 400 + lp; // Maestro, GM y Retador comparten la escala de LP
  return t * 400 + DIVISIONS.indexOf(division) * 100 + lp;
}

function rangoAurea(rankName, lp) {
  if (!Number.isFinite(lp)) return { lp: null, rango: '', valor: null };
  const rango = String(rankName || '').trim().toUpperCase().replace(/[_\s]+/g, ' ');
  const [, liga, division = ''] = rango.match(/^(.+?)(?: (IV|III|II|I))?$/) || [];
  let i = TIERS.indexOf(liga);
  if (i < 0) i = RIOT_TIERS.indexOf((liga || '').replace(/ /g, ''));
  const tier = TIERS[i];
  if (!tier || (hasDivisions(tier) && !division)) return { lp, rango: '', valor: null };
  const nombre = tier.toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase());
  return { lp, tier, division, rango: division ? `${nombre} ${division}` : nombre, valor: ladderValue(tier, division, lp) };
}

// Valor de la escalera -> rango (para puntos del historial calculados, como el inicio de la sesión)
function rangoDeValor(v) {
  if (v >= 7 * 400) return { tier: 'MAESTRO', division: '', lp: v - 7 * 400 };
  const t = Math.max(0, Math.floor(v / 400)), d = Math.min(3, Math.floor((v - t * 400) / 100));
  return { tier: TIERS[t], division: DIVISIONS[d], lp: v - t * 400 - d * 100 };
}

// Aurea corrobora el dato provisional de Riot: cuando Aurea ya tiene la partida (sumó partidas desde que Riot
// la vio), se borra el provisional y quedan los datos de Aurea, coincidan o no. Si Aurea no la registra en
// 10 minutos, también se descarta y vuelven a mandar los datos de Aurea.
function corroborarProvisional(s, o) {
  const p = s.provisional;
  if (!p) return;
  const total = Number.isInteger(o.wins) && Number.isInteger(o.losses) ? o.wins + o.losses : null;
  if ((total !== null && total > p.aureaTotal) || Date.now() - p.ts > 10 * 60000) s.provisional = null;
}

// Animación de victoria/derrota: la dispara la primera fuente que se entera de la partida (Riot o Aurea).
// Si la otra fuente ya la animó hace menos de 5 minutos, es la misma partida y no se repite
// (una partida dura más que eso; así no importa si a una de las dos se le pasó alguna partida).
let ultimaAnimacion = null; // { fuente, ts }
function animarResultado(fuente, nuevas, cambio) {
  if (!cambio || !nuevas) return null;
  const ahora = Date.now();
  if (ultimaAnimacion && ultimaAnimacion.fuente !== fuente && ahora - ultimaAnimacion.ts < 5 * 60000) {
    ultimaAnimacion = null; // la otra fuente ya la mostró
    return null;
  }
  ultimaAnimacion = { fuente, ts: ahora };
  return { ...cambio, fuente };
}

// Avance: arma el historial del torneo con Aurea (rango, LP y partidas jugadas), tenga o no la API de Riot.
// - Historial vacío: el punto de partida es el rango actual menos el LP de la sesión de Aurea, y el actual va al lado.
// - Después: cada vez que Aurea suma partidas, agrega un punto con el rango nuevo y avisa a la tarjeta
//   (victoria/derrota o ascenso/descenso).
function historialDesdeAurea(s, o) {
  if (!Number.isInteger(o.wins) || !Number.isInteger(o.losses)) return;
  const r = rangoAurea(o.rankName, o.lp);
  if (!r.tier) return;
  const previo = s.aureaPartidas || null; // { wins, losses } de la lectura anterior de Aurea
  s.aureaPartidas = { wins: o.wins, losses: o.losses };
  const ahora = Date.now();
  const punto = (tipo, valor, delta, rango) => ({ ts: ahora, tipo, valor, tier: rango.tier, division: rango.division, lp: rango.lp, delta, campeon: '', fuente: 'aurea' });
  let h = Array.isArray(s.historial) ? [...s.historial] : [];
  // primera vez con Aurea y sin partidas anotadas (ej. solo un inicio de prueba): parte con los datos oficiales
  if (!previo && !h.some((p) => p.tipo === 'victoria' || p.tipo === 'derrota' || p.tipo === 'ajuste')) h = [];
  if (!h.length) {
    const lpSesion = Number.isFinite((o.session || {}).lp) ? o.session.lp : 0;
    const inicio = Math.max(0, r.valor - lpSesion);
    h.push(punto('inicio', inicio, 0, rangoDeValor(inicio)));
    if (r.valor !== inicio) h.push(punto('ajuste', r.valor, r.valor - inicio, r)); // lo ganado en la sesión, sin detalle por partida
  } else if (previo && o.wins + o.losses > previo.wins + previo.losses) {
    const ultimo = h[h.length - 1];
    const delta = r.valor - (Number.isFinite(ultimo.valor) ? ultimo.valor : r.valor);
    const nuevas = o.wins + o.losses - previo.wins - previo.losses;
    // una partida: el resultado sale de Aurea; varias juntas: un solo punto según si subió o bajó
    const gano = nuevas === 1 ? o.wins > previo.wins : delta >= 0;
    h.push(punto(gano ? 'victoria' : 'derrota', r.valor, delta, r));
    // animación de la tarjeta: victoria/derrota con los LP, o ascenso/descenso si cambió de división
    const antes = ladderValue(ultimo.tier, ultimo.division, 0), despues = ladderValue(r.tier, r.division, 0);
    const tipo = despues > antes ? 'ascenso' : despues < antes ? 'descenso' : gano ? 'victoria' : 'derrota';
    s.ultimoCambio = animarResultado('aurea', nuevas, { tipo, lp: Math.abs(delta), ts: ahora }) || s.ultimoCambio;
  } else return;
  s.historial = h.slice(-600);
}

// Servidores: plataforma (rango) y región (cuentas y partidas)
const SERVIDORES = {
  LAS: ['la2', 'americas'], LAN: ['la1', 'americas'], BR: ['br1', 'americas'], NA: ['na1', 'americas'],
  EUW: ['euw1', 'europe'], EUNE: ['eun1', 'europe'],
};

// ---------- Estado (lo que ve el overlay) ----------
const DEFAULT_STATE = {
  jugador: 'Jugador',
  tabla: 'SoloBoom 6',
  sponsor: 'Aurea.gg',  // texto del sponsor arriba a la derecha de la tarjeta (vacío = no se muestra)
  tier: 'ESMERALDA',
  division: 'IV',
  lp: 0,
  sinRango: false,     // cuenta nueva que aún no termina la clasificación
  clasificacion: null, // partidas de clasificación jugadas (0-5) mientras Riot no entrega rango
  rangoManual: false,  // rango provisional puesto a mano (Riot no lo entrega hasta terminar la clasificación)
  lpHoy: 0,
  victoriasHoy: 0,
  derrotasHoy: 0,
  racha: 0,            // >0 victorias seguidas, <0 derrotas seguidas
  ultimoCambio: null,  // { tipo: 'victoria'|'derrota'|'ascenso'|'descenso', lp, ts }
  evento: null,        // alerta en vivo: { tipo: 'kill'|'multikill'|'muerte'|'primeraSangre', n, ts, prueba }
  partida: { enCurso: false, kills: 0, muertes: 0, asistencias: 0 },
  pentakillsTorneo: 0,
  historial: [],       // puntos del torneo: { ts, tipo: 'inicio'|'victoria'|'derrota'|'ajuste', valor, tier, division, lp, delta, campeon }
  subs: {              // metas de subs (se manejan desde el panel)
    actuales: 0,
    metas: [],         // [{ n, texto }] — vacío = solo contador
    ultimos: [],       // nombres de las últimas subs (máx. 5)
  },
  seguidores: {        // seguidores nuevos desde el inicio del torneo
    nuevos: 0,
    ultimos: [],       // nombres de los últimos 5
  },
  widget: {             // configuración del widget del torneo (carrusel)
    duracion: 25,        // segundos por pantalla
    pausado: false,
    ocultas: [],         // pantallas apagadas del carrusel
    barra: true,         // barra de tiempo abajo
    puntos: true,        // puntitos arriba a la derecha
    fondo: 'solido',     // antiguo: 'solido' | 'suave' | 'sin' (ahora manda "transparencia")
    transparencia: 40,   // transparencia del fondo del widget, en %: 0 = sólido, 100 = sin fondo
    animacionPos: 'completa',
    divisiones: true,
  },
  widgetCmd: null,       // orden puntual para el carrusel: { accion: 'siguiente'|'anterior'|'ir', pantalla, ts }
  widgetActual: '',      // pantalla que el widget está mostrando (lo informa el propio widget)
  alertaSocial: null,  // { tipo: 'seguidor'|'sub', nombre, ts, prueba } — anima el widget del torneo
  ranking: {           // posición en la tabla del torneo (por ahora se carga desde el panel)
    yo: '',            // nombre del jugador tal como aparece en la tabla
    total: 0,          // participantes en su tabla
    filas: [],         // [{ pos, nombre, lp }]
    ts: 0,
  },
  escala: 1,           // tamaño de la tarjeta de LP  riot: { auto: false, ok: false, mensaje: 'Modo manual', ultimaConsulta: null },
  oficial: null,       // datos oficiales del torneo (Aurea.gg): posición, grupo, rango, LP, W/L...
  rivales: null,       // estado de la tabla automática de rivales: { activo, ok, mensaje, ts }
  memes: { cola: [], efectos: [] }, // sonidos del chat: cola de muertes patrocinadas (canjes) y últimos efectos lanzados
  version: 0,
};

let state = { ...DEFAULT_STATE };
try { state = { ...DEFAULT_STATE, ...JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) }; } catch {}
delete state.pentakill;
delete state.estiloMuerte; // opción de prueba que ya no existe (quedó solo la cuenta regresiva)state.riot = { ...DEFAULT_STATE.riot, auto: config.auto };
state.partida = { ...DEFAULT_STATE.partida };
state.widget = { ...DEFAULT_STATE.widget, ...state.widget };
state.evento = null;
state.alertaSocial = null;
state.widgetCmd = null;
state.memes = { cola: Array.isArray(state.memes?.cola) ? state.memes.cola : [], efectos: [] }; // los efectos viejos no se repiten al reiniciar
state.twitch ={ activo: !!config.twitchActivo, ok: false, mensaje: config.twitchActivo ? 'Conectando con Twitch…' : 'Desactivado (seguidores y subs a mano)' };
if (state.tabla && typeof state.tabla === 'object') { const t = state.tabla; state.ranking = { yo: t.yo || '', total: t.total || 0, filas: Array.isArray(t.filas) ? t.filas : [], ts: t.ts || 0 }; state.tabla = DEFAULT_STATE.tabla; }
if (state.ranking) state.ranking = { ...state.ranking, yo: state.ranking.yo || '', total: state.ranking.total || 0, filas: Array.isArray(state.ranking.filas) ? state.ranking.filas : [], ts: state.ranking.ts || 0 };
if (state.oficial?.slug !== config.aureaSlug) state.oficial = null;
else if (!config.aureaActivo && state.oficial) state.oficial = { ...state.oficial, activo: false };
const history = []; // para deshacer (en memoria, últimas 30 acciones)

function clampInt(v, min, max, def) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return def;
  return Math.min(max, Math.max(min, n));
}

// Guarda el estado nuevo y avisa en tiempo real al overlay y al panel.
function commit(next, { undoable = true } = {}) {
  if (undoable) { history.push(state); if (history.length > 30) history.shift(); }
  state = { ...next, version: state.version + 1 };
  writeJson(STATE_FILE, state);
  broadcast();
}

// Anota un punto en el historial del torneo (para el gráfico de avance).
function anotar(s, tipo, delta) {
  const punto = (x, t, d) => ({ ts: Date.now(), tipo: t, valor: ladderValue(x.tier, x.division, x.lp), tier: x.tier, division: x.division, lp: x.lp, delta: d || 0, campeon: (s.partida || {}).campeon || '' });
  const h = Array.isArray(s.historial) ? [...s.historial] : [];
  if (!h.length && tipo !== 'inicio') h.push({ ...punto(state, 'inicio', 0), campeon: '' }); // el punto de partida es el estado anterior
  h.push(punto(s, tipo, delta));
  s.historial = h.slice(-600);
}

// Registra una partida (la usan los botones manuales y el modo automático).
function registrarPartida(s, gano, lp, now) {
  if (gano) {
    s.lpHoy += lp; s.victoriasHoy += 1; s.racha = s.racha > 0 ? s.racha + 1 : 1;
  } else {
    s.lpHoy -= lp; s.derrotasHoy += 1; s.racha = s.racha < 0 ? s.racha - 1 : -1;
  }
  s.ultimoCambio = { tipo: gano ? 'victoria' : 'derrota', lp, ts: now };
}

// Suma un seguidor o una sub (botones del panel o Twitch) y, si corresponde, lo anuncia en el widget.
// contar: false solo anuncia (ej. resub) · alerta: false solo cuenta (ej. cada sub de un regalo masivo).
function sumarSocial({ tipo, nombre = '', contar = true, alerta = true, titulo = '', detalle = '' }) {
  const s = { ...state }, now = Date.now();
  nombre = String(nombre || '').trim().slice(0, 25);
  const anotarNombre = (lista, max) => (nombre ? [nombre, ...(lista || []).filter((n) => n !== nombre)].slice(0, max) : lista || []);
  if (tipo === 'seguidor') {
    const g = { nuevos: 0, ...(s.seguidores || {}) };
    if (contar) { g.nuevos = (g.nuevos || 0) + 1; g.ultimos = anotarNombre(g.ultimos, 5); }
    s.seguidores = g;
  } else {
    const sub = { actuales: 0, metas: [], ...(s.subs || {}) };
    if (contar) { sub.actuales = (sub.actuales || 0) + 1; sub.ultimos = anotarNombre(sub.ultimos, 8); sub.ts = now; } // 8 nombres: el muro de subs muestra 7
    s.subs = sub;
  }
  if (alerta) {
    // dos avisos en el mismo milisegundo tendrían la misma marca y el widget mostraría solo uno
    const ts = Math.max(now, ((state.alertaSocial || {}).ts || 0) + 1);
    s.alertaSocial = { tipo, nombre, ts, ...(titulo ? { titulo } : {}), ...(detalle ? { detalle } : {}), ...(contar ? {} : { sinTotal: true }) };
  }
  commit(s, { undoable: false });
}

function applyAction(a) {
  const s = { ...state };
  const now = Date.now();
  switch (a.tipo) {
    case 'victoria': {
      const lp = clampInt(a.lp, 0, 100, 20);
      registrarPartida(s, true, lp, now);
      s.lp += lp;
      if (hasDivisions(s.tier) && s.lp >= 100) { // ascenso manual aproximado
        const d = DIVISIONS.indexOf(s.division);
        if (d < DIVISIONS.length - 1) s.division = DIVISIONS[d + 1];
        else { s.tier = TIERS[TIERS.indexOf(s.tier) + 1]; s.division = hasDivisions(s.tier) ? 'IV' : ''; }
        s.lp -= 100;
        s.ultimoCambio = { tipo: 'ascenso', lp, ts: now };
      }
      anotar(s, 'victoria', lp);
      break;
    }
    case 'derrota': {
      const lp = clampInt(a.lp, 0, 100, 20);
      registrarPartida(s, false, lp, now);
      s.lp -= lp;
      if (s.lp < 0) {
        const t = TIERS.indexOf(s.tier);
        const d = DIVISIONS.indexOf(s.division);
        if (hasDivisions(s.tier) && d > 0) { s.division = DIVISIONS[d - 1]; s.lp += 100; }                 // ej. Oro II -> Oro III
        else if (hasDivisions(s.tier) && t > 0) { s.tier = TIERS[t - 1]; s.division = 'I'; s.lp += 100; }  // ej. Oro IV -> Plata I
        else if (s.tier === 'MAESTRO') { s.tier = 'DIAMANTE'; s.division = 'I'; s.lp += 100; }              // Maestro 0 -> Diamante I
        else s.lp = 0;                                                                                      // Hierro IV (o GM/Retador): no baja más
        if (s.lp < 0) s.lp = 0;
        if (s.tier !== state.tier || s.division !== state.division) s.ultimoCambio = { tipo: 'descenso', lp, ts: now };
      }
      anotar(s, 'derrota', -lp);
      break;
    }
    case 'corregir': {
      if (TIERS.includes(a.tier)) s.tier = a.tier;
      s.division = hasDivisions(s.tier) ? (DIVISIONS.includes(a.division) ? a.division : s.division || 'IV') : '';
      s.lp = clampInt(a.lp, 0, 5000, s.lp);
      if (a.lpHoy !== undefined) s.lpHoy = clampInt(a.lpHoy, -5000, 5000, s.lpHoy);
      if (a.victoriasHoy !== undefined) s.victoriasHoy = clampInt(a.victoriasHoy, 0, 200, s.victoriasHoy);
      if (a.derrotasHoy !== undefined) s.derrotasHoy = clampInt(a.derrotasHoy, 0, 200, s.derrotasHoy);
      if (a.racha !== undefined) s.racha = clampInt(a.racha, -50, 50, s.racha);
      if (typeof a.jugador === 'string') s.jugador = a.jugador.slice(0, 32);
      if (typeof a.tabla === 'string') s.tabla = a.tabla.slice(0, 32);
      if (typeof a.sponsor === 'string') s.sponsor = a.sponsor.trim().slice(0, 24);
      s.sinRango = false;
      s.rangoManual = true;
      s.ultimoCambio = null;
      // si todavía no hay partidas en el historial, la corrección pasa a ser el punto de partida
      if (!(s.historial || []).some((p) => p.tipo === 'victoria' || p.tipo === 'derrota')) { s.historial = []; anotar(s, 'inicio', 0); }
      else anotar(s, 'ajuste', 0);
      break;
    }
    case 'nuevoDia': {
      s.lpHoy = 0; s.victoriasHoy = 0; s.derrotasHoy = 0; s.racha = 0; s.ultimoCambio = null;
      break;
    }
    case 'tarjetaTransparencia': { // { valor } — transparencia SOLO del fondo de la tarjeta de LP, en % (0 = sólido, por defecto)
      s.tarjetaTransparencia = clampInt(a.valor, 0, 100, s.tarjetaTransparencia || 0);
      commit(s, { undoable: false });
      return { ok: true };
    }
    case 'escala': { // tamaño de la tarjeta de LP (control deslizante del panel)
      s.escala = Math.min(2, Math.max(0.5, Number(a.valor) || 1));
      commit(s, { undoable: false });
      return { ok: true };
    }
    case 'subs': { // metas de subs: { delta } suma/resta, { actuales } fija el número, { metas: [{n, texto}] } cambia la lista
      const sub = { ...(s.subs || { actuales: 0, metas: [] }) };
      if (a.delta !== undefined) sub.actuales = Math.max(0, sub.actuales + clampInt(a.delta, -100, 100, 0));
      if (a.actuales !== undefined) sub.actuales = clampInt(a.actuales, 0, 100000, sub.actuales);
      if (a.paso !== undefined) sub.paso = clampInt(a.paso, 0, 1000, 5); // metas automáticas después de la última (0 = no)
      if (Array.isArray(a.metas)) {
        sub.metas = a.metas
          .map((m) => ({ n: clampInt(m.n, 1, 100000, 0), texto: String(m.texto || '').slice(0, 60) }))
          .filter((m, i, arr) => m.n > 0 && arr.findIndex((o) => o.n === m.n) === i) // el texto es opcional
          .sort((x, y) => x.n - y.n)
          .slice(0, 20);
      }
      sub.ts = now;
      s.subs = sub;
      break;
    }
    case 'seguidor': // { nombre } — suma un seguidor nuevo y lo anuncia en el widget
    case 'sub': {    // { nombre } — suma una sub nueva y la anuncia en el widget
      sumarSocial({ tipo: a.tipo, nombre: a.nombre });
      return { ok: true };
    }
    case 'seguidoresFijar': { // corrige el número de seguidores nuevos
      s.seguidores = { ...(s.seguidores || { ultimos: [] }), nuevos: clampInt(a.nuevos, 0, 1000000, 0) };
      break;
    }
    case 'widget': { // cambia la configuración del carrusel
      const w = { ...DEFAULT_STATE.widget, ...(s.widget || {}) };
      if (a.duracion !== undefined) w.duracion = clampInt(a.duracion, 5, 300, w.duracion);
      if (a.pausado !== undefined) w.pausado = !!a.pausado;
      if (Array.isArray(a.ocultas)) w.ocultas = a.ocultas.filter((p) => PANTALLAS_WIDGET.includes(p));
      if (a.barra !== undefined) w.barra = !!a.barra;
      if (a.puntos !== undefined) w.puntos = !!a.puntos;
      if (['solido', 'suave', 'sin'].includes(a.fondo)) w.fondo = a.fondo;
      if (a.transparencia !== undefined) w.transparencia = clampInt(a.transparencia, 0, 100, w.transparencia ?? 40);
      if (['completa', 'suave', 'sin'].includes(a.animacionPos)) w.animacionPos = a.animacionPos;
      if (typeof a.divisiones === 'boolean') w.divisiones = a.divisiones;
      s.widget = w;
      commit(s, { undoable: false });
      return { ok: true };
    }
    case 'widgetActual': { // el widget informa qué pantalla muestra (para el panel)
      if (!PANTALLAS_WIDGET.includes(a.pantalla) || s.widgetActual === a.pantalla) return { ok: true };
      s.widgetActual = a.pantalla;
      commit(s, { undoable: false });
      return { ok: true };
    }
    case 'widgetCmd': { // ◀ ▶ o ir a una pantalla
      if (!['siguiente', 'anterior', 'ir'].includes(a.accion)) return { error: 'Orden desconocida' };
      if (a.accion === 'ir' && !PANTALLAS_WIDGET.includes(a.pantalla)) return { error: 'Pantalla desconocida' };
      s.widgetCmd = { accion: a.accion, pantalla: a.pantalla || '', ts: now };
      commit(s, { undoable: false });
      return { ok: true };
    }
    case 'probarSocial': { // animación de prueba en el widget (no cambia contadores)
      const nombres = ['TungTungFan', 'Pokemaster_CL', 'ElReyDelBot', 'Sahur2026', 'NoFlashNoProblem'];
      s.alertaSocial = { tipo: a.tipoSocial === 'sub' ? 'sub' : 'seguidor', nombre: nombres[Math.floor(Math.random() * nombres.length)], ts: now, prueba: true };
      commit(s, { undoable: false });
      return { ok: true };
    }
    case 'ranking': { // { yo, total, filas: [{pos, nombre, lp}] }
      const t = { ...(s.ranking || {}) };
      if (typeof a.yo === 'string') t.yo = a.yo.trim().slice(0, 32);
      if (a.total !== undefined) t.total = clampInt(a.total, 0, 10000, 0);
      if (Array.isArray(a.filas)) {
        t.filas = a.filas
          .map((r) => ({ pos: clampInt(r.pos, 1, 10000, 0), nombre: String(r.nombre || '').trim().slice(0, 32), lp: clampInt(r.lp, -100000, 100000, 0) }))
          .filter((r) => r.pos > 0 && r.nombre)
          .sort((x, y) => x.pos - y.pos)
          .slice(0, 200);
      }
      t.ts = now;
      t.auto = false;
      s.ranking = t;
      break;
    }
    case 'inicioTorneo': { // { tier, division, lp } — rango con que empezó el torneo: primer punto del gráfico de Avance
      if (!TIERS.includes(a.tier)) return { error: 'Liga no válida' };
      const division = hasDivisions(a.tier) ? (DIVISIONS.includes(a.division) ? a.division : 'IV') : '';
      const lp = clampInt(a.lp, 0, 3000, 0);
      const resto = (Array.isArray(s.historial) ? s.historial : []).filter((p, i) => !(i === 0 && p.tipo === 'inicio'));
      s.historial = [{ ts: resto.length ? resto[0].ts - 1 : now, tipo: 'inicio', valor: ladderValue(a.tier, division, lp), tier: a.tier, division, lp, delta: 0, campeon: '', fijado: true }, ...resto];
      break;
    }
    case 'reiniciarHistorial': { // empieza el gráfico del torneo desde el rango actual
      s.historial = [];
      anotar(s, 'inicio', 0);
      break;
    }
    case 'probar': { // alertas de prueba desde el panel (no cambian contadores)
      const n = clampInt(a.n, 1, 5, 1);
      const tipos = { kill: 'kill', multikill: 'multikill', muerte: 'muerte', primeraSangre: 'primeraSangre' };
      if (!tipos[a.evento]) return { error: 'Prueba desconocida' };
      if (a.evento === 'muerte') {
        state = { ...state, partida: { ...state.partida, muerto: true, revive: Date.now() + 8000, pruebaMuerte: true } };
        setTimeout(() => {
          if (!state.partida.pruebaMuerte) return;
          state = { ...state, partida: { ...state.partida, muerto: false, revive: 0, pruebaMuerte: false } };
          broadcast();
        }, 8000);
      }
      emitirEvento(a.evento, n, true);
      return { ok: true };
    }
    case 'deshacer': {
      const prev = history.pop();
      if (!prev) return { error: 'No hay nada que deshacer' };
      // los seguidores y subs que llegaron después (de Twitch o de los botones) no se pierden al deshacer
      const subsPrev = { ...(prev.subs || {}), actuales: (state.subs || {}).actuales || 0, ultimos: (state.subs || {}).ultimos || [] };
      commit({ ...prev, subs: subsPrev, seguidores: state.seguidores, alertaSocial: state.alertaSocial, ultimoCambio: null, evento: state.evento, partida: state.partida, pentakillsTorneo: state.pentakillsTorneo, riot: state.riot, twitch: state.twitch, memes: state.memes }, { undoable: false });
      return { ok: true };
    }
    case 'configRivales': { // { activo } — tabla automática de rivales
      config.rivalesAuto = !!a.activo;
      writeJson(CONFIG_FILE, config);
      setRivales({ activo: config.rivalesAuto, ok: false, mensaje: config.rivalesAuto ? 'Leyendo la tabla del torneo…' : 'Desactivada (tabla manual)' });
      if (config.rivalesAuto) rivales.pronto(0);
      return { ok: true };
    }
    case 'configAurea': { // { slug, activo } — streamer en el overlay oficial de Aurea
      const slug = String(a.slug || '').trim().toLowerCase();
      if (slug && !/^[a-z0-9_-]{1,40}$/.test(slug)) return { error: 'El nombre de Aurea solo puede tener letras, números, - y _' };
      const cambio = slug !== config.aureaSlug;
      config.aureaSlug = slug;
      config.aureaActivo = !!a.activo;
      writeJson(CONFIG_FILE, config);
      if (cambio) { aurea.reset(); state = { ...state, oficial: null }; }
      setOficial({ activo: config.aureaActivo, ok: false, mensaje: config.aureaActivo ? 'Conectando con el torneo…' : 'Desactivado' });
      if (config.aureaActivo) aurea.pollSoon(0);
      return { ok: true };
    }
    case 'configRiot': {
      const riotId = String(a.riotId || '').trim();
      if (riotId && !/^.{3,16}#.{2,5}$/.test(riotId)) return { error: 'El Riot ID debe ser Nombre#TAG' };
      if (a.servidor && !SERVIDORES[a.servidor]) return { error: 'Servidor no válido' };
      const cambioCuenta = riotId !== config.riotId || (a.servidor && a.servidor !== config.servidor);
      config.riotId = riotId;
      if (a.servidor) config.servidor = a.servidor;
      if (typeof a.apiKey === 'string' && a.apiKey.trim()) config.apiKey = a.apiKey.trim();
      config.auto = !!a.auto;
      writeJson(CONFIG_FILE, config);
      if (cambioCuenta) riot.reset();
      setRiot({ auto: config.auto, ok: false, mensaje: config.auto ? 'Conectando con Riot…' : 'Modo manual' });
      if (config.auto) riot.pollSoon(0);
      return { ok: true };
    }
    case 'configTwitch': { // { clientId, activo, resubs } — seguidores y subs automáticos desde Twitch
      const clientId = typeof a.clientId === 'string' ? a.clientId.trim() : config.twitchClientId;
      if (clientId && !/^[a-z0-9]{20,40}$/i.test(clientId)) return { error: 'El Client ID de Twitch no tiene el formato correcto (solo letras y números)' };
      const cambioApp = clientId !== config.twitchClientId;
      const cambioActivo = a.activo !== undefined && !!a.activo !== config.twitchActivo;
      config.twitchClientId = clientId;
      if (a.activo !== undefined) config.twitchActivo = !!a.activo;
      if (a.resubs !== undefined) config.twitchResubs = !!a.resubs;
      writeJson(CONFIG_FILE, config);
      if (cambioApp) twitch.olvidar(); // la autorización es de la app anterior
      if (cambioApp || cambioActivo) twitch.reiniciar(); // cambiar "contar resubs" no corta la conexión
      return { ok: true };
    }
    case 'twitchConectar': { // pide un código para autorizar en twitch.tv/activate
      if (!clientId()) return { error: 'Primero pega el Client ID de tu app de Twitch y guarda' };
      config.twitchActivo = true;
      writeJson(CONFIG_FILE, config);
      twitch.autorizar();
      return { ok: true };
    }
    case 'memesConfig': { // { probabilidad, volumen, teamfight, falsa, canjes, pesos: { id: n } }
      const m = config.memes;
      if (a.probabilidad !== undefined) m.probabilidad = clampInt(a.probabilidad, 0, 100, m.probabilidad);
      if (a.volumen !== undefined) m.volumen = clampInt(a.volumen, 0, 100, m.volumen);
      if (a.teamfight !== undefined) m.teamfight = clampInt(a.teamfight, 0, 100, m.teamfight);
      if (a.falsa !== undefined) m.falsa = clampInt(a.falsa, 0, 100, m.falsa);
      if (a.canjes !== undefined) m.canjes = !!a.canjes;
      if (a.pesos && typeof a.pesos === 'object') {
        for (const [id, p] of Object.entries(a.pesos)) if (memes.existe(id)) m.pesos[id] = clampInt(p, 0, 20, 1);
      }
      if (a.inicios && typeof a.inicios === 'object') { // segundo desde el que suena al morir (ej. Michael Bay en el coro)
        for (const [id, x] of Object.entries(a.inicios)) if (memes.existe(id)) m.inicios[id] = Math.min(60, Math.max(0, Math.round(Number(x) * 10) / 10 || 0));
      }
      writeJson(CONFIG_FILE, config);
      memes.publicar();
      if (a.canjes !== undefined) memes.recompensas.sincronizar();
      return { ok: true };
    }
    case 'memeProbar': { // { id } suena ya, como prueba · { id, comoMuerte } como si muriera · { teamfight: 'michaelbay'|'falsa' }
      if (a.comoMuerte) return memes.lanzarId(a.id, { tipo: 'prueba', por: 'Prueba', comoMuerte: true }) ? { ok: true } : { error: 'Ese sonido no existe o todavía no está descargado' };
      if (a.teamfight) return memes.probarTeamfight(a.teamfight === 'falsa') ? { ok: true } : { error: 'Ese sonido todavía no está descargado' };
      return memes.lanzarId(a.id, { tipo: 'prueba', por: 'Prueba' }) ? { ok: true } : { error: 'Ese sonido no existe o todavía no está descargado' };
    }
    case 'memeCanje': { // canje a mano (Kick o pruebas): { modo: 'muerte'|'ya', id ('' = al azar), nombre }
      const por = String(a.nombre || '').trim().slice(0, 25) || 'Chat';
      if (a.modo === 'ya') return memes.lanzarId(a.id || '', { tipo: 'ya', por }) ? { ok: true } : { error: 'Todavía no hay sonidos descargados' };
      memes.encolar({ sonido: a.id || '', por });
      return { ok: true };
    }
    case 'memeMorir': { // simula una muerte: usa la cola (si hay) o el sorteo del 10 %
      memes.alMorir(true);
      return { ok: true };
    }
    case 'memeVaciar': { // vacía la cola de muertes y devuelve los puntos a quienes canjearon en Twitch
      memes.vaciar();
      return { ok: true };
    }
    case 'memeDescargar': {
      memes.descargar();
      return { ok: true };
    }
    case 'twitchDesconectar': {
      config.twitchActivo = false;
      writeJson(CONFIG_FILE, config);
      twitch.olvidar();
      twitch.reiniciar();
      return { ok: true };
    }
    default:
      return { error: 'Acción desconocida' };
  }
  commit(s);
  return { ok: true };
}

// ---------- Modo automático: API oficial de Riot ----------
function setRiot(patch) {
  state = { ...state, riot: { ...state.riot, ...patch } };
  broadcast();
}

const riot = (() => {
  let puuid = null;
  let snap = null;
  let conteo = null, ultimoConteo = 0; // partidas de clasificación (mientras no hay rango)          // último dato leído de Riot { tier, division, lp, wins, losses }
  let timer = null;
  let pausaHasta = 0;

  async function get(url) {
    const r = await fetch(url, { headers: { 'X-Riot-Token': config.apiKey } });
    if (r.status === 429) {
      const espera = Number(r.headers.get('retry-after')) || 30;
      pausaHasta = Date.now() + espera * 1000;
      throw new Error(`Riot pidió esperar ${espera}s (límite de consultas)`);
    }
    if (r.status === 401 || r.status === 403) throw new Error('Clave de Riot vencida o inválida: pega una nueva en el panel');
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`Riot respondió ${r.status}`);
    return r.json();
  }

  async function poll() {
    if (!config.auto) return;
    if (Date.now() < pausaHasta) return;
    if (!config.apiKey) return setRiot({ ok: false, mensaje: 'Falta pegar la clave de Riot' });
    if (!config.riotId) return setRiot({ ok: false, mensaje: 'Falta el Riot ID' });
    const [plataforma, region] = SERVIDORES[config.servidor];
    try {
      if (!puuid) {
        const [nombre, tag] = config.riotId.split('#');
        const acc = await get(`https://${region}.api.riotgames.com/riot/account/v1/accounts/by-riot-id/${encodeURIComponent(nombre)}/${encodeURIComponent(tag)}`);
        if (!acc) return setRiot({ ok: false, mensaje: `No existe el Riot ID ${config.riotId}` });
        puuid = acc.puuid;
      }
      const entries = await get(`https://${plataforma}.api.riotgames.com/lol/league/v4/entries/by-puuid/${puuid}`);
      const e = (entries || []).find((x) => x.queueType === 'RANKED_SOLO_5x5');
      const ahora = Date.now();

      if (!e) {
        // Sin rango oficial: cuenta las partidas de clasificación (SoloQ) para mostrar "1/5", como mucho 1 vez por minuto
        if (ahora - ultimoConteo > 60000) {
          ultimoConteo = ahora;
          const ids = await get(`https://${region}.api.riotgames.com/lol/match/v5/matches/by-puuid/${puuid}/ids?queue=420&count=5`).catch(() => null);
          if (Array.isArray(ids)) conteo = Math.min(5, ids.length);
        }
        // si se puso un rango provisional a mano, se respeta; si no, la tarjeta dice "En clasificación"
        const sinRango = !state.rangoManual;
        if (state.sinRango !== sinRango || state.clasificacion !== conteo) commit({ ...state, sinRango, clasificacion: conteo }, { undoable: false });
        setRiot({ ok: true, mensaje: `Conectado · ${config.riotId} en clasificación${conteo != null ? ` (${conteo}/5)` : ''}${state.rangoManual ? ' · rango provisional a mano' : ''}`, ultimaConsulta: ahora });
        return;
      }

      const nuevo = {
        tier: TIERS[RIOT_TIERS.indexOf(e.tier)] || state.tier,
        division: '', lp: e.leaguePoints, wins: e.wins, losses: e.losses,
      };
      nuevo.division = hasDivisions(nuevo.tier) ? e.rank : '';

      if (!snap) {
        // Primera lectura: solo sincroniza el rango, sin contar partidas.
        snap = nuevo;
        if (state.tier !== nuevo.tier || state.division !== nuevo.division || state.lp !== nuevo.lp || state.sinRango || state.rangoManual || state.clasificacion != null) {
          commit({ ...state, tier: nuevo.tier, division: nuevo.division, lp: nuevo.lp, sinRango: false, rangoManual: false, clasificacion: null, ultimoCambio: null }, { undoable: false });
        }
      } else {
        const dv = nuevo.wins - snap.wins, dd = nuevo.losses - snap.losses;
        const cambioRango = nuevo.tier !== snap.tier || nuevo.division !== snap.division || nuevo.lp !== snap.lp;
        if (dv > 0 || dd > 0 || cambioRango) {
          const s = { ...state, tier: nuevo.tier, division: nuevo.division, lp: nuevo.lp, sinRango: false };
          const delta = ladderValue(nuevo.tier, nuevo.division, nuevo.lp) - ladderValue(snap.tier, snap.division, snap.lp);
          if (dv > 0 || dd > 0) {
            // Si hubo más de una partida entre consultas, las cuenta todas y el LP va en la última.
            for (let i = 0; i < dv - 1; i++) registrarPartida(s, true, 0, ahora);
            for (let i = 0; i < dd - 1; i++) registrarPartida(s, false, 0, ahora);
            const gano = dv > 0 && (dd === 0 || delta >= 0);
            if (dv > 0 && dd > 0) registrarPartida(s, !gano, 0, ahora);
            registrarPartida(s, gano, Math.abs(delta), ahora);
            s.lpHoy += delta - (gano ? Math.abs(delta) : -Math.abs(delta)); // asegura que el LP de hoy sea exacto
            anotar(s, gano ? 'victoria' : 'derrota', delta);
          }
          const subio = ladderValue(nuevo.tier, nuevo.division, 0) > ladderValue(snap.tier, snap.division, 0);
          const bajo = ladderValue(nuevo.tier, nuevo.division, 0) < ladderValue(snap.tier, snap.division, 0);
          if (subio) s.ultimoCambio = { tipo: 'ascenso', lp: Math.abs(delta), ts: ahora };
          if (bajo) s.ultimoCambio = { tipo: 'descenso', lp: Math.abs(delta), ts: ahora };
          // La animación de victoria/derrota la muestra el primero que se entera (Riot o Aurea), una sola vez.
          const riotPrimero = dv > 0 || dd > 0 ? animarResultado('riot', dv + dd, s.ultimoCambio) : null;
          if (dv > 0 || dd > 0) s.ultimoCambio = riotPrimero || state.ultimoCambio;
          else if (aureaManda()) s.ultimoCambio = state.ultimoCambio;
          // Con Aurea conectado, el gráfico de Avance sale de Aurea: Riot solo actualiza sus contadores de respaldo.
          if (aureaManda()) s.historial = state.historial;
          // Dato provisional: Riot se entera antes que Aurea, así que la tarjeta se actualiza al tiro con lo de Riot.
          // Cuando Aurea registra la partida, sus datos reemplazan a estos (si había diferencia, se corrige sola).
          if (riotPrimero && aureaManda()) { // si Aurea ya la tenía, no hace falta
            const ap = state.aureaPartidas || {};
            s.provisional = { ts: ahora, tier: nuevo.tier, division: nuevo.division, lp: nuevo.lp, wins: Math.max(0, dv), losses: Math.max(0, dd),
              lpDelta: delta, gano: dv > 0 && (dd === 0 || delta >= 0), aureaTotal: (ap.wins || 0) + (ap.losses || 0) };
          }
          snap = nuevo;
          commit(s);
        }
      }
      setRiot({ ok: true, mensaje: `Conectado · ${config.riotId}`, ultimaConsulta: ahora });
    } catch (err) {
      setRiot({ ok: false, mensaje: err.message || 'Error al consultar Riot', ultimaConsulta: Date.now() });
    }
  }

  function loop() {
    clearTimeout(timer);
    timer = setTimeout(async () => { await poll(); loop(); }, 20000); // cada 20 segundos
  }
  return {
    reset() { puuid = null; snap = null; },
    pollSoon(ms) { clearTimeout(timer); timer = setTimeout(async () => { await poll(); loop(); }, ms); },
  };
})();

// ---------- Partida en vivo: Live Client Data API (oficial de Riot) ----------
// Mientras hay una partida abierta, el propio juego publica los eventos en https://127.0.0.1:2999.
// Es de solo lectura y no toca el juego. Lo usan las herramientas de stream para kills y multikills.
function emitirEvento(tipo, n, prueba = false) {
  const s = { ...state, evento: { tipo, n, ts: Date.now(), prueba } };
  if (tipo === 'multikill' && n === 5 && !prueba) s.pentakillsTorneo = (s.pentakillsTorneo || 0) + 1;
  commit(s, { undoable: false });
}

const liveAgent = new https.Agent({ rejectUnauthorized: false }); // el juego usa un certificado propio; solo se usa con 127.0.0.1
function liveGet(ruta) {
  return new Promise((resolve, reject) => {
    const req = https.get({ host: '127.0.0.1', port: Number(process.env.LIVE_PORT) || 2999, path: ruta, agent: liveAgent, timeout: 1500 }, (res) => {
      let d = '';
      res.on('data', (c) => { d += c; });
      res.on('end', () => {
        if (res.statusCode !== 200) return reject(new Error('estado ' + res.statusCode));
        try { resolve(JSON.parse(d)); } catch (e) { reject(e); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

const live = (() => {
  let enPartida = false;
  let yo = '';
  let proximoId = 0;
  const norm = (n) => String(n || '').split('#')[0].trim().toLowerCase();

  function setPartida(patch) {
    state = { ...state, partida: { ...state.partida, ...patch } };
    broadcast();
  }

  // ¿Está muerto ahora? El juego entrega isDead y respawnTimer (segundos que faltan para revivir).
  async function estadoMuerte() {
    try {
      const lista = await liveGet('/liveclientdata/playerlist');
      const j = (lista || []).find((x) => [x.riotId, x.riotIdGameName, x.summonerName].some((n) => n && norm(n) === yo));
      if (!j) return {};
      const campeon = j.championName || '';
      // aliados muertos ahora mismo (incluido él): para detectar una teamfight perdida
      const aliadosMuertos = (lista || []).filter((x) => x.isDead && (x === j || (j.team && x.team === j.team))).length;
      return j.isDead
        ? { muerto: true, revive: Date.now() + Math.max(0, Number(j.respawnTimer) || 0) * 1000, campeon, aliadosMuertos }
        : { muerto: false, revive: 0, campeon, aliadosMuertos };
    } catch { return {}; }
  }

  // Procesa eventos nuevos. Con silencioso=true solo recalcula contadores (al conectarse a mitad de partida).
  function procesar(eventos, silencioso, extra = {}) {
    const { aliadosMuertos, ...resto } = extra; // dato para los sonidos del chat: no va al estado
    const p = { ...state.partida, ...resto, pruebaMuerte: false };
    let murio = false;
    let alerta = null; // en un mismo lote solo se muestra la alerta más importante
    const prioridad = { muerte: 1, kill: 2, primeraSangre: 3, multikill: 4 };
    const proponer = (tipo, n) => {
      if (!alerta || prioridad[tipo] > prioridad[alerta.tipo] || (tipo === 'multikill' && n > alerta.n)) alerta = { tipo, n };
    };
    for (const e of eventos) {
      proximoId = Math.max(proximoId, e.EventID + 1);
      if (e.EventName === 'GameStart') { p.kills = 0; p.muertes = 0; p.asistencias = 0; }
      if (e.EventName === 'ChampionKill') {
        if (norm(e.KillerName) === yo) { p.kills++; proponer('kill', p.kills); }
        if (norm(e.VictimName) === yo) { p.muertes++; proponer('muerte', p.muertes); murio = true; }
        if ((e.Assisters || []).some((a) => norm(a) === yo)) p.asistencias++;
      }
      if (e.EventName === 'Multikill' && norm(e.KillerName) === yo) proponer('multikill', e.KillStreak);
      if (e.EventName === 'FirstBlood' && norm(e.Recipient) === yo) proponer('primeraSangre', 1);
      if (e.EventName === 'GameEnd') { p.enCurso = false; p.muerto = false; }
    }
    setPartida(p);
    if (alerta && !silencioso) emitirEvento(alerta.tipo, alerta.n);
    if (murio && !silencioso) memes.alMorir(); // sonido del chat: muerte patrocinada o el sorteo
  }

  // ¿Quiénes de la partida juegan el torneo? Se compara el Riot ID completo (Nombre#TAG) con la lista de participantes.
  let torneoFirma = '', torneoTs = 0;
  async function participantesEnPartida() {
    torneoTs = Date.now();
    try {
      const lista = await liveGet('/liveclientdata/playerlist');
      const yoJ = (lista || []).find((x) => [x.riotId, x.riotIdGameName, x.summonerName].some((n) => n && norm(n) === yo));
      const completo = (n) => String(n || '').trim().toLowerCase();
      const porId = new Map(rivales.cuentas().map((p) => [completo(p.riotId), p]));
      const encontrados = [];
      for (const x of lista || []) {
        if (x === yoJ) continue;
        const id = x.riotId && x.riotId.includes('#') ? x.riotId : (x.riotIdGameName && x.riotIdTagLine ? `${x.riotIdGameName}#${x.riotIdTagLine}` : '');
        const p = id ? porId.get(completo(id)) : null;
        if (!p || p.slug === config.aureaSlug) continue;
        encontrados.push({ uid: p.uid || null, nombre: p.nombre, aliado: !!(yoJ && x.team && x.team === yoJ.team), campeon: x.championName || '' });
      }
      const firma = JSON.stringify(encontrados);
      if (firma !== torneoFirma) {
        torneoFirma = firma;
        if (encontrados.length) console.log(`  En la partida juegan del torneo: ${encontrados.map((e) => e.nombre).join(', ')}`);
        rivales.enfocar(encontrados);
      }
    } catch {}
  }

  async function tick() {
    try {
      if (!enPartida) {
        const nombre = await liveGet('/liveclientdata/activeplayername');
        const datos = await liveGet('/liveclientdata/eventdata');
        yo = norm(nombre);
        enPartida = true;
        proximoId = 0;
        state = { ...state, partida: { enCurso: true, kills: 0, muertes: 0, asistencias: 0 } };
        const evs = datos.Events || [];
        // Si la partida recién empieza no hay nada que recuperar; si ya iba avanzada, recupera sin alertas.
        procesar(evs, true, await estadoMuerte());
        console.log(`  Partida detectada (${nombre}). Leyendo kills en vivo.`);
        memes.partida(true);
        torneoFirma = '';
        await participantesEnPartida();
      } else {
        const datos = await liveGet(`/liveclientdata/eventdata?eventID=${proximoId}`);
        const nuevos = (datos.Events || []).filter((e) => e.EventID >= proximoId);
        const m = await estadoMuerte();
        const { aliadosMuertos, ...m2 } = m;
        if (nuevos.length) procesar(nuevos, false, m);
        else if (m2.muerto !== undefined && (m2.muerto !== !!state.partida.muerto || Math.abs((m2.revive || 0) - (state.partida.revive || 0)) > 1500)) setPartida(m2);
        memes.revisarTeamfight(m);
        if (Date.now() - torneoTs > 60000) await participantesEnPartida(); // por si la lista de jugadores llegó tarde
      }
    } catch {
      if (enPartida) {
        enPartida = false;
        setPartida({ enCurso: false, muerto: false, revive: 0 });
        torneoFirma = ''; rivales.enfocar([]);
        memes.partida(false);
        console.log('  La partida terminó o se cerró el juego.');
      }
    }
    setTimeout(tick, enPartida ? 1000 : 3000);
  }
  return { iniciar: () => tick(), disponible: () => enPartida };
})();

// LeagueClientUx sigue abierto en el lobby, cuando la API de partida deja de responder.
let clienteLoLAbierto = false;
function detectarClienteLoL() {
  if (process.platform !== 'win32') return;
  execFile('tasklist.exe', ['/FI', 'IMAGENAME eq LeagueClientUx.exe', '/FO', 'CSV', '/NH'], { windowsHide: true, timeout: 4000 }, (err, stdout) => {
    if (err) return;
    const abierto = /^"LeagueClientUx\.exe",/im.test(stdout);
    if (abierto === clienteLoLAbierto) return;
    clienteLoLAbierto = abierto;
    broadcast();
  });
}

// ---------- Datos oficiales del torneo (Aurea.gg) ----------
// El overlay oficial de Aurea se actualiza con dos direcciones públicas: un "feed" con la posición de cada jugador
// y el "detalle" del jugador. Se consultan cada 2 minutos, igual que su overlay, solo para la cuenta configurada.
function setOficial(patch) {
  state = { ...state, oficial: { ...(state.oficial || {}), ...patch } };
  broadcast();
}

const aurea = (() => {
  const BASE = process.env.AUREA_BASE || 'https://aurea.gg'; // AUREA_BASE solo para pruebas
  const UA = 'SoloBoomOverlay/1.0 (+https://github.com/HuachFace/soloboom)';
  let userId = null, slugCargado = '', version = null, timer = null, pausaHasta = 0;

  async function get(ruta, json = true) {
    const r = await fetch(BASE + ruta, { headers: { 'User-Agent': UA, Accept: json ? 'application/json' : 'text/html' }, signal: AbortSignal.timeout(15000) });
    if (r.status === 429) { pausaHasta = Date.now() + 10 * 60000; throw new Error('Aurea pidió esperar (demasiadas consultas); se reintenta en 10 min'); }
    if (r.status === 404) throw new Error(`No existe "${config.aureaSlug}" en el torneo de Aurea`);
    if (!r.ok) throw new Error(`Aurea respondió ${r.status}`);
    return json ? r.json() : r.text();
  }

  // La página del overlay trae incrustados los datos iniciales del streamer (incluye su id interno)
  function datosIniciales(html) {
    const t = html.replace(/\\"/g, '"');
    const i = t.indexOf('"initial":{');
    if (i < 0) return null;
    const ini = t.indexOf('{', i + 9);
    let prof = 0;
    for (let j = ini; j < t.length && j < ini + 20000; j++) {
      if (t[j] === '{') prof++;
      else if (t[j] === '}' && --prof === 0) { try { return JSON.parse(t.slice(ini, j + 1)); } catch { return null; } }
    }
    return null;
  }

  // Guarda los datos oficiales y pone la posición de Cuish en la tabla (los rivales se siguen cargando a mano)
  function aplicar({ streamer, row, detail, total, daysLeft }) {
    const o = { ...(state.oficial || {}) };
    if (streamer) { o.nombre = streamer.name || o.nombre; o.slug = streamer.slug; o.grupo = streamer.group ? (streamer.group.key || streamer.group.tag) : o.grupo; }
    if (row) { o.place = row.place; o.groupPlace = row.groupPlace; }
    if (detail) {
      Object.assign(o, { rankName: detail.rankName, lp: detail.lp, server: detail.server, wins: detail.wins, losses: detail.losses,
        verified: !!detail.verified, session: detail.session || null, lastPlays: Array.isArray(detail.lastPlays) ? detail.lastPlays.slice(0, 10) : [] });
      if (detail.daysLeft !== undefined) o.daysLeft = detail.daysLeft;
    }
    if (total !== undefined) o.total = total;
    if (daysLeft !== undefined) o.daysLeft = daysLeft;
    const pos = o.groupPlace ?? o.place;
    o.activo = true; o.ok = true; o.ts = Date.now();
    o.mensaje = pos ? `Conectado · #${pos}${o.grupo ? ' en ' + o.grupo : ''}` : `Conectado · ${o.nombre || config.aureaSlug} aún sin posición oficial`;

    let s2 = { ...state, oficial: o };
    if (pos && o.nombre && !(config.rivalesAuto && state.ranking?.auto)) { // con tabla automática ya cargada, ella manda; mientras carga, Aurea pone la posición
      const norm = (t) => String(t || '').trim().toLowerCase();
      const r = { ...(state.ranking || {}) };
      const yo = r.yo || o.nombre;
      const filas = (r.filas || []).map((x) => ({ ...x }));
      let mia = filas.find((x) => norm(x.nombre) === norm(yo));
      const anterior = mia ? mia.pos : null;
      if (!mia) { mia = { pos, nombre: yo, lp: 0 }; filas.push(mia); }
      // si Cuish cambió de puesto, los rivales (cargados a mano) se corren un lugar, como en una tabla real
      const otros = filas.filter((x) => x !== mia);
      if (anterior && anterior !== pos) {
        for (const x of otros) {
          if (pos < anterior && x.pos >= pos && x.pos < anterior) x.pos++;      // adelantó: los que pasó bajan uno
          else if (pos > anterior && x.pos <= pos && x.pos > anterior) x.pos--; // perdió puestos: los que lo pasaron suben uno
        }
      } else if (otros.some((x) => x.pos === pos)) {
        for (const x of otros) if (x.pos >= pos) x.pos++;
      }
      mia.pos = pos;
      if (typeof o.lp === 'number') { mia.lp = o.lp; if (r.auto) { const ra = rangoAurea(o.rankName, o.lp); mia.rango = ra.rango; mia.valor = ra.valor; } }
      filas.sort((a2, b2) => a2.pos - b2.pos);
      const nuevo = { ...r, yo, filas, total: o.total || r.total || 0 };
      if (JSON.stringify(nuevo.filas) !== JSON.stringify(r.filas) || nuevo.yo !== r.yo || nuevo.total !== r.total) s2.ranking = { ...nuevo, ts: Date.now() };
    }
    historialDesdeAurea(s2, o);
    diaDesdeAurea(s2, o);
    corroborarProvisional(s2, o);
    state = s2;
    writeJson(STATE_FILE, state);
    broadcast();
  }

  async function poll() {
    if (!config.aureaActivo || !config.aureaSlug) return;
    if (Date.now() < pausaHasta) return;
    try {
      if (!userId || slugCargado !== config.aureaSlug) {
        const ini = datosIniciales(await get(`/overlay/soloboom/${encodeURIComponent(config.aureaSlug)}`, false));
        if (!ini || !ini.streamer || !ini.streamer.userId) throw new Error('No se encontraron los datos del streamer en Aurea');
        userId = ini.streamer.userId; slugCargado = config.aureaSlug; version = ini.row ? ini.row.version : null;
        aplicar({ streamer: ini.streamer, row: ini.row, detail: ini.detail, total: ini.total });
      }
      const shard = [...userId.slice(0, 6)].reduce((t, c) => t + c.charCodeAt(0), 0) % 16;
      const feed = await get(`/api/soloboom/overlays/feed/${shard}`);
      const fila = (feed.rows || []).find((r) => r[0] === userId.slice(0, 6));
      const row = fila ? { place: fila[1], groupPlace: fila[2], version: fila[3] } : null;
      let detail = null;
      if (row && row.version && row.version !== version) {
        detail = await get(`/api/soloboom/overlays/detail/${encodeURIComponent(userId)}/${encodeURIComponent(row.version)}`);
        version = row.version;
      }
      aplicar({ row, detail, total: feed.total, daysLeft: feed.daysLeft });
    } catch (err) {
      setOficial({ activo: true, ok: false, mensaje: err.message || 'Error al consultar el torneo', ts: Date.now() });
    }
  }

  function loop() { clearTimeout(timer); timer = setTimeout(async () => { await poll(); loop(); }, 120000 + Math.random() * 10000); }
  return {
    reset() { userId = null; slugCargado = ''; version = null; },
    pollSoon(ms) { clearTimeout(timer); timer = setTimeout(async () => { await poll(); loop(); }, ms); },
  };
})();

// ---------- Tabla automática de rivales (LAS · High Elo) ----------
// La lista de participantes (nombre + id del torneo) viene en torneo/participantes-las-high-elo.json (se actualiza con GitHub).
// Cada ~2,5 min se leen los "feeds" oficiales (los mismos que usa el overlay de Aurea) para saber el puesto de todos,
// y el detalle (LP) solo de los que se muestran: el Top 6 y los 3 de arriba y abajo de tu jugador.
function setRivales(patch) {
  state = { ...state, rivales: { ...(state.rivales || {}), ...patch } };
  broadcast();
}

const rivales = (() => {
  const BASE = process.env.AUREA_BASE || 'https://aurea.gg';
  const UA = 'SoloBoomOverlay/1.0 (+https://github.com/HuachFace/soloboom)';
  const ARCHIVO = path.join(ROOT, 'torneo', 'participantes-las-high-elo.json');
  const espera = (ms) => new Promise((r) => setTimeout(r, ms));
  const shardDe = (uid) => [...uid.slice(0, 6)].reduce((t, c) => t + c.charCodeAt(0), 0) % 16;
  let lista = null, todos = [], tabla = '', timer = null, pausaHasta = 0;
  const detalles = new Map(); // uid -> { version, lp }
  let ultimo = null;          // última lectura del feed: { con (con puesto), ts }
  let enfocados = [];         // participantes que están en la partida de tu jugador: [{ uid, nombre, aliado, campeon }]
  let cola = Promise.resolve(); // las consultas a Aurea van de a una

  function cargarLista() {
    try {
      const j = JSON.parse(fs.readFileSync(ARCHIVO, 'utf8'));
      todos = (j.participantes || []).filter((p) => p.nombre);
      lista = todos.filter((p) => p.uid); // sin id del torneo no se puede leer su puesto
      tabla = j.tabla || '';
    } catch { lista = []; todos = []; }
  }
  async function detalle(p) { // LP de un participante, solo si cambió su versión (como el overlay oficial)
    const c = detalles.get(p.uid);
    if (c && c.version === p.f.version) return;
    try {
      const d = await get(`/api/soloboom/overlays/detail/${encodeURIComponent(p.uid)}/${encodeURIComponent(p.f.version)}`);
      detalles.set(p.uid, { version: p.f.version, ...rangoAurea(d.rankName, d.lp) });
    } catch (e) { if (Date.now() < pausaHasta) throw e; }
    await espera(400);
  }
  function filaDe(p) {
    const d = detalles.get(p.uid);
    const vigente = d && d.version === p.f.version;
    return { pos: p.pos, nombre: p.nombre.slice(0, 32), lp: vigente ? d.lp : null, rango: vigente ? d.rango : '', valor: vigente ? d.valor : null };
  }
  // Participantes del torneo en la partida actual: su puesto y LP comparados con tu jugador (va en state.partida.torneo)
  async function armarEnPartida() {
    if (!enfocados.length) return;
    const quienes = enfocados;
    const con = ultimo ? ultimo.con : [];
    const yo = con.find((p) => p.slug === config.aureaSlug);
    if (yo) await detalle(yo);
    const filas = [];
    for (const e of quienes) {
      const p = e.uid && con.find((x) => x.uid === e.uid);
      if (p) await detalle(p);
      filas.push({ ...(p ? filaDe(p) : { pos: null, nombre: e.nombre.slice(0, 32), lp: null, rango: '', valor: null }), aliado: e.aliado, campeon: e.campeon });
    }
    if (quienes !== enfocados || !(state.partida || {}).enCurso) return; // la partida cambió o terminó mientras se consultaba
    state = { ...state, partida: { ...state.partida, torneo: { yo: yo ? filaDe(yo) : null, filas, ts: Date.now() } } };
    broadcast();
  }
  async function get(ruta) {
    const r = await fetch(BASE + ruta, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
    if (r.status === 429) { pausaHasta = Date.now() + 10 * 60000; throw new Error('Aurea pidió esperar; se reintenta en 10 min'); }
    if (!r.ok) throw new Error(`Aurea respondió ${r.status}`);
    return r.json();
  }

  async function ciclo() {
    if (!config.rivalesAuto) return;
    if (!lista) cargarLista();
    if (!lista.length) return setRivales({ activo: true, ok: false, mensaje: 'No está la lista de participantes', ts: Date.now() });
    if (Date.now() < pausaHasta) return;
    try {
      const feed = new Map();
      for (const sh of new Set(lista.map((p) => shardDe(p.uid)))) {
        const f = await get(`/api/soloboom/overlays/feed/${sh}`);
        for (const r of f.rows || []) feed.set(r[0], { place: r[1], groupPlace: r[2], version: r[3] });
        await espera(400);
      }
      const con = lista.map((p) => ({ ...p, f: feed.get(p.uid.slice(0, 6)) })).filter((p) => p.f && (p.f.place ?? p.f.groupPlace) != null);
      const yoSlug = config.aureaSlug;
      const total = todos.length;
      if (!con.length) {
        return setRivales({ activo: true, ok: true, mensaje: `Leyendo ${total} participantes de ${tabla} · aún nadie tiene puesto oficial`, ts: Date.now() });
      }
      // orden oficial: el puesto general del torneo; el puesto dentro de la tabla es el orden entre sus participantes
      con.sort((a, b) => (a.f.place ?? a.f.groupPlace) - (b.f.place ?? b.f.groupPlace));
      con.forEach((p, i) => { p.pos = i + 1; });
      ultimo = { con, ts: Date.now() };
      const yo = con.find((p) => p.slug === yoSlug);
      const elegidos = new Map();
      for (const p of con) if (p.pos <= 6 || (yo && Math.abs(p.pos - yo.pos) <= 3)) elegidos.set(p.uid, p);
      // LP: solo de los que se muestran, y solo si cambió su versión (como el overlay oficial)
      for (const p of elegidos.values()) await detalle(p);
      const filas = [...elegidos.values()].sort((a, b) => a.pos - b.pos).map(filaDe);
      const r = state.ranking || {};
      const nuevo = { yo: yo ? yo.nombre : (r.yo || ''), total, tabla, filas, auto: true };
      if (JSON.stringify([nuevo.yo, nuevo.total, nuevo.tabla, nuevo.filas]) !== JSON.stringify([r.yo, r.total, r.tabla, r.filas]) || !r.auto) {
        state = { ...state, ranking: { ...nuevo, ts: Date.now() } };
        writeJson(STATE_FILE, state);
      }
      setRivales({ activo: true, ok: true, ts: Date.now(),
        mensaje: `Tabla automática · ${con.length} de ${total} con puesto${yo ? ` · ${yo.nombre} #${yo.pos}` : ' · tu jugador aún sin puesto'}` });
      await armarEnPartida();
    } catch (err) {
      setRivales({ activo: true, ok: false, mensaje: err.message || 'Error al leer la tabla', ts: Date.now() });
    }
  }
  const enCola = (fn) => (cola = cola.then(fn, fn));
  function loop() { clearTimeout(timer); timer = setTimeout(async () => { await enCola(ciclo); loop(); }, 150000 + Math.random() * 15000); }
  function pronto(ms) { clearTimeout(timer); timer = setTimeout(async () => { await enCola(ciclo); loop(); }, ms); }
  return {
    pronto,
    // Todas las cuentas de LoL de los participantes (para reconocerlos dentro de la partida)
    cuentas() { if (!lista) cargarLista(); return todos.filter((p) => p.riotId); },
    // Participantes en la partida actual. Con la tabla leída hace poco basta pedir su LP; si no, se lee todo de nuevo.
    enfocar(jugadores) {
      enfocados = jugadores;
      if (!jugadores.length) {
        if ((state.partida || {}).torneo) { state = { ...state, partida: { ...state.partida, torneo: null } }; broadcast(); }
        return;
      }
      if (!config.rivalesAuto) return;
      if (ultimo && Date.now() - ultimo.ts < 4 * 60000) enCola(() => armarEnPartida().catch(() => {}));
      else pronto(500);
    },
  };
})();

// ---------- Sonidos del chat (memes) ----------
// Los mp3 vienen con el overlay en public/memes (se instalan con la actualización). Si a memes.json se le agrega
// un sonido que no está, se baja solo a data/memes desde su link de myinstants.
// - Al morir: si alguien canjeó "Sonido de muerte", suena ese; si no, hay un sorteo (10 % por defecto).
// - "Sonido ya": suena al instante (el viewer intenta apuntarle al momento).
// - Teamfight perdida (3+ aliados muertos, incluido él): a veces Michael Bay, a veces su versión falsa con un pedo.
const MEMES_PUBLIC = path.join(PUBLIC_DIR, 'memes');
const MEMES_DATA = path.join(DATA_DIR, 'memes');
const COLA_MAX = 5;
const RECOMPENSAS = {
  azar: { title: 'Sonido de muerte (al azar)', cost: 1000, input: false,
    prompt: 'En la próxima muerte suena un meme al azar y tu nombre sale en pantalla.' },
  eleccion: { title: 'Sonido de muerte (a elección)', cost: 2500, input: true, prompt: 'Suena en la próxima muerte. Escribe uno: ' },
  ya: { title: 'Sonido ya', cost: 3500, input: true, cooldown: 45, prompt: 'Suena al instante: ¡apúntale al momento justo! Escribe uno: ' },
};

const memes = (() => {
  let cat = { sonidos: [], teamfight: [] };
  try { cat = JSON.parse(fs.readFileSync(path.join(ROOT, 'memes.json'), 'utf8')); } catch (e) { console.log('  No se pudo leer memes.json:', e.message); }
  const todos = () => [...(cat.sonidos || []), ...(cat.teamfight || [])];
  const porId = (id) => todos().find((s) => s.id === id);
  const fuentes = (s) => (Array.isArray(s.fuentes) ? s.fuentes : [s.fuente]).filter(Boolean);
  const nombreArchivo = (s, i) => `${s.id}${i ? '-' + (i + 1) : ''}.mp3`;
  let enPartida = false, teamfightUsado = false, muerteRevisada = -1, muertePagada = -1, ultimoN = 0, descargando = false;
  let faltan = [];

  // Archivos listos de un sonido (rutas web)
  function archivos(s) {
    const r = [];
    fuentes(s).forEach((_, i) => {
      const f = nombreArchivo(s, i);
      if (fs.existsSync(path.join(MEMES_PUBLIC, f)) || fs.existsSync(path.join(MEMES_DATA, f))) r.push('/memes/' + f);
    });
    return r;
  }

  async function urlMp3(fuente) {
    if (/\.mp3(\?|$)/i.test(fuente)) return fuente;
    const r = await fetch(fuente, { headers: { 'User-Agent': 'Mozilla/5.0 (SoloBoomOverlay)' }, signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error(`respondió ${r.status}`);
    const html = await r.text();
    const m = html.match(/property="og:audio" content="([^"]+\.mp3)"/i) || html.match(/data-url="(\/media\/sounds\/[^"]+\.mp3)"/i);
    if (!m) throw new Error('no se encontró el mp3');
    return new URL(m[1], fuente).href;
  }

  async function descargar() {
    if (descargando) return;
    descargando = true;
    const pendientes = [];
    for (const s of todos()) fuentes(s).forEach((f, i) => {
      const nombre = nombreArchivo(s, i);
      if (!fs.existsSync(path.join(MEMES_PUBLIC, nombre)) && !fs.existsSync(path.join(MEMES_DATA, nombre))) pendientes.push({ s, f, nombre });
    });
    const fallas = [];
    for (const p of pendientes) {
      try {
        if (!/^https:\/\//i.test(p.f)) throw new Error('link no válido');
        const url = await urlMp3(p.f);
        const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (SoloBoomOverlay)' }, signal: AbortSignal.timeout(30000) });
        if (!r.ok) throw new Error(`respondió ${r.status}`);
        const b = Buffer.from(await r.arrayBuffer());
        if (b.length < 500 || b.length > 5e6) throw new Error('el archivo no parece un mp3');
        fs.mkdirSync(MEMES_DATA, { recursive: true });
        fs.writeFileSync(path.join(MEMES_DATA, p.nombre), b);
        console.log(`  Sonido descargado: ${p.s.nombre}`);
      } catch (e) { fallas.push(p.s.nombre); console.log(`  No se pudo bajar el sonido ${p.s.nombre}: ${e.message}`); }
    }
    faltan = [...new Set(fallas)];
    descargando = false;
    publicar();
  }

  const inicioMuerte = (s) => { const x = config.memes.inicios[s.id]; return Number.isFinite(x) ? x : (Number.isFinite(s.inicioMuerte) ? s.inicioMuerte : 0); };
  const peso = (s) => { const p = config.memes.pesos[s.id]; return Number.isFinite(p) ? p : (Number.isFinite(s.peso) ? s.peso : 1); };
  // Sorteo entre los sonidos con peso > 0 que ya están descargados
  function elegir() {
    const lista = (cat.sonidos || []).filter((s) => peso(s) > 0 && archivos(s).length);
    let x = Math.random() * lista.reduce((t, s) => t + peso(s), 0);
    for (const s of lista) { x -= peso(s); if (x < 0) return s; }
    return lista[lista.length - 1] || null;
  }

  // Lo que escribe el viewer -> sonido (sin tildes, mayúsculas ni espacios; acepta alias y partes del nombre)
  const limpio = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
  function buscar(texto) {
    const t = limpio(texto);
    if (!t) return null;
    const lista = (cat.sonidos || []).filter((s) => archivos(s).length);
    const claves = (s) => [s.id, s.nombre, ...(s.alias || [])].map(limpio).filter(Boolean);
    return lista.find((s) => claves(s).includes(t))
      || lista.find((s) => claves(s).some((k) => k.length >= 3 && (t.includes(k) || (t.length >= 3 && k.includes(t)))))
      || null;
  }

  // Manda un efecto al overlay de sonidos. extra: { tipo, por, destino, visual }
  function lanzar(s, extra = {}) {
    const lista = archivos(s);
    if (!lista.length) return false;
    ultimoN = Math.max(Date.now(), ultimoN + 1);
    // Al morir (canje de muerte, sorteo o teamfight) algunos sonidos parten más adelante; "Sonido ya" y las pruebas, completos
    const alMorir = extra.tipo === 'muerte' || extra.tipo === 'auto' || extra.tipo === 'teamfight' || extra.comoMuerte;
    const ef = { n: ultimoN, id: s.id, nombre: s.nombre, archivo: lista[Math.floor(Math.random() * lista.length)], visual: s.visual || '',
      volumen: Number.isFinite(s.volumen) ? s.volumen : 1, maxSeg: s.maxSeg || 6, desde: alMorir ? inicioMuerte(s) : 0, inicio: inicioMuerte(s), ...extra };
    delete ef.comoMuerte;
    state = { ...state, memes: { ...state.memes, efectos: [...(state.memes.efectos || []), ef].slice(-6) } };
    broadcast();
    return true;
  }
  function lanzarId(id, extra) {
    const s = id ? porId(id) || buscar(id) : elegir();
    return s ? lanzar(s, extra) : false;
  }

  function setCola(cola) {
    commit({ ...state, memes: { ...state.memes, cola } }, { undoable: false });
    recompensas.pausas();
  }
  // Canje de "Sonido de muerte": queda en la cola hasta la próxima muerte. sonido '' = al azar (se sortea al morir)
  function encolar({ sonido = '', por, destino = false, canje = null }) {
    const cola = [...(state.memes.cola || []), { sonido, por: String(por || 'Chat').slice(0, 25), destino, canje, ts: Date.now() }];
    setCola(cola);
  }

  function alMorir(prueba = false) {
    const cola = state.memes.cola || [];
    if (cola.length) {
      muertePagada = (state.partida || {}).muertes || 0; // esta muerte ya tiene su sonido canjeado: manda ese
      const [c, ...resto] = cola;
      setCola(resto);
      const s = (c.sonido && porId(c.sonido)) || elegir();
      if (s) lanzar(s, { tipo: 'muerte', por: c.por, destino: !!c.destino });
      if (c.canje) recompensas.completar(c.canje, s ? 'FULFILLED' : 'CANCELED');
      return;
    }
    if (prueba || Math.random() * 100 < config.memes.probabilidad) {
      const s = elegir();
      if (s) lanzar(s, { tipo: 'auto' });
    }
  }

  // Teamfight perdida: se revisa una vez por muerte y sale como mucho una vez por partida
  function revisarTeamfight(m) {
    const muertes = (state.partida || {}).muertes || 0;
    if (!m || !m.muerto || teamfightUsado || muerteRevisada === muertes || !((m.aliadosMuertos || 0) >= 3)) return;
    if (muertePagada === muertes) return; // lo canjeado siempre tiene prioridad: no se tapa ni se gasta la teamfight
    muerteRevisada = muertes;
    if (Math.random() * 100 >= config.memes.teamfight) return;
    teamfightUsado = true;
    probarTeamfight(Math.random() * 100 < config.memes.falsa, 'teamfight');
  }
  function probarTeamfight(falsa, tipo = 'prueba') {
    const s = porId(falsa ? 'pedochico' : 'michaelbay');
    return s ? lanzar(s, { tipo, comoMuerte: true }) : false;
  }

  function partida(activa) {
    if (activa) { teamfightUsado = false; muerteRevisada = -1; muertePagada = -1; }
    enPartida = activa;
    recompensas.pausas();
  }

  // Devuelve los puntos de toda la cola (canjes de Twitch) y la vacía
  function vaciar() {
    const cola = state.memes.cola || [];
    setCola([]);
    cola.forEach((c) => c.canje && recompensas.completar(c.canje, 'CANCELED'));
  }

  // ---- Recompensas de puntos del canal (las crea el overlay en Twitch) ----
  const recompensas = (() => {
    let manejables = {};  // clave -> true si el overlay la puede pausar y completar
    let pausadas = {};    // último estado de pausa enviado a Twitch
    let estado = { ok: false, mensaje: '' };
    const lista = () => (cat.sonidos || []).filter((s) => archivos(s).length).map((s) => s.id).join(', ');
    const prompt = (clave) => {
      const d = RECOMPENSAS[clave];
      return (d.input ? d.prompt + lista() + '.' : d.prompt).slice(0, 200);
    };
    const set = (patch) => { estado = { ...estado, ...patch }; publicar(); };

    async function sincronizar() {
      if (!config.memes.canjes) { manejables = {}; return set({ ok: false, mensaje: 'Canjes apagados en el panel' }); }
      if (!twitch.canjesListo()) return set({ ok: false, mensaje: twitch.canjesMotivo() });
      const b = twitch.canal();
      try {
        const mias = (await twitch.helix(`/channel_points/custom_rewards?broadcaster_id=${b}&only_manageable_rewards=true`)).data || [];
        const ids = { ...(config.memesRecompensas || {}) };
        manejables = {}; pausadas = {};
        for (const [clave, d] of Object.entries(RECOMPENSAS)) {
          let r = mias.find((x) => x.id === ids[clave]) || mias.find((x) => x.title === d.title);
          if (!r) {
            const cuerpo = { title: d.title, cost: d.cost, prompt: prompt(clave), is_user_input_required: d.input, is_enabled: true,
              should_redemptions_skip_request_queue: false, ...(d.cooldown ? { is_global_cooldown_enabled: true, global_cooldown_seconds: d.cooldown } : {}) };
            try { r = ((await twitch.helix(`/channel_points/custom_rewards?broadcaster_id=${b}`, { method: 'POST', body: JSON.stringify(cuerpo) })).data || [])[0]; }
            catch (e) {
              if (!/duplicate/i.test(e.message)) throw e;
              // ya existe una creada a mano con ese nombre: se usa, pero sin pausarla ni devolver puntos
              const todas = (await twitch.helix(`/channel_points/custom_rewards?broadcaster_id=${b}`)).data || [];
              const manual = todas.find((x) => x.title === d.title);
              if (manual) { ids[clave] = manual.id; continue; }
              throw e;
            }
          } else if (r.prompt !== prompt(clave) && d.input) {
            // la lista de sonidos cambió: se actualiza el texto (el precio y lo demás se respetan si se cambiaron en Twitch)
            await twitch.helix(`/channel_points/custom_rewards?broadcaster_id=${b}&id=${r.id}`, { method: 'PATCH', body: JSON.stringify({ prompt: prompt(clave) }) }).catch(() => {});
          }
          if (r) { ids[clave] = r.id; manejables[clave] = true; pausadas[clave] = !!r.is_paused; }
        }
        config.memesRecompensas = ids;
        writeJson(CONFIG_FILE, config);
        const aMano = Object.keys(RECOMPENSAS).filter((k) => !manejables[k]);
        set({ ok: true, mensaje: aMano.length ? `Recompensas listas (${aMano.length} creadas a mano: no se pausan ni devuelven puntos solas)` : 'Recompensas listas en Twitch' });
        pausas();
      } catch (e) {
        set({ ok: false, mensaje: /affiliate|partner|channel points/i.test(e.message) || e.status === 403 ? 'El canal no tiene puntos de canal (hace falta ser afiliado o partner)' : 'Twitch no aceptó las recompensas: ' + e.message });
      }
    }

    // "Sonido ya" solo dentro de una partida; los de muerte se pausan con la cola llena
    function pausas() {
      if (!twitch.canjesListo() || !config.memes.canjes) return;
      const quiero = { azar: (state.memes.cola || []).length >= COLA_MAX, eleccion: (state.memes.cola || []).length >= COLA_MAX, ya: !enPartida };
      for (const [clave, p] of Object.entries(quiero)) {
        const id = (config.memesRecompensas || {})[clave];
        if (!manejables[clave] || !id || pausadas[clave] === p) continue;
        pausadas[clave] = p;
        twitch.helix(`/channel_points/custom_rewards?broadcaster_id=${twitch.canal()}&id=${id}`, { method: 'PATCH', body: JSON.stringify({ is_paused: p }) })
          .catch(() => { pausadas[clave] = undefined; });
      }
    }

    function completar(canje, status) {
      if (!canje || !canje.id || !canje.reward || !Object.values(config.memesRecompensas || {}).includes(canje.reward)) return;
      const clave = Object.keys(config.memesRecompensas).find((k) => config.memesRecompensas[k] === canje.reward);
      if (!manejables[clave] || !twitch.canjesListo()) return;
      twitch.helix(`/channel_points/custom_rewards/redemptions?broadcaster_id=${twitch.canal()}&reward_id=${canje.reward}&id=${canje.id}`,
        { method: 'PATCH', body: JSON.stringify({ status }) }).catch((e) => console.log('  No se pudo marcar el canje en Twitch:', e.message));
    }

    // Llega un canje desde Twitch (EventSub)
    function canje(e) {
      if (!config.memes.canjes) return;
      const ids = config.memesRecompensas || {};
      const rid = e.reward?.id;
      const clave = Object.keys(RECOMPENSAS).find((k) => ids[k] === rid) || Object.keys(RECOMPENSAS).find((k) => RECOMPENSAS[k].title === e.reward?.title);
      if (!clave) return;
      const por = e.user_name || e.user_login || 'Chat';
      const c = { id: e.id, reward: rid };
      if (clave === 'azar') return encolar({ por, canje: c });
      const s = buscar(e.user_input);
      if (clave === 'eleccion') return encolar({ sonido: s ? s.id : '', por, destino: !s, canje: c });
      const ok = lanzarId(s ? s.id : '', { tipo: 'ya', por, destino: !s });
      completar(c, ok ? 'FULFILLED' : 'CANCELED');
    }

    return { sincronizar, pausas, completar, canje, estado: () => estado };
  })();

  // Datos para el panel (lista de sonidos, pesos y estado)
  function publicar() {
    const lista = (cat.sonidos || []).map((s) => ({ id: s.id, nombre: s.nombre, icono: s.icono || '🔊', peso: peso(s), visual: s.visual || '', listo: archivos(s).length > 0,
      ...(Number.isFinite(s.inicioMuerte) ? { inicioMuerte: inicioMuerte(s) } : {}) }));
    const total = lista.filter((s) => s.listo).reduce((t, s) => t + s.peso, 0);
    state = { ...state, memesInfo: { lista, total, faltan, descargando, config: { ...config.memes }, recompensas: recompensas.estado(), colaMax: COLA_MAX,
      teamfight: (cat.teamfight || []).map((s) => ({ id: s.id, nombre: s.nombre, listo: archivos(s).length > 0 })) } };
    broadcast();
  }

  return { descargar, publicar, alMorir, revisarTeamfight, probarTeamfight, partida, encolar, lanzarId, vaciar, recompensas,
    canje: (e) => recompensas.canje(e), existe: (id) => !!porId(id) };
})();

// ---------- Twitch: seguidores y subs automáticos ----------
// Autorización con código (twitch.tv/activate) para una app "Pública": no hay contraseña de app que guardar.
// Los avisos llegan en tiempo real por EventSub (WebSocket) y los seguidores se recuentan cada 10 minutos
// con la lista oficial, así el número queda exacto aunque el PC haya estado apagado.
const TWITCH_FILE = path.join(DATA_DIR, 'twitch.json');
const TWITCH_SCOPES = 'moderator:read:followers channel:read:subscriptions';
// Permiso extra para los sonidos del chat (crear las recompensas, pausarlas y devolver puntos). Es opcional:
// con una autorización antigua sin este permiso, seguidores y subs siguen funcionando igual.
const TWITCH_SCOPE_CANJES = 'channel:manage:redemptions';
const TWITCH_SCOPES_PEDIR = TWITCH_SCOPES + ' ' + TWITCH_SCOPE_CANJES;
// App de Twitch que viene con el overlay (tipo "Pública": el Client ID no es secreto). Con ella basta apretar
// "Conectar con Twitch" y autorizar; no hay que crear una app propia. Si en el panel se pegó otro Client ID, manda ese.
const TWITCH_CLIENT_ID_INCLUIDO = '';
function clientId() { return config.twitchClientId || TWITCH_CLIENT_ID_INCLUIDO; }
function setTwitch(patch) {
  state = { ...state, twitch: { ...(state.twitch || {}), ...patch } };
  broadcast();
}

const twitch = (() => {
  const ID = process.env.TWITCH_ID_BASE || 'https://id.twitch.tv/oauth2';      // variables solo para pruebas
  const HELIX = process.env.TWITCH_HELIX_BASE || 'https://api.twitch.tv/helix';
  const WS_URL = process.env.TWITCH_WS_URL || 'wss://eventsub.wss.twitch.tv/ws';
  let tok = {};
  try { tok = JSON.parse(fs.readFileSync(TWITCH_FILE, 'utf8')) || {}; } catch {}
  let tieneCanjes = false, conectado = false;
  let ws = null, keepTimer = null, syncTimer = null, validarTimer = null, reintentoTimer = null, flujo = null, generacion = 0;
  const procesados = [];          // ids de mensajes ya contados (Twitch puede repetir un aviso)
  const seguidoresVistos = new Set();
  const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
  const guardar = () => writeJson(TWITCH_FILE, tok);
  const listo = () => config.twitchActivo && clientId() && tok.accessToken;

  async function form(url, datos) {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(datos), signal: AbortSignal.timeout(15000) });
    return { ok: r.ok, status: r.status, j: await r.json().catch(() => ({})) };
  }

  async function refrescar() {
    if (!tok.refreshToken) throw new Error('Falta autorizar Twitch');
    const { ok, status, j } = await form(ID + '/token', { client_id: clientId(), grant_type: 'refresh_token', refresh_token: tok.refreshToken });
    if (!ok) {
      if (status === 400 || status === 401) { tok = {}; guardar(); throw new Error('La autorización de Twitch venció: aprieta "Conectar con Twitch" otra vez'); }
      throw new Error(`Twitch respondió ${status} al renovar la autorización`);
    }
    tok = { ...tok, accessToken: j.access_token, refreshToken: j.refresh_token || tok.refreshToken };
    guardar();
  }

  async function helix(ruta, opciones = {}, reintento = true) {
    const r = await fetch(HELIX + ruta, { ...opciones, headers: { 'Client-Id': clientId(), Authorization: 'Bearer ' + tok.accessToken, 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(15000) });
    if (r.status === 401 && reintento) { await refrescar(); return helix(ruta, opciones, false); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(j.message || `Twitch respondió ${r.status}`); e.status = r.status; throw e; }
    return j;
  }

  async function validar(reintento = true) {
    const r = await fetch(ID + '/validate', { headers: { Authorization: 'OAuth ' + tok.accessToken }, signal: AbortSignal.timeout(15000) });
    if (r.status === 401 && reintento) { await refrescar(); return validar(false); }
    if (!r.ok) throw new Error(r.status === 401 ? 'La autorización de Twitch venció: aprieta "Conectar con Twitch" otra vez' : `Twitch respondió ${r.status}`);
    const j = await r.json();
    const faltan = TWITCH_SCOPES.split(' ').filter((x) => !(j.scopes || []).includes(x));
    if (faltan.length) throw new Error('Falta un permiso de Twitch: aprieta "Conectar con Twitch" otra vez');
    tieneCanjes = (j.scopes || []).includes(TWITCH_SCOPE_CANJES);
    if (!!(state.twitch || {}).canjes !== tieneCanjes) setTwitch({ canjes: tieneCanjes });
    if (tok.userId !== j.user_id || tok.login !== j.login) { tok = { ...tok, userId: j.user_id, login: j.login }; guardar(); }
  }

  // ---- Autorización con código ----
  function autorizar() {
    detener();
    const id = {}; flujo = id;
    setTwitch({ activo: true, ok: false, codigo: null, url: null, mensaje: 'Pidiendo un código a Twitch…' });
    (async () => {
      const { ok, j } = await form(ID + '/device', { client_id: clientId(), scopes: TWITCH_SCOPES_PEDIR });
      if (!ok) throw new Error(/client/i.test(j.message || '') ? 'Twitch no reconoce ese Client ID (revisa que la app sea de tipo "Pública")' : (j.message || 'Twitch no entregó un código'));
      const fin = Date.now() + (j.expires_in || 1800) * 1000;
      let intervalo = (j.interval || 5) * 1000;
      setTwitch({ codigo: j.user_code, url: j.verification_uri, vence: fin, mensaje: 'Esperando que autorices en Twitch…' });
      while (flujo === id && Date.now() < fin) {
        await dormir(intervalo);
        if (flujo !== id) return;
        const r = await form(ID + '/token', { client_id: clientId(), scopes: TWITCH_SCOPES_PEDIR, device_code: j.device_code, grant_type: 'urn:ietf:params:oauth:grant-type:device_code' }).catch(() => null);
        if (!r) continue;
        if (r.ok) {
          flujo = null;
          tok = { accessToken: r.j.access_token, refreshToken: r.j.refresh_token };
          guardar();
          setTwitch({ codigo: null, url: null, vence: null });
          return iniciar();
        }
        const m = r.j.message || '';
        if (m === 'authorization_pending') continue;
        if (m === 'slow_down') { intervalo += 5000; continue; }
        throw new Error(m === 'authorization_declined' ? 'Se rechazó la autorización en Twitch' : 'El código venció: aprieta "Conectar con Twitch" otra vez');
      }
      if (flujo === id) throw new Error('El código venció: aprieta "Conectar con Twitch" otra vez');
    })().catch((e) => { if (flujo !== id) return; flujo = null; setTwitch({ ok: false, codigo: null, url: null, vence: null, mensaje: e.message }); });
  }

  // ---- Conexión ----
  async function iniciar() {
    detener();
    if (!config.twitchActivo) return setTwitch({ activo: false, ok: false, codigo: null, url: null, mensaje: 'Desactivado (seguidores y subs a mano)' });
    if (!clientId()) return setTwitch({ activo: true, ok: false, mensaje: 'Falta el Client ID de la app de Twitch' });
    if (!tok.accessToken) return setTwitch({ activo: true, ok: false, mensaje: 'Falta autorizar: aprieta "Conectar con Twitch"' });
    const gen = generacion;
    try {
      await validar();
      if (gen !== generacion) return;
      setTwitch({ activo: true, ok: false, canal: tok.login, mensaje: `Conectando con el canal ${tok.login}…` });
      conectar(WS_URL, false);
      sincronizar();
      syncTimer = setInterval(sincronizar, 10 * 60000);
      validarTimer = setInterval(() => validar().catch((e) => { setTwitch({ ok: false, mensaje: e.message }); if (!tok.accessToken) detener(); }), 60 * 60000);
    } catch (e) {
      if (gen !== generacion) return;
      setTwitch({ ok: false, mensaje: e.message });
      if (tok.accessToken) reintentoTimer = setTimeout(iniciar, 60000); // sin internet: reintenta en 1 minuto
    }
  }

  function detener() {
    generacion++;
    conectado = false;
    flujo = null;
    for (const t of [syncTimer, validarTimer]) clearInterval(t);
    for (const t of [keepTimer, reintentoTimer]) clearTimeout(t);
    const viejo = ws; ws = null;
    if (viejo) try { viejo.close(); } catch {}
  }

  function vigilar(sock, segundos) { // si Twitch se queda callado más de lo acordado, se reconecta
    clearTimeout(keepTimer);
    keepTimer = setTimeout(() => { if (sock === ws) { setTwitch({ ok: false, mensaje: 'Twitch dejó de responder; reconectando…' }); reconectar(); } }, (segundos + 10) * 1000);
  }

  function reconectar() {
    const gen = generacion;
    const viejo = ws; ws = null;
    if (viejo) try { viejo.close(); } catch {}
    clearTimeout(reintentoTimer);
    reintentoTimer = setTimeout(() => { if (gen === generacion && listo()) conectar(WS_URL, false); }, 5000);
  }

  // migracion: Twitch pide pasar a otra dirección y las suscripciones se conservan
  function conectar(url, migracion) {
    const gen = generacion;
    let sock;
    try { sock = new WebSocket(url); } catch (e) { setTwitch({ ok: false, mensaje: 'No se pudo abrir la conexión con Twitch' }); return reconectar(); }
    if (!migracion) ws = sock;
    let keepalive = 30;
    sock.onmessage = (ev) => {
      if (gen !== generacion) return sock.close();
      let m; try { m = JSON.parse(ev.data); } catch { return; }
      const tipo = m.metadata?.message_type;
      if (tipo === 'session_welcome') {
        keepalive = m.payload.session.keepalive_timeout_seconds || 30;
        if (migracion) { const viejo = ws; ws = sock; if (viejo && viejo !== sock) try { viejo.close(); } catch {} }
        vigilar(sock, keepalive);
        if (!migracion) suscribir(m.payload.session.id, gen);
        return;
      }
      if (sock !== ws) return;
      vigilar(sock, keepalive);
      if (tipo === 'session_reconnect') return conectar(m.payload.session.reconnect_url, true);
      if (tipo === 'revocation') { setTwitch({ ok: false, mensaje: 'Twitch quitó el permiso: aprieta "Conectar con Twitch" otra vez' }); return; }
      if (tipo === 'notification') {
        const id = m.metadata.message_id;
        if (procesados.includes(id)) return;
        procesados.push(id); if (procesados.length > 300) procesados.shift();
        try { avisar(m.payload.subscription.type, m.payload.event || {}); } catch (e) { console.log('Aviso de Twitch no procesado:', e.message); }
      }
    };
    sock.onclose = () => {
      if (sock !== ws || gen !== generacion) return;
      setTwitch({ ok: false, mensaje: 'Se cortó la conexión con Twitch; reconectando…' });
      reconectar();
    };
    sock.onerror = () => {}; // el cierre llega después y se reconecta ahí
  }

  async function suscribir(sesion, gen) {
    const b = tok.userId;
    const tipos = [
      ['channel.follow', '2', { broadcaster_user_id: b, moderator_user_id: b }],
      ['channel.subscribe', '1', { broadcaster_user_id: b }],
      ['channel.subscription.gift', '1', { broadcaster_user_id: b }],
      ['channel.subscription.message', '1', { broadcaster_user_id: b }],
      ...(tieneCanjes ? [['channel.channel_points_custom_reward_redemption.add', '1', { broadcaster_user_id: b }]] : []),
    ];
    const fallas = [];
    await Promise.all(tipos.map(([type, version, condition]) =>
      helix('/eventsub/subscriptions', { method: 'POST', body: JSON.stringify({ type, version, condition, transport: { method: 'websocket', session_id: sesion } }) })
        .catch((e) => { if (e.status !== 409) fallas.push([type, e]); })));
    if (gen !== generacion) return;
    const sinSeguidores = fallas.some(([t]) => t === 'channel.follow');
    const sinSubs = fallas.some(([t]) => t.startsWith('channel.sub'));
    if (sinSeguidores && sinSubs) { setTwitch({ ok: false, mensaje: 'Twitch no aceptó los avisos: ' + fallas[0][1].message }); return reconectar(); }
    const partes = [sinSeguidores ? 'seguidores a mano' : 'seguidores automáticos', sinSubs ? `subs a mano (${/subscri|affiliate|partner/i.test(fallas.find(([t]) => t.startsWith('channel.sub'))[1].message) ? 'el canal no tiene subs' : 'Twitch no aceptó el aviso'})` : 'subs automáticas'];
    setTwitch({ ok: true, canal: tok.login, mensaje: `Conectado a ${tok.login} · ${partes.join(' · ')}`, ts: Date.now() });
    conectado = !fallas.some(([t]) => t.startsWith('channel.channel_points'));
    memes.recompensas.sincronizar();
  }

  function avisar(tipo, e) {
    if (tipo === 'channel.channel_points_custom_reward_redemption.add') return memes.canje(e);
    const nombre = e.user_name || e.user_login || '';
    if (tipo === 'channel.follow') {
      if (e.user_id && seguidoresVistos.has(e.user_id)) return; // dejar de seguir y volver a seguir no cuenta dos veces
      if (e.user_id) seguidoresVistos.add(e.user_id);
      if (Date.parse(e.followed_at) < Date.parse(config.twitchDesde)) return;
      return sumarSocial({ tipo: 'seguidor', nombre });
    }
    if (tipo === 'channel.subscribe') {
      // las subs regaladas también llegan aquí, una por una: se cuentan sin aviso (el aviso es el del regalo)
      return sumarSocial({ tipo: 'sub', nombre, alerta: !e.is_gift });
    }
    if (tipo === 'channel.subscription.gift') {
      const n = Number(e.total) || 1;
      return sumarSocial({ tipo: 'sub', nombre: e.is_anonymous ? 'Anónimo' : nombre, contar: false, titulo: n > 1 ? 'Subs regaladas' : 'Sub regalada', detalle: `Regaló ${n} ${n === 1 ? 'sub' : 'subs'}` });
    }
    if (tipo === 'channel.subscription.message') {
      const meses = Number(e.cumulative_months) || 0;
      return sumarSocial({ tipo: 'sub', nombre, contar: !!config.twitchResubs, titulo: 'Resub', detalle: meses ? `${meses} meses suscrito` : '' });
    }
  }

  // Recuenta los seguidores desde el inicio del torneo con la lista oficial (más nuevos primero).
  async function sincronizar() {
    const gen = generacion;
    try {
      const desde = Date.parse(config.twitchDesde);
      let n = 0, cursor = '';
      const nombres = [];
      for (let pagina = 0; pagina < 100; pagina++) {
        const j = await helix(`/channels/followers?broadcaster_id=${encodeURIComponent(tok.userId)}&first=100${cursor ? '&after=' + encodeURIComponent(cursor) : ''}`);
        const datos = j.data || [];
        const nuevos = datos.filter((f) => Date.parse(f.followed_at) >= desde);
        n += nuevos.length;
        nuevos.forEach((f) => { seguidoresVistos.add(f.user_id); if (nombres.length < 5) nombres.push(String(f.user_name || f.user_login).slice(0, 25)); });
        if (nuevos.length < datos.length || !j.pagination?.cursor) break;
        cursor = j.pagination.cursor;
        await dormir(300);
      }
      if (gen !== generacion) return;
      const g = state.seguidores || {};
      if (g.nuevos !== n || JSON.stringify(g.ultimos || []) !== JSON.stringify(nombres)) commit({ ...state, seguidores: { ...g, nuevos: n, ultimos: nombres } }, { undoable: false });
      setTwitch({ seguidoresTs: Date.now(), errorSeguidores: null });
    } catch (e) {
      if (gen === generacion) setTwitch({ errorSeguidores: e.message });
    }
  }

  return {
    autorizar,
    reiniciar: () => iniciar(),
    olvidar: () => { detener(); tok = {}; guardar(); seguidoresVistos.clear(); },
    info: () => ({ conectado: !!tok.accessToken, canal: tok.login || '', canjes: tieneCanjes }),
    helix: (ruta, opciones) => helix(ruta, opciones),
    canal: () => tok.userId,
    canjesListo: () => !!(listo() && tieneCanjes && conectado && tok.userId),
    canjesMotivo: () => !listo() ? 'Twitch no está conectado (los canjes de Kick se ponen a mano)'
      : !tieneCanjes ? 'Falta un permiso: aprieta "Volver a autorizar" en Twitch para activar los canjes'
      : 'Conectando con Twitch…',
  };
})();

// ---------- Tiempo real (Server-Sent Events) ----------
const clients = new Set();
function estadoParaCliente() {
  const oficial = config.aureaActivo && state.oficial?.activo && state.oficial.slug === config.aureaSlug ? state.oficial : null;
  const sesion = oficial?.session;
  const sesionAurea = sesion && [sesion.wins, sesion.losses].every((n) => Number.isInteger(n) && n >= 0) && Number.isFinite(sesion.lp)
    ? { wins: sesion.wins, losses: sesion.losses, lp: sesion.lp }
    : null;
  // Aurea manda en rango, división, LP y V/D de hoy, racha y avance: son los datos oficiales y se recuperan solos
  // si algo se cierra o se reinicia. Los datos del juego (kills, K/D/A, muerte y revive) siguen siendo locales.
  // Los contadores locales de Riot solo se muestran si Aurea no tiene datos.
  const rango = oficial ? rangoAurea(oficial.rankName, oficial.lp) : null;
  const rangoVisible = rango?.tier ? { tier: rango.tier, division: rango.division, lp: rango.lp, sinRango: false } : null;
  // Hoy según Aurea: lo jugado desde el inicio del día del stream (se reinicia solo a las 6:00)
  const d = state.aureaDia, u = state.aureaUltimo;
  const hoyAurea = oficial && d && u && d.fecha === diaStream()
    ? { wins: Math.max(0, u.wins - d.wins), losses: Math.max(0, u.losses - d.losses), lp: u.valor - d.valor }
    : null;
  // Racha del día según las últimas partidas de Aurea (la más reciente primero): solo cuenta las partidas de hoy
  const todas = (oficial?.lastPlays || []).filter((p) => typeof p.win === 'boolean');
  const jugadas = hoyAurea ? todas.slice(0, hoyAurea.wins + hoyAurea.losses) : []; // sin el inicio del día todavía, no se cuentan partidas de ayer
  let rachaAurea = 0;
  for (const p of jugadas) {
    if (!rachaAurea) rachaAurea = p.win ? 1 : -1;
    else if (p.win === rachaAurea > 0) rachaAurea += rachaAurea > 0 ? 1 : -1;
    else break;
  }
  // Dato provisional de Riot (la partida que Aurea todavía no registra): se muestra hasta que Aurea lo corrobore.
  const prov = oficial && state.provisional && Date.now() - state.provisional.ts < 10 * 60000 ? state.provisional : null;
  if (prov) {
    let racha = jugadas.length ? rachaAurea : 0;
    racha = prov.gano ? (racha > 0 ? racha + 1 : 1) : (racha < 0 ? racha - 1 : -1);
    return { ...state, sesionAurea, hoyAurea, provisionalVisible: true,
      rangoVisible: { tier: prov.tier, division: prov.division, lp: prov.lp, sinRango: false },
      hoyVisible: hoyAurea ? { wins: hoyAurea.wins + prov.wins, losses: hoyAurea.losses + prov.losses, lp: hoyAurea.lp + prov.lpDelta } : null,
      rachaVisible: racha };
  }
  return { ...state, sesionAurea, hoyAurea, rangoVisible,
    hoyVisible: hoyAurea,
    rachaVisible: hoyAurea || jugadas.length ? rachaAurea : null }; // con datos de hoy: 0 = sin partidas hoy
}

// ¿Aurea está entregando datos de este jugador? (entonces manda en todo menos lo de la partida en vivo)
function aureaManda() {
  return !!(config.aureaActivo && state.oficial && state.oficial.activo && state.oficial.ok && state.oficial.slug === config.aureaSlug);
}

// Día del stream: cambia a las 6:00 (hora de este PC), así un stream que pasa la medianoche sigue siendo el mismo día
function diaStream(ts = Date.now()) {
  const d = new Date(ts - 6 * 3600000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// Guarda el punto de partida del día según Aurea. Lo jugado desde la última lectura de un día anterior cuenta
// para hoy (aunque el PC haya estado apagado). La primera vez usa la sesión de Aurea para no partir de 0.
function diaDesdeAurea(s, o) {
  const r = rangoAurea(o.rankName, o.lp);
  if (!Number.isInteger(o.wins) || !Number.isInteger(o.losses) || !Number.isFinite(r.valor)) return;
  const hoy = diaStream(), actual = { wins: o.wins, losses: o.losses, valor: r.valor };
  if (!s.aureaDia || s.aureaDia.fecha !== hoy) {
    let base = s.aureaUltimo && Number.isFinite(s.aureaUltimo.valor) ? { wins: s.aureaUltimo.wins, losses: s.aureaUltimo.losses, valor: s.aureaUltimo.valor } : null;
    if (!base) {
      const ses = o.session || {};
      base = [ses.wins, ses.losses].every((n) => Number.isInteger(n) && n >= 0) && Number.isFinite(ses.lp)
        ? { wins: o.wins - ses.wins, losses: o.losses - ses.losses, valor: r.valor - ses.lp }
        : actual;
    }
    s.aureaDia = { fecha: hoy, ...base };
  }
  s.aureaUltimo = actual;
}

// Los contadores locales del día (LP, V/D y racha de Riot) también se reinician solos al empezar el día
// Solo "Hoy" vuelve a 0: las subs, los seguidores y el gráfico de Avance son del torneo completo y se van sumando.
function revisarDia() {
  const hoy = diaStream();
  if (state.diaLocal === hoy) return;
  const s = { ...state, diaLocal: hoy };
  if (state.diaLocal) { s.lpHoy = 0; s.victoriasHoy = 0; s.derrotasHoy = 0; s.racha = 0; s.ultimoCambio = null; }
  commit(s, { undoable: false });
}

function broadcast() {
  const msg = `data: ${JSON.stringify(estadoParaCliente())}\n\n`;
  for (const res of clients) res.write(msg);
}
setInterval(() => { for (const res of clients) res.write(': ping\n\n'); }, 20000);

// ---------- HTTP ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav' };
const ROUTES = { '/': '/panel.html', '/panel': '/panel.html', '/lp': '/lp.html', '/vista-previa': '/vista-previa.html', '/torneo': '/torneo.html', '/memes': '/memes.html' };
const versionWeb = (() => {
  const hash = require('node:crypto').createHash('sha256');
  for (const file of ['version.txt', 'server.js', 'memes.json', 'public/recargar.js', ...new Set(Object.values(ROUTES).map((p) => 'public' + p))]) {
    try { hash.update(fs.readFileSync(path.join(ROOT, file))); } catch {}
  }
  return hash.digest('hex');
})();

function sendJson(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

// Cabeceras de seguridad para las páginas: solo pueden cargar cosas de este mismo servidor (más las fuentes de Google)
const SEGURIDAD = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': [
    "default-src 'self'", "script-src 'self' 'unsafe-inline'", "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src https://fonts.gstatic.com", "img-src 'self' data:", "media-src 'self'", "connect-src 'self'",
    "frame-src 'self'", "frame-ancestors 'self'", "object-src 'none'", "base-uri 'none'", "form-action 'none'",
  ].join('; '),
};

const server = http.createServer((req, res) => {
  // Solo se atiende a "localhost": bloquea sitios web que intenten apuntar a este PC (DNS rebinding)
  if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(String(req.headers.host || ''))) { res.writeHead(403); return res.end('Host no permitido'); }
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;

  if (p === '/eventos') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    res.write(`data: ${JSON.stringify(estadoParaCliente())}\n\n`);
    clients.add(res);
    req.on('close', () => clients.delete(res));
    return;
  }
  if (p === '/api/estado' && req.method === 'GET') return sendJson(res, 200, estadoParaCliente());
  if (p === '/api/version' && req.method === 'GET') return sendJson(res, 200, { version: versionWeb });
  if (p === '/api/config' && req.method === 'GET') {
    // La clave nunca se manda completa al navegador
    return sendJson(res, 200, { riotId: config.riotId, servidor: config.servidor, auto: config.auto, tieneClave: !!config.apiKey, servidores: Object.keys(SERVIDORES), aureaSlug: config.aureaSlug, aureaActivo: config.aureaActivo, rivalesAuto: config.rivalesAuto,
      twitchClientId: config.twitchClientId, twitchIncluido: !!TWITCH_CLIENT_ID_INCLUIDO, twitchActivo: config.twitchActivo, twitchResubs: config.twitchResubs, twitch: twitch.info() });
  }
  if (p === '/api/accion' && req.method === 'POST') {
    // Solo se aceptan cambios desde este mismo PC (evita que otra página web los mande)
    const origin = req.headers.origin;
    if (origin && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return sendJson(res, 403, { error: 'Origen no permitido' });
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 10000) req.destroy(); });
    req.on('end', () => {
      let a; try { a = JSON.parse(body); } catch { return sendJson(res, 400, { error: 'JSON inválido' }); }
      const r = applyAction(a || {});
      sendJson(res, r.error ? 400 : 200, { ...r, estado: estadoParaCliente() });
    });
    return;
  }

  // Sonidos bajados después (no venían con el overlay): data/memes
  const extra = p.match(/^\/memes\/([a-z0-9-]+\.mp3)$/);
  if (extra && !fs.existsSync(path.join(MEMES_PUBLIC, extra[1])) && fs.existsSync(path.join(MEMES_DATA, extra[1]))) {
    res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Cache-Control': 'no-store', ...SEGURIDAD });
    return fs.createReadStream(path.join(MEMES_DATA, extra[1])).pipe(res);
  }

  // Archivos estáticos
  const rel = ROUTES[p] || p;
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('No encontrado'); }
    const extension = path.extname(file);
    if (extension === '.html') {
      data = data.toString('utf8').replace('</body>', `<script src="/recargar.js" data-version="${versionWeb}" defer></script>\n</body>`);
    }
    res.writeHead(200, { 'Content-Type': MIME[extension] || 'application/octet-stream', 'Cache-Control': 'no-store', ...SEGURIDAD });
    res.end(data);
  });
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') console.log(`\n  El puerto ${PORT} ya está en uso: ¿hay otra ventana del overlay abierta?\n`);
  else console.log(err);
  process.exitCode = 1;
});

server.listen(PORT, '127.0.0.1', () => {
  console.log('');
  console.log('  ================ OVERLAY SOLOBOOM ================');
  console.log(`  Overlay LP (OBS):  http://localhost:${PORT}/lp`);
  console.log(`  Panel de control:  http://localhost:${PORT}/panel`);
  console.log(`  Modo:              ${config.auto ? 'automático (Riot API)' : 'manual'}`);
  console.log('  ==================================================');
  console.log('  Deja esta ventana abierta mientras transmites.');
  console.log('');
  if (config.auto) riot.pollSoon(1000);
  live.iniciar();
  revisarDia();
  setInterval(revisarDia, 60000);
  if (process.platform === 'win32') {
    detectarClienteLoL();
    setInterval(detectarClienteLoL, 10000);
  }
  if (config.rivalesAuto) { setRivales({ activo: true, ok: false, mensaje: 'Leyendo la tabla del torneo…' }); rivales.pronto(8000); }
  if (config.twitchActivo) twitch.reiniciar();
  memes.publicar();
  memes.descargar();
  if (!config.twitchActivo) memes.recompensas.sincronizar();
  if (config.aureaActivo && config.aureaSlug) { setOficial({ activo: true, ok: false, mensaje: 'Conectando con el torneo…' }); aurea.pollSoon(1500); }
});
