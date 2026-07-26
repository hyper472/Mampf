# Mampf!

Familienrezepte-Web-App. Vanilla HTML/CSS/JS, Firebase (Firestore + Storage) als
Backend, GitHub Pages als Hosting. Kein Login — Zugriff nur über Kenntnis des
Links, bewusst wie bei Tanklog: kein echter Schutz vor Fremdzugriff, aber auch
kein offenes Internet-Angebot.

## Stack

- Frontend: Vanilla HTML/CSS/JS, kein Build-Schritt
- Backend: Firebase Firestore (Rezeptdaten) + Storage (Fotos), Blaze-Plan
- Hosting: GitHub Pages
- Backup: manueller Button + wöchentliche Scheduled Cloud Function

## Lokal testen

```bash
python3 -m http.server
```

Dann `http://localhost:8000` öffnen.
