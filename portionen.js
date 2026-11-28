// Umrechnen der Zutatenmengen auf eine andere Portionenzahl - reine Logik, wird von
// der Detailansicht (app.js) und dem Word-Export (export.js) genutzt.
// Grundsatz: Es wird immer eine Kopie erzeugt, das gespeicherte Rezept bleibt unberührt.

export const UMRECHNUNGS_HINWEIS =
  "Zahlen in Zutatennamen und Zubereitung sowie Garzeiten sind nicht umgerechnet.";

const BRUECHE = [
  [0, ""], [1 / 8, "⅛"], [1 / 4, "¼"], [1 / 3, "⅓"], [1 / 2, "½"],
  [2 / 3, "⅔"], [3 / 4, "¾"], [1, ""],
];
const BRUCH_WERTE = { "½": 1 / 2, "¼": 1 / 4, "¾": 3 / 4, "⅓": 1 / 3, "⅔": 2 / 3, "⅛": 1 / 8 };
const BRUCH_TOLERANZ = 0.03; // höchstens 3 % Abweichung, sonst Kommazahl

// Reihenfolge ist wichtig: erst die längeren Schreibweisen.
const ZAHL = [
  "\\d+\\s+\\d+\\s*/\\s*\\d+",          // 1 1/2
  "\\d+\\s*/\\s*\\d+",                  // 1/2
  "(?:\\d+\\s*)?[½¼¾⅓⅔⅛]",              // ½, 1½
  "[1-9]\\d{0,2}(?:\\.\\d{3})+(?:,\\d+)?", // 1.000 (Tausenderpunkt)
  "\\d+(?:[.,]\\d+)?",                  // 3, 1,5, 0.5
].join("|");

const MENGE_MUSTER = new RegExp(
  "^((?:(?:ca\\.?|circa|etwa|je|gut|knapp)\\s*)?)" + // Vorsatz
  `(${ZAHL})` +
  `(?:(\\s*(?:-|–|—|bis)\\s*)(${ZAHL}))?$`,           // Bereich
  "i"
);

const ENTHAELT_ZAHL = /[\d½¼¾⅓⅔⅛]/;
const ENTHAELT_ZAHLWORT = /(^|\s)(ein|eine|einen|einem|zwei|drei|vier|fünf|sechs|halb|halbe|halben|halber|halbes|viertel|dutzend)(?=\s|$)/i;

function leseZahl(text) {
  const t = text.trim();
  let treffer = t.match(/^(?:(\d+)\s+)?(\d+)\s*\/\s*(\d+)$/);
  if (treffer) return Number(treffer[1] || 0) + Number(treffer[2]) / Number(treffer[3]);
  treffer = t.match(/^(\d+)?\s*([½¼¾⅓⅔⅛])$/);
  if (treffer) return Number(treffer[1] || 0) + BRUCH_WERTE[treffer[2]];
  if (/^[1-9]\d{0,2}(\.\d{3})+(,\d+)?$/.test(t)) return Number(t.replace(/\./g, "").replace(",", "."));
  return Number(t.replace(",", "."));
}

function alsKommazahl(wert) {
  const gerundet = Math.round(wert * 100) / 100;
  // Eine vorhandene Menge darf nie als 0 erscheinen.
  return String(gerundet || Number(wert.toPrecision(1))).replace(".", ",");
}

export function formatiereZahl(wert) {
  if (wert >= 10) return String(Math.round(wert));
  const ganze = Math.floor(wert);
  const rest = wert - ganze;
  const [bruchWert, zeichen] = BRUECHE.reduce((beste, b) =>
    Math.abs(b[0] - rest) < Math.abs(beste[0] - rest) ? b : beste);
  if (Math.abs(bruchWert - rest) <= wert * BRUCH_TOLERANZ) {
    if (bruchWert === 1) return String(ganze + 1);
    if (zeichen) return `${ganze || ""}${zeichen}`;
    if (ganze) return String(ganze);
  }
  return alsKommazahl(wert);
}

// Liefert { text, offen }. "offen" heißt: Da steht eine Mengenangabe, die nicht
// umgerechnet wurde und deshalb gekennzeichnet werden muss.
export function skaliereMenge(menge, faktor) {
  const original = String(menge ?? "").trim();
  if (!original || faktor === 1) return { text: original, offen: false };

  const treffer = original.match(MENGE_MUSTER);
  if (treffer) {
    const [, vorsatz, erste, trenner, zweite] = treffer;
    const werte = [erste, zweite].filter(Boolean).map(leseZahl);
    if (werte.every((w) => Number.isFinite(w) && w > 0)) {
      let text = vorsatz + formatiereZahl(werte[0] * faktor);
      if (zweite) text += trenner + formatiereZahl(werte[1] * faktor);
      return { text, offen: false };
    }
  }
  return { text: original, offen: ENTHAELT_ZAHL.test(original) || ENTHAELT_ZAHLWORT.test(original) };
}

function skaliereZutat(zutat, faktor) {
  const { text, offen } = skaliereMenge(zutat.Menge, faktor);
  // Ohne Mengenfeld kann die Menge im Einheitenfeld stehen ("eine Handvoll").
  const einheit = String(zutat.Einheit ?? "").replace(/ein bisschen/i, "");
  const mengeInEinheit = !text && (ENTHAELT_ZAHL.test(einheit) || ENTHAELT_ZAHLWORT.test(einheit));
  return { ...zutat, Menge: text, offen: offen || mengeInEinheit };
}

export function basisPortionen(rezept) {
  const zahl = Number(rezept.Portionen);
  return Number.isFinite(zahl) && zahl > 0 ? zahl : null;
}

// Gibt bei unveränderter Portionenzahl das Rezept selbst zurück, sonst eine Kopie
// mit umgerechneten Zutaten und dem Merkfeld "UmgerechnetVon".
export function skaliereRezept(rezept, portionen) {
  const basis = basisPortionen(rezept);
  if (!basis || !portionen || portionen === basis) return rezept;
  return {
    ...rezept,
    Portionen: portionen,
    UmgerechnetVon: basis,
    Zutaten: (rezept.Zutaten || []).map((z) => skaliereZutat(z, portionen / basis)),
  };
}

export function zutatText(zutat) {
  const text = [zutat.Menge, zutat.Einheit, zutat.Name].filter(Boolean).join(" ");
  return zutat.offen ? `${text} (nicht umgerechnet)` : text;
}
