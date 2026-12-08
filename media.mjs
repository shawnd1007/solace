import { randomUUID } from 'node:crypto'

export const mediaLimit = 10 * 1024 * 1024
const maxEncodedSize = Math.ceil(mediaLimit / 3) * 4
const maxImportFiles = 5000
const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

function detectedMime(data) {
  if (data.subarray(0, 8).equals(pngSignature)) return 'image/png'
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'image/jpeg'
  const gif = data.toString('latin1', 0, 6)
  if (gif === 'GIF89a' || gif === 'GIF87a') return 'image/gif'
  if (data.toString('latin1', 0, 4) === 'RIFF' && data.toString('latin1', 8, 12) === 'WEBP') return 'image/webp'
  if (data.toString('latin1', 0, 5) === '%PDF-') return 'application/pdf'
  return 'application/octet-stream'
}

function filename(value) {
  const name = value.toWellFormed().normalize('NFC')
    .replace(/[\\/]/g, '_')
    .replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/gu, '')
    .trim()
  if (!name || name === '.' || name === '..') return 'attachment'
  if (name.length <= 180) return name
  const extension = /\.[a-zA-Z0-9]{1,16}$/.exec(name)?.[0] ?? ''
  return name.slice(0, 180 - extension.length).toWellFormed() + extension
}

export function mediaDisposition(file, forceDownload) {
  const type = !forceDownload && file.mime.startsWith('image/') ? 'inline' : 'attachment'
  const ascii = file.name.replace(/[^a-zA-Z0-9._ -]/g, '_')
  const utf8 = encodeURIComponent(file.name).replace(/[!'()*]/g, char =>
    '%' + char.charCodeAt(0).toString(16).toUpperCase())
  return type + '; filename="' + ascii + '"; filename*=UTF-8\'\'' + utf8
}

function referencedAssets(notes) {
  const attachments = new Set()
  const nodes = notes.map(note => note.content)
  while (nodes.length) {
    const node = nodes.pop()
    if (node.type === 'attachment' && node.attrs?.id) attachments.add(node.attrs.id)
    if (Array.isArray(node.content)) {
      for (const child of node.content) nodes.push(child)
    }
  }
  return attachments
}

export function openMedia(db, { HttpError, validateId }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS media (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      mime TEXT NOT NULL,
      size INTEGER NOT NULL CHECK(size > 0),
      data BLOB NOT NULL
    )
  `)
  const metadata = db.prepare('SELECT id, name, mime, size FROM media WHERE id = ?')
  const binary = db.prepare('SELECT id, name, mime, size, data FROM media WHERE id = ?')
  const insert = db.prepare('INSERT INTO media (id, name, mime, size, data) VALUES (?, ?, ?, ?, ?)')

  function save(name, bytes, id = randomUUID()) {
    if (typeof name !== 'string') throw new HttpError(400, 'An attachment requires a file name.')
    if (!bytes.length) throw new HttpError(400, 'The attachment is empty.')
    if (bytes.length > mediaLimit) throw new HttpError(413, 'Attachments can be up to 10 MiB each.')
    const file = { id, name: filename(name), mime: detectedMime(bytes), size: bytes.length }
    insert.run(file.id, file.name, file.mime, file.size, bytes)
    return file
  }

  function importRecords(records) {
    const imported = new Map()
    if (records === undefined) return imported
    if (!Array.isArray(records) || records.length > maxImportFiles) {
      throw new HttpError(400, 'An import can include up to ' + maxImportFiles + ' attachments.')
    }
    for (const record of records) {
      if (!record || typeof record !== 'object' || Array.isArray(record)) {
        throw new HttpError(400, 'Invalid attachment in import.')
      }
      const originalId = validateId(record.id, 'Attachment ID')
      if (imported.has(originalId)) throw new HttpError(400, 'Duplicate attachment ID in import.')
      if (!Number.isSafeInteger(record.size) || record.size < 1 || record.size > mediaLimit ||
          typeof record.data !== 'string' || record.data.length > maxEncodedSize) {
        throw new HttpError(400, 'Invalid attachment size in import.')
      }
      const bytes = Buffer.from(record.data, 'base64')
      if (bytes.length !== record.size || bytes.toString('base64') !== record.data) {
        throw new HttpError(400, 'Invalid attachment data in import.')
      }
      const assignedId = metadata.get(originalId) ? randomUUID() : originalId
      imported.set(originalId, save(record.name, bytes, assignedId))
    }
    return imported
  }

  function exportRecords(notes, budget) {
    const files = Array.from(referencedAssets(notes), id => {
      const file = metadata.get(id)
      if (!file) throw new Error('An attachment referenced by a note is missing.')
      budget -= Buffer.byteLength(JSON.stringify({ ...file, data: '' })) + Math.ceil(file.size / 3) * 4 + 1
      if (budget < 0) {
        throw new HttpError(413, 'This workspace exceeds the 60 MiB portable backup limit. Use a SQLite database snapshot for a full copy.')
      }
      return file
    })
    return files.map(file => ({ ...file, data: Buffer.from(binary.get(file.id).data).toString('base64') }))
  }

  return {
    save,
    metadata: id => metadata.get(id),
    binary: id => binary.get(id),
    importRecords,
    exportRecords,
  }
}
