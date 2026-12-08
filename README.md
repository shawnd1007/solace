# Solace

Solace is a self-hosted workspace for notes, tasks, daily journals, and structured collections. Run it on your own computer or home server with Docker Compose, then open the same workspace in a desktop or mobile browser. You can start with sample notes or an empty workspace.

## What you can do

| Feature | How it works |
| --- | --- |
| Notes | Write with a block editor and slash commands. Add tables, callouts, collapsible sections, checklists, link cards, images, and files. |
| Organization | File notes in nested folders, search titles and text, pin favorites with stars, and connect notes with links, backlinks, and nested tags. |
| Tasks and daily notes | See due checklist items in Tasks and on the Calendar. Open a daily note for any date. |
| Collections | Track structured records with typed fields, linked notes, and saved Table, Gallery, and Board views. Export records as CSV. |
| Capture and migration | Paste Markdown from ChatGPT, import Markdown or Craft exports, and save or append notes through the CLI or a local Codex MCP server. |
| Recovery | Preview and restore saved note versions. Export individual notes as Markdown or save a portable JSON workspace backup. |

## Quick start

Install Docker with the Compose plugin. On Windows or macOS, start Docker Desktop. Use Linux containers on Windows.

```sh
git clone https://github.com/shawnd1007/solace.git
cd solace
docker compose up --build --wait
```

Open [http://127.0.0.1:8787](http://127.0.0.1:8787) on the Docker host. Compose builds the image from this checkout and waits for the app's health endpoint. The first launch creates a SQLite database in the `solace_notes-data` Docker volume.

### Configure your instance

Copy [`.env.example`](.env.example) to `.env` and edit the settings you need. Run `docker compose up --wait` to apply changes.

| Setting | Default | When to change it |
| --- | --- | --- |
| `SOLACE_PORT` | `8787` | Pick a different host port if another service is using it. |
| `NOTES_PASSWORD` | Empty | Set a workspace password before sharing access on a network. |
| `SEED_EXAMPLES` | `1` | Set to `0` before first launch for an empty workspace. |
| `APP_ORIGIN` | Inferred from requests | Set the exact browser origin, including scheme and any port, if your reverse proxy does not preserve the public host. |

Use `docker compose logs -f notes` to see server output, `docker compose stop` to stop the service, and `docker compose up --build --wait` after updating the source. Keep the named volume when replacing or upgrading the container. Running `docker compose down --volumes` deletes the workspace volume.

### Open Solace on your phone

The default Compose setup listens on the host's loopback address. For private HTTPS, install Tailscale on the Docker host and your other devices, then run the following on the host. Substitute your configured loopback port if you changed it.

```sh
tailscale serve --bg --https=8443 http://127.0.0.1:8787
```

Open the HTTPS address Tailscale prints from a device allowed by your tailnet policy. On supported mobile browsers, choose **Add to Home Screen**. The installed web app connects to your server to load and save the workspace. [Tailscale Serve documentation](https://tailscale.com/docs/features/tailscale-serve)

On Windows, [`Start-Solace.ps1`](Start-Solace.ps1) wraps Docker startup and health checks. Run it with `-Tailscale` from an Administrator PowerShell to also set up Serve. The optional [`compose.home-wifi.yaml`](compose.home-wifi.yaml) overlay binds an additional private LAN address supplied as `SOLACE_LOCAL_ADDRESS`. For an existing Homepage dashboard with **My Apps** and **Home Wi-Fi** groups, run the Windows launcher as shown below, using your own LAN IP and path to Homepage's `services.yaml`. Set a workspace password first.

```powershell
.\Start-Solace.ps1 -UpdateHomepage -LocalAddress '192.168.1.20' -HomepageServicesPath 'C:\Homepage\config\services.yaml'
```

## How it works

Vite builds the React interface, and Tiptap provides the block editor. One Node.js process serves the frontend and the `/api` routes. The server uses SQLite for notes, folders, daily notes, collections, attachments, and revision history. Browsers and the optional CLI and MCP server send requests to the same API. With a workspace password configured, clients sign in to get a session.

The Docker image uses a separate build stage for the frontend and runs the server as a non-root user. The service publishes a loopback port by default and stores its files on the named volume mounted at `/app/data`. You can use Solace without a cloud account or an AI API key.

## Import, export, and backups

Use **Workspace settings → Import notes or backup** for Markdown files, Markdown ZIPs, TextBundle or TextPack packages, and Solace JSON backups. For a Craft migration, export Markdown or TextBundle from Craft first. Solace preserves exported folder paths, resolves relative note links when their targets are present, and imports supported attachments up to 10 MiB each. Imports add copies to the current workspace. [Craft export guide](https://support.craft.do/en/import-and-export/export/space)

You can export a note as Markdown, a collection as CSV, or the current workspace as JSON. The portable backup includes current notes, folders, daily-note dates, collections, and attachments referenced by current notes, with a 60 MiB limit. Use a SQLite snapshot for a full database copy, including note history.

### Snapshot the database

Run these commands from PowerShell on the Docker host.

```powershell
$snapshot = 'Solace-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.sqlite'
docker compose exec -T notes node --input-type=module -e "import { backup, DatabaseSync } from 'node:sqlite'; const db = new DatabaseSync('/app/data/solace.sqlite', { readOnly: true }); try { await backup(db, '/tmp/solace-snapshot.sqlite'); } finally { db.close(); }"
if ($LASTEXITCODE -eq 0) { docker compose cp notes:/tmp/solace-snapshot.sqlite $snapshot }
```

To open a snapshot on a fresh source-mode instance, copy it into a fresh data directory as `solace.sqlite` before starting and set `DATA_DIR` to that directory. Keep any passwords and environment settings separately.

## Save from ChatGPT or Codex

In the browser, choose **Paste from ChatGPT** to save a Markdown draft, checklist, or reference list. Use Inbox for quick capture or choose a destination folder.

To use the CLI or connect a local Codex session, install the npm dependencies with Node.js 24. Run these from the checkout while Solace is running. Use the absolute path to the MCP script on your machine when registering it.

```sh
npm install
npm run notes -- workspace
npm run notes -- add --folder Inbox --file meeting-notes.md
codex mcp add solace -- node /absolute/path/to/solace/scripts/solace-mcp.mjs
```

Set `SOLACE_URL` to the server URL if you reach it from another machine or change its port. Set `NOTES_PASSWORD` or `SOLACE_PASSWORD` for the CLI or MCP server if your app requires a password.

## Develop Solace

With Node.js 24 installed, run `npm install`, then `npm start`. In a second terminal, run `npm run dev` and open the URL Vite prints. Vite proxies API requests to the Node server. To serve a production build directly, run `npm run build` before `npm start`.

Use `npm test` for the automated tests and `npm run test:e2e` for the Chromium smoke tests after running `npx playwright install chromium` and building the frontend. [Contributor guide](CONTRIBUTING.md) · [Product roadmap](PRODUCT-ROADMAP.md)
