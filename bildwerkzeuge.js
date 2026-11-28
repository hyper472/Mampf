// Gemeinsame Foto-Verkleinerung fuer den normalen Upload (app.js) und den
// .mampf-Export (backup-manual.js) - ein Ort statt zwei Kopien derselben Logik.
const MAX_BREITE = 640;
const MAX_HOEHE = 480;

// Ohne weitere Angaben die Groesse fuer Rezeptfotos; der Rezept-Import verlangt
// ein groesseres Bild, damit der Text lesbar bleibt.
export async function verkleinereFoto(blob, maxBreite = MAX_BREITE, maxHoehe = MAX_HOEHE, qualitaet = 0.8) {
  const url = URL.createObjectURL(blob);
  try {
    const bild = await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = url;
    });
    const skala = Math.min(1, maxBreite / bild.naturalWidth, maxHoehe / bild.naturalHeight);
    const breite = Math.round(bild.naturalWidth * skala);
    const hoehe = Math.round(bild.naturalHeight * skala);
    const canvas = document.createElement("canvas");
    canvas.width = breite;
    canvas.height = hoehe;
    const kontext = canvas.getContext("2d");
    // Weisser Grund, weil durchsichtige Bereiche in JPEG sonst schwarz werden.
    kontext.fillStyle = "#fff";
    kontext.fillRect(0, 0, breite, hoehe);
    kontext.drawImage(bild, 0, 0, breite, hoehe);
    return await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", qualitaet));
  } finally {
    URL.revokeObjectURL(url);
  }
}
