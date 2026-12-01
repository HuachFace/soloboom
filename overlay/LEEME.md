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

Con el servidor conectado, ya sea por `iniciar.bat` o en modo automático:

**Tarjeta de LP**
1. En *Fuentes*, haz clic en **+** → **Navegador** → ponle de nombre `Tarjeta LP` → *Aceptar*.
2. Configúrala así:
   - **URL:** `http://localhost:3000/lp`
   - **Ancho:** `1560` · **Alto:** `260` (el espacio que sobra es transparente; deja margen para agrandar la tarjeta)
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

> Las fuentes abiertas comprueban cada 30 segundos (en este mismo PC, sin internet) si se instaló una versión nueva y se recargan solas si cambió. Si usas Streamlabs Desktop, agrega las mismas URL como **Fuentes de navegador** y abre el panel en tu navegador.

### Widget del torneo (opcional, va sobre el mapa)

El carrusel muestra Posición, Distancia en LP, Avance, Seguidores, Subs, Gracias por la sub y Resumen según los datos disponibles.

- **Fuente de navegador:** URL `http://localhost:3000/torneo`, tamaño **340 × 200** (o **680 × 400** para más nitidez). Se ajusta solo al tamaño que le pongas.
- **Junto al widget oficial del torneo:** duplica la fuente oficial y recórtala en OBS (Alt + arrastrar el borde) para quedarte con la cabecera y la franja de sponsors. Pon este widget al medio. **Antes, revisa en las reglas del torneo que se pueda recortar el widget oficial.**
- **Controles:** en el panel, abre *Widget del torneo (carrusel)* para saltar a una pantalla, pausar, cambiar la duración o elegir qué pantallas se ven. Si la URL termina en `?segundos=15`, ese valor tiene prioridad sobre la duración del panel.
- **Al iniciar el torneo:** en el panel, *Corregir datos* → **Empezar el gráfico del torneo desde ahora**.
- **Seguidores y subs:** con Twitch conectado se suman solos (ver abajo). Para las subs de Kick o para corregir, usa la caja *Comunidad* del panel: escribe el nombre (opcional) y aprieta **+ Seguidor** o **+ Sub**. El widget lo anuncia con una animación y guarda los últimos 5 nombres. Las metas de subs (solo números) se editan en *Editar metas*. Después de la última meta escrita, el overlay crea la siguiente solo, cada 5 subs (por ejemplo 25, 30, 35…). El paso se cambia en el mismo lugar; con **0** no se crean metas solas y, si además la lista está vacía, se muestra solo el contador. La pantalla Subs muestra los nombres de las 3 últimas personas que se suscribieron. Además, la pantalla **Gracias por la sub** muestra en grande la sub más reciente y las 6 anteriores; aparece con la primera sub que tenga nombre y se puede apagar en el panel.

### Twitch: subs, seguidores y canjes automáticos

En el panel, abre **Twitch (subs, seguidores y canjes)**. El panel te guía paso a paso:

1. **Solo la primera vez, si el panel lo pide:** aprieta **Abrir Twitch Developers**, crea la app con los datos que muestra el panel (cada dato se copia tocándolo) y pega el **Client ID** en el paso 2.
2. Aprieta **Conectar con Twitch**. Se abre Twitch solo: entra con la cuenta **del canal**, revisa que el código sea el mismo del panel y aprieta **Activar** y **Autorizar**.
3. Listo: arriba aparece **Twitch: Conectado**. La autorización queda guardada en `data/twitch.json`, solo en este PC.

Si ya estaba conectado de antes, aprieta **Volver a autorizar** una vez para activar los canjes de los sonidos del chat. Los subs y seguidores siguen funcionando aunque no lo hagas.

Qué hace:

- **Seguidores:** cuenta los seguidores nuevos desde el inicio del torneo (30 nov, 17:00) con la lista oficial de Twitch y la revisa cada 10 minutos. Si alguien deja de seguir, deja de contar. Este recuento reemplaza lo que se sume con **+ Seguidor**.
- **Subs:** suma cada sub nueva y cada sub regalada en cuanto llega. Un regalo de varias subs suma todas y muestra un solo aviso con el nombre de quien regaló. Las resubs se anuncian, pero solo suman si marcas *Contar también las resubs*. Las subs que lleguen con el overlay cerrado no se cuentan: súmalas con **+ Sub**.
- Si se corta internet, se reconecta solo. Si Twitch pide autorizar de nuevo, el panel lo avisa en la línea *Twitch*.

