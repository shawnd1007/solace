import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  Archive, ArrowDownToLine, ArrowRight, CalendarCheck, CalendarDays, ChevronDown, ChevronRight, CircleHelp,
  ClipboardPaste, Ellipsis, FileText, Folder, FolderPlus, History, Inbox, LayoutGrid, Leaf, LibraryBig, LogOut,
  Hash, ListChecks, Moon, PanelsTopLeft, Plus, Search, Settings2, Star, Sun, X,
} from 'lucide-react';
import { findTrail, noteText, trashed } from './workspace.js';

export const views = [
  { id: 'all', label: 'All notes', icon: LibraryBig },
  { id: 'recent', label: 'Recent', icon: History },
  { id: 'favorites', label: 'Favorites', icon: Star },
  { id: 'collections', label: 'Collections', icon: LayoutGrid },
  { id: 'tags', label: 'Tags', icon: Hash },
  { id: 'tasks', label: 'Tasks', icon: ListChecks },
  { id: 'calendar', label: 'Calendar', icon: CalendarDays },
  { id: 'trash', label: 'Trash', icon: Archive },
];

const folderOrder = (a, b) => a.name.localeCompare(b.name);
export const newestFirst = (a, b) => b.updatedAt.localeCompare(a.updatedAt);
const shortDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const fullDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

function notePreview(content) {
  let preview = '';
  const limit = 180;

  function append(value) {
    if (!value) return;
    const text = value.replace(/\s+/g, ' ');
    preview += !preview || preview.endsWith(' ') ? text.trimStart() : text;
  }

  function visit(node) {
    if (node.type === 'text') {
      append(node.text);
      return;
    }
    if (node.type === 'linkCard') append(node.attrs?.title || node.attrs?.description);
    if (node.type === 'attachment') append(node.attrs?.name);
    if (node.type === 'image') append(node.attrs?.alt);
    for (const child of node.content || []) {
      if (preview.length > limit) break;
      visit(child);
    }
    if (preview && !preview.endsWith(' ')) preview += ' ';
  }

  if (content) visit(content);
  const excerpt = preview.trimEnd();
  return excerpt.length > limit ? excerpt.slice(0, limit - 1).trimEnd() + '…' : excerpt;
}

export function folderIcon(folder) {
  return folder.name.toLowerCase() === 'inbox' ? Inbox : Folder;
}

export function IconButton({ icon: Icon, label, className = '', children, ...props }) {
  return (
    <button type="button" title={label} aria-label={label} className={'icon-button ' + className} {...props}>
      <Icon size={17} strokeWidth={1.8} />
      {children}
    </button>
  );
}

export function Brand() {
  return <div className="brand"><span className="brand-mark"><Leaf size={20} strokeWidth={1.55} /></span><span>Solace</span></div>;
}

export function Menu({ items, close, className = '' }) {
  return <>
    <button type="button" className="menu-dismiss" onClick={close} aria-label="Close menu" tabIndex={-1} />
    <div className={'popup-menu ' + className} role="group">
      {items.map(({ label, icon: Icon, action, danger }) => (
        <button key={label} type="button" className={danger ? 'danger' : ''} onClick={() => { close(); action(); }}>
          <Icon size={16} strokeWidth={1.7} />{label}
        </button>
      ))}
    </div>
  </>;
}

