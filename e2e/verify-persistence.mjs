import assert from 'node:assert/strict';

const baseURL = new URL(process.env.SOLACE_TEST_URL || 'http://127.0.0.1:18787');

async function get(path) {
  const response = await fetch(new URL(path, baseURL), { signal: AbortSignal.timeout(10_000) });
  assert.ok(response.ok, `${path} returned HTTP ${response.status}`);
  return response.json();
}

const { folders, notes } = await get('/api/workspace');
const projectFolder = folders.find((folder) => folder.name === 'CI Projects');
const launch = notes.find((note) => note.title === 'CI launch plan');
assert.ok(projectFolder && launch, 'The project folder and edited note should persist');
assert.equal(launch.folderId, projectFolder.id);
assert.match(JSON.stringify(launch.content), /Hand off the equipment before orientation/);

const capture = notes.find((note) => note.title === 'CI captured reply');
assert.ok(capture, 'The captured note should persist');
assert.match(JSON.stringify(capture.content), /Request access/);
assert.doesNotMatch(JSON.stringify(capture.content), /Confirm lunch plans/);
assert.ok((await get(`/api/notes/${capture.id}/history`)).versions.length, 'History should persist');

const { collections } = await get('/api/collections');
const collection = collections.find((item) => item.title === 'CI Backpack Shortlist');
assert.ok(collection?.rows.some((row) => row.title === 'CI Sample Backpack'), 'The collection entry should persist');
console.log('Notes, folders, note history, and collection entries survived container recreation.');
