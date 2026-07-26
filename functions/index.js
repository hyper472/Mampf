const { onSchedule } = require("firebase-functions/v2/scheduler");
const { onRequest } = require("firebase-functions/v2/https");
const { initializeApp } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");
const { getStorage } = require("firebase-admin/storage");
const logger = require("firebase-functions/logger");

initializeApp();

exports.importRezeptAusPdf = require("./import").importRezeptAusPdf;

function dateiendungAusUrl(url) {
  const ohneQuery = url.split("?")[0];
  const punkt = ohneQuery.lastIndexOf(".");
  return punkt !== -1 ? ohneQuery.slice(punkt + 1) : "jpg";
}

async function fuehreBackupAus() {
  const db = getFirestore();
  const bucket = getStorage().bucket();
  const datum = new Date().toISOString().slice(0, 10);

  const snapshot = await db.collection("rezepte").get();
  const rezepte = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));

  let erfolgreich = 0;
  let fehlgeschlagen = 0;

  for (const r of rezepte) {
    if (!r.Foto) continue;
    try {
      const antwort = await fetch(r.Foto);
      if (!antwort.ok) throw new Error(`HTTP ${antwort.status}`);
      const buffer = Buffer.from(await antwort.arrayBuffer());
      const dateiname = `backups/${datum}/fotos/${r.id}.${dateiendungAusUrl(r.Foto)}`;
      await bucket.file(dateiname).save(buffer);
      erfolgreich++;
    } catch (fehler) {
      fehlgeschlagen++;
      logger.warn(`Foto für Rezept "${r.Titel}" (${r.id}) konnte nicht gesichert werden:`, fehler);
    }
  }

  await bucket.file(`backups/${datum}/rezepte.json`).save(JSON.stringify(rezepte, null, 2));

  logger.info(`Backup ${datum} abgeschlossen: ${rezepte.length} Rezepte, ${erfolgreich} Fotos gesichert, ${fehlgeschlagen} fehlgeschlagen.`);
  return { datum, anzahlRezepte: rezepte.length, erfolgreich, fehlgeschlagen };
}

exports.woechentlichesBackup = onSchedule(
  { schedule: "every monday 03:00", timeZone: "Europe/Berlin" },
  async () => {
    await fuehreBackupAus();
  }
);

// Zum manuellen Testen per Browser-Aufruf (siehe Firebase-Konsole -> Functions -> URL).
exports.backupJetztAusloesen = onRequest(async (req, res) => {
  const ergebnis = await fuehreBackupAus();
  res.json(ergebnis);
});
