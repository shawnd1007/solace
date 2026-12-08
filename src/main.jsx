import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  Archive, ArrowDownToLine, ArrowRight, BookOpen, Check, ChevronLeft, ChevronRight, CloudOff, Ellipsis, FileText,
  FolderPlus, FolderOpen, Hash, History, Leaf, Link, ListChecks, LoaderCircle, Maximize2, Menu as MenuIcon, Minimize2,
  Pencil, RotateCcw, Star, X,
} from 'lucide-react';
import '@fontsource-variable/dm-sans';
import '@fontsource/instrument-serif';
import '@fontsource/instrument-serif/400-italic.css';
import Editor from './Editor.jsx';
import CollectionWorkspace from './CollectionWorkspace.jsx';
import CalendarPage from './CalendarPage.jsx';
import {
  Brand, EmptyView, FolderRow, IconButton, Menu, NewButton, NoteRow, Sidebar, folderIcon, newestFirst, views,
} from './chrome.jsx';
import { WorkspaceDialog } from './dialogs.jsx';
import { downloadNoteMarkdown, markdownToNote } from './portability.js';
import { api, findTrail, readRoute, trashed, useAutosave, writeRoute } from './workspace.js';
import {
  dailyNote, dateKey, getNoteTags, getWorkspaceTags, getWorkspaceTasks, hasNoteTag, noteBacklinks, parseDay,
  setWorkspaceTaskDueDate, toggleWorkspaceTask,
} from './workflows.js';
import './styles.css';

const EMPTY = { folders: [], notes: [] };
const EMPTY_DOC = { type: 'doc', content: [{ type: 'paragraph' }] };
const APP_ROUTE = { kind: 'view', id: 'all' };
const NOTE_LIST_VIEWS = new Set(['all', 'recent', 'favorites']);
const byName = (a, b) => a.name.localeCompare(b.name);

function isNoteList(route) {
  return route?.kind === 'folder' || (route?.kind === 'view' && NOTE_LIST_VIEWS.has(route.id));
}

function listNotes(route, folder, notes, activeNotes, archivedFolder = false) {
  const matching = folder ? notes.filter((note) => note.folderId === folder.id && (archivedFolder || !note.archivedAt))
    : route.id === 'trash' ? notes.filter((note) => note.archivedAt)
    : route.id === 'favorites' ? activeNotes.filter((note) => note.starred)
    : activeNotes;
  const sorted = [...matching].sort(newestFirst);
  return route.id === 'recent' && !folder ? sorted.slice(0, 25) : sorted;
}

function formatDate(value) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'long' }).format(new Date(value));
}

function initialRoute(workspace) {
  const welcome = workspace.notes.find((note) => note.title === 'Welcome to Solace' && !trashed(note, workspace.folders));
  return readRoute() || (welcome ? { kind: 'note', id: welcome.id } : APP_ROUTE);
}

function loadTheme() {
  try { return localStorage.getItem('solace-theme') !== 'light'; } catch { return true; }
}

function SignIn({ onSignIn }) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return <div className="login-page">
    <div className="login-card">
      <Brand />
      <h1>Open your workspace</h1>
      <p>Enter your Solace password to continue.</p>
      <form onSubmit={async (event) => {
        event.preventDefault();
        setBusy(true);
        setError('');
        try {
          await onSignIn(password);
        } catch (problem) {
          setError(problem.message);
        } finally {
          setBusy(false);
        }
      }}>
        <label className="field"><span>Workspace password</span><input type="password" value={password}
          onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" required autoFocus /></label>
        {error && <div className="form-error" role="alert">{error}</div>}
        <button className="button primary" disabled={busy} type="submit">{busy ? 'Signing in…' : 'Sign in'}<ArrowRight size={16} /></button>
      </form>
    </div>
  </div>;
}

function Breadcrumbs({ route, folder, note, folders, navigate }) {
  const trail = findTrail(folders, note?.folderId ?? folder?.id);
  const view = route.kind === 'view' ? views.find((item) => item.id === route.id) : null;
  return <div className="breadcrumbs" aria-label="Breadcrumb">
    <button className="breadcrumb-home" type="button" onClick={() => navigate('view', 'all')}>Workspace</button>
    {trail.map((item, index) => <React.Fragment key={item.id}>
      <ChevronRight size={13} strokeWidth={1.5} />
      {route.kind === 'folder' && index === trail.length - 1
        ? <span title={item.name}>{item.name}</span>
        : <button type="button" title={item.name} onClick={() => navigate('folder', item.id)}>{item.name}</button>}
    </React.Fragment>)}
    {route.kind === 'tag' && <>
      <ChevronRight size={13} strokeWidth={1.5} />
      <button type="button" onClick={() => navigate('view', 'tags')}>Tags</button>
      <ChevronRight size={13} strokeWidth={1.5} />
      <span title={'#' + route.id}>{'#' + route.id}</span>
    </>}
    {(note || view) && <><ChevronRight size={13} strokeWidth={1.5} /><span title={note?.title || view?.label}>{note?.title || view?.label || 'Untitled'}</span></>}
  </div>;
}

