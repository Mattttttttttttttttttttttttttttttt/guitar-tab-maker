import { h } from '../ui/dom.js';
import { field, formModal, input, notice, select } from '../ui/forms.js';
import { openModal } from '../ui/modal.js';
import { PART_KINDS, STRINGS, beatsPerBar, clone, partLabel, resolvePart, uid } from '../model.js';
import { basicInput } from './basic-input.js';
import { chordInput } from './chord-input.js';
import { chordEventAt, clearChords, putChordEvent, setChordBasic } from './ops.js';

const ATOMS = ['R', ...STRINGS];

/* Checkbox groups choosing the strings for each parameter of a basic */
function argPickers(basic, current = []) {
  const host = h('div', { class: 'arg-pickers' });
  const groups = (basic?.params ?? []).map((param, i) => {
    const chosen = new Set(current?.[i] ?? []);
    const boxes = ATOMS.map(atom => {
      const box = h('input', { type: 'checkbox', checked: chosen.has(atom), 'aria-label': `${param}: ${atom === 'R' ? 'root' : `string ${atom}`}` });
      return { atom, box, label: h('label', { class: 'chip' }, box, h('span', {}, atom)) };
    });
    host.append(h('div', { class: 'field' },
      h('span', { class: 'field-label' }, basic.optional?.includes(param) ? `${param} (optional)` : param),
      h('div', { class: 'chips' }, boxes.map(b => b.label))));
    return boxes;
  });
  return { el: host, read: () => groups.map(boxes => boxes.filter(b => b.box.checked).map(b => b.atom)) };
}

/* Search for a basic by name; the string pickers follow the basic that matches */
function basicPicker({ own, library }, selectedId, currentArgs) {
  const selected = own().find(b => b.id === selectedId) ?? null;
  const slot = h('div', {});
  let pickers = argPickers(null);
  let shown = null;
  const show = (basic, args) => {
    if ((basic?.id ?? null) === shown && !args) return;
    shown = basic?.id ?? null;
    pickers = argPickers(basic, args);
    slot.replaceChildren(pickers.el);
  };
  const name = basicInput({
    own, library, value: selected?.name ?? '', 'aria-label': 'Basic',
    placeholder: 'Search basics, or leave empty for label only', onResolve: (basic, args) => show(basic, args),
  });
  show(selected, currentArgs);
  return {
    el: h('div', {}, field('Basic', name.el), slot),
    field: name.field,
    /* { basic: { id, args } | null, pull } or { error } */
    read() {
      const chosen = name.read();
      if (chosen.error || !chosen.basic) return chosen;
      return { basic: { id: chosen.basic.id, args: pickers.read() }, pull: chosen.pull };
    },
  };
}

/* ── One chord event ── */

export function chordEventDialog({ tab, library, libraryBasics, part, at, onApply }) {
  const existing = chordEventAt(part, at);
  const perBar = beatsPerBar(part.timeSignature || tab.timeSignature);
  const next = part.chords.filter(e => e.at > at).sort((a, b) => a.at - b.at)[0];
  const fallback = Math.min(perBar - (at % perBar), next ? next.at - at : Infinity);

  const chord = chordInput({
    own: () => tab.chords,
    library,
    value: tab.chords.find(c => c.id === existing?.chord)?.name ?? '',
    'data-autofocus': true,
    'aria-label': 'Chord',
  });
  const dur = input({ type: 'number', min: 0.25, step: 0.25, value: existing && existing.at === at ? existing.dur : fallback, 'aria-label': 'Beats' });
  const written = existing && resolvePart(tab, part).stamps.get(existing);
  const remembered = written && existing.basic?.id === written.id ? existing.basic.args : [];
  const basic = basicPicker({ own: () => tab.basics, library: libraryBasics }, written?.id, remembered);

  formModal({
    title: existing && existing.at === at ? 'Edit chord' : 'Chord here',
    body: h('div', { class: 'form-body' }, h('div', { class: 'field-pair' }, field('Chord', chord.el), field('Beats', dur)), basic.el),
    onSubmit() {
      const beats = Number(dur.value);
      const chosen = chord.read();
      if (chosen.error) return chosen.error;
      if (!(beats > 0) || (beats * 4) % 1 !== 0) return 'Beats must be a multiple of 0.25.';
      const picked = basic.read();
      if (picked.error) return picked.error;
      onApply({ at, dur: beats, chord: chosen.chord.id, basic: picked.basic }, { chord: chosen.pull, basic: picked.pull });
    },
  });
}

/* ── A whole progression, one basic for every chord ── */

