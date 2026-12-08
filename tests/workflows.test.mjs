import assert from 'node:assert/strict';
import test from 'node:test';
import {
  calendarGrid, dateKey, findTagRanges, getNoteTags, getWorkspaceTags, getWorkspaceTasks,
  hasNoteTag, parseDay, setWorkspaceTaskDueDate, shiftDay, shiftMonth, toggleWorkspaceTask,
} from '../src/workflows.js';

const text = (value, marks) => ({ type: 'text', text: value, ...(marks && { marks }) });
const paragraph = (...children) => ({ type: 'paragraph', content: children });
const note = (title, ...children) => ({ title, content: { type: 'doc', content: children } });

test('hashtag ranges preserve editor offsets and skip URLs and addresses', () => {
  const source = '🙂 (#Réseau/Azure) https://example.net/?x=#ignore someone+#mail@example.org #ready';
  const ranges = findTagRanges(source);
  assert.deepEqual(ranges.map((item) => item.tag), ['réseau/azure', 'ready']);
  assert.deepEqual(ranges.map((item) => source.slice(item.from, item.to)), ['#Réseau/Azure', '#ready']);
});

test('tags span normal formatting but skip links and code', () => {
  const data = note('Checklist #Study',
    paragraph(text('#Study/'), text('AZure', [{ type: 'bold' }]), text(' #Study/Azure '),
      text('#inline-example', [{ type: 'code' }]), text(' #external ', [{ type: 'link' }]), text('#next')),
    { type: 'codeBlock', content: [text('#snippet')] },
    { type: 'bulletList', content: [{ type: 'listItem', content: [paragraph(text('#nested'))] }] },
  );
  assert.deepEqual(getNoteTags(data), ['study', 'study/azure', 'next', 'nested']);
});

test('parent tags count each note once and match descendant tags', () => {
  const azure = note('Azure', paragraph(text('#study/azure #study/azure #study/aws')));
  const dns = note('DNS', paragraph(text('#study/azure/dns')));
  const todo = note('Pick up the mail #home');
  assert.deepEqual(getWorkspaceTags([azure, dns, todo]), [
    { id: 'home', count: 1 },
    { id: 'study', count: 2 },
    { id: 'study/aws', count: 1 },
    { id: 'study/azure', count: 2 },
    { id: 'study/azure/dns', count: 1 },
  ]);
  assert.equal(hasNoteTag(dns, 'Study/Azure'), true);
  assert.equal(hasNoteTag(todo, 'study'), false);
  assert.equal(hasNoteTag(azure, 'study/az'), false);
});

test('calendar navigation keeps the local day through leap months and year boundaries', () => {
  assert.equal(dateKey(parseDay('2024-02-29')), '2024-02-29');
  assert.equal(parseDay('2023-02-29'), null);
  assert.equal(shiftMonth('2024-01-31', 1), '2024-02-29');
  assert.equal(shiftMonth('2026-12-08', 1), '2027-01-08');
  assert.equal(shiftDay('2026-12-31', 1), '2027-01-01');
  const december = calendarGrid('2026-12-08');
  assert.equal(december.length, 42);
  assert.equal(december[0], '2026-11-29');
  assert.equal(december.at(-1), '2027-01-09');
});

test('setting and clearing a due date preserves the rest of the checklist item', () => {
  const document = note('Study', {
    type: 'taskList',
    content: [{ type: 'taskItem', attrs: { checked: false }, content: [paragraph(text('Review lab'))] }],
  });
  const [task] = getWorkspaceTasks([document]);
  const dated = setWorkspaceTaskDueDate(document.content, task.path, '2026-12-09');
  const completed = toggleWorkspaceTask(dated, task.path);
  const [checked] = getWorkspaceTasks([{ ...document, content: completed }]);
  assert.equal(checked.dueDate, '2026-12-09');
  assert.equal(checked.checked, true);
  assert.equal(checked.text, 'Review lab');
  assert.equal(setWorkspaceTaskDueDate(dated, task.path, '2026-02-29'), dated);
  const cleared = setWorkspaceTaskDueDate(completed, task.path, null);
  assert.deepEqual(cleared.content[0].content[0].attrs, { checked: true, dueDate: null });
});
