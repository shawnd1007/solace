import assert from 'node:assert/strict';
import test from 'node:test';
import { crc32, deflateRawSync } from 'node:zlib';
import { markdownToNote, noteToMarkdown, readImport } from '../src/portability.js';

function zipFile(files, archiveName = 'Craft export.zip') {
  const entries = [];
  const directory = [];
  let offset = 0;
  let directorySize = 0;
  for (const [filename, text, store = false] of files) {
    const name = Buffer.from(filename);
    const source = Buffer.from(text);
    const payload = store ? source : deflateRawSync(source);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(store ? 0 : 8, 8);
    local.writeUInt32LE(crc32(source), 14);
    local.writeUInt32LE(payload.length, 18);
    local.writeUInt32LE(source.length, 22);
    local.writeUInt16LE(name.length, 26);
    entries.push(local, name, payload);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    local.copy(central, 6, 4, 28);
    central.writeUInt32LE(offset, 42);
    directory.push(central, name);
    offset += local.length + name.length + payload.length;
    directorySize += central.length + name.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directorySize, 12);
  end.writeUInt32LE(offset, 16);
  return new File([...entries, ...directory, end], archiveName);
}

test('capture separates the title and preserves rich text blocks', () => {
  const source = [
    '# First week', '',
    'A **bold** [link](https://example.com/folder).', '',
    '- [x] Checked', '  - [ ] Nested', '- [ ] Unchecked', '',
    '| Day | Location |', '| --- | --- |', '| Tue | Office |', '',
    '```js', 'const ready = true;', '```',
  ].join('\n');
  const parsed = markdownToNote(source);
  assert.equal(parsed.title, 'First week');
  assert.deepEqual(parsed.warnings, []);
  assert.deepEqual(parsed.content.content.map(node => node.type), ['paragraph', 'taskList', 'table', 'codeBlock']);
  assert.equal(parsed.content.content[1].content[0].attrs.checked, true);
  assert.equal(parsed.content.content[1].content[0].content[1].content[0].attrs.checked, false);
  assert.deepEqual(markdownToNote(noteToMarkdown(parsed)), parsed);
  assert.deepEqual(markdownToNote(`\`\`\`\`markdown\n${source}\n\`\`\`\``), parsed);
});

test('checklist due dates round trip and invalid date markers stay as text', () => {
  const source = [
    '# Tasks', '',
    '- [ ] **Call** the vet 📅 2028-02-29',
    '  - [x] Find the number 📅 2028-02-28',
    '- [ ] Keep this text 📅 2027-02-29', '',
    'A paragraph with the same suffix 📅 2028-02-29.',
  ].join('\n');
  const parsed = markdownToNote(source);
  const [tasks, paragraph] = parsed.content.content;
  const [scheduled, invalid] = tasks.content;
  assert.deepEqual(scheduled.attrs, { checked: false, dueDate: '2028-02-29' });
  assert.equal(scheduled.content[0].content.at(-1).text, ' the vet');
  assert.deepEqual(scheduled.content[1].content[0].attrs, { checked: true, dueDate: '2028-02-28' });
  assert.deepEqual(invalid.attrs, { checked: false });
  assert.equal(invalid.content[0].content[0].text, 'Keep this text 📅 2027-02-29');
  assert.equal(paragraph.content[0].text, 'A paragraph with the same suffix 📅 2028-02-29.');
  assert.deepEqual(markdownToNote(noteToMarkdown(parsed)), parsed);
});

test('archive import restores nested folders and links between exported notes', async () => {
  const file = zipFile([
    ['Work/Plans.md', '# Plans\n\nRead [Week One](Projects/Week%20One.md).'],
    ['Work/Projects/Week One.md', '# Week One\n\n![Missing sample](assets/missing.png)', true],
    ['Work/Projects/assets/unreferenced.png', 'placeholder'],
  ]);
  const { workspace, report } = await readImport(file);
  assert.equal(report.skippedFiles, 1);
  assert.deepEqual(report.warnings, ['Local images were preserved as text references.']);
  const [work, projects] = workspace.folders;
  const [plans, week] = workspace.notes;
  assert.equal(work.name, 'Work');
  assert.equal(projects.parentId, work.id);
  assert.equal(plans.folderId, work.id);
  assert.equal(week.folderId, projects.id);
  assert.equal(plans.content.content[0].content[1].marks[0].attrs.href, `#note/${week.id}`);
});

