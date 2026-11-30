# Overlay SoloBoom: guía de instalación

Una tarjeta para el stream que muestra el rango, el LP, el LP del día, la racha y el K/D/A. Las kills, muertes y multikills aparecen dentro de la tarjeta en tiempo real, y el LP se actualiza solo con la API oficial de Riot. Todo corre en tu PC.

---

## 1. Instalar (una sola vez, unos 5 minutos)

1. **Instala Node.js:** entra a https://nodejs.org, descarga la versión **LTS** e instálala con todas las opciones por defecto (Siguiente → Siguiente → Instalar).
2. **Descomprime el zip:** haz clic derecho en `overlay-soloboom.zip` → *Extraer todo…* y elige una carpeta fija, por ejemplo `Documentos\overlay`. No lo ejecutes desde dentro del zip.
3. **Prueba que arranca:** haz doble clic en **`iniciar.bat`**. Se abre una ventana negra con el título "OVERLAY SOLOBOOM".
   - Si Windows muestra "Windows protegió su PC", haz clic en *Más información* → *Ejecutar de todas formas*.
   - Si dice "Falta instalar Node.js", reinicia el PC y vuelve a intentarlo.

## 2. Conectar a OBS (una sola vez)

Con la ventana de `iniciar.bat` abierta:

**Tarjeta de LP**
1. En *Fuentes*, haz clic en **+** → **Navegador** → ponle de nombre `Tarjeta LP` → *Aceptar*.
2. Configúrala así:
   - **URL:** `http://localhost:3000/lp`
   - **Ancho:** `1240` · **Alto:** `240` (el espacio que sobra es transparente; deja margen para agrandar la tarjeta)
   - Marca **"Controlar audio mediante OBS"** (para que los sonidos salgan en el stream).
3. *Aceptar*. Arrastra la tarjeta donde quieras, por ejemplo arriba a la izquierda.

**Panel de control dentro de OBS**
1. Menú superior **Docks** → **Docks de navegador personalizados…**
2. Llénalo así:
   - **Nombre:** `SoloBoom`
   - **URL:** `http://localhost:3000/panel`
3. *Aplicar* → *Cerrar*. Aparece una ventana con el panel. Arrástrala a un costado de OBS.

**Probar que funciona**
1. En el panel, abre **Probar alertas** y aprieta **Kill** o **¡PENTAKILL!**. La tarjeta en OBS tiene que mostrar el evento.
2. Con el LoL cerrado, haz doble clic en **`simular-partida.bat`**. Simula una partida completa y la tarjeta muestra cada kill en vivo.

> Si la tarjeta no cambia, haz clic derecho en la fuente → *Propiedades* → **Actualizar caché de la página actual**.

### Widget del torneo (opcional, va sobre el mapa)

Es un carrusel con el gráfico de avance en el torneo, las metas de subs y un resumen (partidas, winrate, mejor campeón y pentakills).

- **Fuente de navegador:** URL `http://localhost:3000/torneo`, tamaño **340 × 200** (o **680 × 400** para más nitidez). Se ajusta solo al tamaño que le pongas.
- **Junto al widget oficial del torneo:** duplica la fuente oficial y recórtala en OBS (Alt + arrastrar el borde) para quedarte con la cabecera y la franja de sponsors. Pon este widget al medio. **Antes, revisa en las reglas del torneo que se pueda recortar el widget oficial.**
- **Duración de cada pantalla:** `?segundos=15` al final de la URL cambia lo que dura cada pantalla.
- **Al iniciar el torneo:** en el panel, *Corregir datos* → **Empezar el gráfico del torneo desde ahora**.
- **Seguidores y subs:** en el panel, caja *Comunidad*: escribe el nombre (opcional) y aprieta **+ Seguidor** o **+ Sub**. El widget lo anuncia con una animación y guarda los últimos 5 nombres. Las metas de subs (solo números) se editan en *Editar metas*; si está vacío, se muestra solo el contador.
- **Pantallas del carrusel:** posición en la tabla (si se cargó), avance en el torneo, seguidores nuevos, subs y resumen.

## 3. Configurar la cuenta del torneo (una vez, y la clave cada día)