#### Posición y Distancia en LP

1. En el panel, abre **Tabla del torneo (posición y rivales)**. Copia el puesto, el nombre y los LP de la tabla oficial en cada fila.
2. Marca con **★** la fila de tu jugador. Agrega una fila para el rival de arriba y otra para el de abajo, si están en la tabla.
3. Para mostrar la referencia del **Top 5**, agrega el puesto **#5** si tu jugador va del #6 hacia abajo, o el **#6** si ya está en el Top 5. Si esa persona ya está entre los rivales directos, usa la misma fila.
4. Pulsa **Actualizar tabla**. Puedes abrir **Posición** o **Distancia LP** desde los botones del carrusel.

**Posición** muestra hasta tres jugadores cercanos. Cuando actualizas los puestos y tu jugador adelanta o pierde un lugar frente a un rival cargado, sus filas se cruzan. Puedes ajustar el efecto en **Animación de Posición**.

**Distancia en LP** muestra en grande cuántos LP le faltan para entrar al Top 5 (en dorado) o cuánta ventaja le saca al #6 (en verde), según el puesto de tu jugador. Abajo muestra al rival justo de arriba (▲, cuánto le falta para alcanzarlo) y al de abajo (▼, cuánta ventaja le saca). Si están en distintas divisiones, la distancia suma los 100 LP de cada división. Si falta el #5 o el #6, usa las diferencias con los rivales que ingresaste. Aparece cuando tienes al menos un rival con un puesto distinto al de tu jugador.

Actualiza estas filas con la tabla oficial cuando cambien los puestos o los LP. La API de Riot alimenta la tarjeta y el gráfico de Avance. Posición y Distancia en LP usan los datos que guardas en **Tabla del torneo**.

**Tabla automática (recomendada).** En **Tabla del torneo**, deja marcada **Tabla automática desde el torneo**. El programa lee cada ~2,5 minutos los datos oficiales de los 141 participantes de LAS · High Elo (lista en `torneo/participantes-las-high-elo.json`) y arma solo la tabla: Top 6 y los 3 de arriba y abajo de tu jugador, con sus LP. No hay que pegar ni escribir nada. Si entra o sale alguien del grupo, hay que actualizar esa lista.