function ArchiveBanner({ item, restore }) {
  return <div className="archive-banner">
    <Archive size={17} strokeWidth={1.7} />
    <span>{item.archivedAt ? 'This item is in the trash.' : 'This item belongs to a folder in the trash.'}</span>
    {item.archivedAt && <button className="button secondary" type="button" onClick={restore}><RotateCcw size={15} />Restore</button>}
  </div>;
}

function SaveIndicator({ status, className = '' }) {
  const text = { pending: 'Saving…', saving: 'Saving…', failed: 'Unsaved', conflict: 'Conflict' }[status] || 'Saved';
  const problem = status === 'failed' || status === 'conflict';
  return <span className={'save-indicator ' + className + (problem ? ' save-error' : '')} role="status">
    {text === 'Saved' && <Check size={14} strokeWidth={1.7} aria-hidden="true" />}{text}
  </span>;
}

function NotePage({ note, allNotes, folders, noteState, edit, flush, resolve, navigate, restore }) {
  const archived = trashed(note, folders);
  const isWelcome = note.title === 'Welcome to Solace';
  const tags = getNoteTags(note);
  const backlinks = noteBacklinks(allNotes, note.id).filter((item) => item.id !== note.id);
  const starterNotes = isWelcome ? allNotes.filter((item) =>
    ['Business Casual Wardrobe', 'Work Backpack Shortlist', 'Saved Links'].includes(item.title)).slice(0, 3) : [];

  return <article className={'canvas note-canvas' + (isWelcome ? ' welcome-note' : '')}>
    {archived && <ArchiveBanner item={note} restore={restore} />}
    {isWelcome && <div className="note-cover" aria-hidden="true">
      <span className="cover-orbit orbit-one" />
      <span className="cover-orbit orbit-two" />
      <span className="cover-orbit orbit-three" />
      <span className="cover-sun" />
      <span className="cover-emblem"><Leaf size={39} strokeWidth={1.15} /></span>
    </div>}
    <header className="note-heading">
      {!isWelcome && note.icon && <div className="note-emblem" aria-hidden="true">{note.icon}</div>}
      <h1 className="note-title-wrap" aria-label={note.title || 'Untitled'}><span className="note-title-measure" aria-hidden="true">{note.title || 'Untitled'}</span>
        <textarea key={note.id} className="note-title" value={note.title} aria-label="Note title" placeholder="Untitled"
        rows={1} readOnly={archived} maxLength={240} onChange={(event) => edit({ title: event.target.value.replace(/[\r\n]/g, '') })}
        onBlur={() => { void flush(); }} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); event.target.blur(); } }} /></h1>
      <div className="note-meta">
        <time dateTime={note.updatedAt}>Edited {formatDate(note.updatedAt)}</time><span className="meta-dot" aria-hidden="true" />
        <span>{folderLabel(folders, note.folderId)}</span>
        {!archived && <SaveIndicator status={noteState?.status} className="note-mobile-save" />}
      </div>
    </header>
    {noteState?.status === 'conflict' && <div className="conflict-bar" role="alert">
      <span>This note was updated on another device. Choose which version to keep.</span>
      <button type="button" className="button secondary" onClick={() => resolve(false)}>Load latest</button>
      <button type="button" className="button primary" onClick={() => resolve(true)}>Keep my edits</button>
    </div>}
    {noteState?.status === 'failed' && <div className="conflict-bar" role="alert">
      <span>{noteState.error || 'Could not save changes.'}</span>
      <button type="button" className="button secondary" onClick={flush}>Retry save</button>
    </div>}
    <Editor key={note.id + ':' + (noteState?.reset || 0)} content={note.content || EMPTY_DOC}
      onChange={(content) => edit({ content })} notes={allNotes}
      onOpenNote={(id) => navigate('note', id)} onOpenTag={(id) => navigate('tag', id)} readOnly={archived} />
    {!!tags.length && <nav className="note-tags" aria-label="Note tags">
      {tags.map((tag) => <button key={tag} type="button" className="tag-pill" onClick={() => navigate('tag', tag)}>#{tag}</button>)}
    </nav>}
    {!!starterNotes.length && !archived && <section className="related-notes">
      <h2>Explore your workspace</h2>
      <div className="related-grid">
        {starterNotes.map((item) => <button className="related-card" key={item.id} type="button" onClick={() => navigate('note', item.id)}>
          <span className="related-icon">{item.icon || <FileText size={18} />}</span>
          <span><strong>{item.title}</strong><small>{folderLabel(folders, item.folderId)}</small></span>
          <ArrowRight size={15} strokeWidth={1.45} />
        </button>)}
      </div>
    </section>}
    {!!backlinks.length && !archived && <section className="related-notes">
      <h2><Link size={17} strokeWidth={1.65} /> Linked from</h2>
      <div className="item-list">{backlinks.map((item) => <NoteRow key={item.id} note={item} folders={folders} onClick={() => navigate('note', item.id)} />)}</div>
    </section>}
  </article>;
}

function folderLabel(folders, id) {
  return folders.find((folder) => folder.id === id)?.name || 'Workspace';
}

function countLabel(count, singular) {
  return count + ' ' + singular + (count === 1 ? '' : 's');
}

function NoteBrowser({ route, folder, folders, notes, selectedId, navigate }) {
  const list = useRef(null);
  const title = folder?.name || views.find((view) => view.id === route.id)?.label;

  useLayoutEffect(() => {
    list.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: 'nearest' });
  }, [selectedId, route.kind, route.id]);

  return <aside className="note-browser" aria-label="Note library">
    <header className="note-browser-heading">
      <h2>{title}</h2>
      <p>{countLabel(notes.length, 'note')}</p>
    </header>
    <div className="note-browser-list" ref={list}>
      {notes.map((item) => <NoteRow key={item.id} note={item} folders={folders} compact showFolder={false}
        selected={item.id === selectedId} onClick={() => navigate('note', item.id)} />)}
      {!notes.length && <p className="note-browser-empty">No notes in this view.</p>}
    </div>
  </aside>;
}

