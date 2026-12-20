import { DEFAULT_BARS_PER_LINE } from '../basic-sheet.js';
import { mountNav } from '../nav.js';
import { h } from '../ui/dom.js';
import { collapsible } from '../ui/collapse.js';
import { confirmModal, field, iconButton, input, notice, select } from '../ui/forms.js';
import { openModal } from '../ui/modal.js';
import { mountTab } from '../render.js';
import {
  DEFAULT_TUNING, PART_KINDS, beatsPerBar, clone, compareChords, compareNames, emptyTab, findUsages, isValidCapo, uid, validateTab,
} from '../model.js';
import {
  deleteTab, downloadTab, duplicateTab, getLibrary, isLocalId, loadTab, readTabFile, saveLibrary, saveTab,
} from '../store.js';
import { createStore } from '../editor/state.js';
import { mountLibraryPanels } from '../editor/panels.js';
import { buildPartCard, focusPart, jumpTo, partScroller, setBadge } from '../editor/part-card.js';
import { newPart } from '../editor/ops.js';

const ROOT = new URL('../../', import.meta.url);
const PREVIEW_DELAY_MS = 300;
const urlFor = (path, id) => {
  const url = new URL(path, ROOT);
  url.searchParams.set('id', id);
  return url.href;
};

mountNav();
const page = document.getElementById('editor');
const id = new URLSearchParams(location.search).get('id');

function showMessage(text, actions = []) {
  page.replaceChildren(h('div', { class: 'view-missing' }, h('p', {}, text), h('div', { class: 'view-actions' }, actions)));
}

async function start() {
  let tab;
  let fresh = false;
  if (id) {
    tab = await loadTab(id);
    if (!tab) return showMessage('Tab not found.');
    if (!isLocalId(id)) {
      return showMessage('Only your own tabs can be edited.', [
        h('button', {
          class: 'btn btn-primary',
          type: 'button',
          onclick: () => {
            const copy = duplicateTab(tab);
            if (copy) location.href = urlFor('edit/', copy.id);
          },
        }, 'Duplicate and edit'),
        h('a', { class: 'btn', href: urlFor('tab/', id) }, 'View'),
      ]);
    }
  } else {
    tab = emptyTab(getLibrary());
    fresh = true;
  }
  for (const part of tab.parts) {
    part.id ??= uid('part');
    for (const key of ['chords', 'notes', 'techniques', 'melody', 'lyrics']) part[key] ??= [];
  }
  tab.chords.sort(compareChords);
  tab.basics.sort(compareNames);
  mount(tab, fresh);
}

