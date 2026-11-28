import { h } from '../ui/dom.js';
import { field, formModal, input, select } from '../ui/forms.js';
import { chordDiagram } from '../diagram.js';
import { STRINGS, clone, uid } from '../model.js';

const MAX_FRET = 24;

/* ── Chord ── */

const parseFret = text => {
  const value = text.trim().toLowerCase();
  if (value === '' || value === 'x') return { fret: null };
  if (/^\d{1,2}$/.test(value) && Number(value) <= MAX_FRET) return { fret: Number(value) };
  return { error: true };
};

export function chordDialog({ chord, onSave }) {
  const draft = chord ? clone(chord) : { id: uid('chord'), name: '', frets: Array(6).fill(null), root: 6 };
  let rootTouched = !!chord;

  const name = input({ value: draft.name, placeholder: 'C', 'data-autofocus': true });
  const fretInputs = [...STRINGS].reverse().map(string => input({
    class: 'input fret-input',
    value: draft.frets[string - 1] ?? '',
    placeholder: 'x',
    maxlength: 2,
    'aria-label': `String ${string} fret`,
  }));
  const root = select([...STRINGS].reverse().map(s => ({ value: s, label: `String ${s}` })), draft.root);
  const preview = h('div', { class: 'chord-preview' });

  const read = () => fretInputs.map(el => parseFret(el.value));
  const frets = () => [...read().map(r => r.fret)].reverse();

  function refresh() {
    const current = frets();
    if (!rootTouched) {
      const lowest = STRINGS.slice().reverse().find(s => current[s - 1] != null);
      if (lowest) root.value = String(lowest);
    }
    preview.replaceChildren(chordDiagram({ frets: current }));
  }
  fretInputs.forEach(el => el.addEventListener('input', refresh));
  root.addEventListener('change', () => { rootTouched = true; });
  refresh();

  const body = h('div', { class: 'form-body' },
    field('Name', name),
    h('div', { class: 'field' },
      h('span', { class: 'field-label' }, 'Frets, low string to high string'),
      h('div', { class: 'fret-row' }, fretInputs)),
    field('Root string', root),
    preview);

  formModal({
    title: chord ? 'Edit chord' : 'New chord',
    body,
    onSubmit() {
      if (!name.value.trim()) return 'Give the chord a name.';
      if (read().some(r => r.error)) return `Frets are numbers from 0 to ${MAX_FRET}, or x.`;
      const current = frets();
      const rootString = Number(root.value);
      if (current[rootString - 1] == null) return 'The root must be a played string.';
      onSave({ ...draft, name: name.value.trim(), frets: current, root: rootString });
    },
  });
}

/* ── Progression ── */

export function progressionDialog({ progression, chords, onSave }) {
  const draft = progression ? clone(progression) : { id: uid('prog'), name: '', steps: [] };
  const options = chords.map(c => ({ value: c.id, label: c.name }));
  const name = input({ value: draft.name, placeholder: 'Auto', 'data-autofocus': true });
  const list = h('div', { class: 'step-list' });
  const rows = [];

  function addRow(step = { chord: chords[0]?.id, dur: 4 }) {
    const chord = select(options, step.chord, { 'aria-label': 'Chord' });
    const dur = input({ type: 'number', min: 0.25, step: 0.25, value: step.dur, 'aria-label': 'Beats' });
    const row = h('div', { class: 'step-row' }, chord, dur,
      h('button', { class: 'btn btn-small', type: 'button', onclick: () => {
        rows.splice(rows.indexOf(entry), 1);
        row.remove();
      } }, 'Remove'));
    const entry = { chord, dur };
    rows.push(entry);
    list.append(row);
  }
  draft.steps.forEach(addRow);

  const body = h('div', { class: 'form-body' },
    field('Name', name),
    h('div', { class: 'field' },
      h('span', { class: 'field-label' }, 'Chords and beats'),
      list,
      h('button', { class: 'btn btn-small', type: 'button', onclick: () => addRow() }, 'Add chord')));

  formModal({
    title: progression ? 'Edit progression' : 'New progression',
    body,
    onSubmit() {
      if (!rows.length) return 'Add at least one chord.';
      const steps = rows.map(r => ({ chord: r.chord.value, dur: Number(r.dur.value) }));
      if (steps.some(s => !(s.dur > 0) || (s.dur * 4) % 1 !== 0)) return 'Beats must be a multiple of 0.25.';
      const label = steps.map(s => chords.find(c => c.id === s.chord)?.name).join(' ');
      onSave({ ...draft, name: name.value.trim() || label, steps });
    },
  });
}

/* ── Basic ── */

const atomText = atom => (typeof atom === 'string' && atom.startsWith('$') ? atom.slice(1) : String(atom));

function parseAtoms(text, params) {
  const atoms = [];
  for (const token of text.split(/[\s,]+/).filter(Boolean)) {
    const name = token.replace(/^\$/, '');
    if (token.toLowerCase() === 'r') atoms.push('R');
    else if (/^[1-6]$/.test(token)) atoms.push(Number(token));
    else if (params.includes(name)) atoms.push(`$${name}`);
    else return null;
  }
  return atoms;
}

