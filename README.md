<p align="center">
  <img src="public/solace-192.png" alt="" width="64" height="64">
</p>
<h1 align="center">Solace</h1>
<p align="center">A self-hosted workspace for notes, daily plans, and the links you want to keep.</p>
<p align="center">
  <a href="https://github.com/shawnd1007/solace/actions/workflows/ci.yml"><img src="https://github.com/shawnd1007/solace/actions/workflows/ci.yml/badge.svg" alt="Solace CI"></a>
</p>
<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#workspace-tour">Workspace tour</a> ·
  <a href="docs/workspace-guide.md">Workspace guide</a>
</p>

![Solace’s block editor showing a project brief with a callout, checklist, and linked notes beside the folder navigation](docs/screenshots/solace-editor.png)

Solace brings long-form notes, checklists, and structured collections into one browser workspace. Capture a ChatGPT conversation as Markdown, file it alongside your notes, and find it later through search, tags, or backlinks. The app runs from source or in Docker and stores its data in SQLite on the host you choose.

## Quick start

Install Docker with the Compose plugin. On Windows, use Docker Desktop in Linux container mode.

1. Save the latest release’s `compose.yaml` in a folder of its own. [Solace releases](https://github.com/shawnd1007/solace/releases)
2. In a terminal, go to that folder and start Solace.

   ```sh
   docker compose up -d --wait
   ```

3. Open [Solace on localhost](http://127.0.0.1:8787) on the Docker host.

Each release’s Compose file pulls its matching image from GitHub Container Registry. The image supports `linux/amd64` and `linux/arm64`. Until the first release is published, use the [source build](#build-from-source).

Solace listens on the Docker host’s loopback address by default. The first launch includes examples. For an empty workspace, create a `.env` file alongside `compose.yaml` with `SEED_EXAMPLES=0` before starting Solace. If port `8787` is in use, set `SOLACE_PORT` in that file and open the new port. [Hosting and access from other devices](docs/workspace-guide.md#host-solace)

## Update Solace

1. In Solace, open **Workspace settings → Download workspace backup** and save the backup.
2. Replace `compose.yaml` in the same folder with the file from the new release. Keep the same Compose project and any existing `.env` file.
3. Run `docker compose up -d --wait` from that folder.

Docker stores the SQLite workspace in the named volume `solace_notes-data`, mounted at `/app/data`. The volume persists when Compose replaces the container. Keep it when updating or removing the service.

## Build from source

Run this from a checkout of the source, then open [Solace on localhost](http://127.0.0.1:8787).

```sh
docker compose up -d --build --wait
```

See the [contributor guide](CONTRIBUTING.md) for the Node.js setup and test commands.

## Workspace tour

### Notes and writing

Write with slash commands, callouts, tables, checklists, and attachments. Organize documents in nested folders, connect them with backlinks, and use inline tags to bring related notes together. Version history lets you preview and restore earlier saves.

### Collections

Track structured records with typed fields and saved Table, Gallery, or Board views. Link notes to records and export collections as CSV.

![Solace Collections in light theme, showing deliverables grouped by status with due dates and links to notes](docs/screenshots/solace-collections.png)

### Calendar and tasks

Open a daily note from the calendar and add due dates to checklist items. Dated tasks appear alongside daily notes on the calendar and together in the Tasks view.

![Solace Calendar showing daily-note markers and the two tasks due on the selected day](docs/screenshots/solace-calendar.png)

### Capture and portability

Use **Paste from ChatGPT** to save Markdown to the Inbox or a folder. The local Codex MCP server and CLI can also save or append notes and add collection records through the same API.

Import Markdown, Craft exports, or a Solace backup. Export individual notes as Markdown or download a JSON workspace backup. [Codex setup](docs/workspace-guide.md#save-from-chatgpt-or-codex) · [Import and backup instructions](docs/workspace-guide.md#import-export-and-backups)

## Development

Solace uses React and Vite for the interface and Tiptap for the editor. One Node.js process serves the frontend and API, backed by SQLite. Docker and CI use Node.js 24.

```sh
npm install
npm run build
npm start
```

Open [Solace on localhost](http://127.0.0.1:8787). For frontend hot reload, leave the server running and use `npm run dev` in a second terminal. GitHub Actions runs the Node and Chromium suites and verifies that Docker persists data after container replacement.

[Contributing](CONTRIBUTING.md) · [Product roadmap](PRODUCT-ROADMAP.md) · [Deployment and backups](docs/workspace-guide.md)

## Publishing releases

- With CI passing, push a version tag that matches `package.json`, such as `v1.1.0`. The workflow publishes the image to GHCR, smoke-tests it, and creates a draft GitHub Release with the version-specific `compose.yaml` attached.
- For the first public release, set the package’s visibility to **Public** in GitHub package settings after the first push. Confirm that the image referenced by the attached `compose.yaml` pulls from a Docker client without registry credentials.
- Verify the draft’s Compose asset, then publish the GitHub Release.
