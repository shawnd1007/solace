import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { createNotesServer } from '../server.mjs'

const doc = (text, href) => ({
  type: 'doc',
  content: [{
    type: 'paragraph',
    content: [{
      type: 'text',
      text,
      ...(href && { marks: [{ type: 'link', attrs: { href } }] }),
    }],
  }],
})

async function fixture(t) {
  const dataDir = await mkdtemp(join(tmpdir(), 'solace-api-'))
  let server
  const socketPath = process.platform === 'win32'
    ? '\\\\.\\pipe\\solace-api-' + randomUUID()
    : join(dataDir, 'http.sock')
  async function stop() {
    if (server?.listening) {
      const closed = once(server, 'close')
      server.close()
      await closed
    }
  }
  t.after(async () => {
    await stop()
    if (dirname(dataDir) === tmpdir()) await rm(dataDir, { recursive: true, force: true })
  })
  async function start(options) {
    await stop()
    server = createNotesServer({ dataDir, seedExamples: false, password: '', ...options })
    server.listen(socketPath)
    await once(server, 'listening')
  }
  function api(path, { method = 'GET', body, headers, rawBody, rawResponse = false } = {}) {
    return new Promise((resolve, reject) => {
      const outgoing = request({
        socketPath,
        agent: false,
        path: '/api/' + path,
        method,
        headers: { ...(body && { 'Content-Type': 'application/json' }), ...headers },
      }, response => {
        const chunks = []
        response.on('error', reject)
        response.on('data', chunk => chunks.push(chunk))
        response.on('end', () => {
          try {
            const data = Buffer.concat(chunks)
            resolve({
              status: response.statusCode,
              headers: response.headers,
              body: rawResponse ? data : JSON.parse(data.toString('utf8')),
            })
          } catch (error) {
            reject(error)
          }
        })
      })
      outgoing.on('error', reject)
      outgoing.end(rawBody ?? (body ? JSON.stringify(body) : undefined))
    })
  }
  return { api, start, stop }
}

test('private sessions persist and logout revokes them', async t => {
  const app = await fixture(t)
  await app.start({ password: 'test-password' })
  assert.equal((await app.api('health')).status, 200)
  assert.equal((await app.api('workspace')).status, 401)
  assert.equal((await app.api('revision')).status, 401)
  assert.equal((await app.api('daily-notes')).status, 401)
  assert.deepEqual((await app.api('session')).body, { authenticated: false, requiresAuth: true })

  const blocked = await app.api('session', {
    method: 'POST',
    body: { password: 'test-password' },
    headers: { Origin: 'https://foreign.invalid' },
  })
  assert.equal(blocked.status, 403)
  const signIn = await app.api('session', {
    method: 'POST',
    body: { password: 'test-password' },
    headers: {
      Origin: 'https://notes.example.ts.net',
      'X-Forwarded-Host': 'notes.example.ts.net',
      'X-Forwarded-Proto': 'https',
    },
  })
  assert.equal(signIn.status, 200)
  const [cookie] = signIn.headers['set-cookie']
  assert.match(cookie, /HttpOnly; SameSite=Strict; Max-Age=\d+; Secure/)
  const signedIn = { Cookie: cookie.split(';')[0] }
  assert.equal((await app.api('workspace', { headers: signedIn })).status, 200)

  await app.start({ password: 'test-password' })
  assert.equal((await app.api('workspace', { headers: signedIn })).status, 200)
  assert.equal((await app.api('session', { method: 'DELETE', headers: signedIn })).status, 200)
  assert.equal((await app.api('workspace', { headers: signedIn })).status, 401)
})

