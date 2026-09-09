// Restore und Massenimport ueber ein gemeinsames Format: .mampf (JSON, siehe
// CONTEXT.md). Bewusst ohne Firebase-Importe hier - reine Lese-/Validierungs-
// /Planungslogik, das eigentliche Schreiben nach Firestore/Storage macht app.js
// (gleiches Muster wie ueberall sonst: UI-Modul haelt db/storage, hier nicht).
import { KATEGORIEN } from "./filter.js";

const SCHWIERIGKEITEN = ["einfach", "mittel", "anspruchsvoll"];

function istString(wert) {
  return typeof wert === "string";
}

function validiereZutaten(wert) {
  if (wert === undefined) return [];
  if (!Array.isArray(wert)) return null;
  const ergebnis = [];
  for (const eintrag of wert) {
    if (eintrag === null || typeof eintrag !== "object" || Array.isArray(eintrag)) return null;
    const { Menge, Einheit, Name } = eintrag;
    if (Menge !== undefined && !istString(Menge)) return null;
    if (Einheit !== undefined && !istString(Einheit)) return null;
    if (Name !== undefined && !istString(Name)) return null;
    ergebnis.push({ Menge: Menge || "", Einheit: Einheit || "", Name: Name || "" });
  }
  return ergebnis;
}

function validiereTags(wert) {
  if (wert === undefined) return [];
  if (!Array.isArray(wert) || !wert.every(istString)) return null;
  return wert;
}

// Firestore liefert Zeitstempel beim Export als {seconds, nanoseconds, type} (siehe
// Timestamp.toJSON()) - kein ISO-String. Wird 1:1 als Zahlenpaar durchgereicht, app.js
// baut daraus ein echtes Timestamp-Objekt (hier keine Firebase-Importe).
function leseFirestoreZeitstempel(wert) {
  if (wert && typeof wert === "object" && typeof wert.seconds === "number") {
    return { seconds: wert.seconds, nanoseconds: wert.nanoseconds || 0 };
  }
  return null;
}

/**
 * Prueft einen rohen Rezept-Eintrag aus einer .mampf-Datei.
 * Rueckgabe bei Erfolg: { gueltig: true, daten, id, erstelltAm, fotoBase64, fotoDateiname }
 * Rueckgabe bei Fehler: { gueltig: false, grund }
 */
export function validiereRezept(roh) {
  if (roh === null || typeof roh !== "object" || Array.isArray(roh)) {
    return { gueltig: false, grund: "Kein gültiges Objekt" };
  }
  if (!istString(roh.Titel) || !roh.Titel.trim()) {
    return { gueltig: false, grund: "Titel fehlt" };
  }
  if (!istString(roh.Zubereitung) || !roh.Zubereitung.trim()) {
    return { gueltig: false, grund: "Zubereitung fehlt" };
  }

  const zutaten = validiereZutaten(roh.Zutaten);
  if (zutaten === null) {
    return { gueltig: false, grund: "Zutaten ist kein gültiges Array aus {Menge, Einheit, Name}" };
  }
  const tags = validiereTags(roh.Tags);
  if (tags === null) {
    return { gueltig: false, grund: "Tags ist kein gültiges Array aus Text" };
  }
  for (const feld of ["Autor", "Kategorie", "Schwierigkeit", "Quelle", "Notizen", "Foto"]) {
    if (roh[feld] !== undefined && roh[feld] !== null && !istString(roh[feld])) {
      return { gueltig: false, grund: `Feld "${feld}" hat einen ungültigen Typ (erwartet: Text)` };
    }
  }

  let portionen = null;
  if (roh.Portionen !== undefined && roh.Portionen !== null && roh.Portionen !== "") {
    portionen = Number(roh.Portionen);
    if (!Number.isFinite(portionen)) return { gueltig: false, grund: "Portionen ist keine Zahl" };
  }
  let zubereitungszeit = null;
  if (roh.Zubereitungszeit !== undefined && roh.Zubereitungszeit !== null && roh.Zubereitungszeit !== "") {
    zubereitungszeit = Number(roh.Zubereitungszeit);
    if (!Number.isFinite(zubereitungszeit)) return { gueltig: false, grund: "Zubereitungszeit ist keine Zahl" };
  }

  // Unbekannter Kategorie-/Schwierigkeitswert (nicht in unserer festen Liste): Feld
  // leer lassen statt den ganzen Datensatz zu verwerfen - konsistent mit der Regel
  // "nicht raten, nur übernehmen was die Quelle eindeutig hergibt".
  const kategorie = KATEGORIEN.includes(roh.Kategorie) ? roh.Kategorie : "";
  const schwierigkeit = SCHWIERIGKEITEN.includes(roh.Schwierigkeit) ? roh.Schwierigkeit : "";

  return {
    gueltig: true,
    daten: {
      Titel: roh.Titel.trim(),
      Autor: roh.Autor || "",
      Kategorie: kategorie,
      Portionen: portionen,
      Zubereitungszeit: zubereitungszeit,
      Schwierigkeit: schwierigkeit,
      Zutaten: zutaten,
      Zubereitung: roh.Zubereitung.trim(),
      Tags: tags,
      Quelle: roh.Quelle || "",
      Notizen: roh.Notizen || "",
      Foto: roh.Foto || "",
    },
    // Vorhandensein von id entscheidet den Modus (Restore vs. Massenimport) - pro
    // Rezept, kein globaler Umschalter noetig (siehe CONTEXT.md).
    id: istString(roh.id) ? roh.id : null,
    erstelltAm: leseFirestoreZeitstempel(roh.ErstelltAm),
    fotoBase64: istString(roh.FotoBase64) ? roh.FotoBase64 : null,
    fotoDateiname: istString(roh.FotoDateiname) ? roh.FotoDateiname : null,
  };
}

