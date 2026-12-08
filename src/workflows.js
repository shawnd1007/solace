export const templates = [
  {
    name: 'Meeting notes',
    description: 'Capture decisions and who owns the follow-up.',
    icon: '✦',
    markdown: '## Purpose\n\n## Discussion\n\n## Decisions\n\n## Follow-up\n\n- [ ] Add the first action and its owner'
  },
  {
    name: 'Research brief',
    description: 'Keep your findings, sources, and open questions together.',
    icon: '◈',
    markdown: '## Question\n\n## Findings\n\n## Sources\n\n## Open questions'
  },
  {
    name: 'Purchase shortlist',
    description: 'Compare options and remember why you saved each link.',
    icon: '◇',
    markdown: '## What I need\n\n## Shortlist\n\n| Option | Price | Why it’s on the list |\n| --- | --- | --- |\n|  |  |  |\n\n## Follow-up\n\n- [ ] Verify price and availability'
  },
  {
    name: 'Study session',
    description: 'Collect takeaways, examples, and material to revisit.',
    icon: '✳',
    markdown: '## Objective\n\n## Notes\n\n## Examples\n\n## Review\n\n- [ ] Write down one thing to practice'
  }
];

export function dailyNote(clock = new Date()) {
  const title = new Intl.DateTimeFormat('en-US', { dateStyle: 'full' }).format(clock);
  const sections = ['Priorities', 'Notes', 'Carry forward'];
  const content = sections.flatMap(section => [
    { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: section }] },
    { type: 'paragraph' }
  ]);
  return { title, icon: '☀', content: { type: 'doc', content } };
}

export function dateKey(clock = new Date()) {
  const year = String(clock.getFullYear()).padStart(4, '0');
  const month = String(clock.getMonth() + 1).padStart(2, '0');
  const day = String(clock.getDate()).padStart(2, '0');
  return year + '-' + month + '-' + day;
}

