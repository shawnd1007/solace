# Solace product roadmap

Solace is a self-hosted notes and planning workspace with its own visual identity. The release target is one polished product for a Windows PC and the devices on its tailnet, with a path from personal workflows to the wider capabilities cataloged in the [Craft feature review](CRAFT-REVIEW.md).

The checks below define release scope. The [README](README.md) describes the current build and operating instructions.

The current source integrates document recovery, file attachments and TextBundle migration, typed Collections with saved views and CSV, hierarchical tags, richer blocks, a calendar with dated notes and due tasks, and standalone web app metadata. Local Codex can also read and add collection entries. The [contributor guide](CONTRIBUTING.md) explains the local test and pull request workflow. The release gate still includes a clean dependency install, a real Chromium run, and verification on the intended Docker and Tailscale host.

## 1. Reproducible personal workspace

- From a fresh checkout, install with the committed dependency lockfile, build, and run the automated suites on supported Node.js versions. A GitHub pull request should run the same clean install, tests, and production build as the local workflow.
- A first launch works with sample data or an empty workspace. Create nested folders, move and rename items, star and search them, open a saved link, archive a folder, and restore it with its child notes. Invalid folder moves preserve the tree and return an actionable error.
- Create a note from a template. Add headings, checklists, a purchase link with a description, a table, and a reference to a second note. Verify keyboard editing, mobile touch controls, backlinks, and saved content after refresh. Check that another connected device sees the changes and that a concurrent edit offers a way to recover both versions.
- Paste Markdown into Inbox, file it in a folder, and append a second note body to an existing note from local Codex. A correct command returns the actual saved note link. The same operations work in a browser with no AI session or API key.
- Import a Markdown file and a ZIP containing nested folders, escaped filenames, checklists, and relative links. The results identify any skipped entries. Export a note, then restore a complete JSON backup to a clean workspace. Compare content, relationships, and folder structure.
- Compose builds and launches a healthy container on the supported Windows deployment. A note created through the published tailnet HTTPS URL survives a container restart and opens on a second tailnet device. The Compose port binds to loopback and the tailnet route opens only for authorized devices and users.

## 2. Personal planning and navigation

- A calendar opens or creates exactly one daily note per Space and local calendar date. Support a configurable workspace timezone and a reusable default template. Applying a new daily template preserves existing notes. Test dates across daylight saving transitions and midnight.
- Present Inbox, Today, Upcoming, and completed tasks across the workspace. Document tasks and standalone tasks can carry independent start dates and deadlines. Editing a checkbox in a note updates the task view, and edits from the task view update the same block.
- Add notification preferences and repeat rules with weekdays, monthly and yearly dates, and custom intervals. Verify recurring completion creates the correct next occurrence, overdue uses the deadline, reminders fire once, and restart resumes pending reminders. External calendar providers can be disconnected without changing local events or notes.
- Provide private Spaces with scoped settings, templates, task views, tags, and search. Moving notes between Spaces preserves note identity and reports any newly inaccessible links.
- Add note and block anchors and a backlink view that identifies the originating block. Reordering or moving a block preserves its stable address. Add searchable hierarchical tags with rename and merge, Quick Open across allowed Spaces, and find and replace inside a note.

## 3. Collections and richer documents

- Build a Collection as durable records and field definitions, with a detailed page on each record. The same data appears in Table, Gallery, and Kanban views with saved filters, sort order, grouping, and visible fields. Changing a status by moving a card updates the Table immediately. Include typed text, numeric and currency, date, select fields, booleans, links, and one- or two-way record relations. Test field changes, conflicting edits, reference deletion, and CSV and Markdown joins and export.
- Ship editable templates for a purchase comparison and an AZ-104 lab tracker. The purchase example can store a link, notes, price, interest, and purchase state. The lab example can associate a lab with its study topic and record the result. Check that placeholder data can be replaced without modifying templates.
- Extend document authoring with nested subpages and cards, movable blocks, callouts, collapsible sections, cover images, colors, custom note templates, and keyboard navigation. Verify moves retain links, annotations, and ordering at all supported breakpoints.
- Store private images, documents, audio, and video in persistent storage. Verify upload, download, inline display, deletion and recovery, migration of relative attachment links, and complete backup/restore on a fresh host. Imported unsupported block types retain a readable representation with a migration report.
- Add unit-tested table formulas, code highlighting, LaTeX, Mermaid, diagrams, and whiteboards. Test circular references and formula changes. Test diagrams and formula rendering on touch and small screens, and preserve source text through backup and export.

