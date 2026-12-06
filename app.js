import { initializeApp } from "https://www.gstatic.com/firebasejs/12.16.0/firebase-app.js";
import {
  getFirestore, collection, getDocs, getDoc, addDoc, updateDoc, deleteDoc, doc, setDoc,
  serverTimestamp, Timestamp,
} from "https://www.gstatic.com/firebasejs/12.16.0/firebase-firestore.js";
import {
  getStorage, ref, uploadBytes, uploadString, getDownloadURL, deleteObject,
} from "https://www.gstatic.com/firebasejs/12.16.0/firebase-storage.js";

import { firebaseConfig } from "./firebase-config.js";
import { KATEGORIEN, applyFilters, sammleTagVorschlaege } from "./filter.js";
import { exportRecipesToDocx } from "./export.js";
import { downloadManualBackup } from "./backup-manual.js";
import { importRezept } from "./import.js";
import { verkleinereFoto } from "./bildwerkzeuge.js";
import { leseMampfDatei, planeImport } from "./datenimport.js";
import { basisPortionen, skaliereRezept, zutatText, UMRECHNUNGS_HINWEIS } from "./portionen.js";

const app = initializeApp(firebaseConfig);
const db = getFirestore(app);
const storage = getStorage(app);

let alleRezepte = [];
let aktuelleAuswahl = [];
let bearbeitetesFotoUrl = "";
let aktuellesDetailRezept = null;
let angezeigtePortionen = null; // nur Anzeige in der Detailansicht, wird nie gespeichert
let aktuellerImportPlan = null;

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
  aktualisiereMenueKnopf();
}

// Zeigt am Menueknopf, wie viele der eingeklappten Filter aktiv sind - sonst
// scheinen bei zugeklapptem Menue Rezepte zu fehlen.
function aktualisiereMenueKnopf() {
  const aktiv = ["filter-kategorie", "filter-schwierigkeit", "filter-tag"]
    .filter((id) => el(id).value.trim()).length;
  el("btn-menue").textContent = aktiv ? `☰ Menü (${aktiv})` : "☰ Menü";
}

