import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Archive, ArrowDownToLine, ArrowUpRight, BookOpen, Check, ChevronRight, Ellipsis, Filter, Kanban, LayoutGrid,
  Plus, Search, SlidersHorizontal, Table2,
} from 'lucide-react';
import { EmptyView, IconButton, Menu, Modal } from './chrome.jsx';
import { api } from './workspace.js';
import { CollectionForm, EntryForm, FieldForm, ViewForm } from './collection-editors.jsx';
import { boardColumns, collectionCsv, viewRows } from './collection-model.js';
import './collections.css';

const viewIcons = { table: Table2, gallery: LayoutGrid, board: Kanban };

function collectionPath(id) {
  return 'collections/' + encodeURIComponent(id);
}

function downloadCsv(collection, notes) {
  const csv = new Blob(['\uFEFF', collectionCsv(collection, notes)], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(csv);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = (collection.title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim() || 'collection') + '.csv';
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function displayNumber(value, field) {
  if (field.type === 'currency') {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency: field.currency }).format(value);
  }
  if (field.type === 'percent') return new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 2 }).format(value);
  return new Intl.NumberFormat(undefined, { maximumFractionDigits: 4 }).format(value);
}

function Value({ value, field, notes, openNote }) {
  if (value == null || value === '' || (Array.isArray(value) && !value.length)) return <span className="collection-muted" aria-label="Empty">—</span>;
  if (field.type === 'checkbox') return value ? <span className="collection-checked" aria-label="Checked"><Check size={15} /></span>
    : <span className="collection-unchecked" aria-label="Unchecked" />;
  if (field.type === 'note') {
    const note = notes.find(item => item.id === value);
    return note ? <button className="collection-inline-link" type="button" onClick={() => openNote(note.id)}>{note.title}<ArrowUpRight size={13} /></button>
      : <span className="collection-muted">Linked note unavailable</span>;
  }
  if (field.type === 'url') return <a className="collection-inline-link" href={value} target="_blank" rel="noopener noreferrer">
    <span>{new URL(value).hostname.replace(/^www\./, '')}</span><ArrowUpRight size={13} /></a>;
  if (field.type === 'email') return <a className="collection-inline-link" href={'mailto:' + encodeURIComponent(value)}>{value}</a>;
  if (field.type === 'phone') return <a className="collection-inline-link" href={'tel:' + value.replace(/[^0-9+]/g, '')}>{value}</a>;
  if (field.type === 'date') return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(value + 'T12:00:00'));
  if (typeof value === 'number') return displayNumber(value, field);
  if (['select', 'multiSelect'].includes(field.type)) return <span className="collection-tags">
    {(Array.isArray(value) ? value : [value]).map(option => <span key={option} className="collection-tag">{option}</span>)}</span>;
  return <span className="collection-cell-text">{value}</span>;
}

function linkedNote(row, notes) {
  return row.noteId ? notes.find(note => note.id === row.noteId) : null;
}

const boardDragType = 'application/x-solace-entry';

function EntryCard({ row, fields, notes, openNote, edit, boardField, collectionId, move }) {
  const note = linkedNote(row, notes);
  return <article className="collection-entry-card" draggable={Boolean(boardField)}
    onDragStart={boardField ? event => {
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData(boardDragType, JSON.stringify({ collectionId, rowId: row.id }));
    } : undefined}>
    <button className="collection-entry-title" type="button" onClick={() => edit(row)}>{row.title}<ChevronRight size={15} /></button>
    <dl>
      {fields.filter(field => row.values[field.id] != null).map(field => <div key={field.id}>
        <dt>{field.name}</dt><dd><Value value={row.values[field.id]} field={field} notes={notes} openNote={openNote} /></dd>
      </div>)}
    </dl>
    {note && <button className="collection-inline-link" type="button" onClick={() => openNote(note.id)}><BookOpen size={14} />{note.title}</button>}
    {boardField && <label className="collection-card-move"><span>Move to</span>
      <select aria-label={'Move ' + row.title} value={row.values[boardField.id] || ''} onChange={event => move(row.id, event.target.value)}>
        <option value="">Unassigned</option>
        {boardField.options.map(option => <option key={option}>{option}</option>)}
      </select>
    </label>}
  </article>;
}

