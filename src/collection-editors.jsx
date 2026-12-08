import { useState } from 'react';
import { ArrowRight, Trash2 } from 'lucide-react';
import { FIELD_TYPES, FILTER_TYPES, TITLE_FIELD, VIEW_TYPES, defaultCollection, purchaseCollection, studyCollection } from './collection-model.js';

const starters = { blank: defaultCollection, purchase: purchaseCollection, study: studyCollection };

export function localId() {
  return crypto.randomUUID?.() ?? [...crypto.getRandomValues(new Uint8Array(16))]
    .map(value => value.toString(16).padStart(2, '0')).join('');
}

function Field({ label, children }) {
  return <label className="field"><span>{label}</span>{children}</label>;
}

function Footer({ busy, close, label, remove, removeLabel }) {
  const [confirmRemove, setConfirmRemove] = useState(false);
  return <div className="form-footer collection-form-footer">
    {remove && <button type="button" className="button secondary collection-remove" disabled={busy} onClick={() => {
      if (confirmRemove) remove();
      else setConfirmRemove(true);
    }}><Trash2 size={15} />{confirmRemove ? 'Confirm removal' : removeLabel}</button>}
    <button type="button" className="button secondary" disabled={busy} onClick={close}>Cancel</button>
    <button type="submit" className="button primary" disabled={busy}>{busy ? 'Saving…' : label}<ArrowRight size={15} /></button>
  </div>;
}

function useSubmit() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function attempt(action) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (problem) {
      setError(problem.message);
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, attempt };
}

function Problem({ details }) {
  return details ? <div className="form-error" role="alert">{details}</div> : null;
}

export function CollectionForm({ collection, template: initialTemplate, close, save }) {
  const [template, setTemplate] = useState(initialTemplate || 'blank');
  const [title, setTitle] = useState(collection?.title ?? (initialTemplate ? starters[initialTemplate]().title : ''));
  const [description, setDescription] = useState(collection?.description ?? '');
  const [titleLabel, setTitleLabel] = useState(collection?.titleLabel ?? 'Name');
  const { busy, error, attempt } = useSubmit();
  return <form className="dialog-form" onSubmit={event => {
    event.preventDefault();
    void attempt(() => {
      const foundation = starters[template]();
      const details = { title, titleLabel, description: description || (!collection && template !== 'blank' ? foundation.description : '') };
      return save(collection ? details : { ...foundation, ...details });
    });
  }}>
    {!collection && <fieldset className="collection-form-set">
      <legend>Start with</legend>
      {Object.keys(starters).map(name => <label key={name}><input type="radio" name="collection-template"
        checked={template === name} onChange={() => {
          if (!title || title === starters[template]().title) setTitle(name === 'blank' ? '' : starters[name]().title);
          if (!titleLabel || titleLabel === starters[template]().titleLabel) setTitleLabel(starters[name]().titleLabel);
          setTemplate(name);
        }} />{name === 'blank' ? 'Blank collection' : starters[name]().title}</label>)}
    </fieldset>}
    <Field label="Collection name"><input value={title} maxLength={160} required onChange={event => setTitle(event.target.value)} /></Field>
    <Field label="Description"><textarea rows={2} value={description} maxLength={500}
      onChange={event => setDescription(event.target.value)} placeholder="What are you keeping track of?" /></Field>
    <Field label="Title column label"><input value={titleLabel} maxLength={60} required
      onChange={event => setTitleLabel(event.target.value)} /></Field>
    <Problem details={error} />
    <Footer busy={busy} close={close} label={collection ? 'Save collection' : 'Create collection'} />
  </form>;
}

function NotePicker({ notes, value, onChange }) {
  const options = [...notes].sort((first, second) => first.title.localeCompare(second.title));
  return <select value={value || ''} onChange={event => onChange(event.target.value || null)}>
    <option value="">None</option>
    {value && !options.some(note => note.id === value) && <option value={value}>Linked note is unavailable</option>}
    {options.map(note => <option key={note.id} value={note.id}>{note.title}</option>)}
  </select>;
}

