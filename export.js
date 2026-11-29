import {
  Document, Packer, Paragraph, TextRun, HeadingLevel, ImageRun, AlignmentType,
  Table, TableRow, TableCell, TableLayoutType, WidthType, BorderStyle,
} from "https://cdn.jsdelivr.net/npm/docx@8/build/index.js";

import { zutatText, UMRECHNUNGS_HINWEIS } from "./portionen.js";

// Bounding-Box fürs Foto: 70x70mm bei 96dpi angenommen (docx erwartet Pixel-Maße),
// bewusst kleiner als die geforderte 1/4-A4-Obergrenze, damit es wirklich als
// Ecke-oben-rechts wirkt statt als halbe Seite.
const FOTO_MAX_PX = 265;
// Maße in Twips (1/1440 Zoll): A4-Breite minus je 20mm Rand = 170mm.
const SATZBREITE = 9638;
const TWIPS_JE_PIXEL = 15;
const FOTO_ABSTAND = 144; // 0,1 Zoll Abstand zwischen Titelspalte und Foto

const KEIN_RAHMEN = { style: BorderStyle.NONE, size: 0, color: "FFFFFF" };
const RAHMENLOS = { top: KEIN_RAHMEN, bottom: KEIN_RAHMEN, left: KEIN_RAHMEN, right: KEIN_RAHMEN };
const OHNE_INNENRAND = { marginUnitType: WidthType.DXA, top: 0, bottom: 0, left: 0, right: 0 };