export function basicDialog({ basic, onSave }) {
  const draft = basic
    ? clone(basic)
    : { id: uid('basic'), name: '', params: [], length: 4, lanes: [{ of: ['R'] }], events: [] };

  const name = input({ value: draft.name, placeholder: 'Bp', 'data-autofocus': true });
  const params = input({ value: draft.params.join(', '), placeholder: 'x, y' });
  const length = input({ type: 'number', min: 0.25, step: 0.25, value: draft.length });
  const lanesHost = h('div', { class: 'step-list' });
  const eventsHost = h('div', { class: 'step-list' });
  let laneRows = [];
  let eventRows = [];

  const paramNames = () => params.value.split(/[\s,]+/).filter(Boolean);

  function addLane(lane = { of: ['R'] }) {
    const mode = select([{ value: 'of', label: 'Only' }, { value: 'except', label: 'All except' }], lane.except ? 'except' : 'of', { 'aria-label': 'Lane type' });
    const atoms = input({ value: (lane.except ?? lane.of).map(atomText).join(', '), placeholder: 'R, 2, x', 'aria-label': 'Lane strings' });
    const row = h('div', { class: 'step-row lane-row' },
      h('span', { class: 'lane-index' }, `Lane ${laneRows.length + 1}`), mode, atoms,
      h('button', { class: 'btn btn-small', type: 'button', onclick: () => {
        laneRows.splice(laneRows.indexOf(entry), 1);
        row.remove();
        renumber();
        refreshEventLanes();
      } }, 'Remove'));
    const entry = { mode, atoms, row };
    laneRows.push(entry);
    lanesHost.append(row);
    refreshEventLanes();
  }

  function renumber() {
    laneRows.forEach((r, i) => { r.row.querySelector('.lane-index').textContent = `Lane ${i + 1}`; });
  }

  const laneOptions = () => laneRows.map((_, i) => ({ value: i, label: `Lane ${i + 1}` }));

  function refreshEventLanes() {
    for (const ev of eventRows) {
      for (const key of ['lane', 'from', 'to']) {
        if (!ev[key]) continue;
        const keep = ev[key].value;
        ev[key].replaceChildren(...laneOptions().map(o => h('option', { value: o.value, selected: String(o.value) === keep }, o.label)));
      }
    }
  }

  function addEvent(event = { kind: 'pluck', at: 0, dur: 0.5, lane: 0 }) {
    const kind = select([{ value: 'pluck', label: 'Pluck' }, { value: 'strum', label: 'Strum' }], event.kind, { 'aria-label': 'Event type' });
    const at = input({ type: 'number', min: 0, step: 0.25, value: event.at, 'aria-label': 'Start beat' });
    const dur = input({ type: 'number', min: 0.25, step: 0.25, value: event.dur, 'aria-label': 'Beats' });
    const lane = select(laneOptions(), event.lane ?? 0, { 'aria-label': 'Lane' });
    const from = select(laneOptions(), event.from ?? 0, { 'aria-label': 'Strum from lane' });
    const to = select(laneOptions(), event.to ?? 0, { 'aria-label': 'Strum to lane' });
    const lanes = h('span', { class: 'event-lanes' });
    const sync = () => lanes.replaceChildren(...(kind.value === 'pluck' ? [lane] : [from, h('span', {}, 'to'), to]));
    kind.addEventListener('change', sync);
    sync();
    const row = h('div', { class: 'step-row event-row' }, kind, h('span', {}, 'at'), at, h('span', {}, 'for'), dur, lanes,
      h('button', { class: 'btn btn-small', type: 'button', onclick: () => {
        eventRows.splice(eventRows.indexOf(entry), 1);
        row.remove();
      } }, 'Remove'));
    const entry = { kind, at, dur, lane, from, to };
    eventRows.push(entry);
    eventsHost.append(row);
  }

  draft.lanes.forEach(addLane);
  draft.events.forEach(addEvent);

  const body = h('div', { class: 'form-body' },
    h('div', { class: 'field-pair' }, field('Name', name), field('Length in beats', length)),
    field('Parameters', params, 'Names for strings chosen when the basic is used.'),
    h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Lanes'), lanesHost,
      h('button', { class: 'btn btn-small', type: 'button', onclick: () => addLane({ of: [] }) }, 'Add lane')),
    h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Events'), eventsHost,
      h('button', { class: 'btn btn-small', type: 'button', onclick: () => addEvent() }, 'Add event')));

  formModal({
    title: basic ? 'Edit basic' : 'New basic',
    body,
    onSubmit() {
      const names = paramNames();
      if (!name.value.trim()) return 'Give the basic a name.';
      if (new Set(names).size !== names.length || names.some(n => !/^\w+$/.test(n))) return 'Parameter names must be unique words.';
      const total = Number(length.value);
      if (!(total > 0) || (total * 4) % 1 !== 0) return 'Length must be a multiple of 0.25 beats.';
      if (!laneRows.length) return 'Add at least one lane.';

      const lanes = [];
      for (const [i, row] of laneRows.entries()) {
        const atoms = parseAtoms(row.atoms.value, names);
        if (!atoms?.length) return `Lane ${i + 1}: use R, string numbers 1 to 6, or parameter names.`;
        lanes.push({ [row.mode.value]: atoms });
      }

      const events = [];
      for (const ev of eventRows) {
        const at = Number(ev.at.value);
        const dur = Number(ev.dur.value);
        if (!(at >= 0 && at < total) || !(dur > 0) || (at * 4) % 1 !== 0 || (dur * 4) % 1 !== 0) {
          return 'Events start inside the basic and use multiples of 0.25 beats.';
        }
        events.push(ev.kind.value === 'pluck'
          ? { at, dur, lane: Number(ev.lane.value), kind: 'pluck' }
          : { at, dur, lane: Number(ev.from.value), kind: 'strum', from: Number(ev.from.value), to: Number(ev.to.value) });
      }
      onSave({ ...draft, name: name.value.trim(), params: names, length: total, lanes, events });
    },
  });
}
