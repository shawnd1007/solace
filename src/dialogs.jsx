import React, { useEffect, useMemo, useState } from 'react';
import { ArrowDownToLine, ArrowRight, ClipboardPaste, FileText, History, Import, RotateCcw } from 'lucide-react';
import { EmptyView, FolderPicker, Modal, SearchDialog } from './chrome.jsx';
import Editor from './Editor.jsx';
import { markdownToNote, readImport } from './portability.js';
import { templates } from './workflows.js';
import { api, trashed } from './workspace.js';

function TextField({ label, ...props }) {
  return <label className="field"><span>{label}</span><input {...props} /></label>;
}

function FormFooter({ close, action, busy, icon: Icon = ArrowRight, disabled = false }) {
  return <div className="form-footer">
    <button type="button" className="button secondary" onClick={close}>Cancel</button>
    <button type="submit" className="button primary" disabled={disabled || busy}>
      {busy ? 'Working…' : action}<Icon size={16} strokeWidth={1.7} />
    </button>
  </div>;
}

function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function run(action) {
    setError('');
    setBusy(true);
    try {
      await action();
    } catch (problem) {
      setError(problem.message);
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, run };
}

function FormError({ error }) {
  return error && <div className="form-error" role="alert">{error}</div>;
}

function EntityForm({ dialog, folders, close, folderId, doAction }) {
  const { type, item, parentId, excluded } = dialog;
  const isFolder = type.endsWith('Folder');
  const moving = type.startsWith('move');
  const newItem = type.startsWith('new');
  const [name, setName] = useState(item?.name || '');
  const [destination, setDestination] = useState(moving ? folderId ?? null : parentId ?? null);
  const state = useAction();
  return <form className="dialog-form" onSubmit={(event) => {
    event.preventDefault();
    void state.run(async () => {
      await doAction({ name: name.trim(), destination });
      close();
    });
  }}>
    {!moving && <TextField label={isFolder ? 'Folder name' : 'Note title'} placeholder={isFolder ? 'e.g. Projects' : 'Untitled'}
      value={name} onChange={(event) => setName(event.target.value)} maxLength={isFolder ? 120 : 240} required={isFolder} />}
    {(moving || newItem) && <label className="field"><span>{moving ? 'Move to' : 'Location'}</span>
      <FolderPicker folders={folders} value={destination} onChange={setDestination} excluded={excluded} />
    </label>}
    <FormError error={state.error} />
    <FormFooter close={close} action={newItem ? 'Create ' + (isFolder ? 'folder' : 'note') : moving ? 'Move' : 'Rename'}
      disabled={isFolder && !moving && !name.trim()} busy={state.busy} />
  </form>;
}

function CaptureForm({ folders, currentNote, currentFolder, capture, close }) {
  const inbox = folders.find((folder) => folder.name.toLowerCase() === 'inbox' && !trashed(folder, folders));
  const folder = folders.find((item) => item.id === currentFolder);
  const [destination, setDestination] = useState(folder && !trashed(folder, folders) ? folder.id : inbox?.id ?? null);
  const [markdown, setMarkdown] = useState('');
  const [title, setTitle] = useState('');
  const [append, setAppend] = useState(false);
  const state = useAction();
  const parsed = useMemo(() => {
    if (!markdown.trim()) return null;
    try {
      return markdownToNote(markdown, append ? undefined : title.trim() || undefined);
    } catch (error) {
      return { error: error.message };
    }
  }, [append, markdown, title]);

  return <form className="dialog-form capture-form" onSubmit={(event) => {
    event.preventDefault();
    if (!parsed || parsed.error) return;
    void state.run(async () => {
      await capture(parsed, destination, append ? currentNote?.id : undefined);
      close();
    });
  }}>
    <p className="dialog-detail">Paste a ChatGPT reply to save its headings, checklists, links, and formatting.</p>
    {currentNote && <div className="capture-mode" role="group" aria-label="Capture mode">
      <button type="button" className={append ? '' : 'selected'} onClick={() => setAppend(false)}><FileText size={16} />New note</button>
      <button type="button" className={append ? 'selected' : ''} onClick={() => setAppend(true)}><ClipboardPaste size={16} />Append to this note</button>
    </div>}
    <label className="field">
      <span>ChatGPT reply</span>
      <textarea value={markdown} onChange={(event) => setMarkdown(event.target.value)}
        placeholder={'# Note title\n\nPaste your reply here…'} rows={8} required />
    </label>
    {!append ? <div className="form-grid">
      <TextField label="Note title" value={title} onChange={(event) => setTitle(event.target.value)}
        placeholder={parsed?.title || 'Use the first heading'} maxLength={240} />
      <label className="field"><span>Save to</span><FolderPicker folders={folders} value={destination} onChange={setDestination} /></label>
    </div> : <p className="dialog-detail">Adds the reply to the end of <strong>{currentNote.title || 'Untitled'}</strong>.</p>}
    {!!parsed?.warnings?.length && <p className="dialog-detail">{parsed.warnings[0]}</p>}
    <FormError error={state.error || parsed?.error} />
    <FormFooter close={close} busy={state.busy} disabled={!parsed || Boolean(parsed.error)}
      action={append ? 'Append reply' : 'Save note'} />
  </form>;
}