function TagsPage({ activeNotes, folders, navigate, tag }) {
  const normalized = tag?.normalize('NFC').toLowerCase();
  const tags = getWorkspaceTags(activeNotes);
  const branch = normalized ? tags.filter((item) => item.id.startsWith(normalized + '/')) : tags;
  const matches = normalized ? activeNotes.filter((note) => hasNoteTag(note, normalized)).sort(newestFirst) : [];
  return <section className="canvas collection-canvas">
    <header className="collection-heading tag-heading">
      <div className="note-emblem"><Hash size={26} strokeWidth={1.45} /></div>
      <h1>{normalized ? '#' + normalized : 'Tags'}</h1>
      <p>{normalized ? countLabel(matches.length, 'note') : countLabel(tags.length, 'tag')}</p>
    </header>
    {!!branch.length && <section className="collection-section">
      {normalized && <h2>Nested tags</h2>}
      <div className="item-list tag-list">
        {branch.map(({ id, count }) => {
          const path = id.split('/');
          const depth = Math.max(0, path.length - (normalized ? normalized.split('/').length + 1 : 1));
          return <button type="button" className="item-row tag-row" key={id} style={{ '--tag-depth': depth }}
            onClick={() => navigate('tag', id)} aria-label={'#' + id + ', ' + countLabel(count, 'note')}>
            <span className="item-symbol"><Hash size={18} strokeWidth={1.6} /></span>
            <span className="item-text"><strong>{path.at(-1)}</strong>{path.length > 1 && <small>{'#' + path.slice(0, -1).join('/')}</small>}</span>
            <span className="tag-count">{countLabel(count, 'note')}</span>
            <ArrowRight className="item-arrow" size={15} strokeWidth={1.6} />
          </button>;
        })}
      </div>
    </section>}
    {!!matches.length && <section className="collection-section">
      {!!branch.length && <h2>Notes</h2>}
      <div className="item-list">
        {matches.map((item) => <NoteRow key={item.id} note={item} folders={folders} onClick={() => navigate('note', item.id)} />)}
      </div>
    </section>}
    {!branch.length && !matches.length && <EmptyView icon={Hash}
      title={normalized ? 'No notes with this tag' : 'No tags yet'}
      detail={normalized ? undefined : 'Type a hashtag like #study/azure in a note to organize it here.'}>
      {normalized && <button type="button" className="button secondary" onClick={() => navigate('view', 'tags')}>Browse all tags</button>}
    </EmptyView>}
  </section>;
}

