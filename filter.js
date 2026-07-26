export const KATEGORIEN = [
  "Vorspeise", "Hauptgericht", "Dessert", "Backen", "Getränk", "Beilage", "Sonstiges",
];

export function applyFilters(rezepte, kriterien) {
  const suchtext = (kriterien.suchtext || "").trim().toLowerCase();
  const kategorie = kriterien.kategorie || "";
  const schwierigkeit = kriterien.schwierigkeit || "";
  const tag = (kriterien.tag || "").trim().toLowerCase();

  return rezepte.filter((r) => {
    if (kategorie && r.Kategorie !== kategorie) return false;
    if (schwierigkeit && r.Schwierigkeit !== schwierigkeit) return false;

    if (tag) {
      const tags = (r.Tags || []).map((t) => t.toLowerCase());
      if (!tags.some((t) => t.includes(tag))) return false;
    }

    if (suchtext) {
      const titelTreffer = (r.Titel || "").toLowerCase().includes(suchtext);
      const zutatenTreffer = (r.Zutaten || []).some((z) =>
        (z.Name || "").toLowerCase().includes(suchtext)
      );
      const tagsTreffer = (r.Tags || []).some((t) =>
        t.toLowerCase().includes(suchtext)
      );
      if (!titelTreffer && !zutatenTreffer && !tagsTreffer) return false;
    }

    return true;
  });
}

export function sammleTagVorschlaege(rezepte) {
  const alle = new Set();
  for (const r of rezepte) {
    for (const t of r.Tags || []) alle.add(t);
  }
  return [...alle].sort((a, b) => a.localeCompare(b, "de"));
}