export function parseDay(value) {
  if (typeof value !== 'string' || !/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const day = new Date(value + 'T12:00:00');
  return Number.isNaN(day.getTime()) || dateKey(day) !== value ? null : day;
}

export function shiftDay(value, distance) {
  const day = parseDay(value);
  if (!day) return null;
  day.setDate(day.getDate() + distance);
  const next = dateKey(day);
  return parseDay(next) ? next : null;
}

export function shiftMonth(value, distance) {
  const day = parseDay(value);
  if (!day) return null;
  const count = day.getDate();
  day.setDate(1);
  day.setMonth(day.getMonth() + distance + 1, 0);
  day.setDate(Math.min(count, day.getDate()));
  const next = dateKey(day);
  return parseDay(next) ? next : null;
}

export function calendarGrid(value) {
  const first = parseDay(value.slice(0, 7) + '-01');
  if (!first) return [];
  first.setDate(first.getDate() - first.getDay());
  return Array.from({ length: 42 }, (_, index) => {
    const day = new Date(first);
    day.setDate(day.getDate() + index);
    const key = dateKey(day);
    return parseDay(key) ? key : null;
  });
}

export function noteBacklinks(notes, noteId) {
  const href = `#note/${encodeURIComponent(noteId)}`;
  return notes.filter(note => note.id !== noteId && hasLink(note.content, href));
}

function hasLink(node, href) {
  return Boolean(node?.marks?.some(mark => mark.type === 'link' && mark.attrs?.href === href) ||
    node?.content?.some(child => hasLink(child, href)));
}

export function getWorkspaceTasks(notes) {
  return notes.flatMap(note => getNoteTasks(note, note.content, []));
}

function getNoteTasks(note, node, path) {
  const children = node?.content || [];
  const tasks = children.flatMap((child, index) => getNoteTasks(note, child, [...path, index]));
  if (node?.type !== 'taskItem') return tasks;
  const text = children
    .filter(child => child.type !== 'taskList')
    .map(textOf)
    .join(' ')
    .trim();

  const dueDate = parseDay(node.attrs?.dueDate) ? node.attrs.dueDate : null;
  return [{ noteId: note.id, noteTitle: note.title, text, checked: Boolean(node.attrs?.checked), dueDate, path }, ...tasks];
}

function textOf(node) {
  if (node.type === 'hardBreak') return ' ';
  return node.text || (node.content || []).map(textOf).join('');
}

export function toggleWorkspaceTask(content, path) {
  return updateTaskAt(content, path, (task) => ({
    ...task, attrs: { ...task.attrs, checked: !task.attrs?.checked },
  }));
}

export function setWorkspaceTaskDueDate(content, path, dueDate) {
  if (dueDate !== null && !parseDay(dueDate)) return content;
  return updateTaskAt(content, path, (task) => ({
    ...task, attrs: { ...task.attrs, dueDate },
  }));
}

function updateTaskAt(content, path, update) {
  if (!path.length) {
    if (content.type !== 'taskItem') return content;
    return update(content);
  }
  const [index, ...rest] = path;
  const child = content.content?.[index];
  if (!child) return content;
  const next = updateTaskAt(child, rest, update);
  if (next === child) return content;
  return { ...content, content: content.content.map((item, position) => position === index ? next : item) };
}

const tagPart = '[\\p{L}\\p{N}_][\\p{L}\\p{N}\\p{M}_-]*';
const tagPattern = new RegExp('(?<![\\p{L}\\p{N}\\p{M}_/@#])#(' + tagPart + '(?:/' + tagPart + ')*)', 'gu');
const addressPattern = /(?:\b(?:[a-z][a-z\d+.-]*:\/\/|www\.)[^\s<>()]+|[^\s<>()]*@[\p{L}\p{N}][\p{L}\p{N}.-]*\.[\p{L}\p{M}]{2,})/giu;

export function findTagRanges(text) {
  if (typeof text !== 'string') return [];
  const withoutAddresses = text.replace(addressPattern, (address) => ' '.repeat(address.length));
  return Array.from(withoutAddresses.matchAll(tagPattern), (match) => ({
    tag: match[1].normalize('NFC').toLowerCase(),
    from: match.index,
    to: match.index + match[0].length,
  }));
}

export function skipTagMarks(marks) {
  return Boolean(marks?.some((mark) => {
    const type = typeof mark?.type === 'string' ? mark.type : mark?.type?.name;
    return type === 'code' || type === 'link';
  }));
}

export function getNoteTags(note) {
  const tags = new Set(findTagRanges(note.title).map((item) => item.tag));
  function collect(node) {
    if (!node || node.type === 'codeBlock') return;
    const children = node.content || [];
    const directText = children.map((child) => child.type === 'text' && !skipTagMarks(child.marks) ? child.text : ' ').join('');
    for (const { tag } of findTagRanges(directText)) tags.add(tag);
    for (const child of children) if (child.type !== 'text') collect(child);
  }
  collect(note.content);
  return [...tags];
}

export function getWorkspaceTags(notes) {
  const counts = new Map();
  for (const note of notes) {
    const counted = new Set();
    for (const tag of getNoteTags(note)) {
      const parts = tag.split('/');
      for (let depth = 1; depth <= parts.length; depth += 1) counted.add(parts.slice(0, depth).join('/'));
    }
    for (const tag of counted) counts.set(tag, (counts.get(tag) || 0) + 1);
  }
  return Array.from(counts, ([id, count]) => ({ id, count })).sort((a, b) => {
    const first = a.id.split('/');
    const second = b.id.split('/');
    for (let index = 0; index < Math.min(first.length, second.length); index += 1) {
      const order = first[index].localeCompare(second[index]);
      if (order) return order;
    }
    return first.length - second.length;
  });
}

export function hasNoteTag(note, tag) {
  const normalized = tag.normalize('NFC').toLowerCase();
  return getNoteTags(note).some((value) => value === normalized || value.startsWith(normalized + '/'));
}