test('notes persist with conflict detection, and nested folders preserve independent trash state', async t => {
  const app = await fixture(t)
  await app.start()
  const { body: initial } = await app.api('revision')
  assert.equal(typeof initial.revision, 'string')
  assert.deepEqual(Object.keys(initial), ['revision'])
  assert.equal((await app.api('workspace')).body.revision, initial.revision)

  const { body: parent } = await app.api('folders', { method: 'POST', body: { name: 'Projects' } })
  assert.notEqual((await app.api('revision')).body.revision, initial.revision)
  const { body: child } = await app.api('folders', {
    method: 'POST',
    body: { name: 'Trip', parentId: parent.id },
  })
  const beforeCycle = (await app.api('revision')).body.revision
  const cycle = await app.api('folders/' + parent.id, {
    method: 'PATCH', body: { parentId: child.id },
  })
  assert.equal(cycle.status, 400)
  assert.equal((await app.api('revision')).body.revision, beforeCycle)

  const { body: note } = await app.api('notes', {
    method: 'POST', body: { folderId: child.id, title: 'Notes', content: doc('First draft') },
  })
  assert.equal(note.version, 1)
  const afterCreate = (await app.api('revision')).body.revision
  assert.notEqual(afterCreate, beforeCycle)
  const latest = await app.api('notes/' + note.id, {
    method: 'PATCH', body: { expectedVersion: 1, content: doc('Second draft') },
  })
  assert.equal(latest.status, 200)
  assert.equal(latest.body.version, 2)
  const afterPatch = (await app.api('revision')).body.revision
  assert.notEqual(afterPatch, afterCreate)
  const stale = await app.api('notes/' + note.id, {
    method: 'PATCH', body: { expectedVersion: 1, title: 'Another device' },
  })
  assert.equal(stale.status, 409)
  assert.deepEqual(stale.body.note, latest.body)
  assert.equal((await app.api('revision')).body.revision, afterPatch)
  await app.api('notes/' + note.id, { method: 'PATCH', body: { archivedAt: true } })
  await app.api('folders/' + parent.id, { method: 'PATCH', body: { archivedAt: true } })
  const hiddenTarget = await app.api('notes', { method: 'POST', body: { folderId: child.id } })
  assert.equal(hiddenTarget.status, 400)
  await app.api('folders/' + parent.id, { method: 'PATCH', body: { archivedAt: null } })

  await app.start()
  const { body: restored } = await app.api('workspace')
  assert.equal(restored.folders.find(folder => folder.id === parent.id).archivedAt, null)
  assert.ok(restored.notes[0].archivedAt)
  assert.deepEqual(restored.notes[0].content, doc('Second draft'))
})

test('backup merge preserves content and remaps colliding links, and rejects an invalid batch atomically', async t => {
  const app = await fixture(t)
  await app.start({ seedExamples: true })
  const before = (await app.api('workspace')).body
  const backup = await app.api('backup')
  assert.equal(backup.status, 200)
  assert.match(backup.headers['content-disposition'], /solace-backup-/)
  assert.equal(backup.body.revision, undefined)
  const merged = await app.api('import', { method: 'POST', body: backup.body })
  assert.equal(merged.status, 200)
  assert.notEqual(merged.body.revision, before.revision)
  assert.equal(merged.body.revision, (await app.api('revision')).body.revision)
  assert.equal(merged.body.folders.length, before.folders.length * 2)
  const welcome = merged.body.notes.find(note => note.title === 'Welcome to Solace' && note.id !== 'welcome')
  const wardrobe = merged.body.notes.find(note => note.title === 'Business Casual Wardrobe' && note.id !== 'wardrobe')
  assert.ok(welcome && wardrobe)
  assert.ok(JSON.stringify(welcome.content).includes('#note/' + wardrobe.id))

  const invalid = await app.api('import', {
    method: 'POST',
    body: {
      folders: [{ id: 'extra', name: 'Extra' }],
      notes: [{ id: 'invalid', title: 'Bad link', folderId: 'extra', content: doc('bad', 'javascript:alert(1)') }],
    },
  })
  assert.equal(invalid.status, 400)
  assert.deepEqual((await app.api('workspace')).body, merged.body)
})

test('history saves editable snapshots, restores them without changing metadata, and retains the latest 50', async t => {
  const app = await fixture(t)
  await app.start()
  const original = doc('Original')
  const changed = doc('Changed')
  const { body: note } = await app.api('notes', {
    method: 'POST',
    body: { title: 'Original', icon: '📝', content: original },
  })
  const path = 'notes/' + note.id
  await app.api(path, { method: 'PATCH', body: { starred: true } })
  assert.deepEqual((await app.api(path + '/history')).body.versions, [])
  await app.api(path, {
    method: 'PATCH', body: { title: 'Changed', icon: '', content: changed },
  })
  await app.api(path, { method: 'PATCH', body: { content: changed } })
  const { body: archived } = await app.api(path, { method: 'PATCH', body: { archivedAt: true } })
  const firstHistory = (await app.api(path + '/history')).body.versions
  assert.equal(firstHistory.length, 1)
  assert.equal(firstHistory[0].version, 2)
  assert.equal(firstHistory[0].title, 'Original')
  assert.equal(firstHistory[0].content, undefined)

  const preview = await app.api(path + '/history/2')
  assert.deepEqual(preview.body, { ...firstHistory[0], content: original })
  const stale = await app.api(path + '/history/2/restore', {
    method: 'POST', body: { expectedVersion: 2 },
  })
  assert.equal(stale.status, 409)
  const restored = await app.api(path + '/history/2/restore', {
    method: 'POST', body: { expectedVersion: archived.version },
  })
  assert.equal(restored.status, 200)
  assert.equal(restored.body.version, archived.version + 1)
  assert.equal(restored.body.title, 'Original')
  assert.equal(restored.body.icon, '📝')
  assert.equal(restored.body.starred, true)
  assert.equal(restored.body.archivedAt, archived.archivedAt)
  assert.deepEqual(restored.body.content, original)
  assert.deepEqual((await app.api(path + '/history/5')).body.content, changed)

  await app.start()
  assert.deepEqual((await app.api(path + '/history/5')).body.content, changed)
  for (let count = 0; count < 51; count += 1) {
    const updated = await app.api(path, { method: 'PATCH', body: { title: 'Edit ' + count } })
    assert.equal(updated.status, 200)
  }
  const retained = (await app.api(path + '/history')).body.versions
  assert.equal(retained.length, 50)
  assert.equal(retained[0].title, 'Edit 49')
  assert.equal((await app.api(path + '/history/2')).status, 404)
})

