# Solo Sprints

Self-hosted Solo-Scrum Web-App & PWA für **Unraid (Docker)**, optimiert für das **iPhone** im Hoch- und Querformat, mit **Google Gemini API** und **Google-Ökosystem-Anbindung**.

## Features im Überblick

- **Smartphone-optimiertes Kanban-Board**:
  - **Hochformat**: Eine Spalte im Fokus, direkte Spalten-Pills oben, seitliches Wischen, Pointer-Edge-Drag über die Bildschirmränder (Speichern erst beim Loslassen; beim Drehen wird ein aktiver Zug sicher abgebrochen) sowie das jederzeit erreichbare `⋮`-Kartenmenü mit *„In Spalte verschieben …“* für alle Zielspalten.
  - **Querformat**: Mehrere Spalten nebeneinander mit direktem Drag-and-drop; Sprint, Projektfilter, Listen-/Board-Modus und aktive Spalte bleiben beim Drehen erhalten.
- **Sprint-Lebenszyklus & unveränderliche Historie**:
  - Höchstens ein aktiver Sprint, mehrere geplante Entwürfe möglich.
  - Geführter Abschluss-Wizard im Hochformat: Behandlung laufender Fokus-Sitzungen, Review, Quick-Retro (inkl. Backlog-Maßnahme), Übertrag mit optionalem Restaufwand und sofortigem Start des Folgesprints.
  - Doppelklick-sichere Idempotenz und unveränderliche Abschlussberichte (auch wenn Spalten später umbenannt oder Tasks verschoben werden).
- **Fokus-Stoppuhr**:
  - Vollbild-Ansicht (`100dvh`) mit benutzerdefinierter Hintergrundfarbe (Standard `#000000`) und automatischem Kontrast.
  - Zeitstempel-basierte Stoppuhr (Pause/Fortsetzen überleben App-Schließen und Sperrbildschirm), optionales Zeitbudget, genau eine korrigierbare Buchung je Sitzung und manuelle Zeitbuchungen.
- **Google Gemini Sprintplanung & Refinement**:
  - Berechnet Netto-Budget (`Budget - Puffer`), nutzt `Restaufwand` vor Umfang-Standardwerten, trennt ungeschätzte Tasks und blockierte Tickets sauber heraus.
  - Gemini-Vorschläge werden strikt gegen gültige IDs und Budget nachgeprüft – niemals stille Änderungen ohne Bestätigung.
- **Rituale & Sidequests**:
  - 5 Ritualtypen (*Planning, Daily, Refinement, Review, Retrospektive*) mit editierbaren Vorlagen und unveränderlichen Durchführungs-Snapshots.
  - Separate Sidequests (*„Müll rausbringen“*) mit Wiederholungen und optionaler Umwandlung in reguläre Tasks.
- **Google Kalender & Tasks**:
  - **Auto-Push-Sync (LAN / Tailnet ohne Reverse Proxy):** Synchronisiert geplante Rituale, Sidequests mit Datum, Sprint-Enden sowie fällige Tasks automatisch ausgehend in einen eigenen Google-Unterkalender **„Solo Sprints“** – auch ohne öffentliche URL.
  - Zusätzlich Ein-Klick *Google Kalender Quick-Add*, `.ics`-Einzelexport sowie `.ics`-Abo-Feed (`feed.ics?token=...`, u. a. direkt im Apple Kalender über Tailscale nutzbar).

---

## Installation auf Unraid

### Option A: Unraid-Installationspaket (Empfohlen — baut lokal auf Unraid & richtet das Template ein)

Baue lokal (oder lade) `dist/Solo-Sprints-Unraid-Install-1.0.0.zip` (erzeugbar über `powershell -ExecutionPolicy Bypass -File scripts/build-unraid-zip.ps1`):

1. Entpacke das ZIP und kopiere den Inhalt nach `/mnt/user/appdata/solo-sprints-src`. `Dockerfile` und der Ordner `unraid` müssen dort direkt nebeneinander liegen.
2. Öffne das Unraid-Terminal und führe aus:
   ```bash
   cd /mnt/user/appdata/solo-sprints-src
   bash unraid/install-template.sh
   ```
   *(Das Skript baut das Image `solo-sprints:latest`, legt `/mnt/user/appdata/solo-sprints` für die Datenbank an und installiert die Vorlage automatisch.)*
3. Wähle **Docker → Add Container → User templates → `solo-sprints`**. Prüfe Port `8080` und den Datenpfad (`/mnt/user/appdata/solo-sprints` → `/data`), hinterlege optional `GEMINI_API_KEY` oder `APP_PASSWORD` und klicke auf **Apply**.
4. Öffne `http://<UNRAID-IP>:8080` (oder deine Tailscale-Adresse) im Browser bzw. auf dem iPhone in Safari.

### Option B: Unraid Compose Manager

1. Entpacke den Quellordner (z. B. nach `/mnt/user/appdata/solo-sprints-src`).
2. Im Compose Manager einen neuen Stack anlegen und den Inhalt von `docker-compose.yml` verwenden (mit angepasstem Volume `/mnt/user/appdata/solo-sprints:/data`).
3. Image bauen & starten:
   ```bash
   docker compose up -d --build
   ```
