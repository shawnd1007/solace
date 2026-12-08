import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { EditorContent, useEditor, useEditorState } from '@tiptap/react';
import { Node } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import StarterKit from '@tiptap/starter-kit';
import { TaskList } from '@tiptap/extension-list';
import { Placeholder } from '@tiptap/extensions';
import { TableKit } from '@tiptap/extension-table';
import {
  ArrowDown, ArrowUp, ArrowUpRight, Bold, Check, ChevronDown, ChevronRight, Code2, Copy,
  FileText, GripVertical, Heading1, Heading2, Heading3, Info, Italic, Lightbulb, Link2,
  List, ListChecks, ListOrdered, Minus, PanelTop, Paperclip, Pilcrow, Plus, Quote, Redo2,
  SquareCode, Strikethrough, Table2, TriangleAlert, Type, Underline, Undo2, X,
} from 'lucide-react';
import {
  Attachment, Callout, Details, DetailsContent, DetailsSummary, TaskItem, calloutBlock, currentBlock, insertDetails, runBlockAction,
} from './editorNodes.js';
import { HashtagDecorations } from './hashtagExtension.js';
import './editor.css';

const emptyDocument = { type: 'doc', content: [{ type: 'paragraph' }] };
const maxAttachmentSize = 10 * 1024 * 1024;
const blockOptions = [
  { label: 'Text', search: 'paragraph plain', Icon: Pilcrow, run: chain => chain.setParagraph() },
  { label: 'Heading 1', search: 'h1 title', Icon: Heading1, run: chain => chain.setHeading({ level: 1 }) },
  { label: 'Heading 2', search: 'h2 section', Icon: Heading2, run: chain => chain.setHeading({ level: 2 }) },
  { label: 'Heading 3', search: 'h3 subsection', Icon: Heading3, run: chain => chain.setHeading({ level: 3 }) },
  { label: 'Checklist', search: 'task todo list checkbox', Icon: ListChecks, run: chain => chain.toggleTaskList() },
  { label: 'Bullet list', search: 'unordered', Icon: List, run: chain => chain.toggleBulletList() },
  { label: 'Numbered list', search: 'ordered', Icon: ListOrdered, run: chain => chain.toggleOrderedList() },
  { label: 'Toggle', search: 'details accordion collapsible expandable', Icon: ChevronRight, run: insertDetails },
  { label: 'Callout', search: 'info note highlight', Icon: Info, run: chain => chain.insertContent(calloutBlock('note')) },
  { label: 'Tip callout', search: 'help advice', Icon: Lightbulb, run: chain => chain.insertContent(calloutBlock('tip')) },
  { label: 'Warning callout', search: 'caution alert', Icon: TriangleAlert, run: chain => chain.insertContent(calloutBlock('warning')) },
  { label: 'Quote', search: 'blockquote', Icon: Quote, run: chain => chain.toggleBlockquote() },
  { label: 'Code block', search: 'snippet', Icon: SquareCode, run: chain => chain.toggleCodeBlock() },
  { label: 'Divider', search: 'rule line separator', Icon: Minus, run: chain => chain.setHorizontalRule() },
  { label: 'Table', search: 'grid', Icon: Table2, run: chain => chain.insertTable({ rows: 3, cols: 3, withHeaderRow: true }) },
  { label: 'Link card', search: 'bookmark purchase website description product', Icon: PanelTop, card: true },
  { label: 'Web link', search: 'url hyperlink', Icon: Link2, linkMode: 'web' },
  { label: 'Note link', search: 'page document reference', Icon: FileText, linkMode: 'note' },
  { label: 'File or image', search: 'attachment upload picture photo', Icon: Paperclip, attach: true },
];

const formatOptions = [
  { label: 'Bold', Icon: Bold, mark: 'bold', command: 'toggleBold' },
  { label: 'Italic', Icon: Italic, mark: 'italic', command: 'toggleItalic' },
  { label: 'Underline', Icon: Underline, mark: 'underline', command: 'toggleUnderline' },
  { label: 'Strikethrough', Icon: Strikethrough, mark: 'strike', command: 'toggleStrike' },
  { label: 'Inline code', Icon: Code2, mark: 'code', command: 'toggleCode' },
];

const tableOptions = [
  ['Add row', 'addRowAfter'], ['Add column', 'addColumnAfter'],
  ['Remove row', 'deleteRow'], ['Remove column', 'deleteColumn'], ['Remove table', 'deleteTable'],
];

function allowedLink(value) {
  if (typeof value !== 'string' || !value || /[\s\\\u0000-\u001f\u007f]/u.test(value) || value.startsWith('//')) return false;
  return !/^[a-z][a-z\d+.-]*:/i.test(value) || /^(?:https?:\/\/|mailto:|tel:)/i.test(value);
}

function cardUrl(href) {
  const url = normalizeWebLink(href);
  return url && /^https?:\/\//i.test(url) ? new URL(url) : null;
}

