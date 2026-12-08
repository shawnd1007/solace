import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { dirname, extname, resolve, sep } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { openCollections } from './collections.mjs'
import { mediaDisposition, mediaLimit, openMedia } from './media.mjs'
import { starterFolders, starterNotes } from './seed.mjs'

const projectDir = dirname(fileURLToPath(import.meta.url))
const emptyContent = { type: 'doc', content: [{ type: 'paragraph' }] }
const noteLimit = 8 * 1024 * 1024
const noteHistoryLimit = 50
const backupLimit = 64 * 1024 * 1024
const portableExportLimit = 60 * 1024 * 1024
const sessionAge = 30 * 24 * 60 * 60
const loginWindow = 5 * 60 * 1000
const sessionCookie = 'solace_session'
const idFormat = /^[A-Za-z0-9_-]{1,128}$/
const elementFormat = /^[A-Za-z][A-Za-z0-9_]{0,63}$/
const webProtocols = new Set(['http:', 'https:'])
const linkProtocols = new Set([...webProtocols, 'mailto:', 'tel:'])

const mimeTypes = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
}

class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message)
    this.status = status
    this.extra = extra
  }
}

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const own = (object, key) => Object.hasOwn(object, key)
const now = () => new Date().toISOString()
const bad = message => new HttpError(400, message)

function label(value, name, max, fallback) {
  if (typeof value !== 'string' || value.length > max) {
    throw bad(name + ' must be a string up to ' + max + ' characters.')
  }
  const trimmed = value.trim()
  if (trimmed || fallback !== undefined) return trimmed || fallback
  throw bad(name + ' cannot be empty.')
}

function id(value, name) {
  if (typeof value !== 'string' || !idFormat.test(value)) {
    throw bad(name + ' is invalid.')
  }
  return value
}

function optionalId(value, name) {
  return value == null ? null : id(value, name)
}

function timestamp(value, name) {
  if (typeof value !== 'string' || value.length > 40 || !Number.isFinite(Date.parse(value))) {
    throw bad(name + ' must be a valid date.')
  }
  return new Date(value).toISOString()
}

function calendarDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw bad('Use a valid calendar date in YYYY-MM-DD format.')
  }
  const date = new Date(value + 'T00:00:00.000Z')
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw bad('Use a valid calendar date in YYYY-MM-DD format.')
  }
  return value
}

function archiveTimestamp(value) {
  if (value == null || value === false) return null
  if (value === true) return now()
  return timestamp(value, 'Archived date')
}

function boolean(value, name) {
  if (typeof value !== 'boolean') throw bad(name + ' must be true or false.')
  return value
}

function validateUrl(value, label, protocols, absolute = false) {
  let protocol
  if (typeof value === 'string' && value.length > 0 && value.length <= 8192) {
    try {
      protocol = new URL(value, absolute ? undefined : 'https://solace.invalid').protocol
    } catch {
      // A malformed URL has no allowed protocol.
    }
  }
  if (!protocols.has(protocol)) throw bad(label + ' uses an unsupported URL.')
}

function validateContent(doc, { noteIds, resolveAttachment } = {}) {
  if (!isObject(doc) || doc.type !== 'doc' || !Array.isArray(doc.content)) {
    throw bad('Note content must be an editor document.')
  }
  const pending = [[doc, 0]]
  let elements = 0
  while (pending.length) {
    const [node, depth] = pending.pop()
    if (!isObject(node) || typeof node.type !== 'string' || !elementFormat.test(node.type)) {
      throw bad('The note contains an invalid editor block.')
    }
    elements += 1
    if (depth > 64 || elements > 50_000) throw bad('The note has too many nested editor blocks.')
    if (node.type === 'text' && typeof node.text !== 'string') throw bad('A text block requires text.')
    if (own(node, 'attrs') && !isObject(node.attrs)) throw bad('An editor block has invalid attributes.')
    if (node.type === 'image' && own(node.attrs ?? {}, 'src')) {
      validateUrl(node.attrs.src, 'Image', webProtocols)
    }
    if (node.type === 'linkCard') {
      validateUrl(node.attrs?.href, 'Link card', webProtocols, true)
      if (typeof node.attrs.title !== 'string' || typeof node.attrs.description !== 'string') {
        throw bad('A link card requires a title and description.')
      }
    }
    if (node.type === 'attachment') {
      const attachmentId = id(node.attrs?.id, 'Attachment ID')
      const file = resolveAttachment?.(attachmentId)
      if (!file) throw bad('The note references an attachment that is missing.')
      node.attrs = { ...file }
    }
    if (own(node, 'marks')) {
      if (!Array.isArray(node.marks) || node.marks.length > 32) throw bad('Invalid text formatting.')
      for (const mark of node.marks) {
        if (!isObject(mark) || typeof mark.type !== 'string' || !elementFormat.test(mark.type)) {
          throw bad('Invalid text formatting.')
        }
        if (own(mark, 'attrs') && !isObject(mark.attrs)) throw bad('Text formatting has invalid attributes.')
        if (mark.type === 'link') {
          const href = mark.attrs?.href
          validateUrl(href, 'Link', linkProtocols)
          if (noteIds && href.startsWith('#note/')) {
            const replacement = noteIds.get(href.slice('#note/'.length))
            if (replacement) mark.attrs.href = '#note/' + replacement
          }
        }
      }
    }
    if (own(node, 'content')) {
      if (!Array.isArray(node.content) || node.content.length > 50_000) throw bad('Invalid editor blocks.')
      for (const child of node.content) pending.push([child, depth + 1])
    }
  }
  let encoded
  try {
    encoded = JSON.stringify(doc)
  } catch {
    throw bad('The note contains editor data nested too deeply.')
  }
  if (Buffer.byteLength(encoded) > noteLimit - 4096) throw new HttpError(413, 'The note is too large to save.')
  return doc
}

