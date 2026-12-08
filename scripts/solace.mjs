import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const help = `Solace notes

Usage
  node scripts/solace.mjs workspace
  node scripts/solace.mjs search <words>
  node scripts/solace.mjs read <note>
  node scripts/solace.mjs add [--folder <path>] [--title <title>] [--file <path>]
  node scripts/solace.mjs append <note> [--file <path>]
  node scripts/solace.mjs collections
  node scripts/solace.mjs collection-entries <collection> [--query <words>] [--limit <1-100>] [--offset <number>]
  node scripts/solace.mjs add-collection-entry <collection> --title <title> [--values <JSON object>] [--note <note>]

Use a note ID, exact title, or full path such as "Work/Week One" to select a note.
Use a folder ID, an exact folder name, or a full path such as "Work/Reference".
Add puts notes in Inbox by default. Use --folder / to save at the workspace root.
Add and append read UTF-8 Markdown from --file or standard input.
Commands return JSON. Read includes the note's Markdown.
Select a collection by ID or exact title. Collection values use field IDs or exact field names as keys.

SOLACE_URL defaults to local port 8787 (or SOLACE_PORT) and accepts a Tailscale Serve URL.
If app sign-in is enabled, set SOLACE_PASSWORD or NOTES_PASSWORD.
To load the project .env, run node --env-file-if-exists=.env scripts/solace.mjs …`;

const markdownLimit = 1024 * 1024;
const allowedOptions = {
  workspace: [],
  search: [],
  read: ['note'],
  add: ['file', 'folder', 'title'],
  append: ['file', 'note'],
  collections: [],
  'collection-entries': ['collection', 'query', 'limit', 'offset'],
  'add-collection-entry': ['collection', 'title', 'values', 'note'],
};

function parseCommand(args) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h' },
      file: { type: 'string' },
      folder: { type: 'string' },
      title: { type: 'string' },
      note: { type: 'string' },
      collection: { type: 'string' },
      query: { type: 'string' },
      limit: { type: 'string' },
      offset: { type: 'string' },
      values: { type: 'string' },
    },
  });
  const [command, ...arguments_] = positionals;
  if (values.help || !command || command === 'help') return { command: 'help' };
  if (!Object.hasOwn(allowedOptions, command)) throw new Error(`Unknown command "${command}". Run with --help.`);
  for (const name of Object.keys(values)) {
    if (!allowedOptions[command].includes(name)) throw new Error(`--${name} is unavailable for ${command}.`);
    if (!values[name].trim()) throw new Error(`Provide a value for --${name}.`);
  }
  if (['workspace', 'add', 'collections'].includes(command)) {
    if (arguments_.length) throw new Error(`Unexpected text after ${command}. Run with --help.`);
    return { command, ...values };
  }
  if (command === 'search') {
    const query = arguments_.join(' ').trim();
    if (!query) throw new Error('Provide words to search for.');
    return { command, query };
  }
  if (command === 'collection-entries' || command === 'add-collection-entry') {
    if (arguments_.length > 1 || (values.collection && arguments_.length)) {
      throw new Error('Provide one collection selector. Quote titles with spaces.');
    }
    const selector = (values.collection ?? arguments_[0])?.trim();
    if (!selector) throw new Error('Provide a collection ID or exact title.');
    if (command === 'add-collection-entry' && !values.title) throw new Error('Provide the new entry title with --title.');
    return { command, ...values, selector };
  }
  if (arguments_.length > 1 || (values.note && arguments_.length)) throw new Error('Provide one note selector. Quote paths or titles with spaces.');
  const selector = (values.note ?? arguments_[0])?.trim();
  if (!selector) throw new Error('Provide a note ID, exact title, or full path.');
  return { command, ...values, selector };
}

