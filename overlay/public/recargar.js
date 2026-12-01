(() => {
  const version = document.currentScript.dataset.version;
  // La vista previa recarga todas sus fuentes juntas.
  if (!version || window.self !== window.top) return;

  let pendiente = false;
  async function comprobarVersion() {
    if (pendiente) return;
    pendiente = true;
    try {
      const respuesta = await fetch('/api/version', { cache: 'no-store', signal: AbortSignal.timeout(5000) });
      if (!respuesta.ok) return;
      const actual = (await respuesta.json()).version;
      if (actual && actual !== version) window.location.reload();
    } catch {
      // El servidor puede estar reiniciándose.
    } finally {
      pendiente = false;
    }
  }

  // Consulta a este mismo PC (sin internet). Solo recarga cuando se instaló una versión nueva entre partidas.
  setInterval(comprobarVersion, 30 * 1000);
})();
