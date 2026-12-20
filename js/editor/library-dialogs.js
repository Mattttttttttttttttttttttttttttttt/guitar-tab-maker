import { focusAll, h } from '../ui/dom.js';
import { field, formModal, input, select } from '../ui/forms.js';
import { chordDiagram } from '../diagram.js';
import { STRINGS, clone, uid } from '../model.js';
import { chordInput } from './chord-input.js';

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

export function progressionDialog({ progression, title, chords, library, beats, onSave }) {
  const draft = progression ? clone(progression) : { id: uid('prog'), name: '', steps: [] };
  const name = input({ value: draft.name, placeholder: 'Auto', 'data-autofocus': true });
  const list = h('div', { class: 'step-list' });
  const rows = [];

  function addRow(step = { chord: null, dur: beats }) {
    const chord = chordInput({
      own: () => chords,
      library,
      value: chords.find(c => c.id === step.chord)?.name ?? '',
      'aria-label': 'Chord',
    });
    const dur = input({ type: 'number', min: 0.25, step: 0.25, value: step.dur, 'aria-label': 'Beats' });
    const row = h('div', { class: 'step-row' }, chord.el, dur,
      h('button', { class: 'btn btn-small', type: 'button', onclick: () => {
        rows.splice(rows.indexOf(entry), 1);
        row.remove();
      } }, 'Remove'));
    const entry = { chord, dur };
    rows.push(entry);
    list.append(row);
  }
  if (draft.steps.length) draft.steps.forEach(addRow);
  else addRow();

  /* Up and down move to the same field of the row above or below */
  list.addEventListener('keydown', e => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    const fieldsOf = entry => [entry.chord.field, entry.dur];
    const index = rows.findIndex(entry => fieldsOf(entry).includes(e.target));
    if (index < 0) return;
    e.preventDefault();
    const column = fieldsOf(rows[index]).indexOf(e.target);
    const down = e.key === 'ArrowDown';
    if (down && index === rows.length - 1) addRow();
    const next = rows[index + (down ? 1 : -1)];
    if (next) focusAll(fieldsOf(next)[column]);
  });

  const body = h('div', { class: 'form-body' },
    field('Name', name),
    h('div', { class: 'field' },
      h('span', { class: 'field-label' }, 'Chords and beats'),
      list,
      h('button', { class: 'btn btn-small', type: 'button', onclick: () => { addRow(); rows.at(-1).chord.field.focus(); } }, 'Add chord')));

  formModal({
    title: title ?? (progression ? 'Edit progression' : 'New progression'),
    body,
    onSubmit() {
      if (!rows.length) return 'Add at least one chord.';
      const chosen = rows.map(r => r.chord.read());
      const bad = chosen.find(c => c.error);
      if (bad) return bad.error;
      const steps = rows.map((r, i) => ({ chord: chosen[i].chord.id, dur: Number(r.dur.value) }));
      if (steps.some(s => !(s.dur > 0) || (s.dur * 4) % 1 !== 0)) return 'Beats must be a multiple of 0.25.';
      const pulled = [...new Map(chosen.filter(c => c.pull).map(c => [c.pull.id, c.pull])).values()];
      const label = chosen.map(c => c.chord.name).join(' ');
      onSave({ ...draft, name: name.value.trim() || label, steps }, pulled);
    },
  });
}
