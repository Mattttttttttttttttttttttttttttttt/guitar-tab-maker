import { focusAll, h, icon } from '../ui/dom.js';
import { field, iconButton, input } from '../ui/forms.js';
import { codeInput } from '../ui/code-input.js';
import { openModal } from '../ui/modal.js';
import { clone, uid } from '../model.js';
import { createGrid } from './grid.js';
import { basicLayer, moveLane, removeLane, setLength } from './basic-layer.js';
import {
  compileLanes, formatLane, formatVariables, isSingleStringLane, parseVariables, tokenizeLane, tokenizeVariables,
} from './lane-label.js';
import { showToolHelp } from './help.js';

const LABEL_PX = 150;
const MAX_LENGTH = 64;
const HISTORY_LIMIT = 100;
const DEFAULT_LENGTH = 4;

export function basicDialog({ basic, title, beats = DEFAULT_LENGTH, onSave }) {
  const id = basic?.id ?? uid('basic');
  const state = {
    variables: basic ? formatVariables(basic) : '',
    labels: basic ? basic.lanes.map(formatLane) : ['R'],
    events: clone(basic?.events ?? []),
    length: basic?.length ?? beats,
  };
  const undoStack = [];
  const redoStack = [];
  let editor;
  let saveButton;
  let fixedFretWarning;

  function invalidFixedFretLanes() {
    return [...new Set(state.events
      .filter(event => event.kind === 'pluck' && event.fret != null)
      .map(event => event.lane))]
      .filter(index => !isSingleStringLane(state.labels[index] ?? ''));
  }

  function updateFixedFretValidation() {
    const invalid = new Set(invalidFixedFretLanes());
    if (saveButton) saveButton.disabled = invalid.size > 0;
    if (fixedFretWarning) {
      fixedFretWarning.hidden = invalid.size === 0;
      fixedFretWarning.textContent = invalid.size
        ? 'Fixed frets require a single-string lane label (1–6 or R).'
        : '';
    }
    if (editor) {
      state.labels.forEach((_, index) => {
        const cell = editor.grid.querySelector(`[data-row="lane${index}"] .pe-label-cell`);
        const field = cell?.querySelector('input');
        const isInvalid = invalid.has(index);
        cell?.classList.toggle('invalid', isInvalid);
        field?.setAttribute('aria-invalid', String(isInvalid));
      });
    }
  }

  const restore = snapshot => {
    state.variables = snapshot.variables;
    variables.input.value = state.variables;
    variables.update();
    state.labels = snapshot.labels;
    state.events = snapshot.events;
    state.length = snapshot.length;
    length.value = state.length;
    editor.build();
    updateFixedFretValidation();
  };

  function commit(mutate) {
    undoStack.push(clone(state));
    if (undoStack.length > HISTORY_LIMIT) undoStack.shift();
    redoStack.length = 0;
    mutate(state);
    editor.build();
    updateFixedFretValidation();
  }

  function travel(from, to) {
    if (!from.length) return;
    to.push(clone(state));
    restore(from.pop());
  }

  /* ── Header fields ── */

  const name = input({ value: basic?.name ?? '', placeholder: 'Bp', 'data-autofocus': true });
  const length = input({ type: 'number', min: 0.25, max: MAX_LENGTH, step: 0.25, value: state.length, 'aria-label': 'Length in beats' });
  length.addEventListener('change', () => {
    const value = Number(length.value);
    if (!(value > 0 && value <= MAX_LENGTH) || (value * 4) % 1 !== 0) {
      length.value = state.length;
      return;
    }
    commit(s => setLength(s, value));
  });

  const declared = () => tokenizeVariables(state.variables)
    .filter(piece => piece.kind === 'var').map(piece => piece.text.replace(/\?$/, ''));

  const variables = codeInput({
    value: state.variables,
    tokenize: tokenizeVariables,
    placeholder: 'x, y?',
    'aria-label': 'Variables',
  });
  variables.input.addEventListener('input', () => {
    state.variables = variables.input.value;
    editor.build();
  });

  /* ── Lane labels ── */

  const laneInput = index => editor.grid.querySelector(`[data-row="lane${index}"] .pe-label-cell input`);

  function focusLane(index) {
    cursor.row = `lane${index}`;
    editor.refresh();
    laneInput(index)?.focus();
  }

  function shiftLane(from, to) {
    if (to < 0 || to >= state.labels.length) return;
    commit(s => moveLane(s, from, to));
    focusLane(to);
  }

  function appendLane() {
    commit(s => {
      s.labels.push('');
      moveLane(s, s.labels.length - 1, 0);
    });
    focusLane(0);
  }

  function labelFor(index) {
    const names = declared();
    const label = codeInput({
      value: state.labels[index],
      tokenize: text => tokenizeLane(text, names),
      placeholder: 'R, x-1, 1~R',
      'aria-label': `Lane ${index + 1}`,
    });
    const text = label.input;
    text.addEventListener('input', () => {
      state.labels[index] = text.value;
      updateFixedFretValidation();
    });
    text.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        editor.focus();
      } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        const step = e.key === 'ArrowUp' ? -1 : 1;
        if (e.ctrlKey || e.metaKey) shiftLane(index, index + step);
        else focusAll(laneInput(index + step));
      }
    });

    const handle = h('span', { class: 'lane-handle', title: 'Drag to reorder', 'aria-hidden': 'true' }, icon('grip'));
    const cell = h('div', { class: 'pe-label-cell' }, handle, label.el,
      iconButton('trash', `Remove lane ${index + 1}`, () => {
        commit(s => removeLane(s, index));
        editor.focus();
      }, `lane:${index}:remove`, state.labels.length === 1));
    const invalid = invalidFixedFretLanes().includes(index);
    cell.classList.toggle('invalid', invalid);
    text.setAttribute('aria-invalid', String(invalid));

    handle.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      e.preventDefault();
      handle.setPointerCapture(e.pointerId);
      const cells = [...cell.closest('.pe-scroll').querySelectorAll('.pe-label-cell')];
      const slot = y => {
        const found = cells.findIndex(c => y < c.getBoundingClientRect().top + c.offsetHeight / 2);
        return found < 0 ? cells.length : found;
      };
      const mark = y => {
        cells.forEach(c => c.classList.remove('drop-before', 'drop-after'));
        const target = slot(y);
        if (target < cells.length) cells[target].classList.add('drop-before');
        else cells[cells.length - 1].classList.add('drop-after');
        return target;
      };
      const move = ev => mark(ev.clientY);
      const finish = ev => {
        handle.removeEventListener('pointermove', move);
        handle.removeEventListener('pointerup', finish);
        handle.removeEventListener('pointercancel', finish);
        const target = mark(ev.clientY);
        cells.forEach(c => c.classList.remove('drop-before', 'drop-after'));
        if (ev.type === 'pointerup') shiftLane(index, target > index ? target - 1 : target);
      };
      handle.addEventListener('pointermove', move);
      handle.addEventListener('pointerup', finish);
      handle.addEventListener('pointercancel', finish);
    });
    return cell;
  }

  /* ── Grid ── */

  const cursor = { at: 0, row: 'lane0' };
  const addLane = h('button', { class: 'btn btn-small', type: 'button' }, 'Add lane');
  editor = createGrid({
    id: `basic-${id}`,
    cursor,
    labelPx: LABEL_PX,
    ariaLabel: () => 'Basic editor',
    length: () => state.length,
    perBar: () => Math.min(4, state.length),
    marks: () => Array.from({ length: Math.ceil(state.length) }, (_, beat) => ({ at: beat, text: beat + 1 })),
    edit: mutate => commit(mutate),
    help: () => showToolHelp('basic'),
    layers: api => basicLayer(api, { state: () => state, labelFor }),
    extras: [addLane],
  });
  addLane.addEventListener('click', appendLane);

  const card = h('div', { class: 'part-card basic-card' }, editor.toolbar, editor.scroller);
  editor.attach(card);

  /* ── Modal ── */

  const error = h('div', { class: 'form-error', role: 'alert', hidden: true });
  fixedFretWarning = h('div', { class: 'chord-status warn', role: 'status', hidden: true });
  const fail = message => {
    error.textContent = message;
    error.hidden = false;
  };

  function save() {
    const label = name.value.trim();
    if (!label) return fail('Give the basic a name.');
    if (invalidFixedFretLanes().length) {
      updateFixedFretValidation();
      return fail('Fixed frets require a single-string lane label (1–6 or R).');
    }
    const declaredVariables = parseVariables(state.variables);
    if (declaredVariables.error) return fail(declaredVariables.error);
    const compiled = compileLanes(state.labels, declaredVariables.params);
    if (compiled.error) return fail(compiled.error);
    if (!state.events.length) return fail('Add at least one note or strum to the grid.');
    modal.close();
    onSave({
      id,
      name: label,
      params: declaredVariables.params,
      ...(declaredVariables.optional.length && { optional: declaredVariables.optional }),
      length: state.length,
      lanes: compiled.lanes,
      events: state.events,
    });
  }

  saveButton = h('button', { class: 'btn btn-primary', type: 'button', onclick: save }, 'Save');
  const content = h('div', { class: 'form basic-form' },
    h('h2', { class: 'form-title' }, title ?? (basic ? 'Edit basic' : 'New basic')),
    h('div', { class: 'basic-fields' },
      field('Name', name),
      field('Variables', variables.el),
      field('Length in beats', length)),
    card,
    fixedFretWarning,
    error,
    h('div', { class: 'form-actions' },
      h('span', { class: 'spacer' }),
      h('button', { class: 'btn', type: 'button', onclick: () => modal.close() }, 'Cancel'),
      saveButton));

  content.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === '=' || e.key === '+')) {
      e.preventDefault();
      appendLane();
      return;
    }
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.target.matches('input, select, textarea')) return;
    const key = e.key.toLowerCase();
    if (key !== 'z' && key !== 'y') return;
    e.preventDefault();
    if (key === 'y' || e.shiftKey) travel(redoStack, undoStack);
    else travel(undoStack, redoStack);
  });

  const modal = openModal({ content, label: basic ? 'Edit basic' : 'New basic', size: 'wide' });
  editor.build();
  updateFixedFretValidation();
}
