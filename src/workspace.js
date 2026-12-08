import { useEffect, useRef, useState } from 'react';

export async function api(path, options = {}) {
  const { body, ...rest } = options;
  const res = await fetch('/api/' + path, {
    ...rest,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 204) return null;
  const data = await res.json();
  if (!res.ok) {
    const error = new Error(data.error || 'The request could not be completed.');
    error.status = res.status;
    error.data = data;
    throw error;
  }
  return data;
}

export function findTrail(folders, id) {
  const path = [];
  const seen = new Set();
  while (id && !seen.has(id)) {
    const parent = folders.find((folder) => folder.id === id);
    if (!parent) break;
    path.unshift(parent);
    seen.add(id);
    id = parent.parentId;
  }
  return path;
}

export function trashed(item, folders) {
  return Boolean(item.archivedAt || findTrail(folders, item.folderId ?? item.parentId).some((folder) => folder.archivedAt));
}

export function noteText(content) {
  if (!content) return '';
  return [
    content.text, content.attrs?.href, content.attrs?.title, content.attrs?.description,
    content.marks?.map((mark) => mark.attrs?.href).filter(Boolean).join(' '),
    content.content?.map(noteText).join(' '),
  ].filter(Boolean).join(' ');
}

export function readRoute() {
  const [kind, id] = location.hash.slice(1).split('/');
  if (!['note', 'folder', 'view', 'tag'].includes(kind) || !id) return null;
  try {
    return { kind, id: decodeURIComponent(id) };
  } catch {
    return null;
  }
}

export function writeRoute(kind, id, replace = false, state = null) {
  const hash = '#' + kind + '/' + encodeURIComponent(id);
  if (location.hash === hash) return;
  history[replace ? 'replaceState' : 'pushState'](state, '', hash);
}

export function useAutosave(getNote, updateNote) {
  const changes = useRef(new Map());
  const [state, setState] = useState({});

  function render(id, entry) {
    setState((prior) => ({
      ...prior,
      [id]: { patch: entry.patch, status: entry.status, error: entry.error, reset: entry.reset },
    }));
  }

  function entryFor(id) {
    if (!changes.current.has(id)) {
      changes.current.set(id, { patch: {}, status: 'saved', reset: 0 });
    }
    return changes.current.get(id);
  }

  function planSave(id, entry) {
    clearTimeout(entry.timer);
    entry.timer = setTimeout(() => { void flush(id); }, 450);
  }

  function edit(id, patch) {
    const entry = entryFor(id);
    entry.patch = { ...entry.patch, ...patch };
    if (entry.status !== 'conflict') {
      entry.status = 'pending';
      planSave(id, entry);
    }
    render(id, entry);
  }

  async function flush(id) {
    const entry = changes.current.get(id);
    if (!entry) return true;
    clearTimeout(entry.timer);
    if (entry.inflight) {
      if (!await entry.inflight) return false;
      return flush(id);
    }
    if (entry.status === 'conflict') return false;
    if (!Object.keys(entry.patch).length) return true;

    const submitted = entry.patch;
    const note = getNote(id);
    if (!note) return false;
    entry.status = 'saving';
    render(id, entry);
    entry.inflight = (async () => {
      try {
        const saved = await api('notes/' + encodeURIComponent(id), {
          method: 'PATCH', body: { ...submitted, expectedVersion: note.version },
        });
        updateNote(saved);
        entry.patch = Object.fromEntries(Object.entries(entry.patch).filter(([key, value]) => submitted[key] !== value));
        entry.status = Object.keys(entry.patch).length ? 'pending' : 'saved';
        entry.error = undefined;
        if (entry.status === 'pending') planSave(id, entry);
        return true;
      } catch (error) {
        if (error.status === 409 && error.data.note) {
          updateNote(error.data.note);
          entry.status = 'conflict';
        } else {
          entry.status = 'failed';
        }
        entry.error = error.message;
        return false;
      } finally {
        entry.inflight = null;
        render(id, entry);
      }
    })();
    return entry.inflight;
  }

  function resolve(id, keepDraft) {
    const entry = entryFor(id);
    entry.error = undefined;
    if (!keepDraft) {
      entry.patch = {};
      entry.status = 'saved';
      entry.reset += 1;
      render(id, entry);
      return;
    }
    entry.status = 'pending';
    render(id, entry);
    void flush(id);
  }

  useEffect(() => {
    function protect(event) {
      if (Array.from(changes.current.values()).some((entry) => Object.keys(entry.patch).length)) {
        event.preventDefault();
        event.returnValue = '';
      }
    }
    window.addEventListener('beforeunload', protect);
    return () => window.removeEventListener('beforeunload', protect);
  }, []);

  async function flushAll() {
    return (await Promise.all(Array.from(changes.current.keys(), (id) => flush(id)))).every(Boolean);
  }

  function hasPending(id) {
    if (id !== undefined) return Object.keys(changes.current.get(id)?.patch || {}).length > 0;
    return Array.from(changes.current.values()).some((entry) => Object.keys(entry.patch).length);
  }

  return { state, edit, flush, flushAll, hasPending, resolve };
}