function connection() {
  let base;
  try {
    const port = process.env.SOLACE_PORT || '8787';
    if (!process.env.SOLACE_URL && (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535)) {
      throw new Error('Invalid local port.');
    }
    base = new URL(process.env.SOLACE_URL || `http://127.0.0.1:${port}`);
  } catch {
    throw new Error('Set SOLACE_PORT to a valid port or SOLACE_URL to a valid loopback or Tailscale Serve origin.');
  }
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname);
  const tailscaleServe = base.protocol === 'https:' && base.hostname.endsWith('.ts.net');
  if (base.username || base.password || base.pathname !== '/' || base.search || base.hash ||
      !(tailscaleServe || (loopback && ['http:', 'https:'].includes(base.protocol)))) {
    throw new Error('SOLACE_URL must be a loopback or Tailscale Serve origin.');
  }

  let cookie;
  async function request(path, { method = 'GET', payload } = {}) {
    const headers = { Accept: 'application/json' };
    if (cookie) headers.Cookie = cookie;
    if (payload !== undefined) headers['Content-Type'] = 'application/json';
    let response;
    try {
      response = await fetch(new URL(path, base), {
        method,
        headers,
        body: payload === undefined ? undefined : JSON.stringify(payload),
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new Error(`Could not reach Solace at ${base.origin}. Check that it is running and reachable.`);
    }
    let data;
    try {
      data = await response.json();
    } catch {
      throw new Error(`Solace returned an unexpected response (${response.status}).`);
    }
    if (!response.ok) {
      if (response.status === 409 && path.startsWith('/api/notes/')) {
        throw new Error('The note changed before the append could be saved. Read the current note and retry.');
      }
      if (response.status === 409 && path.startsWith('/api/collections/')) {
        throw new Error('The collection changed before the entry could be saved. Review its current entries and retry.');
      }
      if (path === '/api/session') {
        if (response.status === 429) throw new Error('Solace is limiting sign-in attempts. Try again later.');
        throw new Error(`Solace sign-in failed (${response.status}). Check SOLACE_PASSWORD or NOTES_PASSWORD.`);
      }
      throw new Error(typeof data.error === 'string' ? data.error : `Solace request failed (${response.status}).`);
    }
    const session = response.headers.getSetCookie()[0];
    if (session) [cookie] = session.split(';', 1);
    return data;
  }

  async function connect() {
    const session = await request('/api/session');
    if (!session.requiresAuth || session.authenticated) return;
    const password = process.env.SOLACE_PASSWORD || process.env.NOTES_PASSWORD;
    if (!password) throw new Error('Solace sign-in is enabled. Set SOLACE_PASSWORD or NOTES_PASSWORD.');
    await request('/api/session', { method: 'POST', payload: { password } });
  }

  return { connect, request, origin: base.origin };
}

const fold = (value) => value.normalize('NFKC').toLowerCase();

function activeWorkspace({ folders, notes }) {
  const foldersById = new Map(folders.map((folder) => [folder.id, folder]));
  const folderPaths = new Map();

  function folderPath(id) {
    if (id == null) return [];
    if (folderPaths.has(id)) return folderPaths.get(id);
    const folder = foldersById.get(id);
    if (!folder || folder.archivedAt) return null;
    const parentPath = folderPath(folder.parentId);
    const path = parentPath ? [...parentPath, folder.name] : null;
    folderPaths.set(id, path);
    return path;
  }

  return {
    folders: folders.flatMap((folder) => {
      const path = folderPath(folder.id);
      return path ? [{ ...folder, path: path.join('/') }] : [];
    }),
    notes: notes.flatMap((note) => {
      const path = folderPath(note.folderId);
      return path && !note.archivedAt ? [{ ...note, path: [...path, note.title].join('/') }] : [];
    }),
  };
}

function resolveItem(items, selector, kind, label) {
  const idMatch = items.find((item) => item.id === selector);
  if (idMatch) return idMatch;
  const normalized = fold(selector.replace(/^\//, ''));
  const absolute = selector.startsWith('/');
  const matches = items.filter((item) => fold(item.path) === normalized || (!absolute && fold(item[label]) === normalized));
  if (!matches.length) throw new Error(`Could not find ${kind} "${selector}".`);
  if (matches.length > 1) {
    const examples = matches.slice(0, 6).map(({ path, id }) => `/${path} (${id})`).join(', ');
    throw new Error(`Several ${kind}s match "${selector}". Use an ID or a path starting with /. Matches: ${examples}.`);
  }
  return matches[0];
}

function describeNote(note, origin) {
  return {
    id: note.id,
    title: note.title,
    folderId: note.folderId,
    path: note.path,
    updatedAt: note.updatedAt,
    url: `${origin}/#note/${encodeURIComponent(note.id)}`,
  };
}

function textContent(node) {
  if (typeof node?.text === 'string') return node.text;
  if (!Array.isArray(node?.content)) return '';
  const inline = ['paragraph', 'heading', 'codeBlock'].includes(node.type);
  return node.content.map(textContent).join(inline ? '' : ' ');
}

function searchNotes(notes, query, origin) {
  const normalized = fold(query);
  const words = normalized.split(/\s+/);
  return notes.flatMap((note) => {
    const title = fold(note.title);
    const location = fold(note.path);
    const text = textContent(note.content).replace(/\s+/g, ' ').trim();
    const body = fold(text);
    if (!words.every((word) => location.includes(word) || body.includes(word))) return [];
    const rank = title === normalized ? 0 : title.startsWith(normalized) ? 1 : title.includes(normalized) ? 2 : 3;
    const match = words.map((word) => body.indexOf(word)).find((position) => position >= 0) ?? 0;
    const start = Math.max(0, match - 45);
    const end = start + 155;
    const excerpt = `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`;
    return [{ ...describeNote(note, origin), excerpt, rank }];
  }).sort((left, right) => left.rank - right.rank || String(right.updatedAt).localeCompare(String(left.updatedAt)))
    .slice(0, 50).map(({ rank, ...result }) => result);
}

function describeCollection({ id, title, description, fields, rows, version }) {
  return { id, title, description, fields, entryCount: rows.length, version };
}

function collectionSelector(collections, selector) {
  const byId = collections.find((collection) => collection.id === selector);
  if (byId) return byId;
  const matches = collections.filter((collection) => fold(collection.title) === fold(selector));
  if (!matches.length) throw new Error(`Could not find an active collection titled "${selector}".`);
  if (matches.length > 1) throw new Error(`Several collections have that title. Use an ID: ${matches.map((item) => item.id).join(', ')}.`);
  return matches[0];
}

function pageOption(value, name, fallback, minimum, maximum) {
  if (value === undefined) return fallback;
  if (!/^\d+$/.test(value) || Number(value) < minimum || Number(value) > maximum) {
    throw new Error(`--${name} must be an integer between ${minimum} and ${maximum}.`);
  }
  return Number(value);
}

function collectionFields(collection, rawValues) {
  let fields;
  try {
    fields = rawValues === undefined ? {} : JSON.parse(rawValues);
  } catch {
    throw new Error('--values must be a valid JSON object.');
  }
  if (!fields || typeof fields !== 'object' || Array.isArray(fields)) throw new Error('--values must be a JSON object.');
  const used = new Set();
  return Object.entries(fields).map(([key, value]) => {
    const matches = collection.fields.filter((field) => field.name === key);
    const field = collection.fields.find((item) => item.id === key) ?? (matches.length === 1 ? matches[0] : null);
    if (!field) throw new Error(matches.length ? `Field name "${key}" is ambiguous. Use its ID.` : `Unknown collection field "${key}".`);
    if (used.has(field.id)) throw new Error(`Supply one value for "${field.name}".`);
    if (typeof value === 'number' && !Number.isFinite(value)) throw new Error(`Use a finite number for "${field.name}".`);
    used.add(field.id);
    return { field, value };
  });
}

async function runCollections(options, request, origin) {
  const { collections } = await request('/api/collections');
  const active = collections.filter((collection) => !collection.archivedAt);
  const workspaceUrl = `${origin}/#view/collections`;
  if (options.command === 'collections') return { collections: active.map(describeCollection), workspaceUrl };

  const collection = collectionSelector(active, options.selector);
  if (options.command === 'collection-entries') {
    const limit = pageOption(options.limit, 'limit', 50, 1, 100);
    const offset = pageOption(options.offset, 'offset', 0, 0, Number.MAX_SAFE_INTEGER);
    const words = options.query ? fold(options.query.trim()).split(/\s+/) : [];
    const matches = collection.rows.filter((row) => {
      const text = fold([row.title, ...Object.values(row.values).flat()].join(' '));
      return words.every((word) => text.includes(word));
    });
    return {
      collection: describeCollection(collection),
      entries: matches.slice(offset, offset + limit),
      total: matches.length,
      nextOffset: offset + limit < matches.length ? offset + limit : null,
      workspaceUrl,
    };
  }

  const fields = collectionFields(collection, options.values);
  const needsNotes = Boolean(options.note) || fields.some(({ field, value }) => field.type === 'note' && value);
  const notes = needsNotes ? activeWorkspace(await request('/api/workspace')).notes : [];
  const values = Object.fromEntries(fields.map(({ field, value }) => {
    if (field.type !== 'note' || value == null || value === '') return [field.id, value];
    if (typeof value !== 'string') throw new Error(`Use a note ID or path for "${field.name}".`);
    return [field.id, resolveItem(notes, value.trim(), 'note', 'title').id];
  }));
  const note = options.note ? resolveItem(notes, options.note.trim(), 'note', 'title') : null;
  const row = { id: randomUUID(), title: options.title.trim(), noteId: note?.id ?? null, values };
  const saved = await request(`/api/collections/${encodeURIComponent(collection.id)}`, {
    method: 'PATCH',
    payload: { expectedVersion: collection.version, rows: [...collection.rows, row] },
  });
  return { collection: describeCollection(saved), entry: saved.rows.find((item) => item.id === row.id), workspaceUrl };
}

async function readMarkdown(file) {
  if (!file && process.stdin.isTTY) throw new Error('Pipe Markdown to Solace or use --file <path>.');
  const stream = file ? createReadStream(file) : process.stdin;
  const chunks = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.length;
    if (size > markdownLimit) throw new Error('Markdown input exceeds 1 MiB. Split it across notes or use workspace import.');
    chunks.push(chunk);
  }
  let markdown;
  try {
    markdown = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
  } catch {
    throw new Error('Save or pipe the Markdown as UTF-8.');
  }
  return markdown;
}

export async function runSolace(args, { markdown: suppliedMarkdown } = {}) {
  const options = parseCommand(args);
  if (options.command === 'help') {
    console.log(help);
    return;
  }

  const writes = ['add', 'append'].includes(options.command);
  let markdown;
  if (writes) {
    markdown = suppliedMarkdown ?? await readMarkdown(options.file);
    if (!markdown.trim()) throw new Error('The Markdown input is empty.');
    if (Buffer.byteLength(markdown) > markdownLimit) throw new Error('Markdown input exceeds 1 MiB. Split it across notes or use workspace import.');
  }
  const { connect, request, origin } = connection();
  await connect();
  if (['collections', 'collection-entries', 'add-collection-entry'].includes(options.command)) {
    return runCollections(options, request, origin);
  }
  const { folders, notes } = activeWorkspace(await request('/api/workspace'));

  if (options.command === 'workspace') {
    return {
      folders: folders.map(({ id, name, parentId, path }) => ({ id, name, parentId, path })),
      noteCount: notes.length,
    };
  }
  if (options.command === 'search') return { notes: searchNotes(notes, options.query, origin) };

  const { markdownToNote, noteToMarkdown } = await import('../src/portability.js');
  if (options.command === 'add') {
    const { title, content, warnings } = markdownToNote(markdown, options.title);
    let folder;
    if (options.folder && options.folder !== '/') {
      folder = resolveItem(folders, options.folder, 'folder', 'name');
    } else if (!options.folder) {
      folder = folders.find((item) => item.parentId == null && fold(item.name) === 'inbox');
      if (!folder) folder = await request('/api/folders', { method: 'POST', payload: { name: 'Inbox', parentId: null } });
    }
    const note = await request('/api/notes', {
      method: 'POST',
      payload: { title, content, folderId: folder?.id ?? null },
    });
    const path = folder ? `${folder.path ?? folder.name}/${note.title}` : note.title;
    return { ...describeNote({ ...note, path }, origin), warnings };
  }

  const note = resolveItem(notes, options.selector, 'note', 'title');
  if (options.command === 'read') return { ...describeNote(note, origin), markdown: noteToMarkdown(note) };

  const { content, warnings } = markdownToNote(markdown, note.title);
  const existing = note.content?.content ?? [];
  const hasBody = existing.some((node) => node.type !== 'paragraph' || node.content?.length);
  const added = (content.content ?? []).filter((node) => node.type !== 'paragraph' || node.content?.length);
  if (!added.length) throw new Error('The Markdown has no content to append.');
  const updated = await request(`/api/notes/${encodeURIComponent(note.id)}`, {
    method: 'PATCH',
    payload: {
      expectedVersion: note.version,
      content: { type: 'doc', content: [...(hasBody ? existing : []), ...added] },
    },
  });
  return { ...describeNote({ ...updated, path: note.path }, origin), warnings };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = await runSolace(process.argv.slice(2));
    if (result !== undefined) console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    console.error(`Solace: ${error.message}`);
    process.exitCode = 1;
  }
}