function ImportForm({ importWorkspace, close }) {
  const [report, setReport] = useState(null);
  const [fileName, setFileName] = useState('');
  const [parsed, setParsed] = useState(null);
  const state = useAction();
  function selectImport(input, name) {
    setFileName(name);
    setParsed(null);
    setReport(null);
    void state.run(async () => {
      const result = await readImport(input);
      setReport(result.report);
      setParsed(result.workspace);
    });
  }
  return <form className="dialog-form" onSubmit={(event) => {
    event.preventDefault();
    if (!parsed) return;
    void state.run(async () => {
      await importWorkspace(parsed);
      close();
    });
  }}>
    <p className="dialog-detail">Choose a Craft Markdown or TextBundle export, a Markdown file, or a Solace JSON backup. Imported notes are added to this workspace.</p>
    <label className="file-drop">
      <Import size={23} strokeWidth={1.5} />
      <span>{fileName || 'Choose a .md, .zip, .textpack, or .json file'}</span>
      <input type="file" aria-label="Choose notes or backup file" accept=".md,.markdown,.zip,.textpack,.json,.txt" disabled={state.busy} onChange={(event) => {
        const file = event.target.files[0];
        if (file) selectImport(file, file.name);
      }} />
    </label>
    <label className="file-drop file-folder">
      <span>Choose an exported folder</span>
      <input type="file" aria-label="Choose an exported folder" webkitdirectory="" disabled={state.busy} onChange={(event) => {
        const files = Array.from(event.target.files);
        if (files.length) selectImport(files, files[0].webkitRelativePath?.split('/')[0] || 'Selected folder');
      }} />
    </label>
    {report && <div className="import-report">
      <strong>{report.notes} {report.notes === 1 ? 'note' : 'notes'} and {report.folders} {report.folders === 1 ? 'folder' : 'folders'} ready to import</strong>
      {Boolean(report.attachments) && <p>{report.attachments} {report.attachments === 1 ? 'attachment' : 'attachments'}</p>}
      {Boolean(report.skippedFiles?.length || Number(report.skippedFiles)) && <p>{report.skippedFiles.length ?? report.skippedFiles} file(s) skipped.</p>}
      {!!report.warnings?.length && <ul>{report.warnings.slice(0, 8).map((warning, index) => <li key={index}>{warning}</li>)}</ul>}
    </div>}
    <FormError error={state.error} />
    <FormFooter close={close} action="Import" disabled={!parsed} busy={state.busy} />
  </form>;
}

function BackupForm({ download, close }) {
  const state = useAction();
  return <form className="dialog-form" onSubmit={(event) => {
    event.preventDefault();
    void state.run(async () => {
      await download();
      close();
    });
  }}>
    <p className="dialog-detail">Save your folders and notes as a JSON file you can import into Solace later.</p>
    <FormError error={state.error} />
    <FormFooter close={close} action="Download backup" icon={ArrowDownToLine} busy={state.busy} />
  </form>;
}

