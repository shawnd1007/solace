# Developing Solace

Solace uses React and Vite for the browser, Tiptap for documents, and a Node.js server with SQLite for storage. The data path is the same in source mode and Docker. The frontend talks to `/api`, and both the terminal tool and local Codex MCP server use that same API.

## Work locally

Use Node.js 24, which matches the Docker image and CI. From the project root, install dependencies with `npm ci` when the lockfile is present, or `npm install` to create one.

```powershell
npm install
npm start
```

Run `npm run dev` in a second terminal. Open the URL Vite prints. Vite proxies API requests to the server at `http://127.0.0.1:8787`.

The server uses `data/` by default. For schema work or import experiments, set `DATA_DIR` to a separate scratch folder before starting the server. Use invented notes and links in fixtures so reviews and browser diagnostics are safe to share.

## Verify a change

| Check | Command | What it covers |
| --- | --- | --- |
| Automated tests | `npm test` | Persistence, API behavior, and note import/export |
| Production build | `npm run build` | Bundled frontend and executable assets |
| Browser smoke | `npx playwright install chromium` once, then `npm run test:e2e` | Create and organize notes, edit and save, capture Markdown, restore history, work with collection entries, and open due tasks and daily notes from Calendar |
| Docker startup | `docker compose config --quiet` and `docker compose up --build --wait` | Compose configuration, image build, startup, and health check |

Build the frontend before running the browser suite locally. It launches a loopback server with temporary SQLite data. CI runs the same suite against an isolated Compose project, recreates the container, and verifies that the notes and collections are still present. Browser traces and container logs help investigate failures.

For a UI change, also check the affected task on a narrow viewport and with the keyboard. For a storage or migration change, test an existing workspace and a backup import as well as a fresh workspace.

## Work toward a pull request

Once GitHub is connected, start each change from `main` on a short-lived branch. Name it by the user outcome, such as `feat/collection-filters` or `fix/restore-version`.

1. Write a short issue or proposal describing the workflow and how to tell when it works.
2. Build one complete slice. For a feature that needs storage, include the data changes, API, interface, and a way to verify it in the same review.
3. Run the checks above. In the pull request, describe what changed, the scenarios you exercised, and any migration or deployment considerations. Add before and after screenshots for visual changes when they make review easier.
4. Wait for Solace CI and resolve review findings before merging. CI validates the project. Deploy the merged code from the intended host.

Keep `.env`, workspace databases, real notes and exports, build output, test diagnostics, and installed dependencies outside Git. Dependency changes belong with an updated npm lockfile.

## Deploy a reviewed change

Download a workspace backup before deploying changes to the database or import format. Deploy from the host with the commands in [README.md](README.md), keeping its existing Compose volume. Verify health and open a known note over the host's private HTTPS address. Record the deployed commit so the prior application version can be located if a rollback is needed.
