import { verkleinereFoto } from "./bildwerkzeuge.js";

// Der Name der Function stammt aus der reinen PDF-Zeit; sie nimmt auch Bilder an.
const IMPORT_FUNCTION_URL = "https://us-central1-mampf-298af.cloudfunctions.net/importRezeptAusPdf";
const IMPORT_TOKEN = "410ef220152b06f982d04d1431a03e51a48a70617dca1945";

function dateiAlsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(",")[1]);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

// Lange Kante des Bildes, das nur zum Auslesen verschickt (nicht gespeichert) wird.
const IMPORT_BILD_KANTE = 2000;

function istPdf(file) {
  return file.type === "application/pdf" || /\.pdf$/i.test(file.name);
}

// Das Neukodieren ueber die Zeichenflaeche entfernt auch alle Metadaten (z.B. GPS).
async function bereiteBildAuf(file) {
  try {
    return await verkleinereFoto(file, IMPORT_BILD_KANTE, IMPORT_BILD_KANTE, 0.85);
  } catch {
    throw new Error("Dieses Bildformat kann der Browser nicht lesen. Bitte ein JPEG oder PNG auswählen.");
  }
}

export async function importRezept(file) {
  const nutzlast = istPdf(file)
    ? { pdfBase64: await dateiAlsBase64(file) }
    : { bildBase64: await dateiAlsBase64(await bereiteBildAuf(file)) };
  const antwort = await fetch(IMPORT_FUNCTION_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Mampf-Token": IMPORT_TOKEN },
    body: JSON.stringify(nutzlast),
  });
  const daten = await antwort.json();
  if (!antwort.ok) throw new Error(daten.fehler || `HTTP ${antwort.status}`);
  return daten;
}
