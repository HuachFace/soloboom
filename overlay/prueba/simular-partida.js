// Simula una partida de LoL para probar las alertas de kills sin jugar.
// Imita la API oficial del juego (https://127.0.0.1:2999). Cierra el LoL antes de usarlo.
'use strict';
const https = require('https');
const fs = require('fs');
const path = require('path');

const YO = 'Jugador';
const eventos = [{ EventID: 0, EventName: 'GameStart', EventTime: 0 }];
let muertoHasta = 0; // para simular el tiempo de respawn
const add = (e) => eventos.push({ EventID: eventos.length, EventTime: eventos.length, ...e });
const kill = (victima) => add({ EventName: 'ChampionKill', KillerName: YO, VictimName: victima, Assisters: [] });

const guion = [
  ['Kill', () => kill('Rival1')],
  ['Primera sangre', () => add({ EventName: 'FirstBlood', Recipient: YO })],
  ['Asistencia', () => add({ EventName: 'ChampionKill', KillerName: 'Aliado', VictimName: 'Rival2', Assisters: [YO] })],
  ['Muerte (12 s de respawn)', () => { add({ EventName: 'ChampionKill', KillerName: 'Rival3', VictimName: YO, Assisters: [] }); muertoHasta = Date.now() + 12000; }],
  ['Doble kill', () => { kill('Rival1'); kill('Rival2'); add({ EventName: 'Multikill', KillerName: YO, KillStreak: 2 }); }],
  ['Triple kill', () => { kill('Rival3'); add({ EventName: 'Multikill', KillerName: YO, KillStreak: 3 }); }],
  ['Cuádruple kill', () => { kill('Rival4'); add({ EventName: 'Multikill', KillerName: YO, KillStreak: 4 }); }],
  ['¡PENTAKILL!', () => { kill('Rival5'); add({ EventName: 'Multikill', KillerName: YO, KillStreak: 5 }); }],
];

https.createServer({
  key: fs.readFileSync(path.join(__dirname, 'clave-prueba.pem')),
  cert: fs.readFileSync(path.join(__dirname, 'cert-prueba.pem')),
}, (req, res) => {
  const u = new URL(req.url, 'https://x');
  res.setHeader('Content-Type', 'application/json');
  if (u.pathname === '/liveclientdata/activeplayername') return res.end(JSON.stringify(YO + '#PRUEBA'));
  if (u.pathname === '/liveclientdata/playerlist') {
    const falta = Math.max(0, (muertoHasta - Date.now()) / 1000);
    return res.end(JSON.stringify([{ riotId: YO + '#PRUEBA', riotIdGameName: YO, isDead: falta > 0, respawnTimer: falta }]));
  }
  if (u.pathname === '/liveclientdata/eventdata') {
    const desde = Number(u.searchParams.get('eventID') || 0);
    return res.end(JSON.stringify({ Events: eventos.filter((e) => e.EventID >= desde) }));
  }
  res.statusCode = 404; res.end('{}');
}).on('error', (e) => {
  console.log(e.code === 'EADDRINUSE' ? '\n  El puerto 2999 está ocupado: cierra el LoL antes de simular.\n' : e);
  process.exit(1);
}).listen(Number(process.env.SIM_PORT) || 2999, '127.0.0.1', () => {
  console.log('\n  Simulando partida... (el servidor del overlay tiene que estar abierto)\n');
  let i = 0;
  const siguiente = () => {
    if (i >= guion.length) { console.log('\n  Fin de la simulación. Se cierra en 5 segundos.'); setTimeout(() => process.exit(0), 5000); return; }
    const [nombre, fn] = guion[i++];
    fn();
    console.log('  -> ' + nombre);
    setTimeout(siguiente, nombre.startsWith('Muerte') ? 13000 : (i >= 5 ? 3500 : 5000));
  };
  setTimeout(siguiente, 6000); // da tiempo a que el servidor detecte la partida
});
