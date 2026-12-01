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

  // Rezeptdaten zuerst sichern: Bricht der Lauf bei den Fotos ab, sind die Texte schon da.
  await bucket.file(`backups/${datum}/rezepte.json`).save(JSON.stringify(rezepte, null, 2));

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

  logger.info(`Backup ${datum} abgeschlossen: ${rezepte.length} Rezepte, ${erfolgreich} Fotos gesichert, ${fehlgeschlagen} fehlgeschlagen.`);
  return { datum, anzahlRezepte: rezepte.length, erfolgreich, fehlgeschlagen };
}

// Das Backup holt jedes Foto einzeln. Der Standard von 60 Sekunden reicht dafür nicht.
// Beim Deploy übernimmt der Zeitplan-Auftrag dieses Limit als seine Wartezeit.
const BACKUP_ZEITLIMIT_SEKUNDEN = 540;

exports.woechentlichesBackup = onSchedule(
  { schedule: "every monday 03:00", timeZone: "Europe/Berlin", timeoutSeconds: BACKUP_ZEITLIMIT_SEKUNDEN },
  async () => {
    await fuehreBackupAus();
  }
);

// Zum manuellen Testen per Browser-Aufruf (siehe Firebase-Konsole -> Functions -> URL).
exports.backupJetztAusloesen = onRequest({ timeoutSeconds: BACKUP_ZEITLIMIT_SEKUNDEN }, async (req, res) => {
  const ergebnis = await fuehreBackupAus();
  res.json(ergebnis);
});
