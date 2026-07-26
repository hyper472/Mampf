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

export async function importRezeptAusPdf(file) {
  const pdfBase64 = await dateiAlsBase64(file);
  const antwort = await fetch(IMPORT_FUNCTION_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Mampf-Token": IMPORT_TOKEN },
    body: JSON.stringify({ pdfBase64 }),
  });
  const daten = await antwort.json();
  if (!antwort.ok) throw new Error(daten.fehler || `HTTP ${antwort.status}`);
  return daten;
}