export function progressionApplyDialog({ tab, libraryBasics, at, onApply }) {
  if (!tab.progressions.length) {
    notice('No progressions yet', 'Add a progression in the progressions section first.');
    return;
  }
  let chosen = null;
  let applied = false;

  const pickList = h('div', { class: 'pick-list' }, tab.progressions.map((p, i) => h('button', {
    class: 'btn pick-item',
    type: 'button',
    onclick: () => choose(p),
    ...(i === 0 && { 'data-autofocus': true }),
  }, p.name)));
  pickList.addEventListener('keydown', e => {
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const items = [...pickList.children];
    items[(items.indexOf(document.activeElement) + step + items.length) % items.length].focus();
  });

  const pickView = h('div', { class: 'form' },
    h('h2', { class: 'form-title' }, 'Apply progression'),
    pickList);

  const modal = openModal({
    content: pickView,
    label: 'Apply progression',
    onClose: () => {
      if (chosen && !applied) finish({ basic: null });
    },
  });

  function finish(picked) {
    applied = true;
    onApply(chosen, picked);
  }

  function choose(progression) {
    chosen = progression;
    const picker = basicPicker({ own: () => tab.basics, library: libraryBasics }, '', []);
    const times = input({ type: 'number', min: 1, step: 1, value: 1, 'aria-label': 'Times in a row' });
    const error = h('div', { class: 'form-error', role: 'alert', hidden: true });
    const form = h('form', { class: 'form', novalidate: true },
      h('h2', { class: 'form-title' }, progression.name),
      h('div', { class: 'form-body' }, picker.el, field('Times in a row', times)),
      error,
      h('div', { class: 'form-actions' }, h('span', { class: 'spacer' }),
        h('button', { class: 'btn btn-primary', type: 'submit' }, 'Apply')));
    form.addEventListener('submit', e => {
      e.preventDefault();
      const picked = picker.read();
      const count = Number(times.value);
      if (picked.error || !Number.isInteger(count) || count < 1) {
        error.textContent = picked.error ?? 'Times in a row must be a whole number of at least 1.';
        error.hidden = false;
        return;
      }
      finish({ ...picked, times: count });
      modal.close();
    });
    pickView.replaceWith(form);
    picker.field.focus({ preventScroll: true });
  }
}

/* Where in the basic's pattern a chord begins when the pattern runs on through the whole progression */
function phaseAt(elapsed, length) {
  const phase = elapsed % length;
  return length - phase < 1e-6 ? 0 : phase;
}

/* Returns the beat where the last repetition ends */
export function applyProgression(tab, part, at, progression, basic, times = 1) {
  const length = basic && tab.basics.find(b => b.id === basic.id)?.length;
  let cursor = at;
  clearChords(tab, part, at, at + times * progression.steps.reduce((sum, step) => sum + step.dur, 0));
  for (let round = 0; round < times; round++) {
    for (const step of progression.steps) {
      const event = { at: cursor, dur: step.dur, chord: step.chord, basic: basic ? clone(basic) : null };
      if (length > 0) event.phase = phaseAt(cursor - at, length);
      putChordEvent(tab, part, event);
      cursor += step.dur;
    }
  }
  return cursor;
}

/* ── One basic for every chord of a part ── */

export function partBasicDialog({ tab, libraryBasics, part, selected, onApply }) {
  if (!part.chords.length) {
    notice('No chords yet', 'Add chords to this part first.');
    return;
  }
  const picker = basicPicker({ own: () => tab.basics, library: libraryBasics }, '', []);
  const modal = formModal({
    title: selected ? 'Basic for selected chords' : 'Basic for all chords',
    submitLabel: 'Apply',
    body: h('div', { class: 'form-body' }, picker.el),
    onSubmit() {
      const picked = picker.read();
      if (picked.error) return picked.error;
      onApply(picked);
    },
  });
  picker.field.focus({ preventScroll: true });
  return modal;
}

export function applyPartBasic(tab, part, basic, ats = null) {
  const events = ats ? part.chords.filter(e => ats.some(at => Math.abs(at - e.at) < 1e-9)) : part.chords;
  for (const event of events) setChordBasic(tab, part, event, basic ? clone(basic) : null);
}

/* ── Duplicate part to… ── */

export function duplicatePartDialog({ tab, part, onApply }) {
  const kind = select(PART_KINDS.map(k => ({ value: k, label: k })), part.kind, { 'aria-label': 'Part type' });
  const number = input({ type: 'number', min: 1, value: part.number ? part.number + 1 : '', 'aria-label': 'Part number' });
  const where = select([
    { value: 0, label: 'At the start' },
    ...tab.parts.map((p, i) => ({ value: i + 1, label: `After ${partLabel(p)}` })),
  ], tab.parts.length, { 'aria-label': 'Position' });

  formModal({
    title: 'Duplicate part to',
    submitLabel: 'Duplicate',
    focusSubmit: true,
    body: h('div', { class: 'form-body' },
      h('div', { class: 'field-pair' }, field('Type', kind), field('Number', number)),
      field('Position', where)),
    onSubmit() {
      const copy = clone(part);
      copy.id = uid('part');
      copy.kind = kind.value;
      copy.number = number.value ? Number(number.value) : null;
      onApply(copy, Number(where.value));
    },
  });
}
