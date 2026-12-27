# Solo Sprints

Self-hosted Solo-Scrum web app & PWA for **Unraid (Docker)**, optimized for **iPhone** in portrait and landscape orientation, with **Google Gemini API** and **Google ecosystem integration**.

... love what you see? 
My caffeine systems runs on too much blood at the moment, so feel free to help out:
[![Buy Me A Coffee](https://cdn.buymeacoffee.com/buttons/v2/default-yellow.png)](https://www.buymeacoffee.com/papasbastelbude)

## Features at a Glance

- **Smartphone-Optimized Kanban Board**:
  - **Portrait**: Single focused column, direct column pills at the top, horizontal swiping, pointer edge-drag across the screen edges (saved only on release; rotating the device safely cancels an active drag), and the always-accessible `⋮` card menu with *"Move to column …"* for all target columns.
  - **Landscape**: Multiple columns side by side with direct drag-and-drop; the selected sprint, project filter, list/board mode, and active column are preserved on rotation.
- **Sprint Lifecycle & Immutable History**:
  - At most one active sprint, with multiple planned drafts supported.
  - Guided portrait completion wizard: handling running Focus sessions, review, quick retro (including creating a Backlog action item), carryover with optional remaining effort, and immediately starting the next sprint.
  - Double-click-safe idempotency and immutable completion reports (even if columns are later renamed or tasks are moved).
- **Focus Stopwatch**:
  - Full-screen view (`100dvh`) with customizable background color (default `#000000`) and automatic contrast.
  - Timestamp-based stopwatch (pause/resume survive closing the app and locking the screen), optional time budget, strictly one editable time entry per session, and manual time logging.
- **Google Gemini Sprint Planning & Refinement**:
  - Calculates the net budget (`Budget - Buffer`), prioritizes `Remaining (min)` over default size durations, and cleanly separates unestimated tasks and blocked tickets.
  - Gemini proposals are strictly validated against valid IDs and budget — never any silent changes without confirmation.
- **Rituals & Sidequests**:
  - 5 ritual types (*Planning, Daily, Refinement, Review, Retrospective*) with editable templates and immutable occurrence snapshots.
  - Separate Sidequests (*"Take out trash"*) with recurrence and optional conversion into regular tasks.
- **Google Calendar & Tasks**:
  - **Auto-Push-Sync (LAN / Tailnet without reverse proxy):** Automatically pushes scheduled rituals, dated sidequests, sprint end dates, and due tasks outbound into a dedicated **"Solo Sprints"** Google secondary calendar — even without a public URL.
  - Additionally includes one-click *Google Calendar Quick-Add*, single `.ics` export, and an `.ics` subscription feed (`feed.ics?token=...`, usable directly in Apple Calendar over Tailscale, among others).

---

## Installation on Unraid

### Option A: Unraid Install Package (Recommended — builds locally on Unraid & sets up the template)

Build locally (or download) `dist/Solo-Sprints-Unraid-Install-1.0.0.zip` (generated via `powershell -ExecutionPolicy Bypass -File scripts/build-unraid-zip.ps1`):

1. Extract the ZIP and copy its contents to `/mnt/user/appdata/solo-sprints-src`. `Dockerfile` and the `unraid` folder must sit side by side in that directory.
2. Open the Unraid terminal and run:
   ```bash
   cd /mnt/user/appdata/solo-sprints-src
   bash unraid/install-template.sh
   ```
   *(The script builds the `solo-sprints:latest` image, creates `/mnt/user/appdata/solo-sprints` for the database, and installs the template automatically.)*
3. Go to **Docker → Add Container → User templates → `solo-sprints`**. Verify port `8080` and the data path (`/mnt/user/appdata/solo-sprints` → `/data`), optionally set `GEMINI_API_KEY` or `APP_PASSWORD`, and click **Apply**.
4. Open `http://<UNRAID-IP>:8080` (or your Tailscale address) in your browser or in Safari on your iPhone.

### Option B: Unraid Compose Manager

1. Extract the source folder (e.g., to `/mnt/user/appdata/solo-sprints-src`).
2. In Compose Manager, create a new stack and use the contents of `docker-compose.yml` (with the volume adjusted to `/mnt/user/appdata/solo-sprints:/data`).
3. Build & start the image:
   ```bash
   docker compose up -d --build
   ```
4. Open in your browser: `http://<UNRAID-IP>:8080`.

---

## iPhone PWA & Shortcuts

1. Open the Unraid URL in **Safari** on your iPhone (e.g., via your local network IP or Tailscale HTTPS).
2. Tap **Share → Add to Home Screen** so Solo Sprints runs as a full-screen app without Safari's address bar.
3. **iOS Shortcut for Quick Capture**:
   - Copy the `Bearer API Token` under **Settings → iPhone PWA & Shortcuts**.
   - Create a Shortcut with the *"Get Contents of URL"* action:
     - Method: `POST`
     - URL: `http://<UNRAID-IP>:8080/api/v1/work-items/quick-capture`
     - Headers: `Authorization: Bearer <YOUR_TOKEN>` and `Content-Type: application/json`
     - Body (JSON): `{"title": "<Input>"}`

---

## Gemini API & Google Calendar

- **Gemini API Key**: Set it either via the `GEMINI_API_KEY` environment variable or directly under **Settings → Google Ecosystem & AI**, then verify with **Test Connection**.
- **Google Calendar Auto-Push-Sync (without reverse proxy / port forwarding)**:
  1. In the Google Cloud Console, enable the **Google Calendar API** (optionally the **Google Tasks API**), configure the OAuth consent screen (add test users), and create an **OAuth Client ID (Web application)**.
  2. Add `https://<unraid>.<tailnet>.ts.net/api/v1/calendar/google/callback` (via `tailscale serve --bg 8080`) **or** `http://localhost:8080/api/v1/calendar/google/callback` (one-time via `ssh -L 8080:127.0.0.1:8080 root@<unraid-ip>`) as an authorized redirect URI.
  3. Save your Client ID & Secret under **Settings → Google Calendar Auto-Push-Sync** and click **Connect Google**. From then on, Solo Sprints automatically maintains its own **"Solo Sprints"** calendar via outbound HTTPS push.
- **Calendar Subscription Feed (.ics)**: For **Apple Calendar** over Tailnet (or Google Calendar with a public domain), the feed URL is also available under **Settings**.
- **Demo Data**: Under **Settings → Load Demo Data (2 Projects, 4 Columns)**, you can load the complete sample scenario (`Studium` & `3D-Druck`, 4 columns including `Wartet`, Sprint 1, Inbox, Sidequest) at any time.

---

## MCP Server (AI Integration)

Solo Sprints includes a built-in, stateless **Streamable HTTP MCP server** at `/mcp` (same port `8080`, secured with the `Bearer API Token` from **Settings → MCP Server (AI Integration)**):

- **Direct Streamable HTTP configuration** (`url`: `http://<UNRAID-IP>:8080/mcp`, header `Authorization: Bearer <YOUR_TOKEN>`) or via the **Stdio Bridge** (`npx -y mcp-remote ...`) — both ready-to-use snippets, including a live test button, are available directly in Settings.
- **Tools (26)**:
  - **Overview & Today**: `get_workspace_overview`, `get_today_summary`
  - **Goals, Projects & Milestones**: `list_goals_and_projects`, `create_goal`, `update_goal`, `create_project`, `update_project`, `create_milestone`, `update_milestone`
  - **Fine-Grained Tasks & Batch Creation**: `list_tasks`, `create_tasks` (1–50 tasks atomically in a single transaction, including project, goal, milestone, inbox, & sprint assignment), `update_task`, `split_task`, `delete_task`
  - **Sidequests**: `list_sidequests`, `create_sidequests`, `update_sidequest`, `toggle_sidequest_complete`, `delete_sidequest`
  - **Rituals**: `list_rituals`, `create_ritual_template`, `update_ritual_template`, `delete_ritual_template`, `create_ritual_occurrence`, `update_ritual_occurrence`, `delete_ritual_occurrence`

---

## Local Verification & Tests (Docker)

```bash
# Run TypeScript typecheck & all 6 Vitest acceptance suites:
docker build --target test -t solo-sprints:test .
docker run --rm solo-sprints:test

# Build and start the production image:
docker build -t solo-sprints:latest .
docker run -d --name solo-sprints -p 8080:8080 -v solo_sprints_data:/data solo-sprints:latest
```