function setzeMenue(offen) {
  document.querySelector(".kopfleiste").classList.toggle("menue-offen", offen);
  el("btn-menue").setAttribute("aria-expanded", String(offen));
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

let zutatZeilenZaehler = 0;

function addZutatZeile(menge = "", einheit = "", name = "") {
  const zeile = document.createElement("div");
  zeile.className = "zutat-zeile";
  // Eindeutige Namen und autocomplete="off": Sonst setzt iOS-Safari in eine neue Zeile die
  // Eingaben der vorigen ein, weil alle Zutatenfelder für den Browser gleich aussehen.
  const nr = ++zutatZeilenZaehler;
  zeile.innerHTML = `
    <span class="zutat-griff" title="Ziehen zum Umsortieren">⠿</span>
    <input type="text" class="zutat-menge" name="zutat-menge-${nr}" placeholder="Menge" autocomplete="off" value="${escapeHtml(menge)}">
    <input type="text" class="zutat-einheit" name="zutat-einheit-${nr}" placeholder="Einheit" autocomplete="off" value="${escapeHtml(einheit)}">
    <input type="text" class="zutat-name" name="zutat-name-${nr}" placeholder="Zutat" autocomplete="off" value="${escapeHtml(name)}">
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
    const komprimiert = await verkleinereFoto(neueDatei);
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
    return id;
  }
  const neu = await addDoc(collection(db, "rezepte"), { ...daten, ErstelltAm: serverTimestamp() });
  return neu.id;
}

// Fragt vor dem Word-Export nach dem Bild. Liefert true (mit), false (ohne) oder
// null (abgebrochen). Ohne ein einziges Foto in der Auswahl entfällt die Frage.
function frageBildWahl(rezepte) {
  if (!rezepte.some((r) => r.Foto)) return Promise.resolve(true);
  const dialog = el("export-bild-dialog");
  dialog.returnValue = ""; // sonst gilt nach Esc die Antwort vom letzten Mal
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.addEventListener("close", () => {
      resolve(dialog.returnValue ? dialog.returnValue === "mit" : null);
    }, { once: true });
  });
}

async function exportiereAlsWord(rezepte) {
  const mitBild = await frageBildWahl(rezepte);
  if (mitBild === null) return;
  await exportRecipesToDocx(rezepte, { mitBild });
}

// --- Hinweis, wenn jemand anderes dasselbe Rezept gerade bearbeitet ---------------------
// Beim Öffnen zum Bearbeiten legt die App in der Sammlung "bearbeitung" eine kleine
// Markierung an (Rezept-id als Dokument-id, zufällige Tab-Kennung, Zeit). Sie gilt
// 15 Minuten und wird beim Speichern und Abbrechen entfernt. Die Rezepte selbst
// bleiben unberührt, Lesen ist nie betroffen.
const MARKIERUNG_GILT_MS = 15 * 60 * 1000;
const MARKIERUNG_ABFRAGE_MS = 3000;
const sitzungImSpeicher = crypto.randomUUID();
let eigeneMarkierungId = null;

// Pro Browser-Tab eine feste Kennung; die Seite neu zu laden ändert sie nicht.
function meineSitzungsId() {
  try {
    let id = sessionStorage.getItem("mampf-sitzung");
    if (!id) {
      id = sitzungImSpeicher;
      sessionStorage.setItem("mampf-sitzung", id);
    }
    return id;
  } catch {
    return sitzungImSpeicher;
  }
}

function mitZeitlimit(versprechen, ms) {
  return Promise.race([
    versprechen,
    new Promise((_, nein) => setTimeout(() => nein(new Error("Zeitüberschreitung")), ms)),
  ]);
}

// Bei jedem Fehler (offline, zu langsam) gilt: kein Hinweis, Bearbeiten geht trotzdem.
async function jemandAndererBearbeitet(rezeptId) {
  try {
    const snap = await mitZeitlimit(getDoc(doc(db, "bearbeitung", rezeptId)), MARKIERUNG_ABFRAGE_MS);
    if (!snap.exists()) return false;
    const markierung = snap.data();
    if (markierung.sitzung === meineSitzungsId()) return false;
    const seit = markierung.seit?.toMillis?.() ?? 0;
    return Date.now() - seit < MARKIERUNG_GILT_MS;
  } catch (fehler) {
    console.warn("Bearbeitungs-Hinweis nicht prüfbar, Bearbeiten geht trotzdem:", fehler);
    return false;
  }
}

function setzeMarkierung(rezeptId) {
  eigeneMarkierungId = rezeptId;
  setDoc(doc(db, "bearbeitung", rezeptId), { sitzung: meineSitzungsId(), seit: serverTimestamp() })
    .catch((fehler) => console.warn("Bearbeitungs-Markierung nicht gesetzt:", fehler));
}

// Entfernt nur die eigene Markierung, nie die eines anderen.
async function entferneMarkierung() {
  const rezeptId = eigeneMarkierungId;
  eigeneMarkierungId = null;
  if (!rezeptId) return;
  try {
    const referenz = doc(db, "bearbeitung", rezeptId);
    const snap = await getDoc(referenz);
    if (snap.exists() && snap.data().sitzung === meineSitzungsId()) await deleteDoc(referenz);
  } catch (fehler) {
    console.warn("Bearbeitungs-Markierung nicht entfernt (läuft von selbst ab):", fehler);
  }
}

// Liefert true bei "Trotzdem bearbeiten", sonst false (Abbrechen oder Esc).
function frageTrotzdemBearbeiten() {
  const dialog = el("bearbeitung-warnung-dialog");
  dialog.returnValue = ""; // sonst gilt nach Esc die Antwort vom letzten Mal
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.addEventListener("close", () => resolve(dialog.returnValue === "trotzdem"), { once: true });
  });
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

let meldungsUhr = null;

function zeigeDetailMeldung(text) {
  const meldung = el("detail-meldung");
  clearTimeout(meldungsUhr);
  meldung.textContent = text;
  meldung.hidden = !text;
  if (text) meldungsUhr = setTimeout(() => { meldung.hidden = true; }, 3000);
}

function zeigeDetail(rezept, { meldung = "" } = {}) {
  zeigeDetailMeldung(meldung);
  aktuellesDetailRezept = rezept;
  const basis = basisPortionen(rezept);
  angezeigtePortionen = basis;
  const hatZutaten = (rezept.Zutaten || []).length > 0;
  const mitSteller = hatZutaten && basis !== null;
  const tagsHtml = (rezept.Tags || []).map((t) => `<span>${escapeHtml(t)}</span>`).join("");

  el("detail-inhalt").innerHTML = `
    ${rezept.Foto ? `<img src="${escapeHtml(rezept.Foto)}" alt="${escapeHtml(rezept.Titel)}">` : ""}
    <h2>${escapeHtml(rezept.Titel) || "Ohne Titel"}</h2>
    <p class="kachel-meta">
      ${rezept.Autor ? `<span>Autor: ${escapeHtml(rezept.Autor)}</span>` : ""}
      ${rezept.Kategorie ? `<span>${escapeHtml(rezept.Kategorie)}</span>` : ""}
      ${rezept.Schwierigkeit ? `<span>${escapeHtml(rezept.Schwierigkeit)}</span>` : ""}
      ${rezept.Portionen && !mitSteller ? `<span>${escapeHtml(rezept.Portionen)} Portionen</span>` : ""}
      ${rezept.Zubereitungszeit ? `<span>${escapeHtml(rezept.Zubereitungszeit)} Min.</span>` : ""}
    </p>
    ${hatZutaten ? `
      <h3>Zutaten</h3>
      ${mitSteller ? `
        <div class="portionen-steller">
          <button type="button" id="btn-portionen-weniger" class="portion-knopf" aria-label="Eine Portion weniger">−</button>
          <span id="portionen-anzeige" aria-live="polite"></span>
          <button type="button" id="btn-portionen-mehr" class="portion-knopf" aria-label="Eine Portion mehr">+</button>
          <button type="button" id="btn-portionen-original">Original: ${escapeHtml(basis)}</button>
        </div>` : `<p class="portionen-hinweis">Zum Umrechnen die Portionen über „Bearbeiten“ ergänzen.</p>`}
      <ul class="detail-zutaten" id="detail-zutaten"></ul>
      <p class="portionen-hinweis" id="umrechnungs-hinweis" hidden>${UMRECHNUNGS_HINWEIS}</p>
    ` : ""}
    ${rezept.Zubereitung ? `<h3>Zubereitung</h3><p class="detail-zubereitung">${escapeHtml(rezept.Zubereitung)}</p>` : ""}
    ${tagsHtml ? `<p class="detail-tags">${tagsHtml}</p>` : ""}
    ${rezept.Quelle ? `<p>Quelle: ${escapeHtml(rezept.Quelle)}</p>` : ""}
    ${rezept.Notizen ? `<h3>Notizen</h3><p class="detail-notizen">${escapeHtml(rezept.Notizen)}</p>` : ""}
  `;
  if (hatZutaten) zeichneZutaten();
  if (mitSteller) {
    el("btn-portionen-weniger").addEventListener("click", () => stellePortionen(angezeigtePortionen - 1));
    el("btn-portionen-mehr").addEventListener("click", () => stellePortionen(angezeigtePortionen + 1));
    el("btn-portionen-original").addEventListener("click", () => stellePortionen(basis));
  }
  detailDialog.showModal();
  detailDialog.scrollTop = 0; // immer oben beginnen, beim Foto und Titel
}

function stellePortionen(portionen) {
  if (portionen < 1) return;
  angezeigtePortionen = portionen;
  zeichneZutaten();
}

// Zeichnet nur die Zutaten neu, damit Foto und Scrollposition stehen bleiben.
function zeichneZutaten() {
  const rezept = aktuellesDetailRezept;
  const anzeige = skaliereRezept(rezept, angezeigtePortionen);
  const umgerechnet = anzeige !== rezept;

  el("detail-zutaten").innerHTML = (anzeige.Zutaten || [])
    .map((z) => `<li>${escapeHtml(zutatText(z))}</li>`)
    .join("");
  el("umrechnungs-hinweis").hidden = !umgerechnet;

  if (el("portionen-anzeige")) {
    el("portionen-anzeige").textContent = `${angezeigtePortionen} ${angezeigtePortionen === 1 ? "Portion" : "Portionen"}`;
    el("btn-portionen-weniger").disabled = angezeigtePortionen - 1 < 1;
    el("btn-portionen-original").hidden = !umgerechnet;
  }
}

const IMPORT_STATUS_TEXT = {
  anlegen: "wird angelegt",
  umbenannt: "wird angelegt (umbenannt, Titel existiert schon)",
  ueberschreiben: "wird ÜBERSCHRIEBEN (Rezept mit dieser ID existiert bereits)",
};

function zeigeImportVorschau(plan) {
  const gueltig = plan.filter((p) => p.status !== "ungueltig");
  const ungueltig = plan.filter((p) => p.status === "ungueltig");

  el("import-vorschau-zusammenfassung").textContent =
    `${plan.length} Rezept(e) in der Datei: ${gueltig.length} werden importiert, ${ungueltig.length} nicht.`;

  el("import-vorschau-liste").innerHTML = plan.map((p) => {
    if (p.status === "ungueltig") {
      return `<li class="import-status-ungueltig">${escapeHtml(p.titel)} — nicht importiert: ${escapeHtml(p.grund)}</li>`;
    }
    return `<li class="import-status-${p.status}">${escapeHtml(p.titel)} — ${IMPORT_STATUS_TEXT[p.status]}</li>`;
  }).join("");

  el("btn-import-bestaetigen").disabled = gueltig.length === 0;
  el("import-vorschau-dialog").showModal();
}

async function fuehreDatenimportAus(plan) {
  let angelegt = 0;
  let umbenanntCount = 0;
  const fehlgeschlagen = [];
  const fotoWarnungen = [];

  for (const posten of plan) {
    if (posten.status === "ungueltig") continue;
    const { eintrag, titel } = posten;

    try {
      let fotoUrl = eintrag.daten.Foto || "";

      if (eintrag.fotoBase64) {
        try {
          const dateiRef = ref(storage, `fotos/${crypto.randomUUID()}.jpg`);
          await uploadString(dateiRef, eintrag.fotoBase64, "data_url");
          fotoUrl = await getDownloadURL(dateiRef);
        } catch (fotoFehler) {
          fotoWarnungen.push(`${titel}: ${fotoFehler.message}`);
          fotoUrl = "";
        }
      }

      const daten = { ...eintrag.daten, Foto: fotoUrl };

      if (eintrag.id) {
        // Restore: alte id + alten Zeitstempel behalten (Rundtrip-Kriterium).
        daten.ErstelltAm = eintrag.erstelltAm
          ? new Timestamp(eintrag.erstelltAm.seconds, eintrag.erstelltAm.nanoseconds)
          : serverTimestamp();
        await setDoc(doc(db, "rezepte", eintrag.id), daten);
      } else {
        // Massenimport: neue id, frischer Zeitstempel.
        daten.ErstelltAm = serverTimestamp();
        await addDoc(collection(db, "rezepte"), daten);
      }

      angelegt++;
      if (posten.status === "umbenannt") umbenanntCount++;
    } catch (fehler) {
      fehlgeschlagen.push(`${titel}: ${fehler.message}`);
    }
  }

  return { angelegt, umbenanntCount, fehlgeschlagen, fotoWarnungen };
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
// Esc im Suchfeld leert es (wie das ✕); die Rezepte erscheinen wieder.
el("suchfeld").addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || !el("suchfeld").value) return;
  event.preventDefault();
  el("suchfeld").value = "";
  el("suchfeld").dispatchEvent(new Event("input", { bubbles: true }));
});
el("filter-kategorie").addEventListener("change", wendeFilterAn);
el("filter-schwierigkeit").addEventListener("change", wendeFilterAn);
el("filter-tag").addEventListener("input", wendeFilterAn);
el("btn-menue").addEventListener("click", () => {
  setzeMenue(el("btn-menue").getAttribute("aria-expanded") !== "true");
});
el("btn-aktualisieren").addEventListener("click", () => {
  setzeMenue(false);
  ladeRezepte();
});

el("btn-neues-rezept").addEventListener("click", () => {
  setzeMenue(false);
  openForm(null);
});

el("btn-rezept-import").addEventListener("click", () => el("feld-rezept-import").click());
el("feld-rezept-import").addEventListener("change", async () => {
  const datei = el("feld-rezept-import").files[0];
  el("feld-rezept-import").value = "";
  if (!datei) return;
  const button = el("btn-rezept-import");
  const urspruenglicherText = button.textContent;
  button.disabled = true;
  button.textContent = "⏳ Lese Rezept …";
  try {
    const erkannteDaten = await importRezept(datei);
    openForm(erkannteDaten, { titelText: "Neues Rezept (importiert – bitte prüfen)" });
  } catch (fehler) {
    console.error("Rezept-Import fehlgeschlagen:", fehler);
    alert("Rezept-Import fehlgeschlagen: " + fehler.message);
  } finally {
    button.disabled = false;
    button.textContent = urspruenglicherText;
    setzeMenue(false);
  }
});
el("btn-zutat-hinzufuegen").addEventListener("click", () => addZutatZeile());
// Beim Bearbeiten führt Abbrechen zurück zum Rezept, bei einem neuen in die Übersicht.
function brecheFormularAb() {
  if (el("btn-form-speichern").disabled) return; // Speichern läuft gerade
  const id = el("rezept-id").value;
  formDialog.close();
  entferneMarkierung();
  if (id && aktuellesDetailRezept?.id === id) zeigeDetail(aktuellesDetailRezept);
}

el("btn-form-abbrechen").addEventListener("click", brecheFormularAb);
formDialog.addEventListener("cancel", (event) => { // Esc-Taste
  event.preventDefault();
  brecheFormularAb();
});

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
    let id;
    try {
      id = await speichereRezept();
    } catch (fehler) {
      console.error("Rezept konnte nicht gespeichert werden:", fehler);
      alert("Speichern fehlgeschlagen: " + fehler.message);
      return;
    }

    // Ab hier ist gespeichert: das Formular schließt in jedem Fall, damit ein
    // zweites "Speichern" das Rezept nicht doppelt anlegt.
    entferneMarkierung();
    try {
      await ladeRezepte();
    } catch (fehler) {
      console.error("Neu laden nach dem Speichern fehlgeschlagen:", fehler);
      formDialog.close();
      alert("Das Rezept ist gespeichert, die Liste ließ sich aber nicht neu laden. Bitte die Seite neu laden.");
      return;
    }

    formDialog.close();
    const gespeichert = alleRezepte.find((r) => r.id === id);
    if (gespeichert) zeigeDetail(gespeichert, { meldung: "✓ Gespeichert" });
  } finally {
    speichernButton.disabled = false;
  }
});

el("btn-detail-schliessen").addEventListener("click", () => detailDialog.close());
el("btn-detail-loeschen").addEventListener("click", () => loescheRezept(aktuellesDetailRezept));
el("btn-detail-bearbeiten").addEventListener("click", async () => {
  const button = el("btn-detail-bearbeiten");
  const rezept = aktuellesDetailRezept;
  button.disabled = true; // gegen Doppeltippen während der Abfrage
  try {
    if (await jemandAndererBearbeitet(rezept.id) && !(await frageTrotzdemBearbeiten())) return;
    setzeMarkierung(rezept.id);
    detailDialog.close();
    openForm(rezept);
  } finally {
    button.disabled = false;
  }
});

el("btn-detail-export").addEventListener("click", async () => {
  const button = el("btn-detail-export");
  button.disabled = true;
  try {
    await exportiereAlsWord([skaliereRezept(aktuellesDetailRezept, angezeigtePortionen)]);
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
    await exportiereAlsWord(aktuelleAuswahl);
  } catch (fehler) {
    console.error("Export fehlgeschlagen:", fehler);
    alert("Export fehlgeschlagen: " + fehler.message);
  } finally {
    button.disabled = false;
    setzeMenue(false);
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
    setzeMenue(false);
  }
});

el("btn-mampf-import").addEventListener("click", () => {
  el("feld-mampf-import").click();
  setzeMenue(false);
});
el("feld-mampf-import").addEventListener("change", async () => {
  const datei = el("feld-mampf-import").files[0];
  el("feld-mampf-import").value = "";
  if (!datei) return;
  try {
    const rohliste = await leseMampfDatei(datei);
    aktuellerImportPlan = planeImport(rohliste, alleRezepte);
    zeigeImportVorschau(aktuellerImportPlan);
  } catch (fehler) {
    console.error("Import-Datei konnte nicht gelesen werden:", fehler);
    alert("Datei konnte nicht gelesen werden: " + fehler.message);
  }
});

el("btn-import-abbrechen").addEventListener("click", () => {
  aktuellerImportPlan = null;
  el("import-vorschau-dialog").close();
});

el("btn-import-bestaetigen").addEventListener("click", async () => {
  const button = el("btn-import-bestaetigen");
  button.disabled = true;
  try {
    const ergebnis = await fuehreDatenimportAus(aktuellerImportPlan);
    el("import-vorschau-dialog").close();
    await ladeRezepte();

    let meldung = `${ergebnis.angelegt} Rezept(e) importiert.`;
    if (ergebnis.umbenanntCount) meldung += `\n${ergebnis.umbenanntCount} davon umbenannt (Titel existierte schon).`;
    if (ergebnis.fotoWarnungen.length) meldung += "\n\nFotos nicht wiederherstellbar:\n" + ergebnis.fotoWarnungen.join("\n");
    if (ergebnis.fehlgeschlagen.length) meldung += "\n\nFehlgeschlagen:\n" + ergebnis.fehlgeschlagen.join("\n");
    alert(meldung);
  } catch (fehler) {
    console.error("Import fehlgeschlagen:", fehler);
    alert("Import fehlgeschlagen: " + fehler.message);
  } finally {
    button.disabled = false;
    aktuellerImportPlan = null;
  }
});
