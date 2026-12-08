import { Node } from '@tiptap/core';
import { TaskItem as BaseTaskItem } from '@tiptap/extension-list';
import { NodeSelection, Selection, TextSelection } from '@tiptap/pm/state';

const imageTypes = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
const calloutLabels = { note: 'Note', tip: 'Tip', warning: 'Warning' };
let detailsControlId = 0;

function taskDueDate(value) {
  if (typeof value !== 'string' || !/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const timestamp = Date.parse(`${value}T00:00:00.000Z`);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value ? value : null;
}

export const TaskItem = BaseTaskItem.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      dueDate: {
        default: null,
        keepOnSplit: false,
        parseHTML: element => taskDueDate(element.getAttribute('data-due-date')),
        renderHTML: attributes => {
          const dueDate = taskDueDate(attributes.dueDate);
          return dueDate ? { 'data-due-date': dueDate } : {};
        },
      },
    };
  },
});

function calloutKind(value) {
  return Object.hasOwn(calloutLabels, value) ? value : 'note';
}

export const Callout = Node.create({
  name: 'callout',
  group: 'block',
  content: 'block+',
  defining: true,
  addAttributes() {
    return { kind: { default: 'note', parseHTML: element => calloutKind(element.getAttribute('data-kind')) } };
  },
  parseHTML() {
    return [{ tag: 'aside[data-solace-callout]' }];
  },
  renderHTML({ node }) {
    const kind = calloutKind(node.attrs.kind);
    return ['aside', { 'data-solace-callout': '', 'data-kind': kind, 'aria-label': calloutLabels[kind], class: 'sol-editor__callout' }, 0];
  },
});

export function calloutBlock(kind) {
  return { type: 'callout', attrs: { kind }, content: [{ type: 'paragraph' }] };
}

export function detailsBlock() {
  return {
    type: 'details', attrs: { open: true },
    content: [
      { type: 'detailsSummary' },
      { type: 'detailsContent', content: [{ type: 'paragraph' }] },
    ],
  };
}

export function insertDetails(chain) {
  return chain.command(({ tr, commands }) => {
    const originalStart = tr.selection.from;
    const originalMappingCount = tr.mapping.maps.length;
    if (!commands.insertContent(detailsBlock())) return false;
    const start = tr.mapping.slice(originalMappingCount).map(originalStart, -1);
    const end = tr.selection.to;
    let summaryPosition = null;
    if (start >= end) return true;
    tr.doc.nodesBetween(start, end, (node, position) => {
      if (summaryPosition === null && position >= start && node.type.name === 'details') {
        summaryPosition = position + 2;
        return false;
      }
      return summaryPosition === null;
    });
    if (summaryPosition !== null) commands.setTextSelection(summaryPosition);
    return true;
  });
}

function enclosingDetails(position) {
  for (let depth = position.depth; depth > 0; depth -= 1) {
    const node = position.node(depth);
    if (node.type.name === 'details') return { node, pos: position.before(depth) };
  }
  return null;
}

export const DetailsSummary = Node.create({
  name: 'detailsSummary',
  content: 'inline*',
  defining: true,
  parseHTML() { return [{ tag: 'summary' }]; },
  renderHTML() { return ['summary', { class: 'sol-editor__details-summary' }, 0]; },
  addKeyboardShortcuts() {
    return {
      Enter: () => {
        const { state, view } = this.editor;
        const { $from } = state.selection;
        if ($from.parent.type.name !== this.name) return false;
        const details = enclosingDetails($from);
        if (!details) return false;
        const { node, pos } = details;
        const bodyStart = pos + 2 + node.firstChild.nodeSize;
        const tr = state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, open: true });
        tr.setSelection(Selection.near(tr.doc.resolve(bodyStart), 1)).scrollIntoView();
        view.dispatch(tr);
        return true;
      },
      ArrowDown: () => {
        const { state, view } = this.editor;
        const { $from, empty } = state.selection;
        if (!empty || $from.parent.type.name !== this.name || $from.parentOffset !== $from.parent.content.size) return false;
        const details = enclosingDetails($from);
        if (!details || details.node.attrs.open) return false;
        const next = Selection.findFrom(state.doc.resolve(details.pos + details.node.nodeSize), 1);
        if (next) view.dispatch(state.tr.setSelection(next).scrollIntoView());
        return true;
      },
    };
  },
});

export const DetailsContent = Node.create({
  name: 'detailsContent',
  content: 'block+',
  defining: true,
  parseHTML() { return [{ tag: 'div[data-solace-details-content]' }]; },
  renderHTML() { return ['div', { 'data-solace-details-content': '', class: 'sol-editor__details-content' }, 0]; },
});

