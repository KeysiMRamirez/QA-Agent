// Muestra el Word en pantalla, sin convertirlo a PDF
(async () => {
  const aviso = document.getElementById('aviso');
  try {
    const r = await fetch(`/word${location.search}`);
    if (!r.ok) throw new Error((await r.json()).error);
    await window.docx.renderAsync(await r.blob(), document.getElementById('hoja'), null, { inWrapper: false, breakPages: true, ignoreLastRenderedPageBreak: false, useBase64URL: true, renderAltChunks: false });
    aviso.remove();
  } catch (e) { aviso.textContent = `No pude mostrar el documento: ${e.message}`; }
})();