## 4. Recovery, portability, and offline devices

- Provide automatically saved document versions, useful change metadata, and a preview and restore flow. Restore is reversible and creates a new version. Deleting a folder, note, subpage, block, or attachment follows a written recovery and retention rule.
- Provide versioned, backwards-readable data backups for documents, attachments, templates, tasks, collections, and access metadata. A second instance can restore an older supported backup and preserve Markdown or ZIP export routes to other tools. Add formats incrementally with representative public or synthetic fixtures and a clear unsupported-content report.
- Add a desktop and mobile install path through the web app. Offline can cache intentionally selected notes and attachments, accept local changes, and queue them for replay. Reconnect and merge independent block edits across two devices. When the same block changed on both, preserve the competing versions with clear recovery. An intentionally signed-out client clears local workspace contents.
- Add native wrappers or deeper integrations when browser and installed-web behavior is insufficient. Acceptance requires actual Windows and Apple-device verification, keyboard and touch parity, and an upgrade path preserving local queues.

## 5. Accounts, collaboration, and publishing

- Introduce separate owner, editor, and viewer accounts with explicit invitations and access to selected documents or Spaces. Verify direct URLs, backlinks, tasks, search, exports, attachments, and API calls check the same permissions. Expired or revoked access stops working for subsequent requests.
- Add comments and simultaneous editing with separate authorship, presence, and recovery. Two clients can edit different blocks concurrently. Multiple edits to one block have deterministic outcomes and can be recovered through history. A viewer can only act within the comment and download permissions granted by the owner.
- Publish an explicitly selected document as a separately permissioned read-only page. The default remains private. Revoke a published link, set expiry, verify password protection where enabled, and keep private backlink targets and attachments out of the published page. Add domains, branding, indexing controls, analytics, and presentation mode once the publishing boundary passes automated checks.

## 6. Capture, integrations, and AI

- Publish a versioned REST contract and scoped credentials for scripts. Extend local MCP to search and read notes, append or create content, manage daily notes and tasks, and query or update permitted Collections. Read-only credentials cannot execute write operations, and retrying the same capture avoids duplicates.
- Add clipper, email ingestion, and calendar connectors as independent entry points into the same capture workflow. Each capture preserves its source link or message identifier and repeated delivery creates a single item. Secrets stay outside repo files and backup presentation.
- Add an optional assistant for search, summarized answers with note links, and proposed edits that the user can inspect and undo. Record which notes were used and respect access restrictions. Treat external model providers, local inference, PDF/image OCR, semantic indexing, and reusable prompts as individually testable capabilities.
- Validate private hosted ChatGPT access only in an eligible workspace using an authenticated private endpoint or OpenAI Secure MCP Tunnel. Confirm read behavior first and test writes with a workspace that explicitly permits them. Local Codex and browser capture remain available independently of hosted eligibility. [ChatGPT custom MCP](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) · [Secure MCP Tunnel](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels)

## Deployment and GitHub release targets

| Target | Release evidence |
| --- | --- |
| Windows development | Source lives in the project directory. Clean dependency install, dev server, production build, and automated tests run from PowerShell. Release notes state supported Node.js versions. |
| Windows home deployment | Docker Desktop in Linux container mode runs a non-root app with a persistent named volume. Tailscale Serve proxies the loopback listener and the user can open one stable HTTPS address from the Windows PC, Mac, and phone. Verify restart, backup and restore, authentication, and log output on that host. |
| Linux Docker deployment | The same Compose setup and documented environment settings work on a Linux Docker host. A release smoke test creates data, recreates the app container, and verifies the data and health endpoint. Track ARM64 separately until both build and runtime checks pass. |
| GitHub repository | Include the dependency lockfile, documented configuration, reproducible local and container builds, tests, and GitHub Actions. Keep secrets, local data, artifacts, and personal notes out of history. Select a license and repository visibility before external publication. Upload releasable images only after an explicit release decision. |
| Migration and support | Document data directories, environment variables, upgrades, backup/restore, imports and fallback steps for Tailscale or Docker issues. Each feature release identifies its migration behavior and provides a verified way to move or recover workspace data. |

The release gate is a clean setup from source, a successful Docker and Tailscale smoke test, and completion of the core workflows on desktop and phone. Source-level checks, browser previews, and automated tests are recorded separately because each validates a different part of that outcome. [GitHub Actions for Node.js](https://docs.github.com/en/actions/tutorials/build-and-test-code/nodejs) · [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve)