function TypedInput({ field, value, onChange, notes }) {
  if (field.type === 'checkbox') return <input type="checkbox" checked={value === true} onChange={event => onChange(event.target.checked)} />;
  if (field.type === 'note') return <NotePicker notes={notes} value={value} onChange={onChange} />;
  if (field.type === 'select') return <select value={value ?? ''} onChange={event => onChange(event.target.value)}>
    <option value="">Unassigned</option>
    {field.options.map(option => <option key={option}>{option}</option>)}
  </select>;
  if (field.type === 'multiSelect') return <div className="collection-multiselect" role="group" aria-label={field.name}>
    {field.options.map(option => <label key={option}><input type="checkbox" checked={value?.includes(option) || false} onChange={event => {
      const values = value || [];
      onChange(event.target.checked ? [...values, option] : values.filter(selected => selected !== option));
    }} />{option}</label>)}
  </div>;
  if (field.type === 'text') return <textarea rows={2} value={value ?? ''} maxLength={4000} onChange={event => onChange(event.target.value)} />;
  const numeric = ['number', 'currency', 'percent'].includes(field.type);
  const type = numeric ? 'number' : field.type === 'phone' ? 'tel' : field.type;
  return <input type={type} step={numeric ? 'any' : undefined} value={value ?? ''}
    placeholder={field.type === 'percent' ? '0.85 for 85%' : undefined}
    onChange={event => onChange(event.target.value === '' ? '' : numeric ? event.target.valueAsNumber : event.target.value)} />;
}

export function EntryForm({ collection, row, values: initialValues, notes, close, save, remove }) {
  const [title, setTitle] = useState(row?.title ?? '');
  const [noteId, setNoteId] = useState(row?.noteId ?? null);
  const [values, setValues] = useState(row?.values ?? initialValues ?? {});
  const { busy, error, attempt } = useSubmit();
  return <form className="dialog-form" onSubmit={event => {
    event.preventDefault();
    void attempt(() => save({ id: row?.id ?? localId(), title, noteId, values }));
  }}>
    <Field label="Entry title"><input value={title} maxLength={200} required onChange={event => setTitle(event.target.value)} /></Field>
    {collection.fields.map(field => field.type === 'multiSelect'
      ? <div className="field" key={field.id}><span>{field.name}</span><TypedInput field={field} value={values[field.id]} notes={notes}
        onChange={value => setValues(prior => ({ ...prior, [field.id]: value }))} /></div>
      : <Field key={field.id} label={field.name}><TypedInput field={field} value={values[field.id]} notes={notes}
        onChange={value => setValues(prior => ({ ...prior, [field.id]: value }))} /></Field>)}
    <Field label="Linked note"><NotePicker notes={notes} value={noteId} onChange={setNoteId} /></Field>
    <Problem details={error} />
    <Footer busy={busy} close={close} label="Save entry"
      remove={row ? () => { void attempt(() => remove(row.id)); } : undefined} removeLabel="Remove entry" />
  </form>;
}

function cleanRowFields(rows, before, after) {
  if (!before) return rows;
  return rows.map(row => {
    if (!Object.hasOwn(row.values, before.id)) return row;
    const values = { ...row.values };
    const prior = values[before.id];
    if (!after || (before.type === 'select' && !after.options.includes(prior))) delete values[before.id];
    if (after && before.type === 'multiSelect') values[before.id] = prior.filter(option => after.options.includes(option));
    return { ...row, values };
  });
}