const LinkCard = Node.create({
  name: 'linkCard',
  group: 'block',
  atom: true,
  selectable: true,
  addAttributes() {
    return Object.fromEntries(['title', 'href', 'description'].map(name => [name, {
      default: '', rendered: false, parseHTML: element => element.getAttribute(`data-${name}`) ?? '',
    }]));
  },
  parseHTML() {
    return [{
      tag: 'article[data-solace-card]',
      getAttrs: element => cardUrl(element.getAttribute('data-href') ?? '') ? null : false,
    }];
  },
  renderHTML({ node }) {
    const { title, href, description } = node.attrs;
    const url = cardUrl(href);
    const details = ['span', { class: 'sol-editor__card-details' },
      ['strong', { class: 'sol-editor__card-title' }, title || 'Saved link'],
      ...(description ? [['span', { class: 'sol-editor__card-description' }, description]] : []),
      ...(url ? [['span', { class: 'sol-editor__card-domain' }, url.hostname]] : []),
    ];
    return ['article', {
      'data-solace-card': '', 'data-title': title, 'data-href': url?.href ?? '', 'data-description': description,
      class: 'sol-editor__card',
    },
    url ? ['a', { class: 'sol-editor__card-main', href: url.href, target: '_blank', rel: 'noopener noreferrer' },
      ['span', { class: 'sol-editor__card-icon', 'aria-hidden': 'true' }, '↗'], details]
      : ['span', { class: 'sol-editor__card-main' }, details],
    ['button', { type: 'button', class: 'sol-editor__card-edit', 'data-edit-link-card': '', 'aria-label': `Edit ${title || 'link card'}` }, 'Edit'],
    ];
  },
});

const extensions = [
  StarterKit.configure({
    heading: { levels: [1, 2, 3, 4, 5, 6] },
    link: {
      defaultProtocol: 'https',
      openOnClick: false,
      isAllowedUri: (url, context) => context.defaultValidate(url) && allowedLink(url),
      HTMLAttributes: { target: '_blank', rel: 'noopener noreferrer' },
    },
  }),
  TaskList,
  TaskItem.configure({ nested: true }),
  TableKit.configure({ table: { renderWrapper: true } }),
  LinkCard,
  Details, DetailsSummary, DetailsContent, Callout, Attachment,
  Placeholder.configure({ placeholder: 'Start writing, or type / for blocks.' }),
];

function normalizeWebLink(value) {
  const cleaned = value.trim();
  if (!cleaned || cleaned.startsWith('#note/') || cleaned.startsWith('//') || !allowedLink(cleaned)) return null;
  if (cleaned.startsWith('/') || cleaned.startsWith('#')) return cleaned;
  const url = /^(?:https?:\/\/|mailto:|tel:)/i.test(cleaned) ? cleaned : `https://${cleaned}`;
  try {
    return new URL(url).href;
  } catch {
    return null;
  }
}

function noteIdFromLink(value) {
  if (!value?.startsWith('#note/')) return null;
  try {
    return decodeURIComponent(value.slice('#note/'.length));
  } catch {
    return null;
  }
}

function findSlash(editor) {
  const { selection } = editor.state;
  const cursor = selection.$from;
  if (!selection.empty || !cursor.parent.isTextblock || editor.isActive('codeBlock') || editor.isActive('detailsSummary')) return null;
  const prefix = cursor.parent.textBetween(0, cursor.parentOffset, '\n', leaf => leaf.type.name === 'hardBreak' ? '\n' : '\uFFFC');
  const match = /(?:^|\s)\/([a-z\d-]{0,40})$/i.exec(prefix);
  return match ? { from: cursor.pos - match[1].length - 1, to: cursor.pos, query: match[1].toLowerCase() } : null;
}

function matchingBlocks(query = '') {
  return blockOptions.filter(option => `${option.label} ${option.search}`.toLowerCase().includes(query));
}

function menuPlacement(bounds, anchor, width, estimatedHeight) {
  const maxLeft = Math.max(0, bounds.width - width);
  const left = Math.max(0, Math.min(anchor.left - bounds.left, maxLeft));
  const gap = 8;
  const viewport = window.visualViewport;
  const viewportTop = viewport?.offsetTop ?? 0;
  const viewportBottom = viewportTop + (viewport?.height ?? window.innerHeight);
  const anchorTop = Math.min(viewportBottom, Math.max(viewportTop, anchor.top));
  const anchorBottom = Math.min(viewportBottom, Math.max(viewportTop, anchor.bottom));
  const roomAbove = anchorTop - viewportTop - gap;
  const roomBelow = viewportBottom - anchorBottom - gap;
  const above = roomBelow < estimatedHeight && roomAbove > roomBelow;
  return {
    left,
    top: (above ? anchorTop - gap : anchorBottom + gap) - bounds.top,
    transform: above ? 'translateY(-100%)' : undefined,
    '--editor-menu-space': `${Math.max(70, above ? roomAbove : roomBelow)}px`,
  };
}

function ToolbarButton({ label, Icon, active, disabled, children, buttonRef, ...props }) {
  return (
    <button
      type="button"
      ref={buttonRef}
      className="sol-editor__tool"
      title={label}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      onMouseDown={event => event.preventDefault()}
      {...props}
    >
      <Icon size={15} strokeWidth={1.8} aria-hidden="true" />
      {children}
    </button>
  );
}