4. Im Browser aufrufen: `http://<UNRAID-IP>:8080`.

---

## iPhone PWA & Kurzbefehle

1. In **Safari** auf dem iPhone die Unraid-URL (z. B. über Heimnetz-IP oder Tailscale HTTPS) öffnen.
2. **Teilen → Zum Home-Bildschirm** wählen, damit Solo Sprints ohne Safari-Adressleiste als Vollbild-App läuft.
3. **iOS Kurzbefehl für Schnellerfassung**:
   - In **Einstellungen → iPhone PWA & Kurzbefehle** das `Bearer API-Token` kopieren.
   - Kurzbefehl mit Aktion *„Inhalt von URL abrufen“*:
     - Methode: `POST`
     - URL: `http://<UNRAID-IP>:8080/api/v1/work-items/quick-capture`
     - Header: `Authorization: Bearer <DEIN_TOKEN>` und `Content-Type: application/json`
     - Body (JSON): `{"title": "<Eingabe>"}`

---

## Gemini API & Google Kalender

- **Gemini API Key**: Entweder über die Umgebungsvariable `GEMINI_API_KEY` oder direkt unter **Einstellungen → Google-Ökosystem & KI** eintragen und mit **Verbindung testen** prüfen.
- **Google Kalender Auto-Push-Sync (ohne Reverse Proxy / Portfreigabe)**:
  1. In der Google Cloud Console **Google Calendar API** (optional **Google Tasks API**) aktivieren, OAuth-Zustimmungsbildschirm konfigurieren (Testnutzer hinzufügen) und eine **OAuth-Client-ID (Webanwendung)** erstellen.
  2. Als Weiterleitungs-URI `https://<unraid>.<tailnet>.ts.net/api/v1/calendar/google/callback` (via `tailscale serve --bg 8080`) **oder** `http://localhost:8080/api/v1/calendar/google/callback` (einmalig per `ssh -L 8080:127.0.0.1:8080 root@<unraid-ip>`) hinterlegen.
  3. Client ID & Secret in **Einstellungen → Google Kalender Auto-Push-Sync** speichern und **Mit Google verbinden** klicken. Danach pflegt Solo Sprints automatisch den eigenen Kalender **„Solo Sprints“** per ausgehendem HTTPS-Push.
- **Kalender Abo-Feed (.ics)**: Für **Apple Kalender** im Tailnet (oder Google bei öffentlicher Domain) steht zusätzlich die Feed-URL unter **Einstellungen** bereit.
- **Beispieldaten**: Unter **Einstellungen → Beispieldaten laden (2 Projekte, 4 Spalten)** lässt sich jederzeit das komplette Test-Szenario (`Studium` & `3D-Druck`, 4 Spalten inkl. `Wartet`, Sprint 1, Inbox, Sidequest) laden.

---

## MCP-Server (KI-Anbindung)

Solo Sprints bringt einen eingebauten, zustandslosen **Streamable-HTTP-MCP-Server** unter `/mcp` mit (gleicher Port `8080`, abgesichert über das `Bearer API-Token` aus **Einstellungen → MCP-Server (KI-Anbindung)**):

- **Direkte Streamable-HTTP-Konfiguration** (`url`: `http://<UNRAID-IP>:8080/mcp`, Header `Authorization: Bearer <DEIN_TOKEN>`) oder über die **Stdio-Bridge** (`npx -y mcp-remote ...`) – beide fertigen Snippets inkl. Live-Testbutton findest du direkt in den Einstellungen.
- **Tools (26)**:
  - **Übersicht & Heute**: `get_workspace_overview`, `get_today_summary`
  - **Ziele, Projekte & Meilensteine**: `list_goals_and_projects`, `create_goal`, `update_goal`, `create_project`, `update_project`, `create_milestone`, `update_milestone`
  - **Feingranulare Tasks & Stapel-Anlage**: `list_tasks`, `create_tasks` (1–50 Aufgaben atomar in einer Transaktion inkl. Projekt-, Ziel-, Meilenstein-, Eingangs- & Sprint-Zuordnung), `update_task`, `split_task`, `delete_task`
  - **Sidequests**: `list_sidequests`, `create_sidequests`, `update_sidequest`, `toggle_sidequest_complete`, `delete_sidequest`
  - **Rituale**: `list_rituals`, `create_ritual_template`, `update_ritual_template`, `delete_ritual_template`, `create_ritual_occurrence`, `update_ritual_occurrence`, `delete_ritual_occurrence`

---

## Lokale Prüfung & Tests (Docker)

```bash
# TypeScript-Prüfung & alle 6 Vitest-Akzeptanzsuiten ausführen:
docker build --target test -t solo-sprints:test .
docker run --rm solo-sprints:test

# Produktions-Image bauen und starten:
docker build -t solo-sprints:latest .
docker run -d --name solo-sprints -p 8080:8080 -v solo_sprints_data:/data solo-sprints:latest
```
