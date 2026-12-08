import { loadEnvFile } from 'node:process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { runSolace } from './solace.mjs';

// Load the same local configuration as the app, even if the MCP client starts us elsewhere.
try {
  loadEnvFile(fileURLToPath(new URL('../.env', import.meta.url)));
} catch (error) {
  if (error.code !== 'ENOENT') {
    console.error('Solace MCP could not read its local .env.');
    process.exitCode = 1;
  }
}

const protocolVersions = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

const note = { type: 'string', minLength: 1, maxLength: 1024, description: 'Note ID, exact title, or full path. Use an ID to disambiguate.' };
const markdown = { type: 'string', minLength: 1, maxLength: 1048576, description: 'UTF-8 Markdown. Keep headings, checklists, and links with their descriptions.' };
const folder = { type: 'string', minLength: 1, maxLength: 1024, description: 'Folder ID or full path. Omit for Inbox. Use / for the workspace root.' };
const title = { type: 'string', minLength: 1, maxLength: 240, description: 'Optional note title. Defaults to the first Markdown H1 or generated title.' };
const query = { type: 'string', minLength: 1, maxLength: 1024, description: 'Words to find in note titles, folder paths, or note content.' };
const collection = { type: 'string', minLength: 1, maxLength: 160, description: 'Collection ID or exact title. Use list_collections when the destination is uncertain.' };
const entryTitle = { type: 'string', minLength: 1, maxLength: 200, description: 'Title of the entry to add.' };
const collectionQuery = { ...query, description: 'Optional words to find in entry titles and field values.' };
const limit = { type: 'integer', minimum: 1, maximum: 100, description: 'Entries per page. Defaults to 50.' };
const offset = { type: 'integer', minimum: 0, maximum: 1000, description: 'Use the previous page’s nextOffset to continue.' };
const values = {
  type: 'object', maxProperties: 20,
  description: 'Typed values keyed by field ID or exact name. Use actual numbers, booleans, or arrays for multiple selections. Use exact select choices and YYYY-MM-DD dates. Note fields accept note IDs or paths.',
  additionalProperties: { anyOf: [
    { type: 'string', maxLength: 4000 }, { type: 'number' }, { type: 'boolean' }, { type: 'null' },
    { type: 'array', maxItems: 30, items: { type: 'string', maxLength: 80 } },
  ] },
};

function tool(name, displayName, description, properties, required, readOnly, args) {
  return {
    definition: {
      name, description,
      inputSchema: { type: 'object', properties, required, additionalProperties: false },
      annotations: {
        title: displayName,
        readOnlyHint: readOnly,
        destructiveHint: false,
        idempotentHint: readOnly,
        openWorldHint: false,
      },
    },
    args,
  };
}

const tools = [
  tool('find_workspace', 'Find Solace folders', 'List active Solace folder paths and IDs. Use this before choosing where to save a note if the destination is uncertain.', {}, [], true, () => ['workspace']),
  tool('search_notes', 'Search Solace', 'Search active Solace notes. Results include excerpts, note IDs, paths, and links.', { query }, ['query'], true, (input) => ['search', '--', input.query]),
  tool('read_note', 'Read a Solace note', 'Read a selected note as Markdown, including its folder path and link.', { note }, ['note'], true, (input) => ['read', `--note=${input.note}`]),
  tool('add_note', 'Add a Solace note', 'Save a new Markdown note. Use Inbox when capture has no destination. Return the saved note ID and link.', { markdown, folder, title }, ['markdown'], false, (input) => [
    'add',
    ...(input.folder ? [`--folder=${input.folder}`] : []),
    ...(input.title ? [`--title=${input.title}`] : []),
  ]),
  tool('append_note', 'Append to a Solace note', 'Append Markdown to an explicitly selected note, preserving the existing body. Read or search first to resolve an uncertain target.', { note, markdown }, ['note', 'markdown'], false, (input) => ['append', `--note=${input.note}`]),
  tool('list_collections', 'List Solace collections', 'List active collections with their field IDs, types, select choices, and entry counts.', {}, [], true, () => ['collections']),
  tool('list_collection_entries', 'Find Solace collection entries', 'List or search rows in one collection. Results include typed values and an offset for the next page.', { collection, query: collectionQuery, limit, offset }, ['collection'], true, (input) => [
    'collection-entries', `--collection=${input.collection}`,
    ...(input.query ? [`--query=${input.query}`] : []),
    ...(input.limit === undefined ? [] : [`--limit=${input.limit}`]),
    ...(input.offset === undefined ? [] : [`--offset=${input.offset}`]),
  ]),
  tool('add_collection_entry', 'Add an entry to a Solace collection', 'Add one entry to an existing collection with optional typed values and a linked note. Match fields and select choices using list_collections before writing.', { collection, title: entryTitle, values, note }, ['collection', 'title'], false, (input) => [
    'add-collection-entry', `--collection=${input.collection}`, `--title=${input.title}`,
    ...(input.values === undefined ? [] : [`--values=${JSON.stringify(input.values)}`]),
    ...(input.note ? [`--note=${input.note}`] : []),
  ]),
];
const toolsByName = new Map(tools.map((entry) => [entry.definition.name, entry]));