function GridView({ rows, fields, notes, openNote, edit, editField, titleLabel, archived }) {
  return <div className="collection-table-wrap" tabIndex={0} role="region" aria-label="Collection table">
    <table className="collection-table">
      <thead><tr><th scope="col">{titleLabel}</th>
        {fields.map(field => <th scope="col" key={field.id}>{archived ? field.name :
          <button type="button" onClick={() => editField(field)} aria-label={'Edit field ' + field.name}>{field.name}</button>}</th>)}
      </tr></thead>
      <tbody>{rows.map(row => {
        const note = linkedNote(row, notes);
        return <tr key={row.id}>
          <th scope="row"><button className="collection-entry-title" type="button" onClick={() => edit(row)}>{row.title}</button>
            {note && <button className="collection-inline-link" type="button" onClick={() => openNote(note.id)}><BookOpen size={13} />{note.title}</button>}</th>
          {fields.map(field => <td key={field.id}><Value value={row.values[field.id]} field={field} notes={notes} openNote={openNote} /></td>)}
        </tr>;
      })}</tbody>
    </table>
  </div>;
}

function Layout({ collection, view, query, notes, openNote, edit, editField, addEntry, moveEntry }) {
  const rows = viewRows(collection, view, query);
  const visible = view.visibleFields ? new Set(view.visibleFields) : null;
  const fields = visible ? collection.fields.filter(field => visible.has(field.id)) : collection.fields;
  const props = { fields, notes, openNote, edit };
  if (view.type === 'board') {
    const columns = boardColumns(collection, view, rows);
    const boardField = collection.archivedAt ? null : collection.fields.find(field => field.id === view.groupFieldId);
    return <div className="collection-board" aria-label={view.name}>
      {columns.map(column => <section className="collection-lane" key={column.value}
        onDragOver={boardField ? event => {
          if (event.dataTransfer.types.includes(boardDragType)) {
            event.preventDefault();
            event.dataTransfer.dropEffect = 'move';
          }
        } : undefined}
        onDrop={boardField ? event => {
          const data = event.dataTransfer.getData(boardDragType);
          if (!data) return;
          event.preventDefault();
          try {
            const dragged = JSON.parse(data);
            if (dragged.collectionId === collection.id) moveEntry(dragged.rowId, column.value);
          } catch {
            // Ignore non-Solace drag data.
          }
        } : undefined}>
        <header><h3>{column.name}</h3><span>{column.rows.length}</span></header>
        {column.rows.map(row => <EntryCard key={row.id} row={row} {...props} collectionId={collection.id} boardField={boardField} move={moveEntry} />)}
        {!collection.archivedAt && <button className="collection-add-lane" type="button" onClick={() => addEntry({ [view.groupFieldId]: column.value })}>
          <Plus size={15} />Add entry <span className="collection-visually-hidden">to {column.name}</span></button>}
      </section>)}
    </div>;
  }
  if (!rows.length) return <div className="collection-blank">
    <Table2 size={25} strokeWidth={1.5} />
    <p>{collection.rows.length ? 'No entries match this view.' : 'Your entries will appear here.'}</p>
  </div>;
  if (view.type === 'gallery') return <div className="collection-gallery">{rows.map(row => <EntryCard key={row.id} row={row} {...props} />)}</div>;
  return <GridView rows={rows} {...props} editField={editField} archived={Boolean(collection.archivedAt)} titleLabel={collection.titleLabel} />;
}

function FieldsList({ fields, edit }) {
  return <div className="dialog-form">
    <div className="collection-field-list">
      {fields.map(field => <button type="button" key={field.id} onClick={() => edit(field)}>
        <span>{field.name}</span><ChevronRight size={15} /></button>)}
    </div>
    <button type="button" className="button primary" onClick={() => edit(undefined)}><Plus size={15} />Add field</button>
  </div>;
}