export const Details = Node.create({
  name: 'details',
  group: 'block',
  content: 'detailsSummary detailsContent',
  isolating: true,
  defining: true,
  addAttributes() {
    return { open: { default: false, rendered: false, parseHTML: element => element.hasAttribute('open') } };
  },
  parseHTML() { return [{ tag: 'details' }]; },
  renderHTML({ node }) { return ['details', node.attrs.open ? { open: '' } : {}, 0]; },
  addNodeView() {
    return ({ node, editor, getPos }) => {
      const dom = document.createElement('section');
      const contentDOM = document.createElement('div');
      const button = document.createElement('button');
      dom.className = 'sol-editor__details';
      contentDOM.className = 'sol-editor__details-body';
      contentDOM.id = `solace-details-${++detailsControlId}`;
      button.className = 'sol-editor__details-button';
      button.type = 'button';
      button.contentEditable = 'false';
      button.setAttribute('aria-controls', contentDOM.id);
      dom.append(button, contentDOM);

      function show(open) {
        dom.dataset.detailsOpen = String(open);
        button.setAttribute('aria-expanded', String(open));
        button.setAttribute('aria-label', open ? 'Collapse details' : 'Expand details');
      }

      function toggle() {
        const open = dom.dataset.detailsOpen !== 'true';
        if (!editor.isEditable) {
          show(open);
          return;
        }
        const pos = getPos();
        if (typeof pos !== 'number') return;
        const { state, view } = editor;
        const current = state.doc.nodeAt(pos);
        if (current?.type.name !== 'details') return;
        const tr = state.tr.setNodeMarkup(pos, undefined, { ...current.attrs, open });
        if (!open && state.selection.from >= pos + 1 + current.firstChild.nodeSize && state.selection.from < pos + current.nodeSize) {
          const summaryEnd = pos + current.firstChild.nodeSize;
          tr.setSelection(TextSelection.create(tr.doc, summaryEnd));
        }
        view.dispatch(tr);
      }

      show(node.attrs.open);
      button.addEventListener('click', toggle);
      return {
        dom, contentDOM,
        update(updated) {
          if (updated.type !== node.type) return false;
          if (updated.attrs.open !== node.attrs.open) show(updated.attrs.open);
          node = updated;
          return true;
        },
        stopEvent(event) { return button.contains(event.target); },
        ignoreMutation(mutation) {
          return mutation.type !== 'selection' && !contentDOM.contains(mutation.target);
        },
        destroy() { button.removeEventListener('click', toggle); },
      };
    };
  },
});

function validAttachmentId(value) {
  return typeof value === 'string' && /^[a-z\d_-]{1,100}$/i.test(value);
}

function fileSize(size) {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${Math.round(size / 1024)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

export const Attachment = Node.create({
  name: 'attachment',
  group: 'block',
  atom: true,
  selectable: true,
  addAttributes() {
    return Object.fromEntries(Object.entries({ id: '', name: '', mime: 'application/octet-stream', size: 0 }).map(([key, fallback]) => [key, {
      default: fallback, rendered: false,
      parseHTML: element => {
        const value = element.getAttribute(`data-${key}`);
        return key === 'size' ? Math.max(0, Number(value) || 0) : value ?? fallback;
      },
    }]));
  },
  parseHTML() {
    return [{ tag: 'figure[data-solace-attachment]', getAttrs: el => validAttachmentId(el.getAttribute('data-id')) ? null : false }];
  },
  renderHTML({ node }) {
    const { id, name, mime, size } = node.attrs;
    const href = validAttachmentId(id) ? `/api/media/${encodeURIComponent(id)}` : null;
    const label = name || 'Attachment';
    return ['figure', {
      'data-solace-attachment': '', 'data-id': id, 'data-name': name, 'data-mime': mime, 'data-size': String(size),
      class: 'sol-editor__attachment',
    },
    ...(href && imageTypes.has(mime) ? [['img', { src: href, alt: label, loading: 'lazy', decoding: 'async' }]] : []),
    ['figcaption', {},
      ['span', { class: 'sol-editor__attachment-name' }, label],
      ['span', { class: 'sol-editor__attachment-size' }, fileSize(size)],
      ...(href ? [['a', { 'data-download-attachment': '', href: `${href}?download=1`, download: label, 'aria-label': `Download ${label}` }, 'Download']] : []),
    ],
    ];
  },
});

export function currentBlock({ doc, selection }) {
  const index = selection.$from.index(0);
  if (index >= doc.childCount) return null;
  const node = doc.child(index);
  let from = 0;
  for (let offset = 0; offset < index; offset += 1) from += doc.child(offset).nodeSize;
  if (selection.to > from + node.nodeSize) return null;
  return { index, from, node, canMoveUp: index > 0, canMoveDown: index < doc.childCount - 1 };
}

export function runBlockAction(editor, action) {
  const { state, view } = editor;
  const block = currentBlock(state);
  if (!block || !editor.isEditable) return false;
  const { index, from, node, canMoveUp, canMoveDown } = block;
  const to = from + node.nodeSize;
  const tr = state.tr;
  let selectedStart;
  if (action === 'duplicate') {
    tr.insert(to, node);
    selectedStart = to;
  } else if (action === 'up' && canMoveUp) {
    const previous = state.doc.child(index - 1);
    selectedStart = from - previous.nodeSize;
    tr.replaceWith(selectedStart, to, [node, previous]);
  } else if (action === 'down' && canMoveDown) {
    const next = state.doc.child(index + 1);
    selectedStart = from + next.nodeSize;
    tr.replaceWith(from, to + next.nodeSize, [next, node]);
  } else {
    return false;
  }
  const { selection } = state;
  const delta = selectedStart - from;
  if (selection instanceof NodeSelection) {
    tr.setSelection(NodeSelection.create(tr.doc, selection.from + delta));
  } else if (selection instanceof TextSelection) {
    tr.setSelection(TextSelection.create(tr.doc, selection.anchor + delta, selection.head + delta));
  } else {
    tr.setSelection(Selection.near(tr.doc.resolve(selectedStart + 1)));
  }
  view.dispatch(tr.scrollIntoView());
  editor.commands.focus();
  return true;
}