export default function Editor({ content, onChange, notes = [], onOpenNote, onOpenTag, readOnly = false }) {
  const root = useRef(null);
  const callbacks = useRef({});
  const closedSlash = useRef(null);
  const dismissedSelection = useRef(null);
  const linkInput = useRef(null);
  const cardInput = useRef(null);
  const addButton = useRef(null);
  const formatButton = useRef(null);
  const formatPanel = useRef(null);
  const blockOptionsRef = useRef(null);
  const blockActionsButton = useRef(null);
  const blockActionsRef = useRef(null);
  const fileInput = useRef(null);
  const blockId = useId();
  const actionsId = useId();
  const formatId = useId();
  const [blockMenu, setBlockMenu] = useState(null);
  const [actionsMenu, setActionsMenu] = useState(null);
  const [formatMenu, setFormatMenu] = useState(null);
  const [selectionPlacement, setSelectionPlacement] = useState(null);
  const [linkForm, setLinkForm] = useState(null);
  const [linkPreview, setLinkPreview] = useState(null);
  const [cardForm, setCardForm] = useState(null);
  const [uploadStatus, setUploadStatus] = useState(null);

  const editorProps = useMemo(() => ({
    attributes: {
      class: 'sol-editor__prose',
      role: 'textbox',
      'aria-label': 'Note body',
      'aria-multiline': 'true',
    },
    handleKeyDown: (_view, event) => callbacks.current.keyDown?.(event) ?? false,
    handleDOMEvents: {
      click: (view, event) => callbacks.current.elementClick?.(view, event) || callbacks.current.click?.(view, event) || false,
    },
    handlePaste: (_view, event) => callbacks.current.pasteFiles?.(event) ?? false,
    handleDrop: (view, event) => callbacks.current.dropFiles?.(view, event) ?? false,
  }), []);

  const tagsEnabled = Boolean(onOpenTag);
  const editorExtensions = useMemo(() => tagsEnabled ? [...extensions, HashtagDecorations] : extensions, [tagsEnabled]);
  const editor = useEditor({
    extensions: editorExtensions,
    content: content ?? emptyDocument,
    editable: !readOnly,
    immediatelyRender: false,
    editorProps,
    onUpdate: ({ editor: instance }) => callbacks.current.update?.(instance),
    onSelectionUpdate: ({ editor: instance }) => callbacks.current.selection?.(instance),
    onFocus: ({ editor: instance }) => callbacks.current.selection?.(instance),
    onBlur: ({ event }) => {
      if (!formatPanel.current?.contains(event.relatedTarget)) setSelectionPlacement(null);
    },
  });

  const format = useEditorState({
    editor,
    selector: ({ editor: instance }) => {
      if (!instance) return null;
      const block = currentBlock(instance.state);
      return {
        bold: instance.isActive('bold'), italic: instance.isActive('italic'),
        underline: instance.isActive('underline'), strike: instance.isActive('strike'),
        code: instance.isActive('code'), link: instance.isActive('link'),
        table: instance.isActive('table'), undo: instance.can().undo(), redo: instance.can().redo(),
        block: block ? { canMoveUp: block.canMoveUp, canMoveDown: block.canMoveDown } : null,
      };
    },
  });

  useEffect(() => {
    if (!editor) return;
    editor.setEditable(!readOnly, false);
    editor.view.dom.setAttribute('aria-readonly', String(readOnly));
  }, [editor, readOnly]);

  useEffect(() => {
    const viewport = window.visualViewport;
    const surface = root.current;
    if (!surface || !editor) return undefined;
    let frame;
    function syncViewport() {
      if (viewport) {
        surface.style.setProperty('--editor-visible-top', `${viewport.offsetTop}px`);
        surface.style.setProperty('--editor-visible-height', `${viewport.height}px`);
      }
      callbacks.current.reposition?.(editor);
    }
    function scheduleSync() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(syncViewport);
    }
    syncViewport();
    viewport?.addEventListener('resize', scheduleSync);
    viewport?.addEventListener('scroll', scheduleSync);
    window.addEventListener('scroll', scheduleSync, { capture: true, passive: true });
    window.addEventListener('resize', scheduleSync);
    return () => {
      cancelAnimationFrame(frame);
      viewport?.removeEventListener('resize', scheduleSync);
      viewport?.removeEventListener('scroll', scheduleSync);
      window.removeEventListener('scroll', scheduleSync, true);
      window.removeEventListener('resize', scheduleSync);
    };
  }, [editor]);

  useEffect(() => {
    if (!editor) return;
    const body = editor.view.dom;
    if (blockMenu?.kind === 'slash' && matchingBlocks(blockMenu.query).length) {
      body.setAttribute('aria-controls', blockId);
      body.setAttribute('aria-autocomplete', 'list');
      body.setAttribute('aria-activedescendant', `${blockId}-${blockMenu.index}`);
    } else {
      body.removeAttribute('aria-controls');
      body.removeAttribute('aria-autocomplete');
      body.removeAttribute('aria-activedescendant');
    }
  }, [blockId, blockMenu, editor]);

  const menuIsOpen = Boolean(blockMenu || actionsMenu || formatMenu || selectionPlacement || linkForm || linkPreview || cardForm);
  useEffect(() => {
    if (!menuIsOpen) return undefined;
    function closeOutside(event) {
      if (root.current?.contains(event.target)) return;
      setBlockMenu(null);
      setActionsMenu(null);
      setFormatMenu(null);
      setSelectionPlacement(null);
      setLinkForm(null);
      setLinkPreview(null);
      setCardForm(null);
    }
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, [menuIsOpen]);

  const linkMode = linkForm?.mode;
  useEffect(() => {
    if (linkMode) linkInput.current?.focus({ preventScroll: true });
  }, [linkMode]);

  const cardIsOpen = Boolean(cardForm);
  useEffect(() => {
    if (cardIsOpen) cardInput.current?.focus({ preventScroll: true });
  }, [cardIsOpen]);

  useEffect(() => {
    if (blockMenu?.kind === 'toolbar' && blockMenu.usingKeyboard) blockOptionsRef.current?.querySelector('button')?.focus();
  }, [blockMenu]);

  useEffect(() => {
    if (actionsMenu?.usingKeyboard) blockActionsRef.current?.querySelector('button:not(:disabled)')?.focus();
  }, [actionsMenu]);

  const formatOpenedWithKeyboard = formatMenu?.usingKeyboard;
  useEffect(() => {
    if (formatOpenedWithKeyboard) formatPanel.current?.querySelector('button:not(:disabled)')?.focus();
  }, [formatOpenedWithKeyboard]);

  function refreshSlash(instance) {
    if (!instance.isEditable || !root.current) return;
    const range = findSlash(instance);
    if (!range) closedSlash.current = null;
    const placement = range && range.from !== closedSlash.current
      ? menuPlacement(root.current.getBoundingClientRect(), instance.view.coordsAtPos(range.to), 255, 255)
      : null;
    setBlockMenu(current => {
      if (current?.kind === 'toolbar') return current;
      if (!placement) return current?.kind === 'slash' ? null : current;
      if (current?.from === range.from && current?.to === range.to && current.query === range.query) {
        const oldPlacement = current.placement;
        const moved = Object.keys(placement).some(key => oldPlacement[key] !== placement[key]);
        return moved ? { ...current, placement } : current;
      }
      return { kind: 'slash', ...range, placement, index: 0 };
    });
  }

  function closeBlocks(restoreFocus = false) {
    if (blockMenu?.kind === 'slash') closedSlash.current = blockMenu.from;
    if (restoreFocus) addButton.current?.focus();
    setBlockMenu(null);
  }

  function toggleBlocks(event) {
    setFormatMenu(null);
    if (blockMenu?.kind === 'toolbar') {
      closeBlocks();
      return;
    }
    closeBlocks();
    setActionsMenu(null);
    setLinkForm(null);
    setLinkPreview(null);
    setCardForm(null);
    setBlockMenu({
      kind: 'toolbar', index: 0, usingKeyboard: !event.detail,
      placement: menuPlacement(root.current.getBoundingClientRect(), event.currentTarget.getBoundingClientRect(), 255, 300),
    });
  }

  function toggleActions(event) {
    closeBlocks();
    setFormatMenu(null);
    setLinkForm(null);
    setLinkPreview(null);
    setCardForm(null);
    if (actionsMenu) {
      setActionsMenu(null);
      return;
    }
    setActionsMenu({
      usingKeyboard: !event.detail,
      placement: menuPlacement(root.current.getBoundingClientRect(), event.currentTarget.getBoundingClientRect(), 190, 145),
    });
  }

  function applyBlockAction(action) {
    setActionsMenu(null);
    runBlockAction(editor, action);
  }

  function refreshSelectionFormatting(instance) {
    const selection = instance.state.selection;
    if (!(selection instanceof TextSelection) || selection.empty) {
      dismissedSelection.current = null;
      setSelectionPlacement(null);
      return;
    }
    const key = `${selection.from}:${selection.to}`;
    if (dismissedSelection.current === key) return;
    dismissedSelection.current = null;
    if (!root.current || !instance.isEditable || !instance.isFocused) return;
    const viewport = window.visualViewport;
    const top = viewport?.offsetTop ?? 0;
    const bottom = top + (viewport?.height ?? window.innerHeight);
    const anchor = instance.view.coordsAtPos(selection.to);
    if (anchor.bottom < top || anchor.top > bottom) {
      setSelectionPlacement(null);
      return;
    }
    const touch = matchMedia('(max-width: 700px), (hover: none) and (pointer: coarse)').matches;
    const next = menuPlacement(root.current.getBoundingClientRect(), anchor, touch ? 282 : 214, touch ? 60 : 44);
    setSelectionPlacement(current => current && Object.keys(next).every(name => current[name] === next[name]) ? current : next);
  }

  function dismissSelectionFormatting() {
    const { from, to } = editor.state.selection;
    dismissedSelection.current = `${from}:${to}`;
    setSelectionPlacement(null);
  }

  function getFormatPlacement() {
    return menuPlacement(root.current.getBoundingClientRect(), formatButton.current.getBoundingClientRect(), 300, 210);
  }

  function toggleFormatting(event) {
    closeBlocks();
    setActionsMenu(null);
    setLinkForm(null);
    setLinkPreview(null);
    setCardForm(null);
    if (formatMenu) {
      setFormatMenu(null);
    } else {
      setFormatMenu({ placement: getFormatPlacement(), usingKeyboard: !event.detail });
    }
  }

  function applyFormatting(command) {
    setFormatMenu(null);
    editor.chain().focus()[command]().run();
  }

  function followLink(href) {
    if (!allowedLink(href)) return;
    const id = noteIdFromLink(href);
    if (id && onOpenNote) {
      onOpenNote(id);
      return;
    }
    window.open(href, '_blank', 'noopener,noreferrer');
  }

  function formPlacement(anchor, estimatedHeight) {
    return menuPlacement(root.current.getBoundingClientRect(), anchor, 330, estimatedHeight);
  }

  function openLinkForm(mode = 'web', preview = null, anchor = null) {
    if (preview) editor.commands.setTextSelection(preview.position);
    const href = preview?.href ?? editor.getAttributes('link').href ?? '';
    const isNote = Boolean(noteIdFromLink(href));
    const selection = editor.state.selection;
    closeBlocks();
    setActionsMenu(null);
    setFormatMenu(null);
    setLinkPreview(null);
    setCardForm(null);
    setLinkForm({
      mode: isNote ? 'note' : mode, href: isNote ? '' : href, label: '', query: '', editing: Boolean(href), selection,
      placement: formPlacement(anchor ?? editor.view.coordsAtPos(selection.to), 275),
    });
  }

  function selectBlock(option) {
    const chain = editor.chain().focus();
    if (blockMenu?.kind === 'slash') chain.deleteRange({ from: blockMenu.from, to: blockMenu.to });
    closeBlocks();
    if (option.attach) {
      chain.run();
      fileInput.current?.click();
    } else if (option.card) {
      chain.run();
      setLinkForm(null);
      setLinkPreview(null);
      const position = editor.state.selection.to;
      setCardForm({ title: '', href: '', description: '', position, placement: formPlacement(editor.view.coordsAtPos(position), 330) });
    } else if (option.linkMode) {
      chain.run();
      openLinkForm(option.linkMode);
    } else {
      option.run(chain).run();
    }
  }

  async function uploadFiles(files, initialPosition = editor.state.selection.to) {
    if (readOnly || !files.length || uploadStatus?.pending) return;
    const instance = editor;
    const attachments = [];
    const failures = [];
    let position = initialPosition;
    const mapPosition = ({ transaction }) => { position = transaction.mapping.map(position, 1); };
    instance.on('transaction', mapPosition);
    setUploadStatus({ pending: true, message: files.length === 1 ? 'Uploading attachment…' : `Uploading ${files.length} attachments…` });
    try {
      for (const file of files) {
        if (file.size > maxAttachmentSize || file.size === 0) {
          failures.push(`${file.name} must be between 1 byte and 10 MB.`);
          continue;
        }
        try {
          const response = await fetch(`/api/media?name=${encodeURIComponent(file.name)}`, {
            method: 'POST', body: file,
          });
          const payload = await response.json().catch(() => ({}));
          if (!response.ok || !payload.id) throw new Error(payload.error || `Upload failed (${response.status}).`);
          attachments.push({ type: 'attachment', attrs: { id: payload.id, name: payload.name, mime: payload.mime, size: payload.size } });
        } catch (error) {
          failures.push(`${file.name} could not be uploaded. ${error.message}`);
        }
      }
    } finally {
      instance.off('transaction', mapPosition);
    }
    if (instance.isDestroyed) return;
    if (attachments.length && instance.isEditable) {
      instance.commands.insertContentAt(position, attachments, { updateSelection: false });
    }
    setUploadStatus(failures.length ? { error: true, message: failures.join(' ') } : null);
  }

  function dismissLinkForm() {
    setLinkForm(null);
    editor.commands.focus();
  }

  function setLink(href, label) {
    const { selection, editing } = linkForm;
    const chain = editor.chain().focus().setTextSelection({ from: selection.from, to: selection.to });
    if (editing || !selection.empty) {
      chain.extendMarkRange('link').setLink({ href }).run();
    } else {
      chain.insertContent({ type: 'text', text: label, marks: [{ type: 'link', attrs: { href } }] }).run();
    }
    setLinkForm(null);
  }

  function removeLink() {
    const { from, to } = linkForm.selection;
    editor.chain().focus().setTextSelection({ from, to }).extendMarkRange('link').unsetLink().run();
    setLinkForm(null);
  }

  function dismissCardForm() {
    setCardForm(null);
    editor.commands.focus();
  }

  function saveCard(event) {
    event.preventDefault();
    const url = cardUrl(cardForm.href);
    if (!url || !cardForm.title.trim()) {
      setCardForm({ ...cardForm, error: 'Enter a title and a valid website address.' });
      return;
    }
    const { editing, position } = cardForm;
    const attrs = { title: cardForm.title.trim(), href: url.href, description: cardForm.description.trim() };
    const chain = editor.chain().focus();
    if (editing) {
      chain.setNodeSelection(position).updateAttributes('linkCard', attrs).run();
    } else {
      chain.insertContentAt(position, { type: 'linkCard', attrs }).run();
    }
    setCardForm(null);
  }

  callbacks.current = {
    reposition(instance) {
      if (blockMenu?.kind === 'slash') refreshSlash(instance);
      if (selectionPlacement) refreshSelectionFormatting(instance);
      if (formatMenu && formatButton.current) {
        const placement = getFormatPlacement();
        if (Object.keys(placement).some(name => placement[name] !== formatMenu.placement[name])) {
          setFormatMenu({ ...formatMenu, placement });
        }
      }
    },
    update(instance) {
      if (instance.isEditable) onChange?.(instance.getJSON());
      setLinkPreview(null);
      refreshSlash(instance);
    },
    selection(instance) {
      refreshSlash(instance);
      refreshSelectionFormatting(instance);
    },
    keyDown(event) {
      if (event.isComposing) return false;
      if (blockMenu?.kind === 'slash') {
        const options = matchingBlocks(blockMenu.query);
        if (event.key === 'Escape') {
          closeBlocks();
          return true;
        }
        if (options.length && ['ArrowDown', 'ArrowUp', 'Enter', 'Tab'].includes(event.key)) {
          if (event.key === 'Enter' || event.key === 'Tab') {
            selectBlock(options[blockMenu.index]);
          } else {
            const index = (blockMenu.index + (event.key === 'ArrowUp' ? -1 : 1) + options.length) % options.length;
            setBlockMenu({ ...blockMenu, index });
            document.getElementById(`${blockId}-${index}`)?.scrollIntoView({ block: 'nearest' });
          }
          return true;
        }
      }
      if (!readOnly && !event.shiftKey && (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        openLinkForm();
        return true;
      }
      if (event.key === 'Escape' && linkPreview) {
        setLinkPreview(null);
        return true;
      }
      if (event.key === 'Escape' && (formatMenu || selectionPlacement)) {
        setFormatMenu(null);
        dismissSelectionFormatting();
        return true;
      }
      return false;
    },
    click(view, event) {
      if (actionsMenu) setActionsMenu(null);
      if (event.target?.closest?.('[data-solace-card], [data-solace-attachment]')) return false;
      const anchor = event.target?.closest?.('a[href]');
      const href = anchor?.getAttribute('href');
      if (!href) {
        if (blockMenu?.kind === 'toolbar') closeBlocks();
        if (formatMenu) setFormatMenu(null);
        if (linkForm) setLinkForm(null);
        if (cardForm) setCardForm(null);
        setLinkPreview(null);
        return false;
      }
      event.preventDefault();
      if (readOnly || event.metaKey || event.ctrlKey) {
        followLink(href);
      } else {
        const coordinatePosition = event.detail ? view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos : undefined;
        const position = coordinatePosition ?? view.posAtDOM(anchor, 0);
        closeBlocks();
        setLinkForm(null);
        setLinkPreview({ href, position, placement: menuPlacement(root.current.getBoundingClientRect(), anchor.getBoundingClientRect(), 270, 82) });
      }
      return true;
    },
    elementClick(view, event) {
      const tagged = event.target?.closest?.('[data-solace-tag]');
      if (tagged && onOpenTag && (readOnly || event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        onOpenTag(tagged.dataset.solaceTag);
        return true;
      }
      const download = event.target?.closest?.('[data-download-attachment]');
      if (download) {
        event.preventDefault();
        const anchor = document.createElement('a');
        anchor.href = download.href;
        anchor.download = download.download;
        anchor.click();
        return true;
      }
      const card = event.target?.closest?.('[data-solace-card]');
      if (!card) return false;
      const link = event.target.closest('a[href]');
      if (link) {
        event.preventDefault();
        followLink(link.getAttribute('href'));
        return true;
      }
      if (readOnly || !event.target.closest('[data-edit-link-card]')) return false;
      const mappedPosition = view.posAtDOM(card, 0);
      const position = view.state.doc.nodeAt(mappedPosition)?.type.name === 'linkCard' ? mappedPosition : mappedPosition - 1;
      const node = position >= 0 ? view.state.doc.nodeAt(position) : null;
      if (node?.type.name !== 'linkCard') return false;
      event.preventDefault();
      closeBlocks();
      setLinkForm(null);
      setLinkPreview(null);
      setCardForm({ ...node.attrs, position, editing: true, placement: formPlacement(card.getBoundingClientRect(), 330) });
      return true;
    },
    pasteFiles(event) {
      const files = Array.from(event.clipboardData?.files || []);
      if (readOnly || !files.length) return false;
      void uploadFiles(files);
      return true;
    },
    dropFiles(view, event) {
      const files = Array.from(event.dataTransfer?.files || []);
      if (readOnly || !files.length) return false;
      const position = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos;
      void uploadFiles(files, position);
      return true;
    },
  };

  const availableBlocks = blockMenu ? matchingBlocks(blockMenu.query) : [];
  const formattingPlacement = !blockMenu && !actionsMenu && !linkForm && !linkPreview && !cardForm
    && (formatMenu?.placement ?? selectionPlacement);
  const noteMatches = linkForm?.mode === 'note'
    ? notes.filter(note => !note.archivedAt && (note.title || 'Untitled').toLowerCase().includes(linkForm.query.trim().toLowerCase())).slice(0, 30)
    : [];

  return (
    <div className="sol-editor" ref={root}>
      {editor && !readOnly && (
        <div className="sol-editor__toolbar" role="group" aria-label="Note formatting">
          <ToolbarButton
            label="Add block" Icon={Plus} buttonRef={addButton}
            onClick={toggleBlocks} aria-expanded={blockMenu?.kind === 'toolbar'}
            aria-controls={blockMenu?.kind === 'toolbar' ? blockId : undefined}
          >
            <span className="sol-editor__block-label">Add block</span>
          </ToolbarButton>
          <ToolbarButton label="Format" Icon={Type} buttonRef={formatButton}
            onClick={toggleFormatting} aria-expanded={Boolean(formatMenu)} aria-controls={formatMenu ? formatId : undefined}>
            <span className="sol-editor__block-label">Format</span>
            <ChevronDown className="sol-editor__block-arrow" size={12} aria-hidden="true" />
          </ToolbarButton>
          <ToolbarButton label="Block actions" Icon={GripVertical} buttonRef={blockActionsButton}
            disabled={!format?.block} aria-expanded={Boolean(actionsMenu)} aria-controls={actionsMenu ? actionsId : undefined} onClick={toggleActions} />
        </div>
      )}

      {!readOnly && <input ref={fileInput} type="file" multiple hidden onChange={event => {
        const files = Array.from(event.target.files || []);
        event.target.value = '';
        void uploadFiles(files);
      }} />}
      {uploadStatus && <p className="sol-editor__upload-status" role={uploadStatus.error ? 'alert' : 'status'}>{uploadStatus.message}</p>}

      <EditorContent editor={editor} />

      {formattingPlacement && !readOnly && (
        <div id={formatId} ref={formatPanel}
          className={'sol-editor__pop sol-editor__format-panel' + (formatMenu ? ' is-expanded' : '')}
          style={formattingPlacement} role="group" aria-label={formatMenu ? 'Formatting controls' : 'Format selection'}
          onKeyDown={event => {
            if (event.key !== 'Escape') return;
            event.preventDefault();
            if (formatMenu) {
              setFormatMenu(null);
              formatButton.current?.focus();
            } else {
              dismissSelectionFormatting();
              editor.commands.focus();
            }
          }}>
          <div className="sol-editor__format-row">
            {formatOptions.map(({ label, Icon, mark, command }) => (
              <ToolbarButton key={mark} label={label} Icon={Icon} active={format?.[mark] ?? false} onClick={() => applyFormatting(command)} />
            ))}
            <ToolbarButton label="Add or edit link" Icon={Link2} active={format?.link ?? false}
              onClick={event => openLinkForm('web', null, event.currentTarget.getBoundingClientRect())} />
          </div>
          {formatMenu && <>
            <div className="sol-editor__format-row">
              <ToolbarButton label="Link to a note" Icon={FileText}
                onClick={event => openLinkForm('note', null, event.currentTarget.getBoundingClientRect())}>
                <span className="sol-editor__block-label">Link note</span>
              </ToolbarButton>
              <ToolbarButton label="Attach a file or image" Icon={Paperclip} disabled={uploadStatus?.pending}
                onClick={() => { setFormatMenu(null); fileInput.current?.click(); }}>
                <span className="sol-editor__block-label">Attach</span>
              </ToolbarButton>
              <ToolbarButton label="Undo" Icon={Undo2} disabled={!format?.undo} onClick={() => applyFormatting('undo')} />
              <ToolbarButton label="Redo" Icon={Redo2} disabled={!format?.redo} onClick={() => applyFormatting('redo')} />
            </div>
            {format?.table && (
              <div className="sol-editor__table-tools" role="group" aria-label="Table formatting">
                {tableOptions.map(([label, command]) => (
                  <button type="button" key={command} onMouseDown={event => event.preventDefault()} onClick={() => applyFormatting(command)}>{label}</button>
                ))}
              </div>
            )}
          </>}
        </div>
      )}

      {actionsMenu && !readOnly && (
        <div id={actionsId} ref={blockActionsRef} className="sol-editor__pop sol-editor__block-actions" style={actionsMenu.placement} role="group" aria-label="Block actions"
          onKeyDown={event => {
            if (event.key === 'Escape') {
              setActionsMenu(null);
              blockActionsButton.current?.focus();
            }
          }}>
          <div className="sol-editor__pop-label">Current block</div>
          <button className="sol-editor__block-option" type="button" disabled={!format?.block?.canMoveUp} onClick={() => applyBlockAction('up')}><ArrowUp size={15} aria-hidden="true" />Move up</button>
          <button className="sol-editor__block-option" type="button" disabled={!format?.block?.canMoveDown} onClick={() => applyBlockAction('down')}><ArrowDown size={15} aria-hidden="true" />Move down</button>
          <button className="sol-editor__block-option" type="button" disabled={!format?.block} onClick={() => applyBlockAction('duplicate')}><Copy size={15} aria-hidden="true" />Duplicate</button>
        </div>
      )}

      {blockMenu && !readOnly && (
        <div className="sol-editor__pop sol-editor__block-menu" style={blockMenu.placement}>
          <div className="sol-editor__pop-label">Insert a block</div>
          <div id={blockId} ref={blockOptionsRef} role={blockMenu.kind === 'slash' ? 'listbox' : 'group'} aria-label="Block types"
            className="sol-editor__block-options" onKeyDown={event => {
              if (event.key === 'Escape') {
                event.preventDefault();
                closeBlocks(true);
              }
            }}>
            {availableBlocks.map(({ Icon, label, ...option }, index) => (
              <button
                key={label} id={`${blockId}-${index}`} type="button"
                className="sol-editor__block-option" data-selected={blockMenu.kind === 'slash' && index === blockMenu.index}
                role={blockMenu.kind === 'slash' ? 'option' : undefined}
                aria-selected={blockMenu.kind === 'slash' ? index === blockMenu.index : undefined}
                tabIndex={blockMenu.kind === 'slash' ? -1 : undefined}
                onMouseDown={event => event.preventDefault()}
                onClick={() => selectBlock(option)}
              >
                <span className="sol-editor__block-icon"><Icon size={15} strokeWidth={1.7} aria-hidden="true" /></span>
                {label}
              </button>
            ))}
            {!availableBlocks.length && <p className="sol-editor__empty-option">No matching blocks</p>}
          </div>
        </div>
      )}

      {linkPreview && (
        <div className="sol-editor__pop sol-editor__link-preview" style={linkPreview.placement}>
          <button type="button" onMouseDown={event => event.preventDefault()} onClick={() => followLink(linkPreview.href)} title={linkPreview.href}>
            <ArrowUpRight size={14} aria-hidden="true" />
            <span>{noteIdFromLink(linkPreview.href) ? 'Open note' : 'Open link'}</span>
          </button>
          {!readOnly && <button type="button" onMouseDown={event => event.preventDefault()} onClick={() => openLinkForm('web', linkPreview)}>Edit</button>}
          <button type="button" className="sol-editor__pop-close" aria-label="Close link preview" onClick={() => setLinkPreview(null)}><X size={14} /></button>
        </div>
      )}

      {linkForm && !readOnly && (
        <div className="sol-editor__pop sol-editor__link-form" style={linkForm.placement} role="dialog" aria-label="Add or edit link" onKeyDown={event => {
          if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            dismissLinkForm();
          }
        }}>
          <div className="sol-editor__link-form-header">
            <div className="sol-editor__link-tabs" aria-label="Link type">
              <button type="button" aria-pressed={linkMode === 'web'} onClick={() => setLinkForm({ ...linkForm, mode: 'web', error: '' })}>Website</button>
              <button type="button" aria-pressed={linkMode === 'note'} onClick={() => setLinkForm({ ...linkForm, mode: 'note', error: '' })}>Note</button>
            </div>
            <button type="button" className="sol-editor__pop-close" aria-label="Close link form" onClick={dismissLinkForm}><X size={16} /></button>
          </div>
          {linkMode === 'web' ? (
            <form onSubmit={event => {
              event.preventDefault();
              const href = normalizeWebLink(linkForm.href);
              if (href) setLink(href, linkForm.label.trim() || linkForm.href.trim());
              else setLinkForm({ ...linkForm, error: 'Enter a valid web address.' });
            }}>
              <label className="sol-editor__link-field">Web address
                <input autoComplete="off" type="text" inputMode="url" ref={linkInput} value={linkForm.href} placeholder="https://example.com" onChange={event => setLinkForm({ ...linkForm, href: event.target.value, error: '' })} />
              </label>
              {linkForm.selection.empty && !linkForm.editing && (
                <label className="sol-editor__link-field">Link text (optional)
                  <input value={linkForm.label} onChange={event => setLinkForm({ ...linkForm, label: event.target.value })} />
                </label>
              )}
              {linkForm.error && <p role="alert" className="sol-editor__link-error">{linkForm.error}</p>}
              <div className="sol-editor__link-actions">
                {linkForm.editing && <button type="button" className="sol-editor__link-remove" onClick={removeLink}>Remove link</button>}
                <button type="submit" className="sol-editor__link-submit">{linkForm.editing ? 'Save link' : 'Insert link'}</button>
              </div>
            </form>
          ) : (
            <>
              <label className="sol-editor__link-field">Find a note
                <input ref={linkInput} value={linkForm.query} onChange={event => setLinkForm({ ...linkForm, query: event.target.value })} placeholder="Search by title" />
              </label>
              <div className="sol-editor__note-matches">
                {noteMatches.map(note => (
                  <button type="button" key={note.id} onClick={() => setLink(`#note/${encodeURIComponent(note.id)}`, note.title || 'Untitled')}>
                    <FileText size={15} aria-hidden="true" /><span>{note.title || 'Untitled'}</span>
                    {noteIdFromLink(editor.getAttributes('link').href) === note.id && <Check size={15} aria-label="Current link" />}
                  </button>
                ))}
                {!noteMatches.length && <p className="sol-editor__empty-option">No matching notes</p>}
              </div>
              {linkForm.editing && <button type="button" className="sol-editor__link-remove" onClick={removeLink}>Remove link</button>}
            </>
          )}
        </div>
      )}

      {cardForm && !readOnly && (
        <div className="sol-editor__pop sol-editor__link-form sol-editor__card-form" style={cardForm.placement} role="dialog" aria-label={cardForm.editing ? 'Edit link card' : 'Add link card'} onKeyDown={event => {
          if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            dismissCardForm();
          }
        }}>
          <div className="sol-editor__link-form-header">
            <span className="sol-editor__card-form-title">{cardForm.editing ? 'Edit link card' : 'Add link card'}</span>
            <button type="button" className="sol-editor__pop-close" aria-label="Close link card form" onClick={dismissCardForm}><X size={16} /></button>
          </div>
          <form onSubmit={saveCard}>
            <label className="sol-editor__link-field">Title
              <input ref={cardInput} autoComplete="off" value={cardForm.title} maxLength={200} onChange={event => setCardForm({ ...cardForm, title: event.target.value })} />
            </label>
            <label className="sol-editor__link-field">Web address
              <input autoComplete="off" inputMode="url" type="text" value={cardForm.href} placeholder="https://example.com" onChange={event => setCardForm({ ...cardForm, href: event.target.value })} />
            </label>
            <label className="sol-editor__link-field">Description (optional)
              <textarea value={cardForm.description} rows={3} maxLength={1500} onChange={event => setCardForm({ ...cardForm, description: event.target.value })} />
            </label>
            {cardForm.error && <p role="alert" className="sol-editor__link-error">{cardForm.error}</p>}
            <div className="sol-editor__link-actions">
              {cardForm.editing && <button type="button" className="sol-editor__link-remove" onClick={() => {
                editor.chain().focus().setNodeSelection(cardForm.position).deleteSelection().run();
                setCardForm(null);
              }}>Remove card</button>}
              <button type="submit" className="sol-editor__link-submit">{cardForm.editing ? 'Save card' : 'Insert card'}</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