export default function CollectionWorkspace({ openNote, notes, notify }) {
  const [store, setStore] = useState(null);
  const [error, setError] = useState('');
  const [chosen, setChosen] = useState('');
  const [viewId, setViewId] = useState('');
  const [query, setQuery] = useState('');
  const [trash, setTrash] = useState(false);
  const [menu, setMenu] = useState(false);
  const [dialog, setDialog] = useState(null);
  const changes = useRef(0);
  const close = useCallback(() => setDialog(null), []);

  useEffect(() => {
    const requests = new Set();
    let generation = 0;
    async function load() {
      const controller = new AbortController();
      const version = ++generation;
      const baseline = changes.current;
      requests.add(controller);
      try {
        const { collections } = await api('collections', { signal: controller.signal });
        if (version === generation && changes.current === baseline) {
          setStore(prior => collections.map(item => {
            const local = prior?.find(record => record.id === item.id);
            return local && local.version > item.version ? local : item;
          }));
          setError('');
        }
      } catch (failure) {
        if (failure.name !== 'AbortError' && version === generation) setError(failure.message);
      } finally {
        requests.delete(controller);
      }
    }
    void load();
    function onFocus() { if (document.visibilityState === 'visible') void load(); }
    window.addEventListener('focus', onFocus);
    return () => {
      for (const controller of requests) controller.abort();
      window.removeEventListener('focus', onFocus);
    };
  }, []);

  const available = (store || []).filter(item => Boolean(item.archivedAt) === trash);
  const collection = available.find(item => item.id === chosen) || available[0];
  const view = collection?.views.find(item => item.id === viewId) || collection?.views[0];

  function selectCollection(id) {
    setChosen(id);
    setViewId('');
    setQuery('');
    setMenu(false);
  }

  function keep(next) {
    changes.current += 1;
    setStore(prior => {
      const records = prior || [];
      return records.some(item => item.id === next.id) ? records.map(item => item.id === next.id ? next : item) : [next, ...records];
    });
  }

  async function patch(base, changes) {
    try {
      const updated = await api(collectionPath(base.id), { method: 'PATCH', body: { expectedVersion: base.version, ...changes } });
      keep(updated);
      return updated;
    } catch (failure) {
      if (failure.data?.collection) keep(failure.data.collection);
      throw failure;
    }
  }

  async function saveCollection(details) {
    const saved = dialog.base
      ? await patch(dialog.base, details)
      : await api('collections', { method: 'POST', body: details });
    keep(saved);
    setTrash(false);
    selectCollection(saved.id);
    close();
    notify(dialog.base ? 'Collection updated.' : 'Collection created.');
  }

  async function moveToTrash() {
    try {
      const saved = await patch(collection, { archivedAt: !collection.archivedAt });
      setTrash(Boolean(saved.archivedAt));
      selectCollection(saved.id);
      notify(saved.archivedAt ? 'Collection moved to Trash.' : 'Collection restored.');
    } catch (failure) {
      notify(failure.message, true);
    }
  }

  function editRow(row) {
    if (collection.archivedAt) {
      const note = linkedNote(row, notes);
      if (note) openNote(note.id);
      else notify('Restore this collection to edit entries.');
      return;
    }
    setDialog({ kind: 'entry', base: collection, row });
  }

  function addEntry(values) { setDialog({ kind: 'entry', base: collection, values }); }

  function editField(field, base = collection) { setDialog({ kind: 'field', base, field }); }

  async function saveEntry(row) {
    const base = dialog.base;
    const found = base.rows.some(item => item.id === row.id);
    await patch(base, { rows: found ? base.rows.map(item => item.id === row.id ? row : item) : [...base.rows, row] });
    close();
    notify('Entry saved.');
  }

  async function removeEntry(id) {
    await patch(dialog.base, { rows: dialog.base.rows.filter(row => row.id !== id) });
    close();
    notify('Entry removed.');
  }

  function moveEntry(id, choice) {
    if (collection.archivedAt || view.type !== 'board') return;
    const field = collection.fields.find(item => item.id === view.groupFieldId && item.type === 'select');
    const row = collection.rows.find(item => item.id === id);
    if (!field || !row || (choice && !field.options.includes(choice)) || (row.values[field.id] || '') === choice) return;
    const values = { ...row.values, [field.id]: choice || undefined };
    const rows = collection.rows.map(item => item.id === id ? { ...item, values } : item);
    void patch(collection, { rows }).then(() => notify('Entry moved.')).catch(failure => notify(failure.message, true));
  }

  async function saveFields(changes) {
    await patch(dialog.base, changes);
    close();
    notify('Fields updated.');
  }

  async function saveViews(views, nextId) {
    const saved = await patch(dialog.base, { views });
    setViewId(nextId || saved.views[0]?.id);
    close();
    notify('View saved.');
  }

  const dialogTitle = dialog ? {
    collection: dialog.base ? 'Collection settings' : 'New collection',
    entry: dialog.row ? 'Edit entry' : 'New entry', fields: 'Fields',
    field: dialog.field ? 'Edit field' : 'Add field', view: dialog.view ? 'Edit view' : 'Add view',
  }[dialog.kind] : '';

  return <section className="canvas collection-studio">
    <header className="collection-studio-heading">
      <div><div className="note-emblem"><Table2 size={25} strokeWidth={1.5} /></div><h1>Collections</h1></div>
      <button className="button primary" type="button" onClick={() => setDialog({ kind: 'collection' })}><Plus size={17} />New collection</button>
    </header>
    <div className="collection-picker">
      <label className="collection-picker-select"><span className="collection-visually-hidden">Open collection</span>
        <select value={collection?.id || ''} onChange={event => selectCollection(event.target.value)} disabled={!available.length}>
          {!available.length && <option value="">{trash ? 'No collections in Trash' : 'Choose a collection'}</option>}
          {available.map(item => <option value={item.id} key={item.id}>{item.title}</option>)}
        </select>
      </label>
      <button className={'button secondary' + (trash ? ' collection-pressed' : '')} aria-pressed={trash} type="button" onClick={() => {
        setTrash(!trash);
        selectCollection('');
      }}><Archive size={15} />Trash</button>
    </div>
    {error && <div className="form-error" role="alert">{error}</div>}
    {!error && store === null && <p className="collection-muted" role="status">Loading collections…</p>}
    {store && !collection && <EmptyView icon={Table2} title={trash ? 'No collections in Trash' : 'Track things with a collection'}
      detail={trash ? 'Archived collections appear here.' : 'Keep items, properties, and related notes in one place.'}>
      {!trash && <button className="button secondary" type="button" onClick={() => setDialog({ kind: 'collection', template: 'purchase' })}>
        Use the purchase template<ChevronRight size={15} /></button>}
    </EmptyView>}
    {collection && view && <div className="collection-panel">
      <div className="collection-panel-heading">
        <div><h2>{collection.title}</h2>{collection.description && <p>{collection.description}</p>}</div>
        <div className="collection-actions">
          {collection.archivedAt ? <button className="button secondary" type="button" onClick={() => { void moveToTrash(); }}>Restore collection</button>
            : <button className="button primary" type="button" onClick={() => addEntry()}><Plus size={16} />New entry</button>}
          <div className="collection-action-menu">
            <IconButton icon={Ellipsis} label="Collection actions" onClick={() => setMenu(!menu)} />
            {menu && <Menu className="collection-menu" close={() => setMenu(false)} items={collection.archivedAt
              ? [
                { label: 'Restore collection', icon: Archive, action: () => { void moveToTrash(); } },
                { label: 'Export CSV', icon: ArrowDownToLine, action: () => downloadCsv(collection, notes) },
              ]
              : [
                { label: 'Collection settings', icon: SlidersHorizontal, action: () => setDialog({ kind: 'collection', base: collection }) },
                { label: 'Manage fields', icon: Table2, action: () => setDialog({ kind: 'fields', base: collection }) },
                { label: 'Export CSV', icon: ArrowDownToLine, action: () => downloadCsv(collection, notes) },
                { label: 'Move collection to Trash', icon: Archive, danger: true, action: () => { void moveToTrash(); } },
              ]} />}
          </div>
        </div>
      </div>
      <div className="collection-tools">
        <div className="collection-views" role="group" aria-label="Saved views">
          {collection.views.map(item => {
            const Icon = viewIcons[item.type];
            return <button className={view.id === item.id ? 'selected' : ''} aria-pressed={view.id === item.id} type="button" key={item.id}
              onClick={() => { setViewId(item.id); setQuery(''); }}><Icon size={16} />{item.name}</button>;
          })}
          {!collection.archivedAt && <IconButton icon={Plus} label="Add view" onClick={() => setDialog({ kind: 'view', base: collection })} />}
        </div>
        <div className="collection-filters">
          <label className="collection-search"><Search size={15} /><span className="collection-visually-hidden">Search entries</span>
            <input type="search" placeholder="Find an entry" value={query} onChange={event => setQuery(event.target.value)} /></label>
          {!collection.archivedAt && <IconButton className={view.filter ? 'collection-pressed' : ''} icon={Filter} label="Edit view"
            onClick={() => setDialog({ kind: 'view', base: collection, view })} />}
        </div>
      </div>
      <Layout collection={collection} view={view} query={query} notes={notes} openNote={openNote}
        edit={editRow} editField={editField} addEntry={addEntry} moveEntry={moveEntry} />
      <footer className="collection-panel-foot">{collection.rows.length} {collection.rows.length === 1 ? 'entry' : 'entries'}
        {!collection.archivedAt && <button className="collection-inline-link" type="button"
          onClick={() => setDialog({ kind: 'fields', base: collection })}>Manage fields<ChevronRight size={13} /></button>}</footer>
    </div>}
    {dialog && <Modal title={dialogTitle} close={close}>
      {dialog.kind === 'collection' && <CollectionForm collection={dialog.base} template={dialog.template} close={close} save={saveCollection} />}
      {dialog.kind === 'entry' && <EntryForm collection={dialog.base} row={dialog.row} values={dialog.values}
        notes={notes} close={close} save={saveEntry} remove={removeEntry} />}
      {dialog.kind === 'fields' && <FieldsList fields={dialog.base.fields} edit={field => editField(field, dialog.base)} />}
      {dialog.kind === 'field' && <FieldForm collection={dialog.base} field={dialog.field} close={close} save={saveFields} />}
      {dialog.kind === 'view' && <ViewForm collection={dialog.base} view={dialog.view} close={close} save={saveViews} />}
    </Modal>}
  </section>;
}
