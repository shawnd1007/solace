export const FIELD_TYPES = [
  ['text', 'Text'], ['number', 'Number'], ['currency', 'Currency'], ['percent', 'Percentage'],
  ['checkbox', 'Checkbox'], ['date', 'Date'], ['url', 'Web link'], ['email', 'Email'],
  ['phone', 'Phone'], ['select', 'Single select'], ['multiSelect', 'Multiple select'], ['note', 'Note link'],
];

export const VIEW_TYPES = [['table', 'Table'], ['gallery', 'Gallery'], ['board', 'Board']];
export const FILTER_TYPES = [
  ['contains', 'Contains'], ['is', 'Is'], ['isNot', 'Is not'], ['empty', 'Is empty'],
  ['notEmpty', 'Is filled'], ['greater', 'Greater than'], ['less', 'Less than'],
];
export const TITLE_FIELD = 'title';

export function collectionValue(row, fieldId) {
  return fieldId === TITLE_FIELD ? row.title : row.values[fieldId];
}

function asText(value) {
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (Array.isArray(value)) return value.join(' ');
  return value == null ? '' : String(value);
}

function empty(value) {
  return value == null || value === '' || (Array.isArray(value) && value.length === 0);
}

function matches(value, { operator, value: term }) {
  if (operator === 'empty') return empty(value);
  if (operator === 'notEmpty') return !empty(value);
  if (operator === 'greater' || operator === 'less') {
    if (empty(term) || typeof value !== 'number' || !Number.isFinite(Number(term))) return false;
    return operator === 'greater' ? value > Number(term) : value < Number(term);
  }
  const expected = asText(term).toLocaleLowerCase();
  if (operator === 'contains') return asText(value).toLocaleLowerCase().includes(expected);
  const options = Array.isArray(value) ? value : [value];
  const equality = options.some(option => asText(option).toLocaleLowerCase() === expected);
  return operator === 'isNot' ? !equality : equality;
}

export function viewRows(collection, view, search = '') {
  const query = search.trim().toLocaleLowerCase();
  const filtered = collection.rows.filter(row =>
    (!query || [row.title, ...Object.values(row.values)].some(value => asText(value).toLocaleLowerCase().includes(query))) &&
    (!view.filter || matches(collectionValue(row, view.filter.fieldId), view.filter)));
  if (!view.sort) return filtered;
  const { fieldId, direction } = view.sort;
  const multiplier = direction === 'desc' ? -1 : 1;
  return filtered.sort((a, b) => {
    const first = collectionValue(a, fieldId);
    const second = collectionValue(b, fieldId);
    if (empty(first) || empty(second)) return Number(empty(first)) - Number(empty(second));
    const comparison = typeof first === 'number' && typeof second === 'number'
      ? first - second : asText(first).localeCompare(asText(second), undefined, { numeric: true, sensitivity: 'base' });
    return comparison * multiplier;
  });
}

export function boardColumns(collection, view, rows) {
  const field = collection.fields.find(item => item.id === view.groupFieldId && item.type === 'select');
  if (!field) return [];
  return [
    ...field.options.map(name => ({ name, value: name, rows: rows.filter(row => row.values[field.id] === name) })),
    { name: 'Unassigned', value: '', rows: rows.filter(row => !field.options.includes(row.values[field.id])) },
  ];
}

export function defaultCollection() {
  return {
    title: 'Untitled collection',
    description: '',
    titleLabel: 'Name',
    fields: [],
    rows: [],
    views: [{ id: 'table', name: 'Table', type: 'table' }],
  };
}

export function purchaseCollection() {
  return {
    ...defaultCollection(),
    title: 'Purchase shortlist',
    description: 'Compare items, keep the reason you saved them, and track what you’ve decided.',
    fields: [
      { id: 'status', name: 'Status', type: 'select', options: ['Considering', 'Shortlist', 'Purchased', 'Passed'] },
      { id: 'price', name: 'Price', type: 'currency', currency: 'USD' },
      { id: 'link', name: 'Product link', type: 'url' },
      { id: 'context', name: 'Why I saved it', type: 'text' },
    ],
    views: [
      { id: 'table', name: 'All items', type: 'table' },
      { id: 'gallery', name: 'Gallery', type: 'gallery' },
      { id: 'board', name: 'By status', type: 'board', groupFieldId: 'status' },
    ],
  };
}

export function studyCollection() {
  return {
    ...defaultCollection(),
    title: 'Lab tracker',
    titleLabel: 'Lab',
    description: 'Track practice labs, results, and the notes you’ll want to revisit.',
    fields: [
      { id: 'topic', name: 'Topic', type: 'text' },
      { id: 'status', name: 'Status', type: 'select', options: ['Planned', 'In progress', 'Complete', 'Revisit'] },
      { id: 'date', name: 'Practice date', type: 'date' },
      { id: 'reference', name: 'Reference', type: 'url' },
      { id: 'result', name: 'Takeaway', type: 'text' },
    ],
    views: [
      { id: 'table', name: 'All labs', type: 'table', sort: { fieldId: 'date', direction: 'desc' } },
      { id: 'board', name: 'Progress', type: 'board', groupFieldId: 'status' },
    ],
  };
}

function csvCell(value) {
  let text = Array.isArray(value) ? value.join('; ') : asText(value);
  if (typeof value !== 'number' && /^[\s\uFEFF]*[=+@-]|^[\t\r\n]/.test(text)) text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
}

export function collectionCsv(collection, notes = []) {
  const noteTitles = new Map(notes.map(note => [note.id, note.title]));
  const linked = id => noteTitles.get(id) || id || '';
  const header = [collection.titleLabel, ...collection.fields.map(field => field.name), 'Linked note'];
  const rows = collection.rows.map(row => [row.title, ...collection.fields.map(field => {
    const value = row.values[field.id];
    return field.type === 'note' ? linked(value) : value;
  }), linked(row.noteId)]);
  return [header, ...rows].map(row => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
