import { h } from '../ui/dom.js';
import { field, formModal, input, notice, select } from '../ui/forms.js';
import { openModal } from '../ui/modal.js';
import { PART_KINDS, STRINGS, beatsPerBar, clone, partLabel, uid } from '../model.js';
import { chordInput } from './chord-input.js';
import { chordEventAt, putChordEvent } from './ops.js';

const ATOMS = ['R', ...STRINGS];

/* Checkbox groups choosing the strings for each parameter of a basic */
function argPickers(basic, current = []) {
  const host = h('div', { class: 'arg-pickers' });
  const groups = (basic?.params ?? []).map((param, i) => {
    const chosen = new Set(current[i] ?? []);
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

function basicPicker(basics, selected, currentArgs) {
  const options = [{ value: '', label: 'None, label only' }, ...basics.map(b => ({ value: b.id, label: b.name }))];
  const choice = select(options, selected ?? '', { 'aria-label': 'Basic' });
  const slot = h('div', {});
  let pickers = argPickers(null);
  const refresh = args => {
    pickers = argPickers(basics.find(b => b.id === choice.value), args);
    slot.replaceChildren(pickers.el);
  };
  choice.addEventListener('change', () => refresh());
  refresh(currentArgs);
  return {
    el: h('div', {}, field('Basic', choice), slot),
    read: () => (choice.value ? { id: choice.value, args: pickers.read() } : null),
  };
}

/* ── One chord event ── */

export function chordEventDialog({ tab, library, part, at, onApply }) {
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
  const basic = basicPicker(tab.basics, existing?.basic?.id, existing?.basic?.args);

  formModal({
    title: existing && existing.at === at ? 'Edit chord' : 'Chord here',
    body: h('div', { class: 'form-body' }, h('div', { class: 'field-pair' }, field('Chord', chord.el), field('Beats', dur)), basic.el),
    onSubmit() {
      const beats = Number(dur.value);
      const chosen = chord.read();
      if (chosen.error) return chosen.error;
      if (!(beats > 0) || (beats * 4) % 1 !== 0) return 'Beats must be a multiple of 0.25.';
      onApply({ at, dur: beats, chord: chosen.chord.id, basic: basic.read() }, chosen.pull);
    },
  });
}

/* ── A whole progression, one basic for every chord ── */

export function progressionApplyDialog({ tab, at, onApply }) {
  if (!tab.progressions.length) {
    notice('No progressions yet', 'Add a progression in the progressions section first.');
    return;
  }
  let chosen = null;
  let applied = false;

  const pickView = h('div', { class: 'form' },
    h('h2', { class: 'form-title' }, 'Apply progression'),
    h('div', { class: 'pick-list' }, tab.progressions.map(p => h('button', {
      class: 'btn pick-item',
      type: 'button',
      onclick: () => choose(p),
    }, p.name))));

  const modal = openModal({
    content: pickView,
    label: 'Apply progression',
    onClose: () => {
      if (chosen && !applied) finish(null);
    },
  });

  function finish(basic) {
    applied = true;
    onApply(chosen, basic);
  }

  function choose(progression) {
    chosen = progression;
    const picker = basicPicker(tab.basics, '', []);
    const form = h('form', { class: 'form', novalidate: true },
      h('h2', { class: 'form-title' }, progression.name),
      h('div', { class: 'form-body' }, picker.el),
      h('div', { class: 'form-actions' }, h('span', { class: 'spacer' }),
        h('button', { class: 'btn btn-primary', type: 'submit' }, 'Apply')));
    form.addEventListener('submit', e => {
      e.preventDefault();
      finish(picker.read());
      modal.close();
    });
    pickView.replaceWith(form);
    form.querySelector('select')?.focus({ preventScroll: true });
  }
}

export function applyProgression(tab, part, at, progression, basic) {
  let cursor = at;
  for (const step of progression.steps) {
    putChordEvent(part, { at: cursor, dur: step.dur, chord: step.chord, basic: basic ? clone(basic) : null });
    cursor += step.dur;
  }
}

/* ── Duplicate part to… ── */

export function duplicatePartDialog({ tab, part, onApply }) {
  const kind = select(PART_KINDS.map(k => ({ value: k, label: k })), part.kind, { 'data-autofocus': true, 'aria-label': 'Part type' });
  const number = input({ type: 'number', min: 1, value: part.number ? part.number + 1 : '', 'aria-label': 'Part number' });
  const index = tab.parts.indexOf(part);
  const where = select([
    { value: 0, label: 'At the start' },
    ...tab.parts.map((p, i) => ({ value: i + 1, label: `After ${partLabel(p)}` })),
  ], index + 1, { 'aria-label': 'Position' });

  formModal({
    title: 'Duplicate part to',
    submitLabel: 'Duplicate',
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