test('attachments stay private, survive restart, and round-trip through imports and backups', async t => {
  const app = await fixture(t)
  await app.start({ password: 'media-test' })
  const signedIn = await app.api('session', { method: 'POST', body: { password: 'media-test' } })
  const headers = { Cookie: signedIn.headers['set-cookie'][0].split(';')[0] }
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aF6kAAAAASUVORK5CYII=', 'base64')
  const html = Buffer.from('<!doctype html><title>Private draft</title>')
  const photo = await app.api('media?name=' + encodeURIComponent('Café photo.png'), {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/octet-stream' },
    rawBody: png,
  })
  assert.equal(photo.status, 201)
  assert.equal(photo.body.mime, 'image/png')
  assert.equal(photo.body.size, png.length)
  const privateRead = await app.api('media/' + photo.body.id)
  assert.equal(privateRead.status, 401)

  const preview = await app.api('media/' + photo.body.id, { headers, rawResponse: true })
  assert.match(preview.headers['content-disposition'], /^inline;.*Caf%C3%A9%20photo\.png/)
  assert.deepEqual(preview.body, png)
  const downloaded = await app.api('media/' + photo.body.id + '?download=1', { headers, rawResponse: true })
  assert.match(downloaded.headers['content-disposition'], /^attachment;/)
  assert.deepEqual(downloaded.body, png)

  const uploadedText = await app.api('media?name=draft.html', {
    method: 'POST', headers: { ...headers, 'Content-Type': 'text/html' }, rawBody: html,
  })
  assert.equal(uploadedText.body.mime, 'application/octet-stream')
  const draft = await app.api('media/' + uploadedText.body.id, { headers, rawResponse: true })
  assert.match(draft.headers['content-disposition'], /^attachment;/)
  assert.deepEqual(draft.body, html)

  const attachmentDoc = (...assets) => ({
    type: 'doc',
    content: assets.map(attrs => ({ type: 'attachment', attrs })),
  })
  const saved = await app.api('notes', {
    method: 'POST',
    headers,
    body: { title: 'Files', content: attachmentDoc({ id: photo.body.id }, { id: uploadedText.body.id }) },
  })
  assert.equal(saved.status, 201)
  assert.deepEqual(saved.body.content, attachmentDoc(photo.body, uploadedText.body))
  const backup = await app.api('backup', { headers })
  assert.equal(backup.body.attachments.length, 2)
  assert.equal(backup.body.attachments.find(file => file.id === uploadedText.body.id).data, html.toString('base64'))
  const merged = await app.api('import', { method: 'POST', headers, body: backup.body })
  assert.equal(merged.status, 200)
  const copy = merged.body.notes.find(note => note.id !== saved.body.id)
  const restoredPhoto = copy.content.content[0].attrs
  assert.notEqual(restoredPhoto.id, photo.body.id)
  assert.equal(restoredPhoto.name, photo.body.name)

  const invalid = await app.api('import', {
    method: 'POST',
    headers,
    body: {
      folders: [],
      attachments: [{ ...photo.body, id: 'must-roll-back', data: png.toString('base64') }],
      notes: [{ id: 'bad-import', title: 'Bad', content: attachmentDoc({ id: 'missing' }) }],
    },
  })
  assert.equal(invalid.status, 400)
  assert.equal((await app.api('media/must-roll-back', { headers })).status, 404)
  await app.start({ password: 'media-test' })
  const restoredBinary = await app.api('media/' + restoredPhoto.id, { headers, rawResponse: true })
  assert.equal(restoredBinary.status, 200)
  assert.deepEqual(restoredBinary.body, png)
})