function mount(tab, fresh) {
  const store = createStore(tab);
  const ctx = { store, collapsed: new Set(), libraryChords: () => getLibrary().chords, libraryBasics: () => getLibrary().basics };

  /* ── Top bar ── */

  const undo = h('button', { class: 'btn btn-small', type: 'button', onclick: () => store.undo() }, 'Undo');
  const redo = h('button', { class: 'btn btn-small', type: 'button', onclick: () => store.redo() }, 'Redo');
  const status = h('span', { class: 'ed-status', 'aria-live': 'polite' });
  const fileInput = h('input', { type: 'file', accept: 'application/json,.json', hidden: true });
  const viewLink = h('a', { class: 'btn btn-small', href: '#', hidden: true }, 'View');

  const bar = h('div', { class: 'ed-bar' },
    undo, redo, status,
    h('span', { class: 'spacer' }),
    h('button', { class: 'btn btn-small', type: 'button', onclick: () => fileInput.click() }, 'Import'),
    h('button', { class: 'btn btn-small', type: 'button', onclick: () => downloadTab(store.tab) }, 'Export'),
    viewLink,
    h('button', { class: 'btn btn-small btn-danger-text', type: 'button', onclick: removeTab }, 'Delete tab'),
    fileInput);

  fileInput.addEventListener('change', async () => {
    const [file] = fileInput.files;
    fileInput.value = '';
    if (!file) return;
    const data = await readTabFile(file);
    const saved = data && saveTab(data);
    if (saved) location.href = urlFor('edit/', saved.id);
    else notice('Import failed', 'That file is not a tab exported from here.');
  });

  function removeTab() {
    confirmModal({
      title: 'Delete this tab?',
      text: 'This cannot be undone.',
      onConfirm: () => {
        store.destroy();
        if (store.tab.id) deleteTab(store.tab.id);
        location.href = ROOT.href;
      },
    });
  }

  function updateBar() {
    undo.disabled = !store.canUndo;
    redo.disabled = !store.canRedo;
    status.textContent = store.status === 'saved' ? 'Saved' : store.status === 'failed' ? 'Could not save' : '';
    if (store.tab.id) {
      viewLink.href = urlFor('tab/', store.tab.id);
      viewLink.hidden = false;
      if (!new URLSearchParams(location.search).has('id')) history.replaceState(null, '', urlFor('edit/', store.tab.id));
    }
    document.title = `${store.tab.title || 'Untitled'} · Edit · Guitar Tab Maker`;
  }

  /* ── Details ── */

  const detailsHost = h('div', { class: 'details' });

  function renderDetails() {
    const t = store.tab;
    const bind = (el, name, read = () => el.value) => {
      el.addEventListener('input', () => store.commit(tab => { tab[name] = read(); }, { key: name, quiet: true }));
      return el;
    };

    const capo = bind(input({ value: t.capo ?? '', placeholder: '0,7 or 1-3', 'aria-label': 'Capo' }), 'capo');
    const capoNote = h('span', { class: 'field-error', hidden: true }, 'Use a form like 0,7 or 1-3.');
    capo.addEventListener('input', () => { capoNote.hidden = isValidCapo(capo.value); });

    const bpm = bind(input({ type: 'number', min: 1, value: t.bpm ?? '', 'aria-label': 'BPM' }), 'bpm',
      () => (bpmEl.value ? Number(bpmEl.value) : undefined));
    const bpmEl = bpm;

    const lineBars = bind(input({ type: 'number', min: 1, max: 16, value: t.barsPerLine ?? '', placeholder: String(DEFAULT_BARS_PER_LINE), 'aria-label': 'Bars per lyric line' }), 'barsPerLine',
      () => (lineBars.value ? Math.max(1, Math.round(Number(lineBars.value))) : undefined));

    const numerator = input({ type: 'number', min: 1, max: 16, value: t.timeSignature[0], 'aria-label': 'Beats per bar' });
    const denominator = select([2, 4, 8, 16].map(v => ({ value: v, label: String(v) })), t.timeSignature[1], { 'aria-label': 'Beat unit' });
    const applySignature = () => {
      const top = Math.max(1, Math.min(16, Math.round(Number(numerator.value)) || 4));
      store.commit(tab => { tab.timeSignature = [top, Number(denominator.value)]; });
    };
    numerator.addEventListener('change', applySignature);
    denominator.addEventListener('change', applySignature);

    const tuning = [...t.tuning].reverse().map((note, i) => {
      const string = 6 - i;
      const el = input({ class: 'input tuning-input', value: note, maxlength: 3, 'aria-label': `String ${string} tuning` });
      el.addEventListener('input', () => store.commit(tab => { tab.tuning[string - 1] = el.value.trim() || DEFAULT_TUNING[string - 1]; }, { key: `tuning-${string}`, quiet: true }));
      return el;
    });

    detailsHost.replaceChildren(
      h('div', { class: 'details-grid' },
        field('Title', bind(input({ value: t.title, 'aria-label': 'Title' }), 'title')),
        field('Artist', bind(input({ value: t.artist, 'aria-label': 'Artist' }), 'artist')),
        field('Key', bind(input({ value: t.key ?? '', placeholder: 'C', 'aria-label': 'Key' }), 'key')),
        field('BPM', bpm),
        field('Bars per lyric line', lineBars),
        field('Time signature', h('div', { class: 'signature' }, numerator, h('span', {}, '/'), denominator)),
        field('Capo', h('div', {}, capo, capoNote))),
      h('div', { class: 'field' },
        h('span', { class: 'field-label' }, 'Tuning, low string to high string'),
        h('div', { class: 'fret-row' }, tuning)));
  }

  /* ── Library panels ── */

  const panelsHost = h('div', {});
  const panels = mountLibraryPanels(panelsHost, {
    read: () => store.tab,
    change: fn => store.commit(fn),
    usages: (kind, itemId) => findUsages(store.tab, kind, itemId),
    itemActions: (kind, item) => [toLibraryButton(kind, item)],
    extraChords: () => getLibrary().chords,
    beatsPerBar: () => beatsPerBar(store.tab.timeSignature),
    sectionActions: kind => (kind === 'chord' ? [] : [fromLibraryButton(kind)]),
    expanded: fresh,
  });

  function inLibrary(kind, item) {
    const key = kind === 'chord' ? 'chords' : kind === 'progression' ? 'progressions' : 'basics';
    return getLibrary()[key].some(x => x.id === item.id);
  }

  function toLibraryButton(kind, item) {
    if (inLibrary(kind, item)) return null;
    return iconButton('heart', `Save ${item.name} to the library`, () => {
        const library = getLibrary();
        const put = (list, entry) => {
          const i = list.findIndex(x => x.id === entry.id);
          if (i < 0) list.push(clone(entry));
          else list[i] = clone(entry);
        };
        if (kind === 'progression') {
          item.steps.forEach(s => put(library.chords, store.tab.chords.find(c => c.id === s.chord)));
          put(library.progressions, item);
        } else {
          put(kind === 'chord' ? library.chords : library.basics, item);
        }
        if (!saveLibrary(library)) notice('Could not save', 'The library could not be saved in this browser.');
        panels.render();
      }, `${kind}:${item.id}:library`);
  }

  function fromLibraryButton(kind) {
    return h('button', { class: 'btn btn-small', type: 'button', 'data-focus-key': `from:${kind}`, onclick: () => importFromLibrary(kind) }, 'From library');
  }

  function importFromLibrary(kind) {
    const library = getLibrary();
    const key = kind === 'chord' ? 'chords' : kind === 'progression' ? 'progressions' : 'basics';
    const present = new Set(store.tab[key].map(x => x.id));
    const boxes = library[key].filter(item => !present.has(item.id)).map(item => ({
      item,
      box: h('input', { type: 'checkbox', 'aria-label': item.name }),
    }));
    const list = boxes.length
      ? h('div', { class: 'pick-checks' }, boxes.map(({ item, box }) =>
        h('label', { class: 'chip chip-wide' }, box, h('span', {}, item.name))))
      : h('p', { class: 'form-text' }, library[key].length ? 'Everything in the library is already in this tab.' : `No ${key} in the library yet.`);

    const modal = openModal({
      label: 'Add from library',
      content: h('div', { class: 'form' },
        h('h2', { class: 'form-title' }, 'Add from library'),
        list,
        h('div', { class: 'form-actions' }, h('span', { class: 'spacer' }),
          h('button', { class: 'btn', type: 'button', onclick: () => modal.close() }, 'Cancel'),
          boxes.length > 0 && h('button', {
            class: 'btn btn-primary',
            type: 'button',
            onclick: () => {
              const chosen = boxes.filter(b => b.box.checked).map(b => clone(b.item));
              modal.close();
              if (!chosen.length) return;
              store.commit(tab => {
                for (const item of chosen) {
                  if (kind === 'progression') {
                    for (const step of item.steps) {
                      const chord = library.chords.find(c => c.id === step.chord);
                      if (chord && !tab.chords.some(c => c.id === chord.id)) tab.chords.push(clone(chord));
                    }
                  }
                  tab[key].push(item);
                }
                tab.chords.sort(compareChords);
                tab.basics.sort(compareNames);
              });
            },
          }, 'Add'))),
    });
  }

  /* ── Parts ── */

  const partsHost = h('div', { class: 'parts' });
  const addKind = select(PART_KINDS.map(k => ({ value: k, label: k })), 'verse', { 'aria-label': 'New part type' });
  const addPart = h('div', { class: 'add-part' }, addKind,
    h('button', {
      class: 'btn btn-primary',
      type: 'button',
      onclick: () => {
        const part = newPart(store.tab, addKind.value);
        store.commit(t => { t.parts.push(part); });
        jumpTo(part.id, 0);
        focusPart(part.id);
      },
    }, 'Add part'));

  function renderParts() {
    const focused = partsHost.contains(document.activeElement) ? document.activeElement.dataset.focusKey : null;
    const scrolls = new Map(store.tab.parts.map(p => [p.id, partScroller(p.id)?.scrollLeft ?? 0]));
    partsHost.replaceChildren(...store.tab.parts.map(p => buildPartCard(ctx, p.id)));
    for (const [partId, left] of scrolls) {
      const scroller = partScroller(partId);
      if (scroller) scroller.scrollLeft = left;
    }
    restoreFocus(focused);
    updateBadges();
  }

  function restoreFocus(key) {
    const target = key && (partsHost.querySelector(`[data-focus-key="${key}"]:not(:disabled)`)
      ?? partsHost.querySelector(`[data-focus-key="${key.split(':')[0]}:grid"]`));
    target?.focus({ preventScroll: true });
  }

  function rebuildCard(partId) {
    const old = partsHost.querySelector(`.part-card[data-part="${partId}"]`);
    if (!old) return renderParts();
    const focused = old.contains(document.activeElement) ? document.activeElement.dataset.focusKey : null;
    const left = partScroller(partId)?.scrollLeft ?? 0;
    old.replaceWith(buildPartCard(ctx, partId));
    const scroller = partScroller(partId);
    if (scroller) scroller.scrollLeft = left;
    restoreFocus(focused);
    updateBadges();
  }

  /* ── Warnings ── */

  const warningList = h('ul', { class: 'warning-list' });
  const warnings = collapsible({ label: 'warnings', body: warningList });
  warnings.el.hidden = true;
  const warningLabel = warnings.el.querySelector('.section-toggle span');

  function updateBadges() {
    const counts = new Map();
    for (const w of validateTab(store.tab)) if (w.partId) counts.set(w.partId, (counts.get(w.partId) ?? 0) + 1);
    store.tab.parts.forEach(p => setBadge(p.id, counts.get(p.id) ?? 0));
  }

  function showPart(partId, at) {
    jumpTo(partId, at);
    partsHost.querySelector(`.part-card[data-part="${partId}"]`)?.scrollIntoView({ block: 'center' });
    focusPart(partId);
  }

  ctx.showPart = showPart;

  function updateWarnings() {
    const all = validateTab(store.tab);
    warnings.el.hidden = all.length === 0;
    warningLabel.textContent = `warnings (${all.length})`;
    warningList.replaceChildren(...all.map(w => h('li', {},
      w.partId
        ? h('button', {
          class: 'warning-link', type: 'button',
          onclick: () => showPart(w.partId, w.at ?? 0),
        }, w.message)
        : w.message)));
    updateBadges();
  }

  /* ── Preview ── */

  const previewHost = h('div', { class: 'preview' });
  let disposePreview = null;
  let previewTimer = 0;
  function renderPreview() {
    disposePreview?.destroy();
    disposePreview = null;
    try {
      disposePreview = mountTab(previewHost, clone(store.tab), { onBarClick: ({ partId, at }) => showPart(partId, at) });
    } catch {
      previewHost.replaceChildren(h('p', { class: 'form-text' }, 'The preview is unavailable until the tab is complete.'));
    }
  }
  const schedulePreview = () => {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(renderPreview, PREVIEW_DELAY_MS);
  };

  document.addEventListener('keydown', e => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    const key = e.key.toLowerCase();
    if (!['z', 'y'].includes(key)) return;
    const target = e.target;
    if (target.matches?.('input, textarea, select') || document.querySelector('.modal-backdrop')) return;
    e.preventDefault();
    if (key === 'y' || e.shiftKey) store.redo();
    else store.undo();
  });

  /* ── Assemble ── */

  const section = (label, body, collapsed = false) => collapsible({ label, body, collapsed }).el;
  page.replaceChildren(
    bar,
    warnings.el,
    section('details', detailsHost),
    panelsHost,
    section('parts', h('div', {}, partsHost, addPart)),
    section('preview', previewHost, !fresh));

  renderDetails();
  renderParts();
  updateBar();
  updateWarnings();
  renderPreview();

  store.subscribe(meta => {
    updateBar();
    if (meta.status) return;
    updateWarnings();
    schedulePreview();
    if (meta.quiet) return;
    if (meta.part) {
      rebuildCard(meta.part);
    } else {
      renderDetails();
      panels.render();
      renderParts();
    }
  });
}

start();
