import { randomUUID } from 'node:crypto';
import { FIELD_TYPES, FILTER_TYPES, TITLE_FIELD, VIEW_TYPES, defaultCollection } from './src/collection-model.js';

const allowedId = /^[A-Za-z0-9_-]{1,128}$/;
const isRecord = input => input !== null && typeof input === 'object' && !Array.isArray(input);
const validId = value => typeof value === 'string' && allowedId.test(value);
const fieldTypes = new Set(FIELD_TYPES.map(([key]) => key));
const viewTypes = new Set(VIEW_TYPES.map(([key]) => key));
const filterTypes = new Set(FILTER_TYPES.map(([key]) => key));
const maxBytes = 3 * 1024 * 1024;
const maxRows = 1000;

export function openCollections(db, { mutateWorkspace, getNote, HttpError }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS collections (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      document TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      archived_at TEXT,
      version INTEGER NOT NULL CHECK (version >= 1)
    );
  `);
  const lookup = db.prepare('SELECT * FROM collections WHERE id = ?');
  const query = db.prepare('SELECT * FROM collections ORDER BY archived_at IS NOT NULL, updated_at DESC, id');
  const insert = db.prepare('INSERT INTO collections VALUES (?, ?, ?, ?, ?, ?, 1)');
  const update = db.prepare(`
    UPDATE collections SET title = ?, document = ?, updated_at = ?, archived_at = ?, version = version + 1 WHERE id = ?
  `);
  const bad = message => new HttpError(400, message);
  const now = () => new Date().toISOString();

  function text(value, label, size, fallback) {
    if (value === undefined && fallback !== undefined) return fallback;
    if (typeof value !== 'string' || value.length > size) throw bad(label + ' must be text up to ' + size + ' characters.');
    const clean = value.trim();
    if (!clean && fallback === undefined) throw bad(label + ' cannot be empty.');
    return clean || fallback;
  }

  function items(value, label, limit) {
    if (!Array.isArray(value) || value.length > limit) throw bad(label + ' must contain at most ' + limit + ' items.');
    return value;
  }

  function uniqueItems(value, label, limit, make) {
    const seen = new Set();
    return items(value, label, limit).map(input => {
      if (!isRecord(input) || !validId(input.id) || seen.has(input.id)) throw bad(label + ' has an invalid or duplicate ID.');
      seen.add(input.id);
      return make(input);
    });
  }

  function noteReference(value, noteIds) {
    if (value == null || value === '') return null;
    if (!validId(value)) throw bad('The note reference is invalid.');
    const resolved = noteIds?.get(value) || value;
    if (getNote(resolved)) return resolved;
    if (noteIds) return null;
    throw bad('The linked note does not exist.');
  }

  function fieldValue(field, value, noteIds) {
    if (value == null || value === '') return null;
    if (field.type === 'note') return noteReference(value, noteIds);
    if (field.type === 'checkbox' && typeof value === 'boolean') return value;
    if (['number', 'currency', 'percent'].includes(field.type) && typeof value === 'number' &&
        Number.isFinite(value) && Math.abs(value) <= 1e15) return value;
    if (field.type === 'text') return text(value, field.name, 4000, '');
    if (field.type === 'url' && typeof value === 'string' && value.length <= 2048) {
      try {
        const parsed = new URL(value);
        if (['https:', 'http:'].includes(parsed.protocol) && !parsed.username && !parsed.password) return parsed.href;
      } catch {}
    }
    if (field.type === 'date' && typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
      const clock = new Date(value + 'T00:00:00.000Z');
      if (Number.isFinite(clock.getTime()) && clock.toISOString().slice(0, 10) === value) return value;
    }
    if (field.type === 'email' && typeof value === 'string' && value.length <= 254 &&
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return value;
    if (field.type === 'phone' && typeof value === 'string' && /^[0-9+(). x-]{2,40}$/i.test(value)) return value;
    if (field.type === 'select' && field.options.includes(value)) return value;
    if (field.type === 'multiSelect' && Array.isArray(value) && value.length <= field.options.length &&
        value.every(choice => field.options.includes(choice))) return [...new Set(value)];
    throw bad('Enter a valid value for ' + field.name + '.');
  }

  function normalize(source, noteIds) {
    const title = text(source.title, 'Collection title', 160, 'Untitled collection');
    const description = text(source.description, 'Description', 500, '');
    const titleLabel = text(source.titleLabel, 'Title field label', 60, 'Name');
    const fields = uniqueItems(source.fields, 'Fields', 20, input => {
      if (!fieldTypes.has(input.type) || input.id === TITLE_FIELD || Object.hasOwn(Object.prototype, input.id)) {
        throw bad('The collection field type or ID is invalid.');
      }
      const field = { id: input.id, name: text(input.name, 'Field name', 60), type: input.type };
      if (['select', 'multiSelect'].includes(field.type)) {
        const options = items(input.options ?? [], 'Field choices', 30).map(option => text(option, 'Field choice', 80));
        field.options = [...new Set(options)];
      }
      if (field.type === 'currency') {
        field.currency = typeof input.currency === 'string' && /^[A-Z]{3}$/.test(input.currency) ? input.currency : 'USD';
      }
      return field;
    });
    const fieldIds = new Set([TITLE_FIELD, ...fields.map(field => field.id)]);
    const rows = uniqueItems(source.rows, 'Rows', maxRows, input => {
      if (input.values !== undefined && !isRecord(input.values)) throw bad('Row values must be an object.');
      const values = Object.fromEntries(fields.flatMap(field => {
        const supplied = input.values && Object.hasOwn(input.values, field.id) ? input.values[field.id] : undefined;
        const value = fieldValue(field, supplied, noteIds);
        return value === null ? [] : [[field.id, value]];
      }));
      return { id: input.id, title: text(input.title, 'Entry title', 200, 'Untitled entry'), noteId: noteReference(input.noteId, noteIds), values };
    });
    const views = uniqueItems(source.views, 'Views', 15, input => {
      if (!viewTypes.has(input.type)) throw bad('The collection view type is invalid.');
      const view = { id: input.id, name: text(input.name, 'View name', 60), type: input.type };
      if (view.type === 'board') {
        const group = fields.find(field => field.id === input.groupFieldId && field.type === 'select') ||
          fields.find(field => field.type === 'select');
        if (group) view.groupFieldId = group.id;
        else view.type = 'table';
      }
      if (fieldIds.has(input.sort?.fieldId)) {
        view.sort = { fieldId: input.sort.fieldId, direction: input.sort.direction === 'desc' ? 'desc' : 'asc' };
      }
      if (fieldIds.has(input.filter?.fieldId) && filterTypes.has(input.filter.operator)) {
        view.filter = {
          fieldId: input.filter.fieldId,
          operator: input.filter.operator,
          value: text(input.filter.value, 'Filter value', 160, ''),
        };
      }
      if (Array.isArray(input.visibleFields)) {
        view.visibleFields = [...new Set(input.visibleFields)].filter(id => id !== TITLE_FIELD && fieldIds.has(id));
      }
      return view;
    });
    const document = { description, titleLabel, fields, rows, views: views.length ? views : defaultCollection().views };
    const encoded = JSON.stringify(document);
    if (Buffer.byteLength(encoded) > maxBytes) throw new HttpError(413, 'This collection is too large to save.');
    return { title, encoded };
  }

  function output(row) {
    if (!row) return null;
    return {
      id: row.id, title: row.title, ...JSON.parse(row.document),
      createdAt: row.created_at, updatedAt: row.updated_at, archivedAt: row.archived_at, version: row.version,
    };
  }

  function dateFor(value, fallback) {
    return typeof value === 'string' && value.length <= 40 && Number.isFinite(Date.parse(value))
      ? new Date(value).toISOString() : fallback;
  }

  function add(id, data, date, archivedAt = null, updatedAt = date) {
    insert.run(id, data.title, data.encoded, date, updatedAt, archivedAt);
    return output(lookup.get(id));
  }

  return {
    list() { return query.all().map(output); },
    create(input) {
      const data = normalize({ ...defaultCollection(), ...input });
      return mutateWorkspace(() => add(randomUUID(), data, now()));
    },
    patch(id, input) {
      if (!validId(id)) throw bad('The collection ID is invalid.');
      return mutateWorkspace(() => {
        const current = output(lookup.get(id));
        if (!current) throw new HttpError(404, 'This collection could not be found.');
        if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1) {
          throw bad('Include the version of the collection you opened.');
        }
        if (input.expectedVersion !== current.version) {
          throw new HttpError(409, 'Another update changed this collection. Review that update and try again.', { collection: current });
        }
        const updating = ['title', 'description', 'titleLabel', 'fields', 'rows', 'views'].some(key => Object.hasOwn(input, key));
        if (current.archivedAt && updating) throw bad('Restore this collection before editing.');
        if (Object.hasOwn(input, 'archivedAt') && ![true, false, null].includes(input.archivedAt)) {
          throw bad('Choose whether this collection is in Trash.');
        }
        const state = Object.hasOwn(input, 'archivedAt') ? (input.archivedAt ? now() : null) : current.archivedAt;
        const data = normalize({ ...current, ...input });
        update.run(data.title, data.encoded, now(), state, id);
        return output(lookup.get(id));
      });
    },
    importRecords(records, noteIds) {
      if (records === undefined) return;
      const clock = now();
      uniqueItems(records, 'Collections', 1000, item => {
        const data = normalize({ ...defaultCollection(), ...item }, noteIds);
        const createdAt = dateFor(item.createdAt, clock);
        add(lookup.get(item.id) ? randomUUID() : item.id, data, createdAt, dateFor(item.archivedAt, null),
          dateFor(item.updatedAt, createdAt));
      });
    },
  };
}