function CollectionPage({ route, folder, workspace, activeNotes, navigate, openDialog, restore, toggleTask, changeTaskDueDate }) {
  const { folders, notes } = workspace;
  const isTrash = route.id === 'trash';
  const isTasks = route.id === 'tasks';
  const archivedFolder = Boolean(folder && trashed(folder, folders));
  const view = views.find((item) => item.id === route.id) || views[0];
  const Icon = folder ? folderIcon(folder) : view.icon;
  const library = isNoteList(route);
  const sortedNotes = listNotes(route, folder, notes, activeNotes, archivedFolder);
  const tasks = isTasks ? getWorkspaceTasks(activeNotes) : [];
  const visibleFolders = isTrash ? folders.filter((item) => item.archivedAt) : folder
    ? folders.filter((item) => item.parentId === folder.id && (archivedFolder || !item.archivedAt)) : [];
  const folderDetail = (id) => {
    const noteCount = notes.filter((note) => note.folderId === id && !note.archivedAt).length;
    const folderCount = folders.filter((item) => item.parentId === id && !item.archivedAt).length;
    return [noteCount && countLabel(noteCount, 'note'), folderCount && countLabel(folderCount, 'folder')].filter(Boolean).join(' · ') || 'Empty';
  };

  return <section className={'canvas collection-canvas' + (library ? ' library-canvas' : '')}>
    {archivedFolder && <ArchiveBanner item={folder} restore={restore} />}
    <header className="collection-heading">
      {!library && <div className="note-emblem"><Icon size={26} strokeWidth={1.45} /></div>}
      <h1>{folder?.name || view.label}</h1>
      <p>{isTasks ? countLabel(tasks.filter((task) => !task.checked).length, 'open task') : [
        countLabel(sortedNotes.length, 'note'), visibleFolders.length > 0 && countLabel(visibleFolders.length, 'folder'),
      ].filter(Boolean).join(' · ')}</p>
    </header>
    {isTasks ? tasks.length > 0 ? <div className="task-list">{tasks.map((task) => (
      <div className="task-row" key={task.noteId + ':' + task.path.join('.')}>
        <input type="checkbox" checked={task.checked} aria-label={task.text || 'Task'} onChange={() => toggleTask(task)} />
        <div><span className={task.checked ? 'task-done' : ''}>{task.text || 'Untitled task'}</span>
          <button type="button" onClick={() => navigate('note', task.noteId)}>{task.noteTitle || 'Untitled'}</button></div>
        <label className="task-due">
          <span>Due date</span>
          <input type="date" aria-label={'Due date for ' + (task.text || 'untitled task')} value={task.dueDate || ''}
            min="0001-01-01" max="9999-12-31" onChange={(event) => changeTaskDueDate(task, event.target.value || null)} />
        </label>
      </div>
    ))}</div> : <EmptyView icon={ListChecks} title="No tasks yet" detail="Create a checklist in any note to see its tasks here." /> : <>
      {!!visibleFolders.length && <section className="collection-section">
        <h2>Folders</h2>
        <div className="item-list">{visibleFolders.sort(byName).map((item) => <FolderRow folder={item} key={item.id} count={folderDetail(item.id)}
          onClick={() => navigate('folder', item.id)} />)}</div>
      </section>}
      {!!sortedNotes.length && <section className="collection-section">
        {!!visibleFolders.length && <h2>Notes</h2>}
        <div className={'item-list' + (library ? ' library-list' : '')}>{sortedNotes.map((item) => <NoteRow key={item.id} note={item} folders={folders}
          showFolder={!folder} onClick={() => navigate('note', item.id)} />)}</div>
      </section>}
      {!visibleFolders.length && !sortedNotes.length && <EmptyView icon={Icon}
        title={isTrash ? 'The trash is empty' : route.id === 'favorites' ? 'No favorites yet' : 'No notes here yet'}
        detail={isTrash ? 'Trashed notes and folders can be restored from here.' : route.id === 'favorites' ? 'Star a note to find it here.' : undefined}>
        {!isTrash && !archivedFolder && route.id !== 'favorites' &&
          <button type="button" className="button primary" onClick={() => openDialog({ type: 'newNote', parentId: folder?.id ?? null })}>Create a note <ArrowRight size={15} /></button>}
      </EmptyView>}
    </>}
  </section>;
}

