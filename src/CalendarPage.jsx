import React, { useRef, useState } from 'react';
import { Archive, CalendarDays, ChevronLeft, ChevronRight, FileText, RotateCcw } from 'lucide-react';
import { IconButton } from './chrome.jsx';
import { calendarGrid, dateKey, getWorkspaceTasks, parseDay, shiftDay, shiftMonth } from './workflows.js';
import { trashed } from './workspace.js';
import './calendar.css';

const monthTitle = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' });
const dayTitle = new Intl.DateTimeFormat(undefined, { dateStyle: 'full' });
const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const arrowStep = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
const taskCount = (count) => count + (count === 1 ? ' task due' : ' tasks due');

function dateLabel(value) {
  return dayTitle.format(parseDay(value));
}

export default function CalendarPage({ day, onChangeDay, days, notes, folders, activeNotes, openDaily, openNote, reload, error, loading }) {
  const [opening, setOpening] = useState(false);
  const [openError, setOpenError] = useState('');
  const dayButtons = useRef(new Map());
  const grid = calendarGrid(day);
  const today = dateKey();
  const dailyNotes = new Map(days.map((record) => [record.date, notes.find((note) => note.id === record.noteId)]));
  const dueTasks = getWorkspaceTasks(activeNotes).filter((task) => task.dueDate);
  const openTaskCount = new Map();
  for (const task of dueTasks) {
    if (!task.checked) openTaskCount.set(task.dueDate, (openTaskCount.get(task.dueDate) || 0) + 1);
  }
  const selectedDaily = dailyNotes.get(day);
  const selectedArchived = selectedDaily && trashed(selectedDaily, folders);
  const selectedTasks = dueTasks.filter((task) => task.dueDate === day).sort((first, second) => Number(first.checked) - Number(second.checked));
  const prior = shiftMonth(day, -1);
  const next = shiftMonth(day, 1);

  function chooseDate(value) {
    if (!parseDay(value)) return;
    setOpenError('');
    onChangeDay(value);
  }

  function calendarKeys(event) {
    const current = event.target.dataset.calendarDay;
    if (!current) return;
    const distance = arrowStep[event.key];
    let focused;
    if (distance) focused = shiftDay(current, distance);
    if (event.key === 'Home') focused = shiftDay(current, -parseDay(current).getDay());
    if (event.key === 'End') focused = shiftDay(current, 6 - parseDay(current).getDay());
    if (event.key === 'PageUp') focused = shiftMonth(current, -1);
    if (event.key === 'PageDown') focused = shiftMonth(current, 1);
    if (!focused) return;
    event.preventDefault();
    chooseDate(focused);
    window.requestAnimationFrame(() => dayButtons.current.get(focused)?.focus());
  }

  async function showDaily() {
    setOpenError('');
    setOpening(true);
    try {
      await openDaily(day);
    } catch (problem) {
      setOpenError(problem.message);
    } finally {
      setOpening(false);
    }
  }

  return <section className="canvas calendar-canvas">
    <header className="collection-heading">
      <div className="note-emblem"><CalendarDays size={26} strokeWidth={1.45} /></div>
      <h1>Calendar</h1>
    </header>
    {error && <div className="archive-banner" role="alert">
      <span>{error}</span><button className="button secondary" onClick={reload} type="button"><RotateCcw size={15} />Retry</button>
    </div>}
    <div className="calendar-panel">
      <div className="calendar-toolbar">
        <h2>{monthTitle.format(parseDay(day))}</h2>
        <div className="calendar-controls">
          <button className="button secondary" type="button" onClick={() => chooseDate(today)} disabled={day === today}>Today</button>
          <label className="calendar-jump"><span>Jump to date</span>
            <input type="date" value={day} min="0001-01-01" max="9999-12-31" onChange={(event) => chooseDate(event.target.value)} />
          </label>
          <div className="calendar-page-controls">
            <IconButton label="Previous month" icon={ChevronLeft} disabled={!prior} onClick={() => chooseDate(prior)} />
            <IconButton label="Next month" icon={ChevronRight} disabled={!next} onClick={() => chooseDate(next)} />
          </div>
        </div>
      </div>
      <div className="calendar-grid" role="group" aria-label="Calendar days" onKeyDown={calendarKeys}>
        {weekdays.map((label) => <div className="calendar-weekday" key={label} aria-hidden="true">{label}</div>)}
        {grid.map((date, index) => {
          if (!date) return <div aria-hidden="true" className="calendar-day calendar-day-empty" key={'empty-' + index} />;
          const daily = dailyNotes.get(date);
          const count = openTaskCount.get(date);
          const archived = daily && trashed(daily, folders);
          const otherMonth = date.slice(0, 7) !== day.slice(0, 7);
          const labels = [dateLabel(date), daily && (archived ? 'daily note in trash' : 'daily note'), count && taskCount(count)].filter(Boolean);
          return <button type="button" key={date} className={'calendar-day' + (otherMonth ? ' other-month' : '')}
            ref={(button) => { if (button) dayButtons.current.set(date, button); else dayButtons.current.delete(date); }}
            aria-label={labels.join(', ')} aria-current={date === today ? 'date' : undefined}
            aria-pressed={date === day} tabIndex={date === day ? 0 : -1} data-calendar-day={date} onClick={() => chooseDate(date)}>
            <span className="calendar-number">{Number(date.slice(-2))}</span>
            <span className="calendar-markers" aria-hidden="true">
              {daily && (archived ? <Archive size={14} strokeWidth={1.55} /> : <FileText size={14} strokeWidth={1.55} />)}
              {Boolean(count) && <span className="calendar-task-count">{count}</span>}
            </span>
          </button>;
        })}
      </div>
    </div>
    <section className="calendar-selection" aria-label="Selected date">
      <header>
        <h2>{dateLabel(day)}</h2>
        <button type="button" className="button primary" disabled={opening || loading} onClick={showDaily}>
          <FileText size={15} />{opening ? 'Opening…' : selectedDaily ? 'Open daily note' : 'Create daily note'}
        </button>
      </header>
      {selectedArchived && <p className="calendar-caption">The daily note for this date is in the trash.</p>}
      {openError && <p className="form-error" role="alert">{openError}</p>}
      {!!selectedTasks.length && <div className="calendar-due-list">
        <h3>Due tasks</h3>
        {selectedTasks.map((task) => <button type="button" key={task.noteId + ':' + task.path.join('.')} onClick={() => openNote(task.noteId)}>
          <span className={task.checked ? 'task-done' : ''}>{task.text || 'Untitled task'}</span>
          <small>{task.noteTitle || 'Untitled'}</small>
        </button>)}
      </div>}
    </section>
  </section>;
}
