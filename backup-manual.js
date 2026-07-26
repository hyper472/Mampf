import JSZip from "https://cdn.jsdelivr.net/npm/jszip@3/+esm";

function dateiendungAusUrl(url) {
  const ohneQuery = url.split("?")[0];
  const punkt = ohneQuery.lastIndexOf(".");
  return punkt !== -1 ? ohneQuery.slice(punkt + 1) : "jpg";
}

export async function downloadManualBackup(rezepte) {
  const zip = new JSZip();
  const fotoOrdner = zip.folder("fotos");
  const rezepteFuerJson = [];

  for (const r of rezepte) {
    const eintrag = { ...r };

    if (r.Foto) {
      try {
        const antwort = await fetch(r.Foto);
        if (!antwort.ok) throw new Error(`HTTP ${antwort.status}`);
        const blob = await antwort.blob();
        const dateiname = `${r.id}.${dateiendungAusUrl(r.Foto)}`;
        fotoOrdner.file(dateiname, blob);
        eintrag.FotoDatei = `fotos/${dateiname}`;
      } catch (fehler) {
        console.warn(`Foto für Rezept "${r.Titel}" (${r.id}) konnte nicht gesichert werden:`, fehler);
        eintrag.FotoFehler = String(fehler);
      }
    }

    rezepteFuerJson.push(eintrag);
  }

  zip.file("rezepte.json", JSON.stringify(rezepteFuerJson, null, 2));

  const blob = await zip.generateAsync({ type: "blob" });
  const datum = new Date().toISOString().slice(0, 10);
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `Mampf-Backup-${datum}.zip`;
  link.click();
  URL.revokeObjectURL(link.href);
}
