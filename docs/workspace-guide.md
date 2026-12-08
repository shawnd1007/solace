# Solace workspace guide

[Back to the Solace README](../README.md)

## Host Solace

Run `docker compose up --build --wait` from the project directory. Compose builds the image and waits for the app’s health endpoint. On the Docker host, open [Solace on localhost](http://127.0.0.1:8787).

The image builds the frontend in a separate stage and runs the server as a non-root user. Compose listens on a loopback address and stores workspace data in the `solace_notes-data` volume. Solace needs no cloud account or AI API key.

### Configure your instance

Copy [`.env.example`](../.env.example) to `.env` and edit the settings you need. Run `docker compose up --wait` to apply changes.

| Setting | Default | When to change it |
| --- | --- | --- |
| `SOLACE_PORT` | `8787` | Pick a different host port if another service is using it. |
| `NOTES_PASSWORD` | Empty | Set a workspace password before sharing access on a network. |
| `SEED_EXAMPLES` | `1` | Set to `0` before first launch for an empty workspace. |
| `APP_ORIGIN` | Inferred from requests | Set the exact browser origin, including scheme and any port, if your reverse proxy changes the public host. |

Use `docker compose logs -f notes` to see server output, `docker compose stop` to stop the service, and `docker compose up --build --wait` after updating the source. Keep the named volume when replacing or upgrading the container. Running `docker compose down --volumes` deletes the workspace volume.

### Open Solace on your phone

Install Tailscale on the Docker host and on the devices you want to use. Run Tailscale Serve on the Docker host. Substitute your configured loopback port if you changed it.

```sh
tailscale serve --bg --https=8443 http://127.0.0.1:8787
```

Open the HTTPS address Tailscale prints from a device allowed by your tailnet policy. On supported mobile browsers, choose **Add to Home Screen**. The installed web app connects to your server to load and save the workspace. [Tailscale Serve documentation](https://tailscale.com/docs/features/tailscale-serve)

### Windows launcher and Homepage

The Windows launcher wraps Docker startup and health checks. Run it with `-Tailscale` from Administrator PowerShell to set up Serve. If Tailscale asks you to enable HTTPS, follow the CLI prompt and rerun the launcher with `-SkipBuild` to reuse the image. Use `-HttpsPort` to choose a different HTTPS port. [Windows launcher](../Start-Solace.ps1)

The optional [Compose overlay](../compose.home-wifi.yaml) binds to the address you set in `SOLACE_LOCAL_ADDRESS`. To add Solace to an existing Homepage dashboard with **My Apps** and **Home Wi-Fi** groups, set a workspace password and run the launcher with `-UpdateHomepage`. Supply your Docker host’s LAN address with `-LocalAddress` and the location of Homepage’s services configuration with `-HomepageServicesPath`.

## Save from ChatGPT or Codex

In the browser, choose **Paste from ChatGPT** to save a Markdown draft, checklist, or reference list. Use **Inbox** for quick capture, choose a destination folder, or append to the open note. Use `📅 YYYY-MM-DD` in Markdown to assign a due date to a checklist item.

To use the CLI or connect a local Codex session, install the npm dependencies with Node.js 24. Run these commands from the checkout while Solace is running. Substitute the absolute path to the MCP script on your machine.

```sh
npm install
npm run notes -- workspace
npm run notes -- add --folder Inbox --file meeting-notes.md
codex mcp add solace -- node "$PWD/scripts/solace-mcp.mjs"
```

Set `SOLACE_URL` to the server URL if you reach it from another machine or change its port. If your workspace requires a password, set `NOTES_PASSWORD` or `SOLACE_PASSWORD` for the CLI or MCP server. Restart Codex after registration, then try asking it to save a note to a folder or add an entry to a collection. [Local MCP server](../scripts/solace-mcp.mjs)

## Import, export, and backups

Use **Workspace settings → Import notes or backup** for Markdown files, Markdown ZIPs, TextBundle or TextPack packages, and Solace JSON backups. For a Craft migration, export Markdown or TextBundle from Craft first. Solace preserves exported folder paths, resolves relative note links when their targets are present, and imports supported attachments up to 10 MiB each. Imports add copies to the current workspace. [Craft export guide](https://support.craft.do/en/import-and-export/export/space)

Export a note as Markdown, a collection as CSV, or the current workspace as JSON. The portable backup includes current notes, folders, daily-note dates, collections, and attachments referenced by current notes, with a 60 MiB limit. Use a SQLite snapshot for a full database copy that includes note history.

### Snapshot the database

Run these commands from PowerShell on the Docker host.

```powershell
$snapshot = 'Solace-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.sqlite'
docker compose exec -T notes node --input-type=module -e "import { backup, DatabaseSync } from 'node:sqlite'; const db = new DatabaseSync('/app/data/solace.sqlite', { readOnly: true }); try { await backup(db, '/tmp/solace-snapshot.sqlite'); } finally { db.close(); }"
if ($LASTEXITCODE -eq 0) { docker compose cp notes:/tmp/solace-snapshot.sqlite $snapshot }
```

To open a snapshot on a fresh source-mode instance, copy it into a fresh data directory as `solace.sqlite` before starting and set `DATA_DIR` to that directory. Keep any passwords and environment settings separately.
