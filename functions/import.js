const { onRequest } = require("firebase-functions/v2/https");
const { defineSecret } = require("firebase-functions/params");
const Anthropic = require("@anthropic-ai/sdk");
const nodemailer = require("nodemailer");
const logger = require("firebase-functions/logger");

const anthropicApiKey = defineSecret("ANTHROPIC_API_KEY");
const importToken = defineSecret("MAMPF_IMPORT_TOKEN");
const gmailAppPasswort = defineSecret("GMAIL_APP_PASSWORT");

const ALARM_ABSENDER = "hyper472@gmail.com";
const ALARM_EMPFAENGER = "h.berg@mac.com";

async function sendeAlarmMail(fehlermeldung) {
  try {
    const transport = nodemailer.createTransport({
      service: "gmail",
      auth: { user: ALARM_ABSENDER, pass: gmailAppPasswort.value() },
    });
    await transport.sendMail({
      from: ALARM_ABSENDER,
      to: ALARM_EMPFAENGER,
      subject: "Mampf!: PDF-Import-Alarm – Anthropic-Key ungültig",
      text: `Der PDF-Import in Mampf! meldet einen Authentifizierungsfehler (401) von Anthropic.\n\nVermutlich ist der ANTHROPIC_API_KEY abgelaufen oder wurde widerrufen. Bitte einen neuen Key erzeugen und per\nfirebase functions:secrets:set ANTHROPIC_API_KEY\nhinterlegen.\n\nRohe Fehlermeldung:\n${fehlermeldung}`,
    });
    logger.info("Alarm-Mail wegen ungültigem Anthropic-Key verschickt.");
  } catch (mailFehler) {
    logger.error("Alarm-Mail konnte nicht verschickt werden:", mailFehler);
  }
}

const MAX_PDF_BYTES = 10 * 1024 * 1024;

const KATEGORIEN = ["Vorspeise", "Hauptgericht", "Dessert", "Backen", "Getränk", "Beilage", "Sonstiges"];
const SCHWIERIGKEITEN = ["einfach", "mittel", "anspruchsvoll"];

const REZEPT_TOOL = {
  name: "rezept_eintragen",
  description: "Trägt ein aus dem PDF extrahiertes Rezept strukturiert ein.",
  input_schema: {
    type: "object",
    properties: {
      Titel: { type: "string" },
      Autor: { type: "string", description: "Nur falls im Dokument ein Autor/Ersteller genannt ist." },
      Kategorie: { type: "string", enum: KATEGORIEN, description: "Nur setzen, wenn im Dokument eindeutig erkennbar (z.B. explizite Angabe oder unmissverständliche Einordnung wie 'Nachspeise'). Im Zweifel weglassen." },
      Portionen: { type: "integer" },
      Zubereitungszeit: { type: "integer", description: "In Minuten." },
      Schwierigkeit: { type: "string", enum: SCHWIERIGKEITEN, description: "Nur setzen, wenn im Dokument explizit angegeben. Nicht selbst einschätzen." },
      Zutaten: {
        type: "array",
        items: {
          type: "object",
          properties: {
            Menge: { type: "string" },
            Einheit: { type: "string" },
            Name: { type: "string" },
          },
          required: ["Name"],
        },
      },
      Zubereitung: { type: "string", description: "Alle Zubereitungsschritte als zusammenhängender, mehrzeiliger Text, ein Schritt pro Zeile." },
      Tags: { type: "array", items: { type: "string" }, description: "Nur Schlagworte, die im Dokument selbst so vorkommen oder unmittelbar daraus zitiert werden können. Nichts erfinden." },
      Quelle: { type: "string", description: "Nur falls im Dokument erkennbar (z.B. Website-Name, Buchtitel, Person)." },
      Notizen: { type: "string", description: "Zusätzliche Anmerkungen/Tipps aus dem Dokument, die kein eigentlicher Zubereitungsschritt sind." },
    },
    required: ["Titel", "Zutaten", "Zubereitung"],
  },
};

const SYSTEM_PROMPT = `Du extrahierst ein Kochrezept aus einem PDF-Dokument in strukturierte Felder.
Regel Nummer eins: Erfinde oder schätze nichts. Wenn eine Angabe (z.B. Kategorie, Schwierigkeit, Portionen, Zubereitungszeit, Tags, Autor, Quelle) im Dokument nicht ausdrücklich steht, lass das Feld einfach weg statt zu raten.
Übernimm Zutaten so genau wie möglich mit Menge, Einheit und Name getrennt.
Fasse die Zubereitung als klare, nummerierte Schritte zusammen, aber ohne die Nummerierung selbst mit abzuschreiben - ein Schritt pro Zeile reicht.
Trage das Ergebnis ausschließlich über das bereitgestellte Werkzeug ein.`;

function setzeCorsHeader(res) {
  res.set("Access-Control-Allow-Origin", "*");
  res.set("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.set("Access-Control-Allow-Headers", "Content-Type, X-Mampf-Token");
}

exports.importRezeptAusPdf = onRequest(
  { secrets: [anthropicApiKey, importToken, gmailAppPasswort], timeoutSeconds: 120, memory: "512MiB" },
  async (req, res) => {
    setzeCorsHeader(res);
    if (req.method === "OPTIONS") {
      res.status(204).send("");
      return;
    }

    if (req.get("X-Mampf-Token") !== importToken.value()) {
      res.status(401).json({ fehler: "Ungültiges oder fehlendes Token." });
      return;
    }

    const { pdfBase64 } = req.body || {};
    if (!pdfBase64 || typeof pdfBase64 !== "string") {
      res.status(400).json({ fehler: "Kein PDF (pdfBase64) im Request-Body gefunden." });
      return;
    }
    if (pdfBase64.length * 0.75 > MAX_PDF_BYTES) {
      res.status(400).json({ fehler: "PDF ist zu groß (Limit 10 MB)." });
      return;
    }

    try {
      const client = new Anthropic({ apiKey: anthropicApiKey.value() });
      const antwort = await client.messages.create({
        model: "claude-sonnet-5",
        max_tokens: 4096,
        system: SYSTEM_PROMPT,
        tools: [REZEPT_TOOL],
        tool_choice: { type: "tool", name: "rezept_eintragen" },
        messages: [{
          role: "user",
          content: [
            { type: "document", source: { type: "base64", media_type: "application/pdf", data: pdfBase64 } },
            { type: "text", text: "Extrahiere das Rezept aus diesem PDF." },
          ],
        }],
      });

      const toolUse = antwort.content.find((block) => block.type === "tool_use");
      if (!toolUse) {
        throw new Error("Keine strukturierte Antwort vom Modell erhalten.");
      }
      res.json(toolUse.input);
    } catch (fehler) {
      logger.error("PDF-Import fehlgeschlagen:", fehler);
      if (fehler?.status === 401) {
        await sendeAlarmMail(fehler.message);
      }
      res.status(500).json({ fehler: "Import fehlgeschlagen: " + fehler.message });
    }
  }
);