/**
 * Liest eine .mampf-Datei (bevorzugtes Umschlagformat {format, schema_version,
 * rezepte: [...]}), akzeptiert grosszuegig aber auch ein blankes Array (z.B.
 * handgeschriebenes JSON ohne Umschlag, siehe Kreuzverhoer).
 */
export async function leseMampfDatei(datei) {
  const text = await datei.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch (fehler) {
    throw new Error("Datei ist kein gültiges JSON: " + fehler.message);
  }
  const rohliste = Array.isArray(json) ? json : json.rezepte;
  if (!Array.isArray(rohliste)) {
    throw new Error('Datei enthält keine Rezeptliste (erwartet: .mampf-Datei mit "rezepte"-Array oder ein blankes Array).');
  }
  return rohliste;
}

/**
 * Baut aus der Rohliste einen Plan: pro Rezept ein Posten mit Status
 * "anlegen" | "umbenannt" | "ueberschreiben" | "ungueltig".
 * vorhandeneRezepte: die aktuell in der App geladenen Rezepte (fuer
 * Titel-Kollisionen beim Massenimport und id-Kollisionen beim Restore).
 */
export function planeImport(rohliste, vorhandeneRezepte) {
  const belegteTitel = new Set(vorhandeneRezepte.map((r) => r.Titel));
  const belegteIds = new Set(vorhandeneRezepte.map((r) => r.id));
  const plan = [];

  for (const roh of rohliste) {
    const ergebnis = validiereRezept(roh);
    if (!ergebnis.gueltig) {
      plan.push({ status: "ungueltig", titel: (roh && roh.Titel) || "(ohne Titel)", grund: ergebnis.grund });
      continue;
    }

    let titel = ergebnis.daten.Titel;
    let status = "anlegen";

    if (ergebnis.id) {
      // Restore: Titel-Kollisionen sind irrelevant (eigene id, kein neuer Datensatz).
      // Eine id-Kollision dagegen ueberschreibt ein bestehendes Dokument - das ist
      // beim Restore in eine leere Collection gewuenscht (Idempotenz), sonst ein
      // echtes Risiko, deshalb in der Vorschau deutlich markiert.
      if (belegteIds.has(ergebnis.id)) status = "ueberschreiben";
    } else {
      // Massenimport: nie skip/replace, Titel-Kollision wird durchnummeriert (wie
      // bei Dwights .dwight-Import) statt Daten zu verwerfen oder zu ueberschreiben.
      let n = 2;
      while (belegteTitel.has(titel)) {
        titel = `${ergebnis.daten.Titel} (${n})`;
        status = "umbenannt";
        n++;
      }
    }
    belegteTitel.add(titel);

    plan.push({ status, titel, eintrag: { ...ergebnis, daten: { ...ergebnis.daten, Titel: titel } } });
  }

  return plan;
}