function App() {
  const [session, setSession] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [workspace, setWorkspace] = useState(EMPTY);
  const workspaceRef = useRef(EMPTY);
  const [route, setRoute] = useState(readRoute() || APP_ROUTE);
  const routeRef = useRef(route);
  const listScroll = useRef(new Map());
  const [dialog, setDialog] = useState(null);
  const [actionMenu, setActionMenu] = useState(null);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
  const [notice, setNotice] = useState(null);
  const [dark, setDark] = useState(loadTheme);
  const [editorReload, setEditorReload] = useState({});
  const [calendarDay, setCalendarDay] = useState(dateKey);
  const [dailyDays, setDailyDays] = useState([]);
  const [dailyLoading, setDailyLoading] = useState(true);
  const [dailyError, setDailyError] = useState('');
  const [calendarRefresh, setCalendarRefresh] = useState(0);
  const main = useRef();
  const dailyInFlight = useRef(false);
  const refreshInFlight = useRef(false);

  function commit(next) {
    workspaceRef.current = next;
    setWorkspace(next);
  }

  function upsert(type, item) {
    const prev = workspaceRef.current;
    const present = prev[type].some((existing) => existing.id === item.id);
    const list = present ? prev[type].map((existing) => existing.id === item.id ? item : existing) : [...prev[type], item];
    commit({ ...prev, [type]: list });
  }

  const saver = useAutosave((id) => workspaceRef.current.notes.find((note) => note.id === id), (note) => upsert('notes', note));
  const folders = workspace.folders;
  const notes = workspace.notes.map((note) => ({ ...note, ...(saver.state[note.id]?.patch || {}) }));
  const activeNotes = notes.filter((note) => !trashed(note, folders));
  const note = route.kind === 'note' && notes.find((item) => item.id === route.id);
  const folder = route.kind === 'folder' && folders.find((item) => item.id === route.id);
  const currentFolder = folder?.id || note?.folderId || null;
  const captureFolder = note?.id === 'welcome' ? null : currentFolder;
  const noteState = note ? saver.state[note.id] : null;
  const archived = Boolean((note || folder) && trashed(note || folder, folders));
  const origin = history.state?.noteList;
  const originFolder = origin?.kind === 'folder' && folders.find((item) => item.id === origin.id);
  const noteList = isNoteList(origin) && (origin.kind !== 'folder' || (originFolder && !trashed(originFolder, folders)))
    ? origin : APP_ROUTE;
  const listFolder = noteList.kind === 'folder' ? originFolder : null;
  const focused = Boolean(note && !archived && focusMode);
  const showNoteBrowser = Boolean(note && !archived && !focused);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = dark ? 'dark' : 'light';
    const background = getComputedStyle(root).getPropertyValue('--paper').trim();
    if (background) document.querySelector('meta[name="theme-color"]')?.setAttribute('content', background);
    try { localStorage.setItem('solace-theme', dark ? 'dark' : 'light'); } catch {}
  }, [dark]);

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return undefined;
    const styles = document.documentElement.style;
    const clear = () => {
      styles.removeProperty('--visual-height');
      styles.removeProperty('--visual-top');
    };
    const update = () => {
      if (viewport.scale !== 1) {
        clear();
        return;
      }
      styles.setProperty('--visual-height', Math.round(viewport.height) + 'px');
      styles.setProperty('--visual-top', Math.round(viewport.offsetTop) + 'px');
    };
    update();
    viewport.addEventListener('resize', update);
    viewport.addEventListener('scroll', update);
    return () => {
      viewport.removeEventListener('resize', update);
      viewport.removeEventListener('scroll', update);
      clear();
    };
  }, []);

  const closeDialog = useCallback(() => setDialog(null), []);

  function openDialog(next) {
    setActionMenu(null);
    setMobileOpen(false);
    setDialog(next);
  }

  function showRoute(next) {
    const previous = routeRef.current;
    if (previous.kind !== next.kind || previous.id !== next.id) {
      if (isNoteList(previous)) {
        listScroll.current.set(previous.kind + '/' + previous.id, main.current?.scrollTop || 0);
      }
      if (previous.kind === 'note') void saver.flush(previous.id);
      routeRef.current = next;
      setRoute(next);
    }
    setActionMenu(null);
    setMobileOpen(false);
  }

  function navigate(kind, id, replace = false) {
    const previous = routeRef.current;
    const list = isNoteList(previous) ? previous : previous.kind === 'note' ? history.state?.noteList : null;
    writeRoute(kind, id, replace, kind === 'note' && isNoteList(list) ? { noteList: list } : null);
    showRoute({ kind, id });
  }

  useLayoutEffect(() => {
    const top = listScroll.current.get(route.kind + '/' + route.id) || 0;
    main.current?.scrollTo(0, top);
  }, [route.kind, route.id]);

  useEffect(() => {
    function fromHistory() {
      showRoute(readRoute() || APP_ROUTE);
    }
    window.addEventListener('popstate', fromHistory);
    window.addEventListener('hashchange', fromHistory);
    return () => {
      window.removeEventListener('popstate', fromHistory);
      window.removeEventListener('hashchange', fromHistory);
    };
  }, []);

  useEffect(() => {
    function keyboard(event) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k' && session?.authenticated && !dialog) {
        if (event.target?.closest?.('.tiptap') && !event.shiftKey) return;
        event.preventDefault();
        openDialog({ type: event.shiftKey ? 'capture' : 'search' });
      }
      if (event.key === 'Escape') setActionMenu(null);
    }
    window.addEventListener('keydown', keyboard);
    return () => window.removeEventListener('keydown', keyboard);
  }, [session, dialog]);

  async function load(knownSession) {
    setLoadError('');
    try {
      const nextSession = knownSession || await api('session');
      if (nextSession.authenticated) {
        const result = await api('workspace');
        commit(result);
        const next = initialRoute(result);
        writeRoute(next.kind, next.id, true);
        showRoute(next);
      }
      setSession(nextSession);
    } catch (problem) {
      if (knownSession) throw problem;
      setLoadError(problem.message);
    }
  }

  useEffect(() => { void load(); }, []);

  useEffect(() => {
    if (!session?.authenticated || route.kind !== 'view' || route.id !== 'calendar') return undefined;
    const controller = new AbortController();
    setDailyLoading(true);
    setDailyError('');
    api('daily-notes', { signal: controller.signal }).then(({ days }) => {
      if (!controller.signal.aborted) setDailyDays(days);
    }).catch((error) => {
      if (!controller.signal.aborted) setDailyError(error.message);
    }).finally(() => {
      if (!controller.signal.aborted) setDailyLoading(false);
    });
    return () => controller.abort();
  }, [session?.authenticated, route.kind, route.id, workspace.revision, calendarRefresh]);

  useEffect(() => {
    if (!session?.authenticated) return undefined;
    let stopped = false;
    async function refresh() {
      if (stopped || document.hidden || refreshInFlight.current || saver.hasPending()) return;
      refreshInFlight.current = true;
      const before = workspaceRef.current;
      try {
        const status = await api('revision');
        if (status.revision === before.revision || stopped || saver.hasPending() || before !== workspaceRef.current) return;
        const next = await api('workspace');
        if (stopped || saver.hasPending() || before !== workspaceRef.current) return;
        const activeRoute = readRoute();
        if (activeRoute?.kind === 'note') {
          const previous = before.notes.find((item) => item.id === activeRoute.id);
          const updated = next.notes.find((item) => item.id === activeRoute.id);
          if (previous && updated && JSON.stringify(previous.content) !== JSON.stringify(updated.content)) {
            setEditorReload((prior) => ({ ...prior, [updated.id]: (prior[updated.id] || 0) + 1 }));
          }
        }
        commit(next);
      } catch {
        // Foreground refresh is best effort. Saving reports connection errors with a retry action.
      } finally {
        refreshInFlight.current = false;
      }
    }
    const handle = setInterval(refresh, 15000);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      stopped = true;
      clearInterval(handle);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [session?.authenticated]);

  useEffect(() => {
    if (!notice) return undefined;
    const handle = setTimeout(() => setNotice(null), notice.error ? 6000 : 3400);
    return () => clearTimeout(handle);
  }, [notice]);

  function alert(message, error = false) { setNotice({ message, error }); }
  function attempt(fn) {
    void fn().catch((error) => alert(error.message, true));
  }

  async function saveNoteUpdate(id, patch) {
    if (!await saver.flush(id)) throw new Error('Resolve the unsaved changes before continuing.');
    const last = workspaceRef.current.notes.find((item) => item.id === id);
    const saved = await api('notes/' + encodeURIComponent(id), { method: 'PATCH', body: { ...patch, expectedVersion: last?.version } });
    upsert('notes', saved);
    return saved;
  }

  async function createNote(patch) {
    const saved = await api('notes', { method: 'POST', body: patch });
    upsert('notes', saved);
    navigate('note', saved.id);
    return saved;
  }

  async function patchFolder(id, patch) {
    const saved = await api('folders/' + encodeURIComponent(id), { method: 'PATCH', body: patch });
    upsert('folders', saved);
    return saved;
  }

  async function entityAction(info, { name, destination }) {
    if (info.type === 'newNote') await createNote({ title: name, folderId: destination });
    if (info.type === 'newFolder') {
      const saved = await api('folders', { method: 'POST', body: { name, parentId: destination } });
      upsert('folders', saved);
      navigate('folder', saved.id);
    }
    if (info.type === 'renameFolder') await patchFolder(info.item.id, { name });
    if (info.type === 'moveFolder') await patchFolder(info.item.id, { parentId: destination });
    if (info.type === 'moveNote') await saveNoteUpdate(info.item.id, { folderId: destination });
  }

  async function capture(parsed, destination, appendId) {
    if (!appendId) {
      await createNote({ title: parsed.title, content: parsed.content, folderId: destination });
      alert('Reply saved as a note.');
      return;
    }
    if (!await saver.flush(appendId)) throw new Error('Resolve the unsaved changes before appending.');
    const existing = workspaceRef.current.notes.find((item) => item.id === appendId)?.content || EMPTY_DOC;
    const head = parsed.title === 'Untitled' ? [] : [{ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: parsed.title }] }];
    await saveNoteUpdate(appendId, { content: { ...existing, content: [...(existing.content || []), ...head, ...parsed.content.content] } });
    setEditorReload((prior) => ({ ...prior, [appendId]: (prior[appendId] || 0) + 1 }));
    alert('Reply added to this note.');
  }

  async function openDaily(day) {
    if (dailyInFlight.current) return;
    const date = parseDay(day);
    if (!date) throw new Error('Choose a valid date.');
    dailyInFlight.current = true;
    try {
      const saved = await api('daily-notes/' + day, { method: 'POST', body: dailyNote(date) });
      const current = workspaceRef.current;
      if (saved.folderId && !current.folders.some((folder) => folder.id === saved.folderId)) {
        try {
          const refreshed = await api('workspace');
          if (current === workspaceRef.current && !saver.hasPending()) commit(refreshed);
        } catch {
          // The saved daily note can open even when refreshing the Journal folder fails.
        }
      }
      const refreshedNote = workspaceRef.current.notes.find((item) => item.id === saved.id);
      if (!saver.hasPending(saved.id) && (!refreshedNote || refreshedNote.version <= saved.version)) {
        if (refreshedNote && refreshedNote.version < saved.version && route.kind === 'note' && route.id === saved.id) {
          setEditorReload((prior) => ({ ...prior, [saved.id]: (prior[saved.id] || 0) + 1 }));
        }
        upsert('notes', saved);
      }
      setDailyDays((prior) => [...prior.filter((record) => record.date !== day), { date: day, noteId: saved.id }]);
      setCalendarDay(day);
      navigate('note', saved.id);
    } finally {
      dailyInFlight.current = false;
    }
  }

  async function updateTask(task, change) {
    if (!await saver.flush(task.noteId)) throw new Error('Resolve the unsaved changes before updating this task.');
    const latest = workspaceRef.current.notes.find((item) => item.id === task.noteId);
    const current = latest && getWorkspaceTasks([latest]).find((item) => item.path.join('.') === task.path.join('.'));
    if (!current || current.text !== task.text || current.dueDate !== task.dueDate || current.checked !== task.checked) {
      throw new Error('The task changed before saving. Open its note and try again.');
    }
    const content = change(latest.content, task.path);
    if (content !== latest.content) await saveNoteUpdate(task.noteId, { content });
  }

  async function openHistory(id) {
    if (!await saver.flush(id)) throw new Error('Resolve the unsaved changes before opening version history.');
    const item = workspaceRef.current.notes.find((note) => note.id === id);
    if (item) openDialog({ type: 'history', item });
  }

  async function restoreVersion(id, version, expectedVersion) {
    if (!await saver.flush(id)) throw new Error('Resolve the unsaved changes before restoring.');
    const latest = workspaceRef.current.notes.find((item) => item.id === id);
    if (latest?.version !== expectedVersion) throw new Error('The current note changed. Reopen version history before restoring.');
    if (trashed(latest, workspaceRef.current.folders)) throw new Error('Restore the note from trash first.');

    function apply(item) {
      upsert('notes', item);
      setEditorReload((prior) => ({ ...prior, [id]: (prior[id] || 0) + 1 }));
    }

    try {
      const saved = await api('notes/' + encodeURIComponent(id) + '/history/' + version + '/restore', {
        method: 'POST', body: { expectedVersion },
      });
      apply(saved);
      alert('Note restored to version ' + version + '.');
    } catch (error) {
      if (error.status === 409 && error.data.note) {
        apply(error.data.note);
        throw new Error('The current note changed. Reopen version history before restoring.');
      }
      throw error;
    }
  }

  function restore(item, isFolder) {
    attempt(async () => {
      const restored = isFolder
        ? await patchFolder(item.id, { archivedAt: null })
        : await saveNoteUpdate(item.id, { archivedAt: null });
      alert(trashed(restored, workspaceRef.current.folders) ? 'Restored within a trashed folder.' : 'Restored from trash.');
    });
  }

  function archive(item, isFolder) {
    attempt(async () => {
      if (isFolder) {
        const descendants = workspaceRef.current.notes.filter((note) =>
          findTrail(workspaceRef.current.folders, note.folderId).some((parent) => parent.id === item.id));
        if (!(await Promise.all(descendants.map((note) => saver.flush(note.id)))).every(Boolean)) {
          throw new Error('Resolve the unsaved notes in this folder before moving it to trash.');
        }
        await patchFolder(item.id, { archivedAt: true });
      } else {
        await saveNoteUpdate(item.id, { archivedAt: true });
      }
      alert('Moved to trash.');
    });
  }

  function folderActions(item) {
    if (trashed(item, folders)) return item.archivedAt ? [{ label: 'Restore folder', icon: RotateCcw, action: () => restore(item, true) }] : [];
    return [
      { label: 'New subfolder', icon: FolderPlus, action: () => openDialog({ type: 'newFolder', parentId: item.id }) },
      { label: 'Rename folder', icon: Pencil, action: () => openDialog({ type: 'renameFolder', item }) },
      { label: 'Move folder', icon: FolderOpen, action: () => openDialog({ type: 'moveFolder', item,
        excluded: folders.filter((other) => findTrail(folders, other.id).some((parent) => parent.id === item.id)).map((folder) => folder.id) }) },
      { label: 'Move to trash', icon: Archive, danger: true, action: () => archive(item, true) },
    ];
  }

  function noteActions(item) {
    const actions = [
      { label: 'Version history', icon: History, action: () => attempt(() => openHistory(item.id)) },
      { label: 'Export Markdown', icon: ArrowDownToLine, action: () => downloadNoteMarkdown(item, notes) },
    ];
    if (trashed(item, folders)) {
      if (item.archivedAt) actions.push({ label: 'Restore note', icon: RotateCcw, action: () => restore(item, false) });
      return actions;
    }
    return [
      { label: 'Move note', icon: FolderOpen, action: () => openDialog({ type: 'moveNote', item }) },
      { label: 'Copy note link', icon: Link, action: () => attempt(async () => {
        const url = new URL(location.href);
        url.hash = 'note/' + encodeURIComponent(item.id);
        await navigator.clipboard.writeText(url.href);
        alert('Note link copied.');
      }) },
      ...actions,
      { label: 'Move to trash', icon: Archive, danger: true, action: () => archive(item, false) },
    ];
  }

  async function importWorkspace(payload) {
    if (!await saver.flushAll()) throw new Error('Resolve unsaved notes before importing.');
    const updated = await api('import', { method: 'POST', body: payload });
    commit(updated);
    navigate('view', 'all');
    alert('Notes imported.');
  }

  async function download() {
    if (!await saver.flushAll()) throw new Error('Resolve unsaved notes before downloading a backup.');
    const response = await fetch('/api/backup');
    if (!response.ok) {
      const problem = await response.json().catch(() => null);
      throw new Error(problem?.error || 'Could not download the backup.');
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'solace-backup.json';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function signOut() {
    if (!await saver.flushAll()) throw new Error('Resolve unsaved notes before signing out.');
    await api('session', { method: 'DELETE' });
    setSession({ authenticated: false, requiresAuth: true });
    commit(EMPTY);
  }

  if (loadError) return <div className="loading-screen">
    <EmptyView icon={CloudOff} title="Could not open Solace" detail={loadError}>
      <button type="button" className="button primary" onClick={() => { void load(); }}>Try again</button>
    </EmptyView>
  </div>;
  if (!session) return <div className="loading-screen"><Brand /><LoaderCircle className="spinner" size={23} aria-label="Opening workspace" /></div>;
  if (!session.authenticated) return <SignIn onSignIn={async (password) => { await api('session', { method: 'POST', body: { password } }); await load(); }} />;

  const actions = note ? noteActions(note) : folder ? folderActions(folder) : [];
  const dialogWorkspace = { folders, notes };
  return <div className={'app-shell' + (focused ? ' note-focus-mode' : showNoteBrowser ? ' with-note-browser' : '')}>
    <Sidebar folders={folders} notes={notes} route={route} navigate={navigate} mobileOpen={mobileOpen} setMobileOpen={setMobileOpen}
      openDialog={openDialog} actionMenu={actionMenu} setActionMenu={setActionMenu} folderActions={folderActions} dark={dark}
      toggleTheme={() => setDark(!dark)} requiresAuth={session.requiresAuth} signOut={() => attempt(signOut)} openToday={() => attempt(() => openDaily(dateKey()))} />
    {showNoteBrowser && <NoteBrowser route={noteList} folder={listFolder} folders={folders}
      notes={listNotes(noteList, listFolder, notes, activeNotes)} selectedId={note.id} navigate={navigate} />}
    <div className={'main-shell' + (note ? ' note-shell' : '')}>
      <header className="topbar">
        <IconButton icon={MenuIcon} label="Open sidebar" className="mobile-toggle" onClick={() => setMobileOpen(true)} />
        {note && <IconButton icon={ChevronLeft} label="Back to notes" className="note-back"
          onClick={() => navigate(noteList.kind, noteList.id)} />}
        <Breadcrumbs route={route} folder={folder} note={note} folders={folders} navigate={navigate} />
        <div className="top-actions">
          {note && !archived && <SaveIndicator status={noteState?.status} className="note-desktop-save" />}
          {note && !archived && <button type="button" className="note-focus-toggle" aria-label="Focus mode" aria-pressed={focused}
            onClick={() => setFocusMode(!focusMode)}>
            {focused ? <Minimize2 size={15} aria-hidden="true" /> : <Maximize2 size={15} aria-hidden="true" />}
            {focused ? 'Exit focus' : 'Focus'}
          </button>}
          {note && !archived && <IconButton icon={Star} label={note.starred ? 'Remove from favorites' : 'Add to favorites'}
            className={note.starred ? 'favorite-on' : ''} aria-pressed={note.starred}
            onClick={() => attempt(() => saveNoteUpdate(note.id, { starred: !note.starred }))} />}
          {!!actions.length && <div className="note-menu-wrap">
            <IconButton icon={Ellipsis} label={note ? 'Note actions' : 'Folder actions'} onClick={() => setActionMenu(actionMenu === 'item' ? null : 'item')} />
            {actionMenu === 'item' && <Menu items={actions} close={() => setActionMenu(null)} />}
          </div>}
          <NewButton menuOpen={actionMenu === 'new'} setActionMenu={setActionMenu} openDialog={openDialog} folderId={archived ? null : currentFolder} />
        </div>
      </header>
      <main ref={main} className="main-scroll">
        {note ? <NotePage key={note.id + ':' + (editorReload[note.id] || 0)} note={note} allNotes={activeNotes} folders={folders}
          noteState={noteState} edit={(patch) => saver.edit(note.id, patch)} flush={() => saver.flush(note.id)}
          resolve={(keep) => saver.resolve(note.id, keep)} navigate={navigate} restore={() => restore(note, false)} />
          : route.kind === 'view' && route.id === 'collections' ? <CollectionWorkspace
            openNote={(id) => navigate('note', id)} notes={activeNotes} notify={alert} />
          : route.kind === 'tag' || (route.kind === 'view' && route.id === 'tags') ? <TagsPage
            activeNotes={activeNotes} folders={folders} navigate={navigate} tag={route.kind === 'tag' ? route.id : undefined} />
          : route.kind === 'view' && route.id === 'calendar' ? <CalendarPage day={calendarDay} onChangeDay={setCalendarDay}
            days={dailyDays} notes={notes} folders={folders} activeNotes={activeNotes} openDaily={openDaily}
            openNote={(id) => navigate('note', id)} reload={() => setCalendarRefresh((prior) => prior + 1)} error={dailyError} loading={dailyLoading} />
          : (route.kind === 'view' || folder) ? <CollectionPage route={route} folder={folder} workspace={dialogWorkspace} activeNotes={activeNotes}
            navigate={navigate} openDialog={openDialog} restore={() => restore(folder, true)}
            toggleTask={(task) => attempt(() => updateTask(task, toggleWorkspaceTask))}
            changeTaskDueDate={(task, dueDate) => attempt(() => updateTask(task, (content, path) => setWorkspaceTaskDueDate(content, path, dueDate)))} />
          : <section className="canvas"><EmptyView icon={BookOpen} title="Item not found">
            <button type="button" className="button primary" onClick={() => navigate('view', 'all')}>Go to all notes</button>
          </EmptyView></section>}
      </main>
    </div>
    {dialog && <WorkspaceDialog key={dialog.type} dialog={dialog} workspace={dialogWorkspace} navigate={navigate}
      currentNote={note && !archived ? note : null} currentFolder={dialog.type === 'capture' ? captureFolder : currentFolder} close={closeDialog} entityAction={entityAction}
      capture={capture} importWorkspace={importWorkspace} download={download} restoreVersion={restoreVersion} openTemplate={(template, destination) => {
        const parsed = markdownToNote(template.markdown, template.name);
        return createNote({ title: parsed.title, icon: template.icon, content: parsed.content, folderId: destination });
      }} />}
    {notice && <div className={'toast' + (notice.error ? ' error-toast' : '')} role="status">
      {notice.error ? <CloudOff size={17} /> : <Check size={17} />}<span>{notice.message}</span><IconButton icon={X} label="Dismiss message" onClick={() => setNotice(null)} />
    </div>}
  </div>;
}

createRoot(document.getElementById('root')).render(<App />);