En el panel, abre **Corregir datos** y pon tu nombre y la tabla (por ejemplo `SoloBoom 6 · LAS`). Después aprieta *Guardar cambios*.

Para que el LP se actualice solo, abre **Conexión con Riot**:
1. **Riot ID:** el de la cuenta del torneo, con el formato `Nombre#TAG`.
2. **Servidor:** LAS, LAN, BR, etc.
3. **Clave de Riot:**
   - Entra a https://developer.riotgames.com e inicia sesión con cualquier cuenta de Riot.
   - Baja hasta *Development API Key*, haz clic en *Regenerate API Key* y copia la clave (empieza con `RGAPI-`).
   - Pégala en el panel.
4. Marca **"Actualizar el LP solo con la API de Riot"** → **Guardar conexión**.

El punto de "Riot" en el panel se pone verde y la tarjeta muestra tu rango real. **La clave vence cada 24 horas**: cada día pega una nueva (toma unos 30 segundos). Si se vence, el punto se pone rojo y el panel lo avisa.

## Actualizaciones automáticas

Cada vez que abres `iniciar.bat`, el overlay revisa si hay una versión nueva en GitHub (github.com/HuachFace/soloboom) y la instala sola. **Nunca toca la carpeta `data`** (tu clave de Riot, tu rango, tu historial). Si no hay internet, arranca igual con la versión que tienes.

## 4. Cada día antes de transmitir

1. Abre **`iniciar.bat`** y déjalo abierto todo el stream.
2. En el panel, aprieta **☀ Nuevo día**: deja en 0 el LP de hoy, las V/D y la racha.
3. Si la clave de Riot venció, pega una nueva.

## Cómo se actualiza todo

| Qué | Cómo | Cuándo |
|---|---|---|
| Kills, muertes, primera sangre, multikills, K/D/A | El LoL los publica en tu PC durante la partida (API oficial de solo lectura, no toca el juego) | Al instante |
| LP, rango, V/D, racha, subidas y bajadas | API oficial de Riot | Entre 20 y 60 s después de terminar la partida |

Si la API de Riot falla, en **Registrar partida a mano** se puede anotar la partida con VICTORIA o DERROTA. Úsalo solo cuando el modo automático esté apagado o fallando; si no, la partida se cuenta doble.

## Extras

- **Tamaño de la tarjeta:** cámbialo con el control deslizante del panel, **no estirando la fuente en OBS** (se pone borrosa). Con la fuente en 1240 × 240 puedes llegar hasta 200% sin que se corte. Si ya la estiraste: clic derecho en la fuente → *Transformar* → *Restablecer transformación*.
- **Sonidos:** pon archivos mp3 en `public\sonidos\` con estos nombres:
  - `kill.mp3`
  - `primera-sangre.mp3`
  - `muerte.mp3`
  - `doble.mp3`
  - `triple.mp3`
  - `cuadruple.mp3`
  - `pentakill.mp3`
  - `ascenso.mp3`
  - `descenso.mp3`
- **Opciones de la URL de la tarjeta:**
  - `?kills=0` oculta las kills sueltas.
  - `?muertes=0` oculta las muertes.
  - `?volumen=0.5` baja el volumen.

  Por ejemplo: `http://localhost:3000/lp?muertes=0`
- **Vista previa:** `http://localhost:3000/vista-previa` muestra todo junto en el navegador.

## Problemas comunes

| Problema | Solución |
|---|---|
| La tarjeta dice "SIN CONEXIÓN CON EL SERVIDOR" | La ventana de `iniciar.bat` está cerrada. Ábrela. |
| "El puerto 3000 ya está en uso" | Ya hay otra ventana de `iniciar.bat` abierta. Cierra una. |
| El punto de Riot está rojo | Lee el mensaje del panel. Casi siempre es la clave vencida o un Riot ID mal escrito. |
| Las kills no aparecen en partida | Revisa que `iniciar.bat` esté abierto. Las kills solo se leen en partidas reales, no en la repetición. |
| La tarjeta no cambia en OBS | Propiedades de la fuente → *Actualizar caché de la página actual*. |

No compartas el archivo `data\config.json`: ahí queda guardada tu clave de Riot.
