import {
  Document, Packer, Paragraph, TextRun, HeadingLevel, ImageRun,
  TextWrappingType, TextWrappingSide,
  HorizontalPositionAlign, HorizontalPositionRelativeFrom,
  VerticalPositionAlign, VerticalPositionRelativeFrom,
} from "https://cdn.jsdelivr.net/npm/docx@8/build/index.js";

import { zutatText, UMRECHNUNGS_HINWEIS } from "./portionen.js";

// Bounding-Box fürs Foto: 70x70mm bei 96dpi angenommen (docx erwartet Pixel-Maße),
// bewusst kleiner als die geforderte 1/4-A4-Obergrenze, damit es wirklich als
// Ecke-oben-rechts wirkt statt als halbe Seite.
const FOTO_MAX_PX = 265;
const EMU_ABSTAND = 91440; // 0.1 Zoll Abstand zwischen Bild und Text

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

function bildeMetaZeile(r) {
  const teile = [];
  if (r.Autor) teile.push(`Autor: ${r.Autor}`);
  if (r.Kategorie) teile.push(`Kategorie: ${r.Kategorie}`);
  if (r.Portionen) {
    const vermerk = r.UmgerechnetVon ? ` (umgerechnet von ${r.UmgerechnetVon})` : "";
    teile.push(`Portionen: ${r.Portionen}${vermerk}`);
  }
  if (r.Zubereitungszeit) teile.push(`Zubereitungszeit: ${r.Zubereitungszeit} Min.`);
  if (r.Schwierigkeit) teile.push(`Schwierigkeit: ${r.Schwierigkeit}`);
  return teile.join("  ·  ");
}

async function bildeRezeptAbsaetze(r, istErstesRezept) {
  const absaetze = [];
  let bildRun = null;

  if (r.Foto) {
    try {
      const { data, width, height } = await ladeBildDaten(r.Foto);
      bildRun = new ImageRun({
        data,
        transformation: { width, height },
        floating: {
          horizontalPosition: {
            relative: HorizontalPositionRelativeFrom.COLUMN,
            align: HorizontalPositionAlign.RIGHT,
          },
          verticalPosition: {
            relative: VerticalPositionRelativeFrom.PARAGRAPH,
            align: VerticalPositionAlign.TOP,
          },
          wrap: { type: TextWrappingType.SQUARE, side: TextWrappingSide.LEFT },
          margins: {
            left: EMU_ABSTAND, right: 0, top: 0, bottom: EMU_ABSTAND,
          },
        },
      });
    } catch (fehler) {
      console.error(`Foto für "${r.Titel}" konnte nicht geladen werden:`, fehler);
    }
  }

  absaetze.push(new Paragraph({
    heading: HeadingLevel.HEADING_1,
    pageBreakBefore: !istErstesRezept,
    children: [
      ...(bildRun ? [bildRun] : []),
      new TextRun(r.Titel || "Ohne Titel"),
    ],
  }));

  const metaZeile = bildeMetaZeile(r);
  if (metaZeile) {
    absaetze.push(new Paragraph({ children: [new TextRun({ text: metaZeile, italics: true })] }));
  }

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
    for (const zeile of r.Zubereitung.split("\n")) {
      if (zeile.trim()) absaetze.push(new Paragraph({ text: zeile }));
    }
  }

  if (r.Tags && r.Tags.length) {
    absaetze.push(new Paragraph({ text: `Tags: ${r.Tags.join(", ")}`, spacing: { before: 200 } }));
  }
  if (r.Quelle) {
    absaetze.push(new Paragraph({ text: `Quelle: ${r.Quelle}` }));
  }
  if (r.Notizen) {
    absaetze.push(new Paragraph({ children: [new TextRun({ text: "Notizen", bold: true })], spacing: { before: 200 } }));
    for (const zeile of r.Notizen.split("\n")) {
      if (zeile.trim()) absaetze.push(new Paragraph({ text: zeile }));
    }
  }

  return absaetze;
}

function dateinameAusTitel(titel) {
  const bereinigt = (titel || "").replace(/[\\/:*?"<>|]/g, "").trim();
  return bereinigt || "Rezept";
}

export async function exportRecipesToDocx(rezepte) {
  if (!rezepte.length) {
    alert("Keine Rezepte in der aktuellen Auswahl zum Exportieren.");
    return;
  }

  const alleAbsaetze = [];
  for (let i = 0; i < rezepte.length; i++) {
    const absaetze = await bildeRezeptAbsaetze(rezepte[i], i === 0);
    alleAbsaetze.push(...absaetze);
  }

  const doc = new Document({
    styles: {
      default: {
        document: { run: { font: "Verdana", size: 28 } }, // 28 Halbpunkte = 14pt
      },
    },
    sections: [{
      properties: {
        page: {
          size: { width: "210mm", height: "297mm" },
          margin: { top: "20mm", right: "20mm", bottom: "20mm", left: "20mm" },
        },
      },
      children: alleAbsaetze,
    }],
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