export function Sidebar({ folders, notes, route, navigate, mobileOpen, setMobileOpen, openDialog, actionMenu, setActionMenu, folderActions, dark, toggleTheme, requiresAuth, signOut, openToday }) {
  const [expanded, setExpanded] = useState({});
  const currentNote = route?.kind === 'note' ? notes.find((note) => note.id === route.id) : null;
  const routeFolders = new Set(findTrail(folders, currentNote?.folderId ?? (route?.kind === 'folder' ? route.id : null)).map((folder) => folder.id));
  const activeFolders = folders.filter((folder) => !trashed(folder, folders));
  const rootFolders = activeFolders.filter((folder) => folder.parentId === null).sort(folderOrder);
  const settingsOpen = actionMenu === 'settings';

  function renderView({ id, label, icon: Icon }) {
    const active = (route?.kind === 'view' && route.id === id) || (route?.kind === 'tag' && id === 'tags');
    return <button type="button" key={id} className={'side-nav' + (active ? ' active' : '')}
      onClick={() => navigate('view', id)} aria-current={active ? 'page' : undefined}>
      <Icon size={17} strokeWidth={1.6} /><span>{label}</span>
    </button>;
  }

  function renderFolder(folder, depth = 0) {
    const children = activeFolders.filter((candidate) => candidate.parentId === folder.id).sort(folderOrder);
    const childNotes = notes.filter((note) => !note.archivedAt && note.folderId === folder.id).sort((a, b) => a.title.localeCompare(b.title));
    const active = route?.kind === 'folder' && route.id === folder.id;
    const Icon = folderIcon(folder);
    const open = expanded[folder.id] ?? routeFolders.has(folder.id);
    const menu = 'folder-' + folder.id;
    return (
      <div key={folder.id} className="tree-branch">
        <div className={'tree-row' + (active ? ' active' : '')} style={{ '--depth': depth }}>
          <button type="button" className={'tree-expand' + (!children.length && !childNotes.length ? ' empty' : '')}
            disabled={!children.length && !childNotes.length} onClick={() => setExpanded((prior) => ({ ...prior, [folder.id]: !open }))}
            aria-label={(open ? 'Collapse ' : 'Expand ') + folder.name} aria-expanded={open}>
            {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          </button>
          <button type="button" className="tree-link" onClick={() => navigate('folder', folder.id)} aria-current={active ? 'page' : undefined}>
            <Icon size={16} strokeWidth={1.65} /><span>{folder.name}</span>
          </button>
          <IconButton icon={Ellipsis} label={'Actions for ' + folder.name} className="tree-more" aria-expanded={actionMenu === menu}
            onClick={() => setActionMenu(actionMenu === menu ? null : menu)} />
          {actionMenu === menu && <Menu items={folderActions(folder)} close={() => setActionMenu(null)} className="tree-menu" />}
        </div>
        {open && <>
          {children.map((child) => renderFolder(child, depth + 1))}
          {childNotes.map((note) => {
            const selected = route?.kind === 'note' && route.id === note.id;
            return <div className={'tree-row tree-note' + (selected ? ' active' : '')} key={note.id} style={{ '--depth': depth + 1 }}>
              <button type="button" className="tree-link" onClick={() => navigate('note', note.id)} aria-current={selected ? 'page' : undefined}>
                <FileText size={15} strokeWidth={1.6} /><span>{note.title || 'Untitled'}</span>
              </button>
            </div>;
          })}
        </>}
      </div>
    );
  }

  return <>
    {mobileOpen && <button className="sidebar-scrim" type="button" aria-label="Close sidebar" onClick={() => setMobileOpen(false)} />}
    <aside className={'sidebar' + (mobileOpen ? ' is-open' : '')} aria-label="Workspace navigation">
      <div className="side-top">
        <Brand />
        <IconButton icon={X} label="Close sidebar" className="mobile-close" onClick={() => setMobileOpen(false)} />
      </div>
      <div className="side-controls">
        <button type="button" className="side-search" onClick={() => openDialog({ type: 'search' })}>
          <Search size={16} strokeWidth={1.7} /> <span>Search notes</span><kbd>{/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘ K' : 'Ctrl K'}</kbd>
        </button>
        <button type="button" className="capture-trigger" onClick={() => openDialog({ type: 'capture' })}>
          <ClipboardPaste size={16} strokeWidth={1.75} /><span>Paste from ChatGPT</span>
        </button>
      </div>
      <nav className="side-scroll">
        <div className="side-views">
          {views.slice(0, 3).map(renderView)}
          <button type="button" className="side-nav" onClick={openToday}><CalendarCheck size={17} strokeWidth={1.6} /><span>Today’s note</span></button>
        </div>
        <div className="side-views side-secondary">{views.slice(3).map(renderView)}</div>
        <div className="side-section-heading">
          <span>Folders</span>
          <IconButton icon={Plus} label="New folder" onClick={() => openDialog({ type: 'newFolder', parentId: null })} />
        </div>
        <div className="side-tree">{rootFolders.map((folder) => renderFolder(folder))}</div>
      </nav>
      <div className="side-bottom">
        <div className="workspace-caption"><span className="workspace-dot" /> Personal workspace</div>
        <IconButton icon={Settings2} label="Workspace settings" aria-expanded={settingsOpen} onClick={() => setActionMenu(settingsOpen ? null : 'settings')} />
        {settingsOpen && <Menu className="settings-popup" close={() => setActionMenu(null)} items={[
        { label: 'Import notes or backup', icon: ArrowDownToLine, action: () => openDialog({ type: 'import' }) },
          { label: 'Download workspace backup', icon: ArrowDownToLine, action: () => openDialog({ type: 'backup' }) },
          { label: dark ? 'Use light theme' : 'Use dark theme', icon: dark ? Sun : Moon, action: toggleTheme },
          ...(requiresAuth ? [{ label: 'Sign out', icon: LogOut, action: signOut }] : []),
        ]} />}
      </div>
    </aside>
  </>;
}

export function NoteRow({ note, folders, onClick, showFolder = true, selected = false, compact = false }) {
  const rowId = useId();
  const folderName = showFolder ? folders.find((item) => item.id === note.folderId)?.name || 'Workspace' : '';
  const title = note.title || 'Untitled';
  const preview = useMemo(() => notePreview(note.content), [note.content]);
  const edited = new Date(note.updatedAt);
  const fullEditedDate = Number.isNaN(edited.getTime()) ? '' : fullDate.format(edited);
  const editedDate = edited.getFullYear() === new Date().getFullYear() ? shortDate.format(edited) : fullEditedDate;
  const description = [preview && rowId + '-preview', editedDate && rowId + '-date'].filter(Boolean).join(' ');
  const className = ['item-row', 'note-row', compact && 'note-row-compact', selected && 'selected'].filter(Boolean).join(' ');

  return <button type="button" className={className} onClick={onClick}
    aria-label={[title, folderName].filter(Boolean).join(' ')} aria-current={selected ? 'page' : undefined}
    aria-describedby={description || undefined}>
    {note.icon && <span className="item-symbol" aria-hidden="true">{note.icon}</span>}
    <span className="item-text">
      <strong>{title}</strong>
      {preview && <small className="note-row-preview" id={rowId + '-preview'}>{preview}</small>}
    </span>
    {note.starred && <Star className="row-star" size={14} strokeWidth={1.5} aria-hidden="true" />}
    <span className="note-row-meta">
      {editedDate && <time className="note-row-date" id={rowId + '-date'} dateTime={note.updatedAt}
        aria-label={'Edited ' + fullEditedDate} title={'Edited ' + fullEditedDate}>{editedDate}</time>}
      {folderName && <small className="note-row-folder">{folderName}</small>}
    </span>
  </button>;
}

export function FolderRow({ folder, onClick, count }) {
  const Icon = folderIcon(folder);
  return <button type="button" className="item-row" onClick={onClick}>
    <span className="item-symbol"><Icon size={18} strokeWidth={1.55} /></span>
    <span className="item-text"><strong>{folder.name}</strong><small>{count}</small></span>
    <ArrowRight className="item-arrow" size={15} strokeWidth={1.6} />
  </button>;
}

export function SearchDialog({ folders, notes, navigate, close }) {
  const [query, setQuery] = useState('');
  const normalized = query.trim().toLowerCase();
  const foundFolders = normalized ? folders.filter((folder) => !trashed(folder, folders) && folder.name.toLowerCase().includes(normalized)).sort(folderOrder) : [];
  const foundNotes = notes.filter((note) => !trashed(note, folders) &&
    (!normalized || (note.title + ' ' + noteText(note.content)).toLowerCase().includes(normalized))).sort(newestFirst).slice(0, 20);
  const results = [
    ...foundFolders.map((folder) => ({ kind: 'folder', item: folder })),
    ...foundNotes.map((note) => ({ kind: 'note', item: note })),
  ];
  const [highlight, setHighlight] = useState(0);
  const listRef = useRef();
  useEffect(() => {
    listRef.current?.children[highlight]?.scrollIntoView({ block: 'nearest' });
  }, [highlight]);

  function select(kind, id) {
    close();
    navigate(kind, id);
  }

  return <div className="search-dialog" onKeyDown={(event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (results.length) setHighlight((prior) => (prior + (event.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length);
    }
    if (event.key === 'Enter' && event.target.tagName === 'INPUT' && results[highlight]) {
      event.preventDefault();
      select(results[highlight].kind, results[highlight].item.id);
    }
  }}>
    <div className="search-input">
      <Search size={21} strokeWidth={1.7} />
      <input aria-label="Search notes and folders" placeholder="Search notes and folders…" value={query}
        autoFocus onChange={(event) => { setQuery(event.target.value); setHighlight(0); }} />
      <IconButton icon={X} label="Close search" onClick={close} />
    </div>
    <div className="search-results">
      <div className="search-label">{normalized ? 'Search results' : 'Recent notes'}</div>
      {!!results.length ? <div ref={listRef}>{results.map(({ kind, item }, index) => (
        <div className={index === highlight ? 'search-highlight' : ''} key={item.id}>
          {kind === 'folder'
            ? <FolderRow folder={item} count="Folder" onClick={() => select(kind, item.id)} />
            : <NoteRow note={item} folders={folders} compact onClick={() => select(kind, item.id)} />}
        </div>
      ))}</div> : <div className="search-empty">No matching notes or folders.</div>}
    </div>
  </div>;
}

export function EmptyView({ icon: Icon = CircleHelp, title, detail, children }) {
  return <div className="empty-view">
    <div className="empty-icon"><Icon size={25} strokeWidth={1.4} /></div>
    <h2>{title}</h2>
    {detail && <p>{detail}</p>}
    {children}
  </div>;
}

export function Modal({ title, close, children, className = '' }) {
  const ref = useRef();
  useEffect(() => {
    const prior = document.activeElement;
    const el = ref.current;
    function onKey(event) {
      if (event.key === 'Escape') {
        event.stopPropagation();
        close();
      }
      if (event.key !== 'Tab') return;
      const focusable = Array.from(el.querySelectorAll('button, input, textarea, select, a[href]'))
        .filter((item) => !item.disabled && item.tabIndex >= 0);
      if (!focusable.length) return;
      if (event.shiftKey && document.activeElement === focusable[0]) {
        event.preventDefault();
        focusable.at(-1).focus();
      } else if (!event.shiftKey && document.activeElement === focusable.at(-1)) {
        event.preventDefault();
        focusable[0].focus();
      }
    }
    const focused = el.querySelector('input:not([type=file]), textarea, select') || el.querySelector('button');
    focused?.focus();
    el.addEventListener('keydown', onKey);
    return () => {
      el.removeEventListener('keydown', onKey);
      prior?.focus();
    };
  }, [close]);

  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}>
    <section className={'modal ' + className} role="dialog" aria-modal="true" aria-label={title} ref={ref}>
      {title !== 'Search' && <header className="modal-heading">
        <h2>{title}</h2><IconButton icon={X} label="Close dialog" onClick={close} />
      </header>}
      {children}
    </section>
  </div>;
}

export function FolderPicker({ folders, value, onChange, excluded = [] }) {
  const active = folders.filter((folder) => !excluded.includes(folder.id) && !trashed(folder, folders));
  const sorted = active.map((folder) => ({
    id: folder.id, path: findTrail(folders, folder.id).map((item) => item.name).join(' / '),
  })).sort((a, b) => a.path.localeCompare(b.path));
  return <select value={value ?? ''} onChange={(event) => onChange(event.target.value || null)}>
    <option value="">Workspace root</option>
    {sorted.map((folder) => <option value={folder.id} key={folder.id}>{folder.path}</option>)}
  </select>;
}

export function NewButton({ menuOpen, setActionMenu, openDialog, folderId }) {
  return <div className="new-wrap">
    <button className="button primary new-note-button" type="button" aria-label="New note" onClick={() => openDialog({ type: 'newNote', parentId: folderId })}>
      <Plus size={16} /> <span>New note</span>
    </button>
    <IconButton icon={ChevronDown} label="More create options" className="new-extra" aria-expanded={menuOpen} onClick={() => setActionMenu(menuOpen ? null : 'new')} />
    {menuOpen && <Menu close={() => setActionMenu(null)} items={[
      { label: 'New note', icon: FileText, action: () => openDialog({ type: 'newNote', parentId: folderId }) },
      { label: 'New folder', icon: FolderPlus, action: () => openDialog({ type: 'newFolder', parentId: folderId }) },
      { label: 'Use a template', icon: PanelsTopLeft, action: () => openDialog({ type: 'templates', parentId: folderId }) },
      { label: 'Paste from ChatGPT', icon: ClipboardPaste, action: () => openDialog({ type: 'capture' }) },
    ]} />}
  </div>;
}