export function FieldForm({ collection, field, close, save }) {
  const [name, setName] = useState(field?.name ?? '');
  const [type, setType] = useState(field?.type ?? 'text');
  const [choices, setChoices] = useState(field?.options?.join('\n') ?? '');
  const [currency, setCurrency] = useState(field?.currency ?? 'USD');
  const { busy, error, attempt } = useSubmit();

  function submit(remove) {
    return attempt(() => {
      if (remove) return save({
        fields: collection.fields.filter(item => item.id !== field.id),
        rows: cleanRowFields(collection.rows, field),
      });
      const edited = { id: field?.id ?? localId(), name, type };
      if (['select', 'multiSelect'].includes(type)) edited.options = choices.split('\n').map(text => text.trim()).filter(Boolean);
      if (type === 'currency') edited.currency = currency.trim().toUpperCase();
      return save({
        fields: field ? collection.fields.map(item => item.id === field.id ? edited : item) : [...collection.fields, edited],
        rows: cleanRowFields(collection.rows, field, edited),
      });
    });
  }

  return <form className="dialog-form" onSubmit={event => { event.preventDefault(); void submit(false); }}>
    <Field label="Field name"><input value={name} maxLength={60} required onChange={event => setName(event.target.value)} /></Field>
    <Field label="Field type"><select value={type} disabled={Boolean(field)} onChange={event => setType(event.target.value)}>
      {FIELD_TYPES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
    </select></Field>
    {['select', 'multiSelect'].includes(type) && <Field label="Choices, one per line">
      <textarea rows={4} value={choices} onChange={event => setChoices(event.target.value)} placeholder={'To do\nIn progress\nDone'} />
    </Field>}
    {type === 'currency' && <Field label="Currency code"><input value={currency} minLength={3} maxLength={3} required
      pattern="[A-Za-z]{3}" onChange={event => setCurrency(event.target.value)} /></Field>}
    <Problem details={error} />
    <Footer busy={busy} close={close} label={field ? 'Save field' : 'Add field'}
      remove={field ? () => { void submit(true); } : undefined} removeLabel="Remove field" />
  </form>;
}

export function ViewForm({ collection, view, close, save }) {
  const [name, setName] = useState(view?.name ?? '');
  const [type, setType] = useState(view?.type ?? 'table');
  const choices = collection.fields.filter(field => field.type === 'select');
  const [group, setGroup] = useState(view?.groupFieldId ?? choices[0]?.id ?? '');
  const [sort, setSort] = useState(view?.sort?.fieldId ?? '');
  const [direction, setDirection] = useState(view?.sort?.direction ?? 'asc');
  const [filterField, setFilterField] = useState(view?.filter?.fieldId ?? '');
  const [operator, setOperator] = useState(view?.filter?.operator ?? 'contains');
  const [filterValue, setFilterValue] = useState(view?.filter?.value ?? '');
  const [visibleFields, setVisibleFields] = useState(view?.visibleFields ?? collection.fields.map(field => field.id));
  const { busy, error, attempt } = useSubmit();
  const fields = [{ id: TITLE_FIELD, name: collection.titleLabel }, ...collection.fields];
  const options = fields.map(field => <option key={field.id} value={field.id}>{field.name}</option>);

  function submit(remove) {
    return attempt(() => {
      if (remove) return save(collection.views.filter(item => item.id !== view.id));
      const edited = { id: view?.id ?? localId(), name, type };
      if (type === 'board') edited.groupFieldId = group;
      if (sort) edited.sort = { fieldId: sort, direction };
      if (filterField) edited.filter = { fieldId: filterField, operator, value: filterValue };
      if (visibleFields.length !== collection.fields.length) edited.visibleFields = visibleFields;
      return save(view ? collection.views.map(item => item.id === view.id ? edited : item) : [...collection.views, edited], edited.id);
    });
  }

  return <form className="dialog-form" onSubmit={event => { event.preventDefault(); void submit(false); }}>
    <Field label="View name"><input value={name} maxLength={60} required onChange={event => setName(event.target.value)} /></Field>
    <Field label="Layout"><select value={type} onChange={event => setType(event.target.value)}>
      {VIEW_TYPES.map(([value, title]) => <option key={value} value={value} disabled={value === 'board' && !choices.length}>{title}</option>)}
    </select></Field>
    {type === 'board' && <Field label="Group by"><select value={group} required onChange={event => setGroup(event.target.value)}>
      {choices.map(field => <option key={field.id} value={field.id}>{field.name}</option>)}
    </select></Field>}
    <div className="form-grid">
      <Field label="Sort by"><select value={sort} onChange={event => setSort(event.target.value)}><option value="">Manual order</option>{options}</select></Field>
      {sort && <Field label="Direction"><select value={direction} onChange={event => setDirection(event.target.value)}>
        <option value="asc">Ascending</option><option value="desc">Descending</option></select></Field>}
    </div>
    <Field label="Filter by"><select value={filterField} onChange={event => setFilterField(event.target.value)}>
      <option value="">All entries</option>{options}</select></Field>
    {filterField && <div className="form-grid">
      <Field label="Condition"><select value={operator} onChange={event => setOperator(event.target.value)}>
        {FILTER_TYPES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></Field>
      {!['empty', 'notEmpty'].includes(operator) && <Field label="Filter value"><input value={filterValue} maxLength={160}
        onChange={event => setFilterValue(event.target.value)} /></Field>}
    </div>}
    {collection.fields.length > 0 && <fieldset className="collection-form-set collection-field-checks">
      <legend>Visible fields</legend>
      {collection.fields.map(field => <label key={field.id}><input type="checkbox" checked={visibleFields.includes(field.id)}
        onChange={event => setVisibleFields(prior => event.target.checked ? [...prior, field.id] : prior.filter(id => id !== field.id))} />{field.name}</label>)}
    </fieldset>}
    {!choices.length && <p className="dialog-detail">Add a single-select field to use a board.</p>}
    <Problem details={error} />
    <Footer busy={busy} close={close} label={view ? 'Save view' : 'Add view'}
      remove={view && collection.views.length > 1 ? () => { void submit(true); } : undefined} removeLabel="Remove view" />
  </form>;
}
