<img src="assets/icon.svg" width="64" height="64" alt="">

# Overlay SoloBoom

Overlay para transmitir el **SoloBoom** (League of Legends) en OBS Studio o Streamlabs Desktop.

- **Tarjeta de LP:** rango con su emblema, LP, LP del día, racha y K/D/A. Las kills, primeras sangres, muertes y multikills aparecen en tiempo real, y el LP se actualiza solo con la API oficial de Riot.
- **Widget del torneo:** carrusel con posición, distancia en LP, avance en el torneo, seguidores, subs y resumen. La guía explica cómo [cargar la tabla y mostrar la distancia en LP](overlay/LEEME.md#posición-y-distancia-en-lp).
- **Panel de control:** se usa como dock dentro de OBS.

Todo corre en el PC de quien transmite y **se actualiza solo** cada vez que se abre.

---

## ⬇️ Descargar

**[Descargar el overlay (.zip)](https://github.com/HuachFace/soloboom/archive/refs/heads/estable.zip)**

## 🤖 ¿Quieres que una IA te guíe?

Abre **[PROMPT-PARA-TU-IA.txt](PROMPT-PARA-TU-IA.txt)**, copia todo el texto y pégalo en ChatGPT o Claude. La IA te guía paso a paso.

## Instalación rápida

1. **Instala Node.js** (versión LTS): https://nodejs.org, con las opciones por defecto.
2. **Descarga el zip** (link de arriba) → clic derecho → *Extraer todo…*
3. Dentro de la carpeta `soloboom-estable` hay una carpeta **`overlay`**. Cópiala a un lugar fijo, por ejemplo `Documentos\overlay`.
4. Abre **`overlay\iniciar.bat`** con doble clic. La ventana negra tiene que quedar abierta mientras transmites.
   - Si Windows muestra "Windows protegió su PC": *Más información* → *Ejecutar de todas formas*.
5. **Configura OBS:**

   | Qué | Cómo |
   |---|---|
   | Tarjeta de LP | Fuentes → **+** → *Navegador* · URL `http://localhost:3000/lp` · Ancho **1240** · Alto **240** · marcar *Controlar audio mediante OBS* |
   | Panel de control | En OBS Studio, *Docks* → *Docks de navegador personalizados* · Nombre `SoloBoom` · URL `http://localhost:3000/panel`. En Streamlabs Desktop, abre esa URL en tu navegador. |
   | Widget del torneo (opcional) | Fuente *Navegador* · URL `http://localhost:3000/torneo` · Ancho **680** · Alto **400** |

6. **En el panel:**
   - *Corregir datos*: tu nombre y tu tabla.
   - *Conexión con Riot*: tu Riot ID, tu servidor y la clave de https://developer.riotgames.com (se renueva cada día).

La guía completa, con la solución a problemas comunes, está en **[overlay/LEEME.md](overlay/LEEME.md)**.

## Actualizaciones

Si abres `iniciar.bat` con la aplicación de streaming cerrada, el overlay instala las actualizaciones disponibles en la rama `estable`. Los cambios nuevos se prueban primero en `main`. La carpeta `overlay\data` conserva tu clave de Riot, tu rango y tu historial.

Para dejarlo funcionando en segundo plano, ejecuta una vez **`activar-automatico.bat`** desde tu carpeta del overlay. Windows lo abrirá al iniciar sesión y revisará GitHub al terminar cada partida y cada dos horas. Las actualizaciones se instalan entre partidas, aunque OBS Studio o Streamlabs Desktop esté abierto. [Pasos para activar el modo automático](overlay/LEEME.md#modo-automático-en-windows).
