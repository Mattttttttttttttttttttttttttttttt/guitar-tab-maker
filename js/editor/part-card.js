import { h } from '../ui/dom.js';
import { confirmModal, iconButton } from '../ui/forms.js';
import { PART_KINDS, beatsPerBar, partLabel, partLength } from '../model.js';
import * as ops from './ops.js';
import { createGrid } from './grid.js';
import { partLayers } from './part-layers.js';
import { showToolHelp } from './help.js';
import {
  applyPartBasic, applyProgression, chordEventDialog, duplicatePartDialog, partBasicDialog, progressionApplyDialog,
} from './part-dialogs.js';

const cursors = new Map();
const registry = new Map();

function cursorFor(partId) {
  if (!cursors.has(partId)) cursors.set(partId, { at: 0, row: 's1' });
  return cursors.get(partId);
}

export function jumpTo(partId, at) {
  cursorFor(partId).at = at;
  registry.get(partId)?.refresh();
}

export function setBadge(partId, count) {
  registry.get(partId)?.badge(count);
}

export function focusPart(partId) {
  registry.get(partId)?.focus();
}

export function partScroller(partId) {
  return registry.get(partId)?.scroller;
}

export function buildPartCard(ctx, partId) {
  const { store } = ctx;
  const cursor = cursorFor(partId);
  const part = () => store.tab.parts.find(p => p.id === partId);
  const key = name => `${partId}:${name}`;
  const edit = (mutate, options = {}) =>
    store.commit(tab => mutate(tab.parts.find(p => p.id === partId), tab), { part: partId, ...options });

  /* ── Header ── */

  const kind = h('select', { class: 'input input-small', 'aria-label': 'Part type', 'data-focus-key': key('kind') },
    PART_KINDS.map(k => h('option', { value: k, selected: k === part().kind }, k)));
  const number = h('input', {
    class: 'input input-small input-number', type: 'number', min: 1, placeholder: '#',
    value: part().number ?? '', 'aria-label': 'Part number',
  });
  const signature = h('input', {
    class: 'input input-small input-signature', type: 'text',
    placeholder: store.tab.timeSignature.join('/'),
    value: part().timeSignature ? part().timeSignature.join('/') : '', 'aria-label': 'Time signature', 'data-focus-key': key('time'),
  });
  const badge = h('span', { class: 'badge', hidden: true });
  const title = h('span', { class: 'pe-title' }, partLabel(part()));

  kind.addEventListener('change', () => edit(p => { p.kind = kind.value; }));
  number.addEventListener('input', () => {
    edit(p => { p.number = number.value ? Math.max(1, Number(number.value)) : null; }, { key: `number-${partId}`, quiet: true });
    title.textContent = partLabel(part());
  });
  signature.addEventListener('change', () => {
    const match = signature.value.trim().match(/^(\d{1,2})\s*\/\s*(\d{1,2})$/);
    edit(p => {
      if (match && [2, 4, 8, 16].includes(Number(match[2]))) p.timeSignature = [Number(match[1]), Number(match[2])];
      else delete p.timeSignature;
    });
  });

  const move = delta => store.commit(tab => {
    const i = tab.parts.findIndex(p => p.id === partId);
    const j = i + delta;
    if (j < 0 || j >= tab.parts.length) return;
    [tab.parts[i], tab.parts[j]] = [tab.parts[j], tab.parts[i]];
  });

  const small = (label, onclick, props = {}) => h('button', { class: 'btn btn-small', type: 'button', onclick, ...props }, label);
  const index = store.tab.parts.findIndex(p => p.id === partId);

  const body = h('div', { class: 'pe-body' });
  body.hidden = ctx.collapsed.has(partId);
  const toggle = small(body.hidden ? 'Show' : 'Hide', () => {
    body.hidden = !body.hidden;
    toggle.textContent = body.hidden ? 'Show' : 'Hide';
    if (body.hidden) ctx.collapsed.add(partId);
    else ctx.collapsed.delete(partId);
  }, { 'data-focus-key': key('toggle') });

  const head = h('div', { class: 'pe-head' },
    title, kind, number,
    h('label', { class: 'pe-field' }, h('span', {}, 'Time'), signature),
    badge,
    h('span', { class: 'spacer' }),
    iconButton('up', 'Move earlier', () => move(-1), key('up'), index === 0),
    iconButton('down', 'Move later', () => move(1), key('down'), index === store.tab.parts.length - 1),
    small('Duplicate to', () => duplicatePartDialog({
      tab: store.tab,
      part: part(),
      onApply: (copy, at) => {
        store.commit(tab => { tab.parts.splice(at, 0, copy); });
        queueMicrotask(() => ctx.showPart(copy.id, 0));
      },
    }), { 'data-focus-key': key('duplicate') }),
    small('Delete', () => confirmModal({
      title: `Delete ${partLabel(part())}?`,
      onConfirm: () => store.commit(tab => { tab.parts = tab.parts.filter(p => p.id !== partId); }),
    }), { 'data-focus-key': key('delete') }),
    toggle);

  /* ── Grid ── */

  const perBar = () => beatsPerBar(part().timeSignature || store.tab.timeSignature);

  function openChord() {
    chordEventDialog({
      tab: store.tab,
      library: ctx.libraryChords,
      libraryBasics: ctx.libraryBasics,
      part: part(),
      at: cursor.at,
      onApply: (event, pull) => {
        const write = (p, tab) => {
          if (pull.chord) ops.pullChord(tab, pull.chord);
          if (pull.basic) ops.pullBasic(tab, pull.basic);
          ops.putChordEvent(tab, p, event);
        };
        if (pull.chord || pull.basic) store.commit(tab => write(tab.parts.find(p => p.id === partId), tab));
        else edit(write);
      },
    });
  }

  function openProgression() {
    progressionApplyDialog({
      tab: store.tab,
      libraryBasics: ctx.libraryBasics,
      at: cursor.at,
      onApply: (progression, { basic, pull, times }) => {
        const write = (p, tab) => {
          if (pull) ops.pullBasic(tab, pull);
          cursor.at = applyProgression(tab, p, cursor.at, progression, basic, times);
        };
        if (pull) store.commit(tab => write(tab.parts.find(p => p.id === partId), tab));
        else edit(write);
      },
    });
  }

  const selectedChords = () => {
    const items = cursor.selection?.items;
    return items?.length && items.every(item => item.slot === 'chord') ? items.map(item => item.at) : null;
  };

  const basicButton = small('Basic for all', () => openPartBasic(), { 'data-focus-key': key('part-basic') });

  function openPartBasic() {
    const ats = selectedChords();
    partBasicDialog({
      tab: store.tab,
      libraryBasics: ctx.libraryBasics,
      part: part(),
      selected: Boolean(ats),
      onApply: ({ basic, pull }) => {
        const write = (p, tab) => {
          if (pull) ops.pullBasic(tab, pull);
          applyPartBasic(tab, p, basic, ats);
        };
        if (pull) store.commit(tab => write(tab.parts.find(p => p.id === partId), tab));
        else edit(write);
      },
    });
  }

  const editor = createGrid({
    id: partId,
    cursor,
    ariaLabel: () => `${partLabel(part())} editor`,
    length: () => partLength(store.tab, part()),
    perBar,
    marks: () => Array.from({ length: Math.round(partLength(store.tab, part()) / perBar()) }, (_, b) => ({ at: b * perBar(), text: b + 1 })),
    edit,
    sync: () => {
      const live = registry.get(partId);
      if (live && live.refresh !== editor.refresh) live.refresh();
    },
    onRefresh: () => { basicButton.textContent = selectedChords() ? 'Basic for selected' : 'Basic for all'; },
    help: showToolHelp,
    openChord,
    openProgression,
    layers: api => partLayers(api, { tab: () => store.tab, part, openChord, openProgression }),
    extras: [
      small('Chord here', openChord, { 'data-focus-key': key('chord'), title: 'Chord here (C)' }),
      small('Progression', openProgression, { 'data-focus-key': key('progression'), title: 'Progression (P)' }),
      basicButton,
    ],
  });

  body.append(editor.toolbar, editor.scroller);
  const card = h('section', { class: 'part-card', dataset: { part: partId } }, head, body);
  editor.attach(card);

  registry.set(partId, {
    refresh: editor.refresh,
    badge: count => {
      badge.hidden = count === 0;
      badge.textContent = count === 1 ? '1 warning' : `${count} warnings`;
    },
    focus: editor.focus,
    scroller: editor.scroller,
  });
  editor.build();
  return card;
}