function transaction(db, action, begin = 'BEGIN IMMEDIATE') {
  db.exec(begin)
  try {
    const result = action()
    db.exec('COMMIT')
    return result
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

function folderFromRow(row) {
  if (!row) return null
  return {
    id: row.id,
    parentId: row.parent_id,
    name: row.name,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    archivedAt: row.archived_at,
  }
}

function noteFromRow(row) {
  if (!row) return null
  return {
    id: row.id,
    folderId: row.folder_id,
    title: row.title,
    icon: row.icon,
    content: JSON.parse(row.content),
    starred: Boolean(row.starred),
    archivedAt: row.archived_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    version: row.version,
  }
}

function allocateIds(records, exists, kind) {
  const ids = new Map()
  for (const record of records) {
    if (!isObject(record)) throw bad('Invalid ' + kind + ' in import.')
    const original = id(record.id, kind + ' ID')
    if (ids.has(original)) throw bad('Duplicate ' + kind + ' ID in import.')
    ids.set(original, exists(original) ? randomUUID() : original)
  }
  return ids
}

function orderFolders(folders) {
  const remaining = new Map(folders.map(folder => [folder.id, folder]))
  const ordered = []
  for (const folder of folders) {
    if (!remaining.has(folder.id)) continue
    const chain = []
    const visited = new Set()
    let current = folder
    while (current) {
      if (visited.has(current.id)) throw bad('Imported folder structure contains a cycle.')
      visited.add(current.id)
      chain.push(current)
      current = remaining.get(current.parentId)
    }
    for (const item of chain.reverse()) {
      remaining.delete(item.id)
      ordered.push(item)
    }
  }
  return ordered
}

function openDb(dataDir, seedExamples) {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 })
  const db = new DatabaseSync(resolve(dataDir, 'solace.sqlite'))
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS folders (
      id TEXT PRIMARY KEY,
      parent_id TEXT REFERENCES folders(id),
      name TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      archived_at TEXT
    );
    CREATE INDEX IF NOT EXISTS folder_parent ON folders(parent_id);
    CREATE TABLE IF NOT EXISTS notes (
      id TEXT PRIMARY KEY,
      folder_id TEXT REFERENCES folders(id),
      title TEXT NOT NULL,
      icon TEXT NOT NULL,
      content TEXT NOT NULL,
      starred INTEGER NOT NULL CHECK(starred IN (0, 1)),
      archived_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      version INTEGER NOT NULL CHECK(version >= 1)
    );
    CREATE INDEX IF NOT EXISTS note_folder ON notes(folder_id);
    CREATE TABLE IF NOT EXISTS daily_notes (
      date TEXT PRIMARY KEY,
      note_id TEXT NOT NULL UNIQUE REFERENCES notes(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS note_history (
      note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
      version INTEGER NOT NULL,
      title TEXT NOT NULL,
      icon TEXT NOT NULL,
      content TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (note_id, version)
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      expires_at INTEGER NOT NULL
    );
  `)
  const getSetting = db.prepare('SELECT value FROM settings WHERE key = ?')
  const setSetting = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)')
  const advanceRevision = db.prepare("UPDATE settings SET value = CAST(value AS INTEGER) + 1 WHERE key = 'workspaceRevision'")
  const getFolder = db.prepare('SELECT * FROM folders WHERE id = ?')
  const getNote = db.prepare('SELECT * FROM notes WHERE id = ?')
  const listDailyNotes = db.prepare('SELECT date, note_id AS noteId FROM daily_notes ORDER BY date')
  const getDailyNote = db.prepare(`
    SELECT notes.* FROM daily_notes JOIN notes ON notes.id = daily_notes.note_id
    WHERE daily_notes.date = ?
  `)
  const recordDailyNote = db.prepare(`
    INSERT INTO daily_notes (date, note_id) VALUES (?, ?) ON CONFLICT(date) DO NOTHING
  `)
  const activeJournal = db.prepare(`
    SELECT id FROM folders WHERE parent_id IS NULL AND name = 'Journal' AND archived_at IS NULL
    ORDER BY created_at, rowid LIMIT 1
  `)
  const findLegacyDailyNote = db.prepare(`
    SELECT notes.* FROM notes JOIN folders ON folders.id = notes.folder_id
    LEFT JOIN daily_notes ON daily_notes.note_id = notes.id
    WHERE notes.title = ? AND folders.parent_id IS NULL AND folders.name = 'Journal' AND daily_notes.note_id IS NULL
    ORDER BY (notes.archived_at IS NOT NULL OR folders.archived_at IS NOT NULL), notes.created_at, notes.rowid LIMIT 1
  `)
  const listFolders = db.prepare('SELECT * FROM folders ORDER BY created_at, rowid')
  const listNotes = db.prepare('SELECT * FROM notes ORDER BY created_at, rowid')
  const insertFolder = db.prepare(`
    INSERT INTO folders (id, parent_id, name, created_at, updated_at, archived_at) VALUES (?, ?, ?, ?, ?, ?)
  `)
  const insertNote = db.prepare(`
    INSERT INTO notes (id, folder_id, title, icon, content, starred, archived_at, created_at, updated_at, version)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
  `)
  const updateFolder = db.prepare(`
    UPDATE folders SET parent_id = ?, name = ?, updated_at = ?, archived_at = ? WHERE id = ?
  `)
  const updateNote = db.prepare(`
    UPDATE notes SET folder_id = ?, title = ?, icon = ?, content = ?, starred = ?, archived_at = ?,
      updated_at = ?, version = version + 1 WHERE id = ?
  `)
  const listHistory = db.prepare(`
    SELECT version, title, icon, created_at AS createdAt
    FROM note_history WHERE note_id = ? ORDER BY version DESC
  `)
  const getHistoryEntry = db.prepare(`
    SELECT version, title, icon, content, created_at AS createdAt
    FROM note_history WHERE note_id = ? AND version = ?
  `)
  const appendHistory = db.prepare(`
    INSERT INTO note_history (note_id, version, title, icon, content, created_at) VALUES (?, ?, ?, ?, ?, ?)
  `)
  const trimHistory = db.prepare(`
    DELETE FROM note_history WHERE note_id = ? AND version IN (
      SELECT version FROM note_history WHERE note_id = ? ORDER BY version DESC LIMIT -1 OFFSET ?
    )
  `)
  const findSession = db.prepare('SELECT expires_at FROM sessions WHERE token_hash = ?')
  const insertSession = db.prepare('INSERT INTO sessions (token_hash, expires_at) VALUES (?, ?)')
  const removeSession = db.prepare('DELETE FROM sessions WHERE token_hash = ?')
  const expireSessions = db.prepare('DELETE FROM sessions WHERE expires_at <= ?')

  function addFolder(folder) {
    insertFolder.run(folder.id, folder.parentId, folder.name, folder.createdAt, folder.updatedAt, folder.archivedAt)
  }

  function addNote(note) {
    insertNote.run(note.id, note.folderId, note.title, note.icon, JSON.stringify(note.content),
      Number(note.starred), note.archivedAt, note.createdAt, note.updatedAt)
  }

  const sessionSalt = transaction(db, () => {
    if (!getSetting.get('initialized')) {
      if (seedExamples) {
        const date = now()
        for (const folder of starterFolders) {
          addFolder({ ...folder, createdAt: date, updatedAt: date, archivedAt: null })
        }
        for (const note of starterNotes) {
          addNote({ ...note, createdAt: date, updatedAt: date, archivedAt: null })
        }
      }
      setSetting.run('initialized', '1')
    }
    if (!getSetting.get('workspaceRevision')) setSetting.run('workspaceRevision', '0')
    const salt = getSetting.get('sessionSalt')?.value
    if (salt) return salt
    const generatedSalt = randomBytes(32).toString('hex')
    setSetting.run('sessionSalt', generatedSalt)
    return generatedSalt
  })
  const revisionEpoch = randomBytes(12).toString('hex')
  const revision = () => revisionEpoch + ':' + getSetting.get('workspaceRevision').value

  function mutateWorkspace(action) {
    return transaction(db, () => {
      advanceRevision.run()
      return action()
    })
  }
  const collections = openCollections(db, { mutateWorkspace, getNote: key => getNote.get(key), HttpError })
  const media = openMedia(db, { HttpError, validateId: id })

  function workspace() {
    return {
      folders: listFolders.all().map(folderFromRow),
      notes: listNotes.all().map(noteFromRow),
    }
  }

  function workspaceSnapshot() {
    return { ...workspace(), revision: revision() }
  }

  function backup() {
    const snapshot = { ...workspace(), collections: collections.list() }
    const dailyNotes = listDailyNotes.all()
    if (dailyNotes.length) snapshot.dailyNotes = dailyNotes
    const remaining = portableExportLimit - Buffer.byteLength(JSON.stringify(snapshot)) - 1024
    if (remaining < 0) {
      throw new HttpError(413, 'This workspace exceeds the 60 MiB portable backup limit. Use a SQLite database snapshot for a full copy.')
    }
    const attachments = media.exportRecords(snapshot.notes, remaining)
    if (attachments.length) snapshot.attachments = attachments
    return snapshot
  }

  function validateFolderTarget(target, movingFolder = null) {
    let current = target
    while (current) {
      if (current === movingFolder) throw bad('A folder cannot be moved into itself or one of its subfolders.')
      const folder = getFolder.get(current)
      if (!folder) throw bad('The destination folder does not exist.')
      if (folder.archived_at) throw bad('Restore the destination folder before moving items into it.')
      current = folder.parent_id
    }
  }

  function createFolder(input) {
    const date = now()
    const folder = {
      id: randomUUID(),
      name: label(input.name, 'Folder name', 120),
      parentId: optionalId(input.parentId, 'Parent folder ID'),
      createdAt: date,
      updatedAt: date,
      archivedAt: null,
    }
    return mutateWorkspace(() => {
      validateFolderTarget(folder.parentId)
      addFolder(folder)
      return folder
    })
  }

  function patchFolder(folderId, input) {
    return mutateWorkspace(() => {
      const folder = folderFromRow(getFolder.get(folderId))
      if (!folder) throw new HttpError(404, 'Folder not found.')
      if (own(input, 'name')) folder.name = label(input.name, 'Folder name', 120)
      if (own(input, 'parentId')) {
        const target = optionalId(input.parentId, 'Parent folder ID')
        if (target !== folder.parentId) validateFolderTarget(target, folder.id)
        folder.parentId = target
      }
      if (own(input, 'archivedAt')) folder.archivedAt = archiveTimestamp(input.archivedAt)
      folder.updatedAt = now()
      updateFolder.run(folder.parentId, folder.name, folder.updatedAt, folder.archivedAt, folder.id)
      return folder
    })
  }

  function prepareNote(input) {
    const date = now()
    return {
      id: randomUUID(),
      folderId: optionalId(input.folderId, 'Folder ID'),
      title: own(input, 'title') ? label(input.title, 'Title', 240, 'Untitled') : 'Untitled',
      icon: own(input, 'icon') ? label(input.icon, 'Icon', 32, '') : '',
      content: own(input, 'content') ? validateContent(input.content, { resolveAttachment: media.metadata }) : emptyContent,
      starred: own(input, 'starred') ? boolean(input.starred, 'Starred') : false,
      archivedAt: null,
      createdAt: date,
      updatedAt: date,
      version: 1,
    }
  }

  function createNote(input) {
    const note = prepareNote(input)
    return mutateWorkspace(() => {
      validateFolderTarget(note.folderId)
      addNote(note)
      return note
    })
  }

  function openDailyNote(date, input) {
    return transaction(db, () => {
      const existing = getDailyNote.get(date)
      if (existing) return { created: false, note: noteFromRow(existing) }

      const title = own(input, 'title') ? label(input.title, 'Title', 240, date) : date
      const legacy = findLegacyDailyNote.get(title)
      if (legacy) {
        recordDailyNote.run(date, legacy.id)
        advanceRevision.run()
        return { created: false, note: noteFromRow(legacy) }
      }

      let folderId = activeJournal.get()?.id
      if (!folderId) {
        folderId = randomUUID()
        const clock = now()
        addFolder({ id: folderId, name: 'Journal', parentId: null, createdAt: clock, updatedAt: clock, archivedAt: null })
      }
      const note = prepareNote({ title, folderId,
        ...(own(input, 'icon') && { icon: input.icon }),
        ...(own(input, 'content') && { content: input.content }),
      })
      addNote(note)
      recordDailyNote.run(date, note.id)
      advanceRevision.run()
      return { created: true, note }
    })
  }

  function requireNote(noteId) {
    const note = noteFromRow(getNote.get(noteId))
    if (!note) throw new HttpError(404, 'Note not found.')
    return note
  }

  function verifyVersion(note, expectedVersion) {
    if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1) {
      throw bad('Expected version must be a positive integer.')
    }
    if (expectedVersion !== note.version) {
      throw new HttpError(409, 'This note has a newer saved version.', { note })
    }
  }

  function saveNote(previous, note) {
    if (note.title !== previous.title || note.icon !== previous.icon || !isDeepStrictEqual(note.content, previous.content)) {
      appendHistory.run(previous.id, previous.version, previous.title, previous.icon,
        JSON.stringify(previous.content), previous.updatedAt)
      trimHistory.run(previous.id, previous.id, noteHistoryLimit)
    }
    note.updatedAt = now()
    note.version = previous.version + 1
    updateNote.run(note.folderId, note.title, note.icon, JSON.stringify(note.content), Number(note.starred),
      note.archivedAt, note.updatedAt, note.id)
    return note
  }

  function patchNote(noteId, input) {
    return mutateWorkspace(() => {
      const previous = requireNote(noteId)
      if (own(input, 'expectedVersion')) verifyVersion(previous, input.expectedVersion)
      const note = { ...previous }
      if (own(input, 'title')) note.title = label(input.title, 'Title', 240, 'Untitled')
      if (own(input, 'icon')) note.icon = label(input.icon, 'Icon', 32, '')
      if (own(input, 'folderId')) {
        const target = optionalId(input.folderId, 'Folder ID')
        if (target !== note.folderId) validateFolderTarget(target)
        note.folderId = target
      }
      if (own(input, 'content')) note.content = validateContent(input.content, { resolveAttachment: media.metadata })
      if (own(input, 'starred')) note.starred = boolean(input.starred, 'Starred')
      if (own(input, 'archivedAt')) note.archivedAt = archiveTimestamp(input.archivedAt)
      return saveNote(previous, note)
    })
  }

  function noteHistory(noteId) {
    if (!getNote.get(noteId)) throw new HttpError(404, 'Note not found.')
    return { versions: listHistory.all(noteId) }
  }

  function noteHistoryVersion(noteId, version) {
    const snapshot = getHistoryEntry.get(noteId, version)
    if (!snapshot) throw new HttpError(404, 'Saved version not found.')
    return { ...snapshot, content: JSON.parse(snapshot.content) }
  }

  function restoreNoteVersion(noteId, version, input) {
    return mutateWorkspace(() => {
      const current = requireNote(noteId)
      verifyVersion(current, input.expectedVersion)
      const { title, icon, content } = noteHistoryVersion(noteId, version)
      return saveNote(current, { ...current, title, icon, content })
    })
  }

  function importDailyNotes(records, noteIds) {
    if (records === undefined) return
    if (!Array.isArray(records) || records.length > 5_000) {
      throw bad('An import can include up to 5,000 daily notes.')
    }
    const seenDates = new Set()
    const seenNotes = new Set()
    for (const record of records) {
      if (!isObject(record)) throw bad('Invalid daily note in import.')
      const date = calendarDate(record.date)
      const sourceId = id(record.noteId, 'Daily note ID')
      const noteId = noteIds.get(sourceId)
      if (!noteId) throw bad('An imported date references a missing note.')
      if (seenDates.has(date) || seenNotes.has(noteId)) throw bad('Duplicate date or daily note in import.')
      seenDates.add(date)
      seenNotes.add(noteId)
      recordDailyNote.run(date, noteId)
    }
  }

  function importWorkspace(input) {
    if (!Array.isArray(input.folders) || !Array.isArray(input.notes)) {
      throw bad('Import requires folders and notes arrays.')
    }
    if (input.folders.length > 2_000 || input.notes.length > 5_000) {
      throw bad('An import can include up to 2,000 folders and 5,000 notes.')
    }
    if (own(input, 'schemaVersion') && input.schemaVersion !== 1) {
      throw bad('This backup version is unsupported.')
    }
    return mutateWorkspace(() => {
      const folderIds = allocateIds(input.folders, key => getFolder.get(key), 'folder')
      const noteIds = allocateIds(input.notes, key => getNote.get(key), 'note')
      const importedAttachments = media.importRecords(input.attachments)
      const resolveAttachment = key => importedAttachments.get(key) ?? media.metadata(key)
      const date = now()

      function importedFolderId(value) {
        if (value == null) return null
        const mapped = folderIds.get(value)
        if (!mapped) throw bad('An imported item references a missing folder.')
        return mapped
      }

      const folders = input.folders.map(folder => ({
        id: folderIds.get(folder.id),
        name: label(folder.name, 'Folder name', 120),
        parentId: importedFolderId(folder.parentId),
        createdAt: folder.createdAt == null ? date : timestamp(folder.createdAt, 'Created date'),
        updatedAt: folder.updatedAt == null ? date : timestamp(folder.updatedAt, 'Updated date'),
        archivedAt: archiveTimestamp(folder.archivedAt),
      }))
      const notes = input.notes.map(note => ({
        id: noteIds.get(note.id),
        folderId: importedFolderId(note.folderId),
        title: label(note.title, 'Title', 240, 'Untitled'),
        icon: own(note, 'icon') ? label(note.icon, 'Icon', 32, '') : '',
        content: validateContent(note.content, { noteIds, resolveAttachment }),
        starred: own(note, 'starred') ? boolean(note.starred, 'Starred') : false,
        archivedAt: archiveTimestamp(note.archivedAt),
        createdAt: note.createdAt == null ? date : timestamp(note.createdAt, 'Created date'),
        updatedAt: note.updatedAt == null ? date : timestamp(note.updatedAt, 'Updated date'),
      }))
      for (const folder of orderFolders(folders)) addFolder(folder)
      for (const note of notes) addNote(note)
      importDailyNotes(input.dailyNotes, noteIds)
      collections.importRecords(input.collections, noteIds)
      return workspaceSnapshot()
    })
  }

  return {
    close: () => db.close(),
    sessionSalt,
    findSession,
    insertSession,
    removeSession,
    expireSessions,
    revision,
    workspace: () => transaction(db, workspaceSnapshot, 'BEGIN'),
    backup: () => transaction(db, backup, 'BEGIN'),
    collections,
    media,
    createFolder,
    patchFolder,
    createNote,
    dailyNotes: () => ({ days: listDailyNotes.all() }),
    openDailyNote,
    patchNote,
    noteHistory,
    noteHistoryVersion,
    restoreNoteVersion,
    importWorkspace,
  }
}

async function readBody(request, limit) {
  const displayLimit = limit < 1024 * 1024 ? (limit / 1024) + ' KiB' : (limit / 1024 / 1024) + ' MiB'
  const tooLarge = () => new HttpError(413, 'The request is larger than ' + displayLimit + '.')
  if (Number(request.headers['content-length']) > limit) throw tooLarge()
  const chunks = []
  let bytes = 0
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length
    if (bytes > limit) throw tooLarge()
    chunks.push(chunk)
  }
  return Buffer.concat(chunks, bytes)
}

async function readJson(request, limit = noteLimit) {
  if (request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new HttpError(415, 'Send the request body as application/json.')
  }
  const body = await readBody(request, limit)
  let result
  try {
    result = JSON.parse(body.toString('utf8'))
  } catch {
    throw bad('The request body is not valid JSON.')
  }
  if (!isObject(result)) throw bad('The request body must be an object.')
  return result
}

function json(response, status, value, extraHeaders = {}) {
  const body = JSON.stringify(value)
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    ...extraHeaders,
  })
  response.end(body)
}

function sendMedia(request, response, file, download) {
  if (!file) throw new HttpError(404, 'Attachment not found.')
  response.writeHead(200, {
    'Cache-Control': 'private, no-store',
    'Content-Type': file.mime,
    'Content-Length': file.size,
    'Content-Disposition': mediaDisposition(file, download),
  })
  response.end(request.method === 'HEAD' ? undefined : Buffer.from(file.data))
}

function cookieFromRequest(request) {
  const cookie = request.headers.cookie?.split(';')
    .map(part => part.trim())
    .find(part => part.startsWith(sessionCookie + '='))
  const token = cookie?.slice(sessionCookie.length + 1)
  return token && /^[A-Za-z0-9_-]{43}$/.test(token) ? token : null
}

function isHttps(request) {
  return Boolean(request.socket.encrypted) ||
    request.headers['x-forwarded-proto']?.split(',')[0].trim() === 'https'
}

function sessionCookieHeader(value, request, age) {
  return sessionCookie + '=' + value + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + age +
    (isHttps(request) ? '; Secure' : '')
}

function validateOrigin(request, appOrigin) {
  if (request.headers['sec-fetch-site'] === 'cross-site') {
    throw new HttpError(403, 'The request must come from this workspace.')
  }
  const origin = request.headers.origin
  if (origin === undefined) return
  if (appOrigin && origin === appOrigin) return
  if (!appOrigin) {
    const protocol = isHttps(request) ? 'https://' : 'http://'
    const forwardedHost = request.headers['x-forwarded-host']?.split(',')[0].trim()
    for (const host of [request.headers.host, forwardedHost]) {
      if (!host) continue
      try {
        if (new URL(protocol + host).origin === origin) return
      } catch {
        // An unusable host cannot match the browser's origin.
      }
    }
  }
  throw new HttpError(403, 'The request must come from this workspace.')
}

async function sendStatic(request, response, distDir, pathname) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    throw new HttpError(405, 'Method not allowed.')
  }
  let relative
  try {
    relative = decodeURIComponent(pathname).replace(/^\/+/, '')
  } catch {
    throw bad('Invalid address.')
  }
  if (relative.includes('\\') || relative.includes('\0')) throw bad('Invalid address.')
  const filename = resolve(distDir, relative || 'index.html')
  if (!filename.startsWith(distDir + sep)) throw new HttpError(404, 'File not found.')
  let body
  try {
    body = await readFile(filename)
  } catch (error) {
    if (error.code !== 'ENOENT' && error.code !== 'EISDIR') throw error
    if (relative) throw new HttpError(404, 'File not found.')
    throw new HttpError(503, 'The editor build is missing. Run npm run build and restart Solace.')
  }
  response.writeHead(200, {
    'Content-Type': mimeTypes[extname(filename)] ?? 'application/octet-stream',
    'Content-Length': body.length,
    'Cache-Control': relative.startsWith('assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
  })
  response.end(request.method === 'HEAD' ? undefined : body)
}

export function createNotesServer({
  dataDir = process.env.DATA_DIR || resolve(projectDir, 'data'),
  distDir = resolve(projectDir, 'dist'),
  password = process.env.NOTES_PASSWORD || '',
  appOrigin = process.env.APP_ORIGIN || '',
  seedExamples = process.env.SEED_EXAMPLES !== '0',
} = {}) {
  const configuredOrigin = appOrigin ? new URL(appOrigin) : null
  if (configuredOrigin && !webProtocols.has(configuredOrigin.protocol)) {
    throw new Error('APP_ORIGIN must use HTTP or HTTPS.')
  }
  const allowedOrigin = configuredOrigin?.origin ?? ''
  const store = openDb(dataDir, seedExamples)
  const passwordDigest = createHash('sha256').update(password).digest()
  const sessionKey = createHmac('sha256', passwordDigest).update(store.sessionSalt).digest()
  const hashToken = token => createHmac('sha256', sessionKey).update(token).digest('hex')
  const loginAttempts = new Map()
  let nextSweep = 0

  const server = createServer({ requestTimeout: 60_000, headersTimeout: 20_000 }, async (request, response) => {
    response.setHeader('X-Content-Type-Options', 'nosniff')
    response.setHeader('Referrer-Policy', 'no-referrer')
    response.setHeader('Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
      "img-src 'self' data: https: http:; font-src 'self'; object-src 'none'; " +
      "frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
    try {
      const { pathname, searchParams } = new URL(request.url, 'http://localhost')
      const method = request.method
      if (!pathname.startsWith('/api/')) return await sendStatic(request, response, resolve(distDir), pathname)
      if (method === 'GET' && pathname === '/api/health') return json(response, 200, { ok: true })
      if (method !== 'GET' && method !== 'HEAD') validateOrigin(request, allowedOrigin)

      const requiresAuth = Boolean(password)
      const token = cookieFromRequest(request)
      const tokenHash = token ? hashToken(token) : null
      const session = tokenHash ? store.findSession.get(tokenHash) : null
      const clock = Date.now()
      const authenticated = !requiresAuth || Boolean(session && session.expires_at > clock)
      if (pathname === '/api/session') {
        if (method === 'GET') return json(response, 200, { authenticated, requiresAuth })
        if (method === 'DELETE') {
          if (tokenHash) store.removeSession.run(tokenHash)
          return json(response, 200, { authenticated: !requiresAuth, requiresAuth }, {
            'Set-Cookie': sessionCookieHeader('', request, 0),
          })
        }
        if (method === 'POST') {
          if (!requiresAuth) return json(response, 200, { authenticated: true, requiresAuth })
          const input = await readJson(request, 16 * 1024)
          if (clock >= nextSweep) {
            nextSweep = clock + loginWindow
            for (const [address, entry] of loginAttempts) {
              if (entry.until <= clock) loginAttempts.delete(address)
            }
            store.expireSessions.run(clock)
          }
          const address = request.socket.remoteAddress ?? 'local'
          const previous = loginAttempts.get(address)
          const attempts = previous && previous.until > clock ? previous : { count: 0, until: clock + loginWindow }
          if (attempts.count >= 8) {
            response.setHeader('Retry-After', Math.ceil((attempts.until - clock) / 1000))
            throw new HttpError(429, 'Too many sign-in attempts. Try again in a few minutes.')
          }
          const entered = typeof input.password === 'string' ? input.password : ''
          const enteredDigest = createHash('sha256').update(entered).digest()
          if (!timingSafeEqual(passwordDigest, enteredDigest)) {
            attempts.count += 1
            loginAttempts.set(address, attempts)
            throw new HttpError(401, 'Wrong password.')
          }
          loginAttempts.delete(address)
          if (tokenHash) store.removeSession.run(tokenHash)
          const newToken = randomBytes(32).toString('base64url')
          store.insertSession.run(hashToken(newToken), clock + sessionAge * 1000)
          return json(response, 200, { authenticated: true, requiresAuth }, {
            'Set-Cookie': sessionCookieHeader(newToken, request, sessionAge),
          })
        }
        throw new HttpError(405, 'Method not allowed.')
      }

      if (!authenticated) throw new HttpError(401, 'Sign in to open this workspace.')
      if (method === 'GET' && pathname === '/api/revision') return json(response, 200, { revision: store.revision() })
      if (method === 'GET' && pathname === '/api/workspace') return json(response, 200, store.workspace())
      if (method === 'GET' && pathname === '/api/daily-notes') return json(response, 200, store.dailyNotes())
      if (method === 'POST' && pathname.startsWith('/api/daily-notes/')) {
        const date = calendarDate(pathname.slice('/api/daily-notes/'.length))
        const result = store.openDailyNote(date, await readJson(request))
        return json(response, result.created ? 201 : 200, result.note)
      }
      if (pathname === '/api/collections') {
        if (method === 'GET') return json(response, 200, { collections: store.collections.list() })
        if (method === 'POST') return json(response, 201, store.collections.create(await readJson(request, 4 * 1024 * 1024)))
      }
      if (method === 'POST' && pathname === '/api/media') {
        const bytes = await readBody(request, mediaLimit)
        return json(response, 201, store.media.save(searchParams.get('name'), bytes))
      }
      const mediaId = /^\/api\/media\/([A-Za-z0-9_-]+)$/.exec(pathname)?.[1]
      if (mediaId && (method === 'GET' || method === 'HEAD')) {
        return sendMedia(request, response, store.media.binary(id(mediaId, 'Attachment ID')), searchParams.get('download') === '1')
      }
      if (method === 'GET' && pathname === '/api/backup') {
        const exportedAt = now()
        return json(response, 200, {
          format: 'solace-workspace',
          schemaVersion: 1,
          exportedAt,
          ...store.backup(),
        }, {
          'Content-Disposition': 'attachment; filename="solace-backup-' + exportedAt.slice(0, 10) + '.json"',
        })
      }
      if (method === 'POST' && pathname === '/api/import') {
        return json(response, 200, store.importWorkspace(await readJson(request, backupLimit)))
      }
      if (method === 'POST' && pathname === '/api/folders') {
        return json(response, 201, store.createFolder(await readJson(request)))
      }
      if (method === 'POST' && pathname === '/api/notes') {
        return json(response, 201, store.createNote(await readJson(request)))
      }
      const history = /^\/api\/notes\/([A-Za-z0-9_-]+)\/history(?:\/([1-9][0-9]*))?(\/restore)?$/.exec(pathname)
      if (history) {
        const [, noteId, versionText, restore] = history
        id(noteId, 'Note ID')
        const version = versionText ? Number(versionText) : null
        if (version !== null && !Number.isSafeInteger(version)) throw bad('Version must be a positive integer.')
        if (method === 'GET' && !restore) {
          return json(response, 200, version === null ? store.noteHistory(noteId) : store.noteHistoryVersion(noteId, version))
        }
        if (method === 'POST' && restore && version !== null) {
          return json(response, 200, store.restoreNoteVersion(noteId, version, await readJson(request)))
        }
      }
      if (method === 'PATCH') {
        const collection = /^\/api\/collections\/([A-Za-z0-9_-]+)$/.exec(pathname)
        if (collection) return json(response, 200, store.collections.patch(collection[1], await readJson(request, 4 * 1024 * 1024)))
        const folder = /^\/api\/folders\/([A-Za-z0-9_-]+)$/.exec(pathname)
        if (folder) return json(response, 200, store.patchFolder(id(folder[1], 'Folder ID'), await readJson(request)))
        const note = /^\/api\/notes\/([A-Za-z0-9_-]+)$/.exec(pathname)
        if (note) return json(response, 200, store.patchNote(id(note[1], 'Note ID'), await readJson(request)))
      }
      throw new HttpError(404, 'API route not found.')
    } catch (error) {
      request.resume()
      if (response.headersSent || response.destroyed) return
      if (error instanceof HttpError) return json(response, error.status, { error: error.message, ...error.extra })
      console.error(error)
      return json(response, 500, { error: 'Solace could not complete the request.' })
    }
  })
  server.once('close', store.close)
  return server
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.umask(0o077)
  const host = process.env.HOST || '127.0.0.1'
  const port = Number(process.env.PORT ?? '8787')
  const server = createNotesServer()
  server.listen(port, host, () => console.log('Solace is listening on ' + host + ':' + server.address().port))
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close())
}