test('callouts and nested toggles round trip while unrecognized HTML stays text', () => {
  const source = [
    '# Features', '',
    '> [!TIP]', '> Helpful **tip**.', '',
    '<details open>', '<summary>The **plan**</summary>', '',
    '<callout>', 'Nested callout.', '</callout>', '',
    ':::details Another toggle', 'Follow up.', ':::', '',
    '</details>', '',
    'A <script>alert(1)</script> stays literal.',
  ].join('\n');
  const parsed = markdownToNote(source);
  const [callout, details, ordinary] = parsed.content.content;
  assert.equal(callout.type, 'callout');
  assert.equal(callout.attrs.kind, 'tip');
  assert.equal(details.attrs.open, true);
  assert.equal(details.content[0].content[1].marks[0].type, 'bold');
  assert.deepEqual(details.content[1].content.map(node => node.type), ['callout', 'details']);
  assert.equal(ordinary.content[0].text, 'A <script>alert(1)</script> stays literal.');
  assert.deepEqual(markdownToNote(noteToMarkdown(parsed)), parsed);
});

test('TextBundle packages become notes with their linked binary assets', async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRNsAAAAASUVORK5CYII=', 'base64');
  const source = 'Images and downloads\n\n![Map](assets/Map.png)\n[Vector](assets/Vector.svg)\n\n[Empty](assets/Empty.png)';
  const file = zipFile([
    ['Work/Roadmap.textbundle/text.markdown', source],
    ['Work/Roadmap.textbundle/info.json', '{"version":2}'],
    ['Work/Roadmap.textbundle/assets/Map.png', png],
    ['Work/Roadmap.textbundle/assets/Vector.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>'],
    ['Work/Roadmap.textbundle/assets/Empty.png', ''],
  ]);
  const { workspace, report } = await readImport(file);
  assert.equal(workspace.folders[0].name, 'Work');
  assert.equal(workspace.notes[0].title, 'Roadmap');
  assert.equal(workspace.notes[0].folderId, workspace.folders[0].id);
  assert.equal(report.attachments, 2);
  assert.equal(report.skippedFiles, 1);
  assert.match(report.warnings[0], /Empty\.png.*kept as a reference/);
  const [photo, vector, empty] = workspace.notes[0].content.content.slice(1);
  assert.equal(photo.type, 'attachment');
  assert.equal(photo.attrs.mime, 'image/png');
  assert.equal(photo.attrs.id, workspace.attachments[0].id);
  assert.equal(workspace.attachments[0].data, png.toString('base64'));
  assert.equal(vector.attrs.mime, 'application/octet-stream');
  assert.equal(empty.content[0].text, 'Empty (assets/Empty.png)');
  assert.match(noteToMarkdown(workspace.notes[0]), /\[Map.png\]\(<\/api\/media\/[\w-]+\?download=1>\)/);
});

test('TextPack root uses archive name and backup import retains optional workspace data', async () => {
  const file = zipFile([['text.md', 'Loose note'], ['info.json', '{}']], 'Retrospective.textpack');
  const { workspace } = await readImport(file);
  assert.equal(workspace.notes[0].title, 'Retrospective');
  assert.deepEqual(workspace.folders, []);

  const backup = { ...workspace, attachments: [], collections: [{ id: 'collection-id' }],
    dailyNotes: [{ date: '2026-12-08', noteId: workspace.notes[0].id }] };
  const imported = await readImport(new File([JSON.stringify(backup)], 'Solace.json'));
  assert.deepEqual(imported.workspace, backup);
  await assert.rejects(readImport(new File([JSON.stringify({ ...backup, dailyNotes: null })], 'Invalid.json')), /dailyNotes field must be an array/);
});

test('a TextBundle folder can be selected directly with its relative paths', async () => {
  const files = [
    ['Planning.textbundle/text.md', '# Planning\n\n[Handout](assets/handout.txt)'],
    ['Planning.textbundle/info.json', '{}'],
    ['Planning.textbundle/assets/handout.txt', 'Handout'],
  ].map(([path, content]) => {
    const file = new File([content], path.split('/').at(-1));
    Object.defineProperty(file, 'webkitRelativePath', { value: path });
    return file;
  });
  const { workspace, report } = await readImport(files);
  assert.equal(workspace.notes[0].title, 'Planning');
  assert.deepEqual(workspace.folders, []);
  assert.equal(report.attachments, 1);
  assert.equal(workspace.attachments[0].data, Buffer.from('Handout').toString('base64'));
});

test('archive import rejects corrupt or duplicate Markdown entries', async () => {
  const original = zipFile([['Stored.md', '# Original', true]]);
  const corrupted = new Uint8Array(await original.arrayBuffer());
  corrupted[30 + 'Stored.md'.length] = 32;
  await assert.rejects(readImport(new File([corrupted], original.name)), /integrity check/);

  const duplicate = zipFile([['Note.md', '# Original'], ['Note.md', '# Duplicate']]);
  await assert.rejects(readImport(duplicate), /duplicate files/);
});