test('collections participate in revision checks and backup imports remap linked notes', async t => {
  const app = await fixture(t)
  await app.start()
  const { body: note } = await app.api('notes', { method: 'POST', body: { title: 'Laptop shortlist' } })
  const revision = (await app.api('revision')).body.revision
  const created = await app.api('collections', {
    method: 'POST',
    body: {
      title: 'Work gear',
      fields: [{ id: 'related', name: 'Related note', type: 'note' }],
      rows: [{ id: 'laptop', title: 'Laptop', noteId: note.id, values: { related: note.id } }],
    },
  })
  assert.equal(created.status, 201)
  assert.notEqual((await app.api('revision')).body.revision, revision)
  assert.equal((await app.api('workspace')).body.collections, undefined)
  const path = 'collections/' + created.body.id
  const firstEdit = await app.api(path, { method: 'PATCH', body: { title: 'Office gear', expectedVersion: 1 } })
  assert.equal(firstEdit.status, 200)
  const stale = await app.api(path, { method: 'PATCH', body: { title: 'Old edit', expectedVersion: 1 } })
  assert.equal(stale.status, 409)
  assert.equal(stale.body.collection.title, 'Office gear')

  const backup = await app.api('backup')
  assert.equal(backup.body.collections.length, 1)
  const imported = await app.api('import', { method: 'POST', body: backup.body })
  assert.equal(imported.status, 200)
  const copiedNote = imported.body.notes.find(entry => entry.id !== note.id)
  const { body: { collections } } = await app.api('collections')
  const copiedCollection = collections.find(collection => collection.id !== created.body.id)
  assert.equal(copiedCollection.rows[0].noteId, copiedNote.id)
  assert.equal(copiedCollection.rows[0].values.related, copiedNote.id)
})

test('daily notes adopt old journals, deduplicate requests, and preserve archived records and backup dates', async t => {
  const app = await fixture(t)
  await app.start()
  const { body: legacyFolder } = await app.api('folders', { method: 'POST', body: { name: 'Journal' } })
  const { body: legacyNote } = await app.api('notes', {
    method: 'POST', body: { folderId: legacyFolder.id, title: 'Monday, December 7, 2026', content: doc('Legacy') },
  })
  await app.api('folders/' + legacyFolder.id, { method: 'PATCH', body: { archivedAt: true } })
  const adopted = await app.api('daily-notes/2026-12-07', {
    method: 'POST', body: { title: legacyNote.title, content: doc('Empty template') },
  })
  assert.equal(adopted.status, 200)
  assert.deepEqual(adopted.body, legacyNote)
  const invalid = await app.api('daily-notes/2026-02-30', { method: 'POST', body: {} })
  assert.equal(invalid.status, 400)

  const requestDay = () => app.api('daily-notes/2026-12-08', {
    method: 'POST', body: { title: 'Tuesday, December 8, 2026', content: doc('Daily template') },
  })
  const concurrent = await Promise.all([requestDay(), requestDay()])
  assert.deepEqual(concurrent.map(result => result.status).sort(), [200, 201])
  const daily = concurrent[0].body
  assert.equal(concurrent[1].body.id, daily.id)
  assert.notEqual(daily.folderId, legacyFolder.id)
  const revision = (await app.api('revision')).body.revision
  assert.equal((await requestDay()).status, 200)
  assert.equal((await app.api('revision')).body.revision, revision)
  const { body: archived } = await app.api('notes/' + daily.id, { method: 'PATCH', body: { archivedAt: true } })
  assert.deepEqual((await requestDay()).body, archived)

  await app.start()
  const { body: mapping } = await app.api('daily-notes')
  assert.deepEqual(mapping.days, [
    { date: '2026-12-07', noteId: legacyNote.id },
    { date: '2026-12-08', noteId: daily.id },
  ])
  const { body: backup } = await app.api('backup')
  assert.deepEqual(backup.dailyNotes, mapping.days)
  const imported = await app.api('import', {
    method: 'POST',
    body: {
      ...backup,
      dailyNotes: [{ date: '2026-12-08', noteId: legacyNote.id }, { date: '2026-12-09', noteId: daily.id }],
    },
  })
  assert.equal(imported.status, 200)
  const importedDays = (await app.api('daily-notes')).body.days
  assert.deepEqual(importedDays.slice(0, 2), mapping.days)
  const copiedId = importedDays[2].noteId
  assert.equal(importedDays[2].date, '2026-12-09')
  assert.notEqual(copiedId, daily.id)
  assert.equal(imported.body.notes.find(note => note.id === copiedId).title, daily.title)
})