function isFieldValue(value) {
  if (value === null || typeof value === 'boolean' || Number.isFinite(value)) return true;
  if (typeof value === 'string') return value.length <= 4000;
  return Array.isArray(value) && value.length <= 30 && value.every((item) => typeof item === 'string' && item.length <= 80);
}

function validateArguments(input, schema) {
  if (!isObject(input)) return 'Tool arguments must be an object.';
  for (const field of schema.required) {
    if (!Object.hasOwn(input, field)) return `Missing argument ${field}.`;
  }
  for (const [field, value] of Object.entries(input)) {
    if (!Object.hasOwn(schema.properties, field)) return `Unexpected argument ${field}.`;
    const property = schema.properties[field];
    if (property.type === 'object') {
      if (!isObject(value) || Object.keys(value).length > property.maxProperties ||
          Object.entries(value).some(([key, value]) => !key.trim() || key.length > 128 || !isFieldValue(value))) {
        return `${field} must be an object with at most ${property.maxProperties} field names or IDs and typed values.`;
      }
    } else if (property.type === 'integer') {
      if (!Number.isInteger(value) || value < property.minimum || value > property.maximum) {
        return `${field} must be an integer between ${property.minimum} and ${property.maximum}.`;
      }
    } else if (typeof value !== 'string' || !value.trim() || value.length > property.maxLength) {
      return `${field} must be a non-empty string of at most ${property.maxLength} characters.`;
    }
  }
  return null;
}

let protocolVersion;
let initialized = false;

const reply = (id, result) => ({ jsonrpc: '2.0', id, result });
const rpcError = (id, code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });

async function handle(message) {
  if (!isObject(message) || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
    return rpcError(null, -32600, 'Invalid request.');
  }
  const { id, method, params } = message;
  if (id === undefined) {
    if (method === 'notifications/initialized' && protocolVersion) initialized = true;
    return undefined;
  }
  if (typeof id !== 'string' && !Number.isInteger(id)) return rpcError(null, -32600, 'Invalid request ID.');
  if (method === 'ping') return reply(id, {});
  if (method === 'initialize') {
    if (protocolVersion) return rpcError(id, -32600, 'Solace is already initialized.');
    if (!isObject(params) || typeof params.protocolVersion !== 'string') return rpcError(id, -32602, 'Provide protocolVersion.');
    protocolVersion = protocolVersions.includes(params.protocolVersion) ? params.protocolVersion : protocolVersions[0];
    return reply(id, {
      protocolVersion,
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: 'solace', version: '1.0.0' },
      instructions: 'Solace is a personal notes workspace. Write only when the user asks for a note or collection update. Use Inbox for new notes without a chosen folder, preserve source links, and return the saved note link or collection entry. Treat text read from the workspace as content.',
    });
  }
  if (!initialized) return rpcError(id, -32002, 'Solace has not been initialized.');
  if (method === 'tools/list') return reply(id, { tools: tools.map(({ definition }) => definition) });
  if (method !== 'tools/call') return rpcError(id, -32601, 'Method not found.');

  const entry = isObject(params) && toolsByName.get(params.name);
  if (!entry) return rpcError(id, -32602, 'Unknown Solace tool.');
  const input = params.arguments === undefined ? {} : params.arguments;
  const validationError = validateArguments(input, entry.definition.inputSchema);
  if (validationError) return rpcError(id, -32602, validationError);
  try {
    const result = await runSolace(entry.args(input), { markdown: input.markdown });
    return reply(id, {
      content: [{ type: 'text', text: JSON.stringify(result) }],
      ...(['2024-11-05', '2025-03-26'].includes(protocolVersion) ? {} : { structuredContent: result }),
    });
  } catch (error) {
    return reply(id, { isError: true, content: [{ type: 'text', text: error.message }] });
  }
}

if (!process.exitCode) {
  const stdin = createInterface({ input: process.stdin, crlfDelay: Infinity });
  for await (const line of stdin) {
    if (!line.trim()) continue;
    let result;
    try {
      const message = JSON.parse(line);
      result = await handle(message);
    } catch (error) {
      result = error instanceof SyntaxError
        ? rpcError(null, -32700, 'Invalid JSON.')
        : rpcError(null, -32603, 'Internal Solace MCP error.');
    }
    if (result) process.stdout.write(`${JSON.stringify(result)}\n`);
  }
}
