import { verkleinereFoto } from "./bildwerkzeuge.js";

const SCHEMA_VERSION = 1;

function dateiendungAusUrl(url) {
  const ohneQuery = url.split("?")[0];
  const punkt = ohneQuery.lastIndexOf(".");
  return punkt !== -1 ? ohneQuery.slice(punkt + 1) : "jpg";
}

function blobZuBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result); // "data:image/jpeg;base64,...."
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

export async function downloadManualBackup(rezepte) {
  const rezepteFuerDatei = [];

  for (const r of rezepte) {
    const eintrag = { ...r };

    if (r.Foto) {
      try {
        const antwort = await fetch(r.Foto);
        if (!antwort.ok) throw new Error(`HTTP ${antwort.status}`);
        const originalBlob = await antwort.blob();
        const verkleinert = await verkleinereFoto(originalBlob);
        eintrag.FotoBase64 = await blobZuBase64(verkleinert);
        eintrag.FotoDateiname = `${r.id}.${dateiendungAusUrl(r.Foto)}`;
      } catch (fehler) {
        console.warn(`Foto für Rezept "${r.Titel}" (${r.id}) konnte nicht gesichert werden:`, fehler);
        eintrag.FotoFehler = String(fehler);
      }
    }

    rezepteFuerDatei.push(eintrag);
  }

  const dokument = {
    format: "mampf",
    schema_version: SCHEMA_VERSION,
    exported_at: new Date().toISOString(),
    rezepte: rezepteFuerDatei,
  };

  const blob = new Blob([JSON.stringify(dokument, null, 2)], { type: "application/json" });
  const datum = new Date().toISOString().slice(0, 10);
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `Mampf-Backup-${datum}.mampf`;
  link.click();
  URL.revokeObjectURL(link.href);
}
