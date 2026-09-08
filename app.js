import { initializeApp } from "https://www.gstatic.com/firebasejs/12.16.0/firebase-app.js";
import {
  getFirestore, collection, getDocs, addDoc, updateDoc, deleteDoc, doc, serverTimestamp,
} from "https://www.gstatic.com/firebasejs/12.16.0/firebase-firestore.js";
import {
  getStorage, ref, uploadBytes, getDownloadURL, deleteObject,
} from "https://www.gstatic.com/firebasejs/12.16.0/firebase-storage.js";

import { firebaseConfig } from "./firebase-config.js";
import { KATEGORIEN, applyFilters, sammleTagVorschlaege } from "./filter.js";
import { exportRecipesToDocx } from "./export.js";
import { downloadManualBackup } from "./backup-manual.js";
import { importRezeptAusPdf } from "./import.js";

const app = initializeApp(firebaseConfig);
const db = getFirestore(app);
const storage = getStorage(app);

let alleRezepte = [];
let aktuelleAuswahl = [];
let bearbeitetesFotoUrl = "";
let aktuellesDetailRezept = null;

function escapeHtml(text) {
  return String(text ?? "").replace(/[&<>"']/g, (zeichen) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[zeichen]));
}

const el = (id) => document.getElementById(id);
const grid = el("rezept-grid");
const formDialog = el("rezept-form-dialog");
const detailDialog = el("rezept-detail-dialog");
const form = el("rezept-form");
const zutatenListe = el("zutaten-liste");

function populateKategorieSelects() {
  for (const select of [el("filter-kategorie"), el("feld-kategorie")]) {
    for (const kategorie of KATEGORIEN) {
      const option = document.createElement("option");
      option.value = kategorie;
      option.textContent = kategorie;
      select.appendChild(option);
    }
  }
}

async function ladeRezepte() {
  grid.innerHTML = '<p id="lade-hinweis">Lade Rezepte …</p>';
  const snapshot = await getDocs(collection(db, "rezepte"));
  alleRezepte = snapshot.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (a.Titel || "").localeCompare(b.Titel || "", "de"));

  const tagDatalist = el("tag-vorschlaege");
  tagDatalist.innerHTML = "";
  for (const tag of sammleTagVorschlaege(alleRezepte)) {
    const option = document.createElement("option");
    option.value = tag;
    tagDatalist.appendChild(option);
  }

  wendeFilterAn();
}

function wendeFilterAn() {
  aktuelleAuswahl = applyFilters(alleRezepte, {
    suchtext: el("suchfeld").value,
    kategorie: el("filter-kategorie").value,
    schwierigkeit: el("filter-schwierigkeit").value,
    tag: el("filter-tag").value,
  });
  renderGrid(aktuelleAuswahl);
}

function renderGrid(rezepte) {
  if (!rezepte.length) {
    grid.innerHTML = '<p id="lade-hinweis">Keine Rezepte gefunden.</p>';
    return;
  }
  grid.innerHTML = "";
  for (const r of rezepte) {
    const kachel = document.createElement("div");
    kachel.className = "rezept-kachel";
    kachel.innerHTML = `
      ${r.Foto ? `<img src="${escapeHtml(r.Foto)}" alt="${escapeHtml(r.Titel)}" loading="lazy">` : `<div class="kachel-platzhalter">🍽️</div>`}
      <div class="kachel-info">
        <h3>${escapeHtml(r.Titel) || "Ohne Titel"}</h3>
        <div class="kachel-meta">
          ${r.Kategorie ? `<span>${escapeHtml(r.Kategorie)}</span>` : ""}
          ${r.Schwierigkeit ? `<span>${escapeHtml(r.Schwierigkeit)}</span>` : ""}
        </div>
      </div>
    `;
    kachel.addEventListener("click", () => zeigeDetail(r));
    grid.appendChild(kachel);
  }
}

function addZutatZeile(menge = "", einheit = "", name = "") {
  const zeile = document.createElement("div");
  zeile.className = "zutat-zeile";
  zeile.innerHTML = `
    <span class="zutat-griff" title="Ziehen zum Umsortieren">⠿</span>
    <input type="text" class="zutat-menge" placeholder="Menge" value="${escapeHtml(menge)}">
    <input type="text" class="zutat-einheit" placeholder="Einheit" value="${escapeHtml(einheit)}">
    <input type="text" class="zutat-name" placeholder="Zutat" value="${escapeHtml(name)}">
    <button type="button" class="zutat-entfernen">✕</button>
  `;
  zeile.querySelector(".zutat-entfernen").addEventListener("click", () => zeile.remove());
  zeile.querySelector(".zutat-griff").addEventListener("pointerdown", (event) => starteZutatZiehen(event, zeile));
  zutatenListe.appendChild(zeile);
}

// Umsortieren per Ziehen (Maus + Touch, wie Zwischenziele bei Google Maps) statt
// nativem HTML5-Drag-and-Drop, da das auf iOS/Mobile-Safari nicht zuverlässig läuft.
let gezogeneZeile = null;

function ermittleZielZeile(y) {
  const zeilen = [...zutatenListe.querySelectorAll(".zutat-zeile:not(.wird-gezogen)")];
  return zeilen.reduce((naechste, zeile) => {
    const box = zeile.getBoundingClientRect();
    const versatz = y - box.top - box.height / 2;
    if (versatz < 0 && (naechste === null || versatz > naechste.versatz)) {
      return { element: zeile, versatz };
    }
    return naechste;
  }, null)?.element ?? null;
}

function platziereGezogeneZeileBei(y) {
  const ziel = ermittleZielZeile(y);
  if (ziel) zutatenListe.insertBefore(gezogeneZeile, ziel);
  else zutatenListe.appendChild(gezogeneZeile);
}

function starteZutatZiehen(event, zeile) {
  event.preventDefault();
  gezogeneZeile = zeile;
  zeile.classList.add("wird-gezogen");

  // Bewegungs-/Loslassen-Listener bewusst an document statt am Griff selbst: Der
  // Griff wandert während des Ziehens per insertBefore an eine neue Stelle im DOM,
  // das bricht in manchen Browsern eine per setPointerCapture gesetzte Bindung ab.
  const beimBewegen = (moveEvent) => platziereGezogeneZeileBei(moveEvent.clientY);
  const beimLoslassen = (upEvent) => {
    platziereGezogeneZeileBei(upEvent.clientY);
    zeile.classList.remove("wird-gezogen");
    gezogeneZeile = null;
    document.removeEventListener("pointermove", beimBewegen);
    document.removeEventListener("pointerup", beimLoslassen);
    document.removeEventListener("pointercancel", beimLoslassen);
  };
  document.addEventListener("pointermove", beimBewegen);
  document.addEventListener("pointerup", beimLoslassen);
  document.addEventListener("pointercancel", beimLoslassen);
}

function sammleZutatenAusFormular() {
  const zeilen = zutatenListe.querySelectorAll(".zutat-zeile");
  const zutaten = [];
  for (const zeile of zeilen) {
    const Menge = zeile.querySelector(".zutat-menge").value.trim();
    const Einheit = zeile.querySelector(".zutat-einheit").value.trim();
    const Name = zeile.querySelector(".zutat-name").value.trim();
    if (Menge || Einheit || Name) zutaten.push({ Menge, Einheit, Name });
  }
  return zutaten;
}

function ladeBildElement(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const bild = new Image();
    bild.onload = () => resolve({ bild, url });
    bild.onerror = reject;
    bild.src = url;
  });
}