async function ladeBildDaten(url) {
  const antwort = await fetch(url);
  const blob = await antwort.blob();
  const objectUrl = URL.createObjectURL(blob);
  try {
    const { naturalWidth, naturalHeight } = await new Promise((resolve, reject) => {
      const bild = new Image();
      bild.onload = () => resolve(bild);
      bild.onerror = reject;
      bild.src = objectUrl;
    });
    const skalierung = Math.min(1, FOTO_MAX_PX / naturalWidth, FOTO_MAX_PX / naturalHeight);
    const data = await blob.arrayBuffer();
    return {
      data,
      width: Math.round(naturalWidth * skalierung),
      height: Math.round(naturalHeight * skalierung),
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function bildeMetaZeilen(r) {
  const zeilen = [];
  if (r.Autor) zeilen.push(`Autor: ${r.Autor}`);
  if (r.Kategorie) zeilen.push(`Kategorie: ${r.Kategorie}`);
  if (r.Portionen) {
    const vermerk = r.UmgerechnetVon ? ` (umgerechnet von ${r.UmgerechnetVon})` : "";
    zeilen.push(`Portionen: ${r.Portionen}${vermerk}`);
  }
  if (r.Zubereitungszeit) zeilen.push(`Zubereitungszeit: ${r.Zubereitungszeit} Min.`);
  if (r.Schwierigkeit) zeilen.push(`Schwierigkeit: ${r.Schwierigkeit}`);
  return zeilen;
}

function bildeKopfText(r) {
  return [
    new Paragraph({
      heading: HeadingLevel.HEADING_1,
      alignment: AlignmentType.CENTER,
      children: [new TextRun({ text: r.Titel || "Ohne Titel", bold: true })],
    }),
    new Paragraph({ heading: HeadingLevel.HEADING_1 }),
    ...bildeMetaZeilen(r).map((zeile) =>
      new Paragraph({ children: [new TextRun({ text: zeile, italics: true })] })),
  ];
}

function bildeZelle(breite, absaetze) {
  return new TableCell({
    width: { size: breite, type: WidthType.DXA },
    margins: OHNE_INNENRAND,
    borders: RAHMENLOS,
    children: absaetze,
  });
}

// Unsichtbare Tabelle: links Titel und Angaben, rechts oben das Foto. So beginnt
// alles Folgende immer unterhalb des Fotos, egal wie viele Angaben es gibt.
function bildeKopfMitFoto(r, { data, width, height }) {
  const rechts = width * TWIPS_JE_PIXEL + FOTO_ABSTAND;
  const links = SATZBREITE - rechts;
  return new Table({
    columnWidths: [links, rechts],
    width: { size: SATZBREITE, type: WidthType.DXA },
    layout: TableLayoutType.FIXED,
    margins: OHNE_INNENRAND,
    borders: { ...RAHMENLOS, insideHorizontal: KEIN_RAHMEN, insideVertical: KEIN_RAHMEN },
    rows: [new TableRow({
      children: [
        bildeZelle(links, bildeKopfText(r)),
        bildeZelle(rechts, [new Paragraph({
          alignment: AlignmentType.RIGHT,
          children: [new ImageRun({ data, transformation: { width, height } })],
        })]),
      ],
    })],
  });
}

// Freitext (Zubereitung, Notizen) zeilengenau übernehmen: Leerzeilen bleiben wie
// in der App erhalten, gekappt wird nur ganz am Anfang und ganz am Ende.
function bildeFreitextAbsaetze(text) {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/^\s*\n/, "")
    .trimEnd()
    .split("\n")
    .map((zeile) => new Paragraph({ text: zeile.trimEnd() }));
}

async function bildeRezeptAbsaetze(r, mitBild) {
  let bild = null;

  if (mitBild && r.Foto) {
    try {
      bild = await ladeBildDaten(r.Foto);
    } catch (fehler) {
      console.error(`Foto für "${r.Titel}" konnte nicht geladen werden:`, fehler);
    }
  }

  const absaetze = bild ? [bildeKopfMitFoto(r, bild)] : bildeKopfText(r);

  // Leerzeile zwischen Kopf und Rezept.
  absaetze.push(new Paragraph({ spacing: { before: 200 } }));

  if (r.Zutaten && r.Zutaten.length) {
    absaetze.push(new Paragraph({ children: [new TextRun({ text: "Zutaten", bold: true })], spacing: { before: 200 } }));
    for (const z of r.Zutaten) {
      absaetze.push(new Paragraph({ text: zutatText(z), bullet: { level: 0 } }));
    }
    if (r.UmgerechnetVon) {
      absaetze.push(new Paragraph({ children: [new TextRun({ text: UMRECHNUNGS_HINWEIS, italics: true })] }));
    }
  }

  if (r.Zubereitung) {
    absaetze.push(new Paragraph({ children: [new TextRun({ text: "Zubereitung", bold: true })], spacing: { before: 200 } }));
    absaetze.push(...bildeFreitextAbsaetze(r.Zubereitung));
  }

  if (r.Tags && r.Tags.length) {
    absaetze.push(new Paragraph({ text: `Tags: ${r.Tags.join(", ")}`, spacing: { before: 200 } }));
  }
  if (r.Quelle) {
    // Ohne Tags braucht die Quelle selbst den Abstand zur Zubereitung.
    const spacing = r.Tags && r.Tags.length ? undefined : { before: 200 };
    absaetze.push(new Paragraph({ text: `Quelle: ${r.Quelle}`, spacing }));
  }
  if (r.Notizen) {
    absaetze.push(new Paragraph({ children: [new TextRun({ text: "Notizen", bold: true })], spacing: { before: 200 } }));
    absaetze.push(...bildeFreitextAbsaetze(r.Notizen));
  }

  return absaetze;
}

function dateinameAusTitel(titel) {
  const bereinigt = (titel || "").replace(/[\\/:*?"<>|]/g, "").trim();
  return bereinigt || "Rezept";
}

export async function exportRecipesToDocx(rezepte, { mitBild = true } = {}) {
  if (!rezepte.length) {
    alert("Keine Rezepte in der aktuellen Auswahl zum Exportieren.");
    return;
  }

  // Jedes Rezept ist ein eigener Abschnitt und beginnt damit auf einer neuen Seite.
  // (Ein Seitenumbruch am Titel wirkt in Word nicht, wenn er in einer Tabelle steht.)
  const abschnitte = [];
  for (const rezept of rezepte) {
    abschnitte.push({
      properties: {
        page: {
          size: { width: "210mm", height: "297mm" },
          margin: { top: "20mm", right: "20mm", bottom: "20mm", left: "20mm" },
        },
      },
      children: await bildeRezeptAbsaetze(rezept, mitBild),
    });
  }

  const doc = new Document({
    styles: {
      default: {
        document: { run: { font: "Verdana", size: 28 } }, // 28 Halbpunkte = 14pt
      },
    },
    sections: abschnitte,
  });

  const blob = await Packer.toBlob(doc);
  const dateiname = rezepte.length === 1
    ? `${dateinameAusTitel(rezepte[0].Titel)}.docx`
    : `Mampf-Rezepte-${new Date().toISOString().slice(0, 10)}.docx`;
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = dateiname;
  link.click();
  URL.revokeObjectURL(link.href);
}