**En esta partida.** La lista también trae la cuenta de LoL (Riot ID) de cada participante. Si en la partida de tu jugador hay otros participantes del torneo, la pantalla **Posición** del carrusel cambia a **En esta partida**: muestra el puesto y los LP de tu jugador y de ellos, si son aliados o rivales (con su campeón) y cuántos LP les lleva o le llevan. Cuando no hay nadie del torneo en la partida, o al terminarla, vuelve la tabla normal. Se reconoce por el Riot ID completo (Nombre#TAG), así que alguien con el mismo nombre pero otro tag no se confunde.

**Atajo: copiar y pegar la tabla oficial.** Abre aurea.gg/soloboom en tu navegador, ve a la página donde aparece tu jugador (si puedes, filtra su grupo), aprieta Ctrl+A y Ctrl+C, y en el panel usa **📋 Pegar tabla de aurea.gg/soloboom** → **Cargar tabla**. El panel encuentra a tu jugador y carga a todos los de su grupo en esa página, con sus puestos y LP.

#### Posición automática desde el torneo oficial (Aurea.gg)

El panel lee cada 2 minutos los mismos datos que usa el overlay oficial del torneo (`aurea.gg/overlay/soloboom/<nombre>`). En **Torneo oficial (Aurea.gg)** pon el nombre que va al final de ese link (por ejemplo `cuish`) y marca **Leer datos oficiales**.

- Cuando el torneo le asigne un puesto, la fila de tu jugador en **Tabla del torneo** se actualiza sola, con su puesto y LP oficiales. Si adelanta o pierde puestos frente a los rivales cargados, ellos se corren un lugar y la pantalla Posición anima el cruce.
- Los nombres de los rivales se siguen cargando a mano: los datos oficiales no los incluyen.
- Mientras la cuenta no tenga rango (partidas de clasificación), el torneo no le asigna puesto y el panel lo indica. Apenas aparezca, la tabla se actualiza sola.

### Sonidos del chat (canjes de puntos)

Memes que suenan en el stream: cuando muere, cuando alguien los canjea con puntos del canal y en las teamfights perdidas. Los sonidos vienen con el overlay y se instalan solos con las actualizaciones.

- **Fuente de navegador:** URL `http://localhost:3000/memes`, tamaño **1920 × 1080**, a pantalla completa y **encima de todas las demás fuentes**. Marca **"Controlar audio mediante OBS"**.
- **Recompensas de Twitch:** con Twitch conectado, el overlay crea solo 3 recompensas en el canal:
  - **Sonido de muerte (al azar)**, 1.000 puntos: suena un meme en la próxima muerte y el nombre del viewer sale en pantalla.
  - **Sonido de muerte (a elección)**, 2.500 puntos: igual, pero el viewer escribe cuál. Si escribe uno que no existe, el destino elige por él.
  - **Sonido ya**, 3.500 puntos, con 45 s de cooldown: suena al instante, para que el chat intente apuntarle al momento justo. Solo se puede canjear durante una partida.

  El precio, el nombre y la imagen se pueden cambiar en Twitch. Las de muerte se pausan solas cuando hay 5 canjes en fila, y **Vaciar fila** devuelve los puntos.
- **Prioridad:** lo canjeado siempre manda. Si suena un meme al azar y llega uno canjeado, el del azar se corta y suena el canjeado.
- **Sin canjes:** en cada muerte hay un 10 % de probabilidad de que suene un meme al azar. En una teamfight perdida (él y 2 aliados muertos a la vez) a veces sale **Directed by Michael Bay**, y otras su versión falsa con un pedo. Los porcentajes, el volumen y cuánto sale cada sonido se cambian en el panel.
- **Directed by Michael Bay:** también se puede canjear. Con **Sonido ya** suena completo (11 s); cuando suena al morir (canjeado para la muerte, el 10 % o la teamfight) parte en el coro "What I've done…". Ese segundo se ajusta en el panel con **Probar al morir**. Ojo: es una canción de Linkin Park y Twitch puede silenciar esos tramos en los VODs y clips.
- **Kick:** no tiene puntos de canal; usa **Canje a mano** en el panel.
- **Ver los efectos:** en el panel, toca cualquier sonido para escucharlo. En el navegador, `http://localhost:3000/memes?demo=wasted` muestra un efecto sin sonido (también `youdied`, `fatality`, `gato`, `michaelbay`, `falsa` y `patrocinio`).
- **Agregar un sonido:** suma una línea en `memes.json` con el link de myinstants; el overlay lo baja solo a `data/memes` al arrancar.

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

Cada vez que abres `iniciar.bat` con OBS Studio y Streamlabs Desktop cerrados, el overlay busca una versión nueva en la rama `estable` de GitHub. La carpeta `data` conserva tu clave de Riot, tu rango y tu historial. Si estás sin internet, arranca con la versión que tienes.

### Modo automático en Windows

1. Cierra OBS Studio o Streamlabs Desktop y la ventana de `iniciar.bat` si está abierta.
2. Si todavía falta `activar-automatico.bat` en tu carpeta del overlay, abre `iniciar.bat` para descargar esta versión. Después vuelve a cerrar su ventana.
3. Haz doble clic en **`activar-automatico.bat`** desde tu carpeta habitual del overlay. Cuando confirme la activación, cierra esa ventana y abre tu aplicación de streaming.

Windows inicia el overlay en segundo plano al iniciar tu sesión y lo vuelve a abrir si se cierra. Consulta la rama `estable` al arrancar, **al terminar cada partida** y cada dos horas. Si hay una versión nueva, la instala **entre partidas**, aunque OBS Studio o Streamlabs Desktop esté abierto: nunca con una partida en curso (desde la pantalla de carga hasta salir de ella) y solo cuando LoL lleva al menos 20 segundos sin partida. La tarjeta y el widget se apagan unos segundos mientras se reinicia el servidor y luego se recargan solos con la versión nueva.

Si ya tenías el modo automático activo antes de este cambio, la instalación entre partidas empieza a funcionar cuando se instale esta versión (con OBS cerrado, como antes) y después reinicies el PC una vez.

La tarea de Windows se llama **SoloBoom Overlay - Arranque automatico**. El registro está en `data\automatico.log`.

## 4. Cada día antes de transmitir

1. Si usas el modo automático, comprueba en el panel que diga **Servidor conectado**. En modo manual, abre **`iniciar.bat`** y déjalo abierto todo el stream.
2. No hace falta reiniciar nada: el LP de **Hoy**, las V/D y la racha vuelven a 0 solos cada día a las 6:00, así un stream que pasa la medianoche cuenta como un solo día. **☀ Nuevo día** sigue sirviendo para reiniciarlos a mano.
3. Si la clave de Riot venció, pega una nueva (es opcional: solo sirve de respaldo).

**De dónde sale cada dato:** rango, división y barra, LP y V/D de hoy, racha, el gráfico de Avance y la animación de victoria o derrota salen **siempre de Aurea**, así se ponen al día solos aunque algo se cierre o se reinicie. Aurea se consulta cada 2 minutos, así que la animación de victoria o derrota puede llegar hasta 2 minutos después de la partida. Lo de la partida en vivo sale del juego, al instante: alertas de kill, doble, triple, quadra, penta y primera sangre, K/D/A, y la muerte con la cuenta regresiva del revive. Si Aurea no responde, se usan los datos de Riot de este PC.

**Histórico vs. diario:** en la tarjeta, **Hoy** (LP y V/D) y la **racha** son del día: vuelven a 0 cada día a las 6:00 y la racha solo cuenta las partidas de hoy. El gráfico de Avance, las subs y los seguidores son de todo el torneo y se van sumando. Si el gráfico no parte en el rango con que empezó el torneo, fíjalo en *Corregir datos* → **Rango al empezar el torneo**.

## Cómo se actualiza todo

| Qué | Cómo | Cuándo |
|---|---|---|
| Kills, muertes, primera sangre, multikills, K/D/A | El LoL los publica en tu PC durante la partida (API oficial de solo lectura, no toca el juego) | Al instante |
| LP, rango, V/D, racha, subidas y bajadas | API oficial de Riot | Entre 20 y 60 s después de terminar la partida |

**Al morir**, la tarjeta se pone gris y el emblema de la división gira como moneda: por el otro lado aparecen los segundos que faltan para revivir dentro de un anillo rojo que se va vaciando. Los segundos son los del respawn real del juego y en los últimos 3 se ponen amarillos. Al revivir, el emblema vuelve con un destello. Para verlo sin jugar, aprieta **Muerte** en la caja *Probar alertas* del panel.

Si la API de Riot falla, en **Registrar partida a mano** se puede anotar la partida con VICTORIA o DERROTA. Úsalo solo cuando el modo automático esté apagado o fallando; si no, la partida se cuenta doble.

## Extras

- **Tamaño de la tarjeta:** cámbialo con el control deslizante del panel, **no estirando la fuente en OBS** (se pone borrosa). Con la fuente en 1560 × 260 puedes llegar hasta 200% sin que se corte. Si ya la estiraste: clic derecho en la fuente → *Transformar* → *Restablecer transformación*.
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
| La tarjeta dice "SIN CONEXIÓN CON EL SERVIDOR" | En modo automático, espera un momento y revisa `data\automatico.log`. En modo manual, abre `iniciar.bat`. |
| "El puerto 3000 ya está en uso" | Ya hay otra ventana de `iniciar.bat` abierta. Cierra una. |
| El punto de Riot está rojo | Lee el mensaje del panel. Casi siempre es la clave vencida o un Riot ID mal escrito. |
| Las kills no aparecen en partida | Revisa que el panel diga **Servidor conectado**. Las kills se leen durante una partida real. |
| La tarjeta no cambia en OBS | Propiedades de la fuente → *Actualizar caché de la página actual*. |

No compartas el archivo `data\config.json`: ahí queda guardada tu clave de Riot.