async function komprimiereFoto(file) {
  const MAX_DIM = 1600;
  const { bild, url } = await ladeBildElement(file);
  try {
    const skala = Math.min(1, MAX_DIM / Math.max(bild.naturalWidth, bild.naturalHeight));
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

function openForm(rezept, { titelText } = {}) {
  form.reset();
  zutatenListe.innerHTML = "";
  el("foto-vorschau").hidden = true;
  bearbeitetesFotoUrl = "";

  if (rezept) {
    el("form-titel").textContent = titelText || "Rezept bearbeiten";
    el("rezept-id").value = rezept.id || "";
    el("feld-titel").value = rezept.Titel || "";
    el("feld-autor").value = rezept.Autor || "";
    el("feld-kategorie").value = rezept.Kategorie || "";
    el("feld-schwierigkeit").value = rezept.Schwierigkeit || "";
    el("feld-portionen").value = rezept.Portionen || "";
    el("feld-zubereitungszeit").value = rezept.Zubereitungszeit || "";
    el("feld-zubereitung").value = rezept.Zubereitung || "";
    el("feld-tags").value = (rezept.Tags || []).join(", ");
    el("feld-quelle").value = rezept.Quelle || "";
    el("feld-notizen").value = rezept.Notizen || "";
    for (const z of rezept.Zutaten || []) addZutatZeile(z.Menge, z.Einheit, z.Name);
    if (rezept.Foto) {
      bearbeitetesFotoUrl = rezept.Foto;
      el("foto-vorschau").src = rezept.Foto;
      el("foto-vorschau").hidden = false;
    }
  } else {
    el("form-titel").textContent = "Neues Rezept";
    el("rezept-id").value = "";
    addZutatZeile();
  }

  formDialog.showModal();
}

async function speichereRezept() {
  const id = el("rezept-id").value;
  const alteFotoUrl = bearbeitetesFotoUrl;

  const daten = {
    Titel: el("feld-titel").value.trim(),
    Autor: el("feld-autor").value.trim(),
    Kategorie: el("feld-kategorie").value,
    Schwierigkeit: el("feld-schwierigkeit").value,
    Portionen: Number(el("feld-portionen").value) || null,
    Zubereitungszeit: Number(el("feld-zubereitungszeit").value) || null,
    Zutaten: sammleZutatenAusFormular(),
    Zubereitung: el("feld-zubereitung").value.trim(),
    Tags: el("feld-tags").value.split(",").map((t) => t.trim()).filter(Boolean),
    Quelle: el("feld-quelle").value.trim(),
    Notizen: el("feld-notizen").value.trim(),
    Foto: alteFotoUrl,
  };

  const neueDatei = el("feld-foto").files[0];
  if (neueDatei) {
    const komprimiert = await komprimiereFoto(neueDatei);
    const dateiRef = ref(storage, `fotos/${crypto.randomUUID()}.jpg`);
    await uploadBytes(dateiRef, komprimiert);
    daten.Foto = await getDownloadURL(dateiRef);

    if (alteFotoUrl) {
      try { await deleteObject(ref(storage, alteFotoUrl)); }
      catch (fehler) { console.warn("Altes Foto konnte nicht gelöscht werden:", fehler); }
    }
  }

  if (id) {
    await updateDoc(doc(db, "rezepte", id), daten);
  } else {
    await addDoc(collection(db, "rezepte"), { ...daten, ErstelltAm: serverTimestamp() });
  }

  await ladeRezepte();
}

async function loescheRezept(rezept) {
  if (!confirm(`"${rezept.Titel}" wirklich löschen?`)) return;
  if (rezept.Foto) {
    try { await deleteObject(ref(storage, rezept.Foto)); }
    catch (fehler) { console.warn("Foto konnte nicht gelöscht werden:", fehler); }
  }
  await deleteDoc(doc(db, "rezepte", rezept.id));
  detailDialog.close();
  await ladeRezepte();
}

function zeigeDetail(rezept) {
  aktuellesDetailRezept = rezept;
  const zutatenHtml = (rezept.Zutaten || [])
    .map((z) => `<li>${escapeHtml([z.Menge, z.Einheit, z.Name].filter(Boolean).join(" "))}</li>`)
    .join("");
  const tagsHtml = (rezept.Tags || []).map((t) => `<span>${escapeHtml(t)}</span>`).join("");

  el("detail-inhalt").innerHTML = `
    ${rezept.Foto ? `<img src="${escapeHtml(rezept.Foto)}" alt="${escapeHtml(rezept.Titel)}">` : ""}
    <h2>${escapeHtml(rezept.Titel) || "Ohne Titel"}</h2>
    <p class="kachel-meta">
      ${rezept.Autor ? `<span>Autor: ${escapeHtml(rezept.Autor)}</span>` : ""}
      ${rezept.Kategorie ? `<span>${escapeHtml(rezept.Kategorie)}</span>` : ""}
      ${rezept.Schwierigkeit ? `<span>${escapeHtml(rezept.Schwierigkeit)}</span>` : ""}
      ${rezept.Portionen ? `<span>${escapeHtml(rezept.Portionen)} Portionen</span>` : ""}
      ${rezept.Zubereitungszeit ? `<span>${escapeHtml(rezept.Zubereitungszeit)} Min.</span>` : ""}
    </p>
    ${zutatenHtml ? `<h3>Zutaten</h3><ul class="detail-zutaten">${zutatenHtml}</ul>` : ""}
    ${rezept.Zubereitung ? `<h3>Zubereitung</h3><p class="detail-zubereitung">${escapeHtml(rezept.Zubereitung)}</p>` : ""}
    ${tagsHtml ? `<p class="detail-tags">${tagsHtml}</p>` : ""}
    ${rezept.Quelle ? `<p>Quelle: ${escapeHtml(rezept.Quelle)}</p>` : ""}
    ${rezept.Notizen ? `<p>Notizen: ${escapeHtml(rezept.Notizen)}</p>` : ""}
  `;
  detailDialog.showModal();
}

function initialisiereFeldLoeschen() {
  for (const button of document.querySelectorAll(".feld-loeschen")) {
    const input = el(button.dataset.target);
    const aktualisiereSichtbarkeit = () => { button.hidden = !input.value; };
    aktualisiereSichtbarkeit();
    input.addEventListener("input", aktualisiereSichtbarkeit);
    button.addEventListener("click", () => {
      input.value = "";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.focus();
    });
  }
}

populateKategorieSelects();
initialisiereFeldLoeschen();
ladeRezepte();

el("suchfeld").addEventListener("input", wendeFilterAn);
el("filter-kategorie").addEventListener("change", wendeFilterAn);
el("filter-schwierigkeit").addEventListener("change", wendeFilterAn);
el("filter-tag").addEventListener("input", wendeFilterAn);
el("btn-aktualisieren").addEventListener("click", ladeRezepte);

el("btn-neues-rezept").addEventListener("click", () => openForm(null));

el("btn-pdf-import").addEventListener("click", () => el("feld-pdf-import").click());
el("feld-pdf-import").addEventListener("change", async () => {
  const datei = el("feld-pdf-import").files[0];
  el("feld-pdf-import").value = "";
  if (!datei) return;
  const button = el("btn-pdf-import");
  const urspruenglicherText = button.textContent;
  button.disabled = true;
  button.textContent = "⏳ Analysiere PDF …";
  try {
    const erkannteDaten = await importRezeptAusPdf(datei);
    openForm(erkannteDaten, { titelText: "Neues Rezept (aus PDF importiert – bitte prüfen)" });
  } catch (fehler) {
    console.error("PDF-Import fehlgeschlagen:", fehler);
    alert("PDF-Import fehlgeschlagen: " + fehler.message);
  } finally {
    button.disabled = false;
    button.textContent = urspruenglicherText;
  }
});
el("btn-zutat-hinzufuegen").addEventListener("click", () => addZutatZeile());
el("btn-form-abbrechen").addEventListener("click", () => formDialog.close());

el("feld-foto").addEventListener("change", () => {
  const datei = el("feld-foto").files[0];
  if (!datei) return;
  el("foto-vorschau").src = URL.createObjectURL(datei);
  el("foto-vorschau").hidden = false;
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const speichernButton = el("btn-form-speichern");
  speichernButton.disabled = true;
  try {
    await speichereRezept();
    formDialog.close();
  } catch (fehler) {
    console.error("Rezept konnte nicht gespeichert werden:", fehler);
    alert("Speichern fehlgeschlagen: " + fehler.message);
  } finally {
    speichernButton.disabled = false;
  }
});

el("btn-detail-schliessen").addEventListener("click", () => detailDialog.close());
el("btn-detail-loeschen").addEventListener("click", () => loescheRezept(aktuellesDetailRezept));
el("btn-detail-bearbeiten").addEventListener("click", () => {
  detailDialog.close();
  openForm(aktuellesDetailRezept);
});

el("btn-detail-export").addEventListener("click", async () => {
  const button = el("btn-detail-export");
  button.disabled = true;
  try {
    await exportRecipesToDocx([aktuellesDetailRezept]);
  } catch (fehler) {
    console.error("Export fehlgeschlagen:", fehler);
    alert("Export fehlgeschlagen: " + fehler.message);
  } finally {
    button.disabled = false;
  }
});

el("btn-export").addEventListener("click", async () => {
  const button = el("btn-export");
  button.disabled = true;
  try {
    await exportRecipesToDocx(aktuelleAuswahl);
  } catch (fehler) {
    console.error("Export fehlgeschlagen:", fehler);
    alert("Export fehlgeschlagen: " + fehler.message);
  } finally {
    button.disabled = false;
  }
});

el("btn-backup").addEventListener("click", async () => {
  const button = el("btn-backup");
  button.disabled = true;
  try {
    await downloadManualBackup(alleRezepte);
  } catch (fehler) {
    console.error("Backup fehlgeschlagen:", fehler);
    alert("Backup fehlgeschlagen: " + fehler.message);
  } finally {
    button.disabled = false;
  }
});