function TemplatesForm({ openTemplate, close, folders, parentId }) {
  const [destination, setDestination] = useState(parentId ?? null);
  const [chosen, setChosen] = useState(templates[0]?.name);
  const state = useAction();
  return <form className="dialog-form" onSubmit={(event) => {
    event.preventDefault();
    void state.run(async () => {
      await openTemplate(templates.find((item) => item.name === chosen), destination);
      close();
    });
  }}>
    <div className="template-options" role="group" aria-label="Choose a template">
      {templates.map((template) => <button type="button" key={template.name} aria-pressed={template.name === chosen}
        className={template.name === chosen ? 'chosen' : ''} onClick={() => setChosen(template.name)}>
        <span className="item-symbol">{template.icon}</span>
        <span><strong>{template.name}</strong><small>{template.description}</small></span>
      </button>)}
    </div>
    <label className="field"><span>Location</span><FolderPicker folders={folders} value={destination} onChange={setDestination} /></label>
    <FormError error={state.error} />
    <FormFooter close={close} action="Create from template" disabled={!chosen} busy={state.busy} />
  </form>;
}

const versionDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function VersionHistoryDialog({ item, note, restore, close, canRestore }) {
  const [versions, setVersions] = useState(null);
  const [selected, setSelected] = useState(null);
  const [snapshot, setSnapshot] = useState(null);
  const [listError, setListError] = useState('');
  const [previewError, setPreviewError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [previewAttempt, setPreviewAttempt] = useState(0);
  const state = useAction();
  const path = 'notes/' + encodeURIComponent(item.id) + '/history';
  const changed = note?.version !== item.version;

  useEffect(() => {
    const controller = new AbortController();
    setListError('');
    setVersions(null);
    setSelected(null);
    api(path, { signal: controller.signal }).then(({ versions }) => {
      if (controller.signal.aborted) return;
      setVersions(versions);
      setSelected(versions[0]?.version ?? null);
    }).catch((error) => {
      if (!controller.signal.aborted) setListError(error.message);
    });
    return () => controller.abort();
  }, [path, attempt]);

  useEffect(() => {
    if (selected === null) return undefined;
    const controller = new AbortController();
    setSnapshot(null);
    setPreviewError('');
    api(path + '/' + selected, { signal: controller.signal }).then((version) => {
      if (!controller.signal.aborted) setSnapshot(version);
    }).catch((error) => {
      if (!controller.signal.aborted) setPreviewError(error.message);
    });
    return () => controller.abort();
  }, [path, selected, previewAttempt]);

  function restoreSelected(event) {
    event.preventDefault();
    if (!canRestore || changed || !snapshot || snapshot.version !== selected) return;
    void state.run(async () => {
      await restore(item.id, selected, item.version);
      close();
    });
  }

  function moveSelection(event) {
    const current = versions.findIndex((version) => version.version === selected);
    let next;
    if (event.key === 'Home') next = 0;
    if (event.key === 'End') next = versions.length - 1;
    if (event.key === 'ArrowDown' || event.key === 'ArrowRight') next = Math.min(current + 1, versions.length - 1);
    if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') next = Math.max(current - 1, 0);
    if (next === undefined) return;
    event.preventDefault();
    setSelected(versions[next].version);
    event.currentTarget.children[next].focus();
  }

  const activeSnapshot = snapshot?.version === selected ? snapshot : null;
  return <form className="dialog-form history-form" onSubmit={restoreSelected}>
    <p className="dialog-detail">Previous versions of <strong>{item.title || 'Untitled'}</strong></p>
    {listError ? <div className="history-status">
      <FormError error={listError} />
      <button type="button" className="button secondary" onClick={() => setAttempt((prior) => prior + 1)}>Retry</button>
    </div> : versions === null ? <p className="history-status" role="status">Loading versions…</p> : versions.length === 0
      ? <EmptyView icon={History} title="No earlier versions" detail="Changes to the title or content will appear here after they’re saved." />
      : <div className="history-layout">
        <div className="history-versions" role="group" aria-label="Available versions" onKeyDown={moveSelection}>
          {versions.map((version) => <button type="button" key={version.version} className={version.version === selected ? 'history-active' : ''}
            aria-pressed={version.version === selected} tabIndex={version.version === selected ? 0 : -1}
            disabled={state.busy} onClick={() => setSelected(version.version)}>
            <span>Version {version.version}</span><time dateTime={version.createdAt}>{versionDate.format(new Date(version.createdAt))}</time>
          </button>)}
        </div>
        <section className="history-preview" aria-label="Version preview" aria-busy={!activeSnapshot && !previewError}>
          {previewError ? <div className="history-status">
            <FormError error={previewError} />
            <button type="button" className="button secondary" onClick={() => setPreviewAttempt((prior) => prior + 1)}>Retry preview</button>
          </div> : activeSnapshot ? <>
            <h3>{activeSnapshot.icon && <span aria-hidden="true">{activeSnapshot.icon} </span>}{activeSnapshot.title || 'Untitled'}</h3>
            <Editor key={selected} content={activeSnapshot.content} readOnly />
          </> : <p className="history-status" role="status">Loading preview…</p>}
        </section>
      </div>}
    <FormError error={state.error || (changed ? 'The current note changed. Reopen version history before restoring.' : '')} />
    <div className="form-footer">
      <button type="button" className="button secondary" onClick={close}>{canRestore && versions?.length ? 'Cancel' : 'Close'}</button>
      {canRestore && !!versions?.length && <button type="submit" className="button primary" disabled={changed || !activeSnapshot || state.busy}>
        {state.busy ? 'Restoring…' : 'Restore version'}<RotateCcw size={16} strokeWidth={1.7} />
      </button>}
    </div>
  </form>;
}

export function WorkspaceDialog({ dialog, workspace, navigate, currentNote, currentFolder, close, entityAction, capture, importWorkspace, download, openTemplate, restoreVersion }) {
  const { folders, notes } = workspace;
  const historyNote = dialog.type === 'history' ? notes.find((note) => note.id === dialog.item.id) : null;
  const titles = {
    search: 'Search', capture: 'Paste from ChatGPT', import: 'Import notes', backup: 'Download workspace backup', templates: 'Use a template',
    newNote: 'New note', newFolder: 'New folder', renameFolder: 'Rename folder', moveFolder: 'Move folder', moveNote: 'Move note',
    history: 'Version history',
  };
  const className = ({ capture: 'capture-modal', history: 'history-modal' })[dialog.type] || '';
  return <Modal title={titles[dialog.type]} close={close} className={className}>
    {dialog.type === 'search' && <SearchDialog folders={folders} notes={notes} navigate={navigate} close={close} />}
    {dialog.type === 'capture' && <CaptureForm folders={folders} currentNote={currentNote} currentFolder={currentFolder} capture={capture} close={close} />}
    {dialog.type === 'import' && <ImportForm importWorkspace={importWorkspace} close={close} />}
    {dialog.type === 'backup' && <BackupForm download={download} close={close} />}
    {dialog.type === 'templates' && <TemplatesForm close={close} openTemplate={openTemplate} folders={folders} parentId={dialog.parentId} />}
    {dialog.type === 'history' && <VersionHistoryDialog item={dialog.item} note={historyNote}
      canRestore={Boolean(historyNote && !trashed(historyNote, folders))} restore={restoreVersion} close={close} />}
    {['newNote', 'newFolder', 'renameFolder', 'moveFolder', 'moveNote'].includes(dialog.type) && <EntityForm
      dialog={dialog} folders={folders} close={close} folderId={dialog.item?.folderId ?? dialog.item?.parentId}
      doAction={(values) => entityAction(dialog, values)} />}
  </Modal>;
}
