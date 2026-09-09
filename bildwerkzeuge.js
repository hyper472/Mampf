// Gemeinsame Foto-Verkleinerung fuer den normalen Upload (app.js) und den
// .mampf-Export (backup-manual.js) - ein Ort statt zwei Kopien derselben Logik.
const MAX_BREITE = 640;
const MAX_HOEHE = 480;

export async function verkleinereFoto(blob) {
  const url = URL.createObjectURL(blob);
  try {
    const bild = await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = url;
    });
    const skala = Math.min(1, MAX_BREITE / bild.naturalWidth, MAX_HOEHE / bild.naturalHeight);
    const breite = Math.round(bild.naturalWidth * skala);
    const hoehe = Math.round(bild.naturalHeight * skala);
    const canvas = document.createElement("canvas");
    canvas.width = breite;
    canvas.height = hoehe;
    canvas.getContext("2d").drawImage(bild, 0, 0, breite, hoehe);
    return await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.8));
  } finally {
    URL.revokeObjectURL(url);
  }
}
