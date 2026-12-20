import { h } from '../ui/dom.js';
import { collapsible } from '../ui/collapse.js';
import { confirmModal, iconButton, notice } from '../ui/forms.js';
import { chordDiagram } from '../diagram.js';
import { CHORD_CATALOG, searchChords } from '../chord-catalog.js';
import { compareChords, compareNames, defaultBasics, uid } from '../model.js';
import { formatVariables } from './lane-label.js';
import { input } from '../ui/forms.js';
import { basicDialog } from './basic-dialog.js';
import { chordDialog, progressionDialog } from './library-dialogs.js';

const DEFAULT_BAR_BEATS = 4;

const upsert = (list, item) => {
  const i = list.findIndex(x => x.id === item.id);
  if (i < 0) list.push(item);
  else list[i] = item;
};

const button = (label, onclick, className = 'btn btn-small', focusKey) => h('button', { class: className, type: 'button', onclick, 'data-focus-key': focusKey }, label);


function basicSummary(basic) {
  const params = basic.params.length ? `(${formatVariables(basic)})` : '';
  return `${basic.length} beats${params ? `, ${params}` : ''}`;
}

/*
 * ctx.read()        -> { chords, progressions, basics }
 * ctx.change(fn)    -> applies fn to the same object
 * ctx.usages(kind, id) -> string[]
 * ctx.itemActions?.(kind, item) -> element[]
 * ctx.sectionActions?.(kind) -> element[]
 * ctx.extraChords?.() -> chords that searching may offer besides the built-in ones
 * ctx.beatsPerBar?.() -> beats a new progression step lasts; 4 without it
 * ctx.expanded -> start with every section open
 * ctx.removeLabel, ctx.removeScope -> wording of the remove action
 */
export function mountLibraryPanels(host, ctx) {
  const sections = {};
  const removeLabel = ctx.removeLabel ?? 'Remove';
  const removeScope = ctx.removeScope ?? 'from this tab';
  const barBeats = () => ctx.beatsPerBar?.() ?? DEFAULT_BAR_BEATS;

  function guardedDelete(kind, item) {
    const used = ctx.usages(kind, item.id);
    if (used.length) {
      notice(`${item.name} is in use`, h('div', {},
        h('p', { class: 'form-text' }, 'Remove it from these first:'),
        h('ul', { class: 'usage-list' }, used.map(u => h('li', {}, u)))));
      return;
    }
    confirmModal({
      title: `${removeLabel} ${item.name} ${removeScope}?`,
      confirmLabel: removeLabel,
      onConfirm: () => ctx.change(data => {
        const key = kind === 'chord' ? 'chords' : kind === 'progression' ? 'progressions' : 'basics';
        data[key] = data[key].filter(x => x.id !== item.id);
      }),
    });
  }

  function actions(kind, item, edit, duplicate) {
    return h('div', { class: 'item-actions' },
      iconButton('edit', `Edit ${item.name}`, edit, `${kind}:${item.id}:edit`),
      duplicate && iconButton('duplicate', `Duplicate ${item.name}`, duplicate, `${kind}:${item.id}:duplicate`),
      ctx.itemActions?.(kind, item),
      iconButton('trash', `${removeLabel} ${item.name}`, () => guardedDelete(kind, item), `${kind}:${item.id}:remove`));
  }

  function chordItem(chord) {
    return h('div', { class: 'item chord-item' },
      h('div', { class: 'item-main' },
        h('div', { class: 'item-name' }, chord.name),
        chordDiagram(chord)),
      actions('chord', chord, () => chordDialog({
        chord,
        onSave: saved => ctx.change(data => putChord(data, saved)),
      })));
  }

  function progressionItem(progression) {
    const { chords } = ctx.read();
    const label = progression.steps.map(s => `${chords.find(c => c.id === s.chord)?.name ?? '?'}${s.dur === barBeats() ? '' : ` ${s.dur}`}`).join(' · ');
    return h('div', { class: 'item' },
      h('div', { class: 'item-main' },
        h('div', { class: 'item-name' }, progression.name),
        h('div', { class: 'item-meta' }, label)),
      actions('progression', progression, () => progressionDialog({
        progression,
        chords,
        library: ctx.extraChords,
        beats: barBeats(),
        onSave: putProgression,
      }), () => progressionDialog({
        progression: { ...structuredClone(progression), id: uid('prog'), name: `${progression.name} copy` },
        title: 'Duplicate progression',
        chords,
        library: ctx.extraChords,
        beats: barBeats(),
        onSave: putProgression,
      })));
  }

  /* The default basics are always listed; they join the list once added */
  const basicsToShow = () => {
    const own = ctx.read().basics;
    return [...own, ...defaultBasics().filter(basic => !own.some(b => b.id === basic.id))].sort(compareNames);
  };

  const duplicateBasic = basic => basicDialog({
    basic: { ...structuredClone(basic), id: uid('basic'), name: `${basic.name} copy` },
    title: 'Duplicate basic',
    onSave: saved => ctx.change(data => putBasic(data, saved)),
  });

  function basicItem(basic) {
    const added = ctx.read().basics.some(b => b.id === basic.id);
    const duplicate = iconButton('duplicate', `Duplicate ${basic.name}`, () => duplicateBasic(basic), `basic:${basic.id}:duplicate`);
    return h('div', { class: 'item basic-item' },
      h('div', { class: 'item-main' },
        h('div', { class: 'item-name' }, basic.name),
        h('div', { class: 'item-meta' }, basicSummary(basic))),
      added
        ? h('div', { class: 'item-actions' },
          iconButton('edit', `Edit ${basic.name}`, () => basicDialog({
            basic,
            onSave: saved => ctx.change(data => putBasic(data, saved)),
          }), `basic:${basic.id}:edit`),
          duplicate,
          ctx.itemActions?.('basic', basic),
          iconButton('trash', `${removeLabel} ${basic.name}`, () => guardedDelete('basic', basic), `basic:${basic.id}:remove`))
        : h('div', { class: 'item-actions' }, duplicate, h('button', {
          class: 'btn btn-small', type: 'button', 'data-focus-key': `found:${basic.id}`,
          onclick: () => ctx.change(data => putBasic(data, structuredClone(basic))),
        }, 'Add')));
  }

  /* Searching also covers what is not in this list yet; Enter adds the first match */
  const SEARCH_LIMIT = 24;

  function searchBlock({ kind, key, placeholder, noun, search, renderHit, put, toItem = structuredClone }) {
    const box = input({ type: 'search', placeholder, 'aria-label': `Search ${noun}`, 'data-focus-key': `search:${kind}` });
    const results = h('div', {});
    const have = () => new Set(ctx.read()[key].map(item => item.id));
    const add = hit => ctx.change(data => put(data, toItem(hit)));

    function renderResults() {
      const query = box.value.trim();
      if (!query) {
        results.replaceChildren();
        return;
      }
      const present = have();
      const hits = search(query);
      results.replaceChildren(
        hits.length
          ? h('div', { class: `item-grid item-grid-${kind} search-results` }, hits.slice(0, SEARCH_LIMIT).map(hit => h('div', { class: `item ${kind}-item` },
            renderHit(hit),
            h('div', { class: 'item-actions' }, present.has(hit.id)
              ? h('span', { class: 'item-meta' }, 'Added')
              : h('button', {
                class: 'btn btn-small', type: 'button', 'data-focus-key': `found:${hit.id}`, onclick: () => add(hit),
              }, 'Add')))))
          : h('p', { class: 'item-meta' }, `No ${noun} match.`),
        ...(hits.length > SEARCH_LIMIT ? [h('p', { class: 'item-meta' }, 'Keep typing to narrow the results.')] : []));
    }

    box.addEventListener('input', renderResults);
    box.addEventListener('keydown', e => {
      if (e.key === 'Escape' && box.value) {
        e.preventDefault();
        e.stopPropagation();
        box.value = '';
        renderResults();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const present = have();
        const first = search(box.value.trim()).find(hit => !present.has(hit.id));
        if (!first) return;
        box.value = '';
        add(first);
      }
    });
    return { box, results, renderResults };
  }

  const putChord = (data, chord) => {
    upsert(data.chords, chord);
    data.chords.sort(compareChords);
  };

  const putBasic = (data, basic) => {
    upsert(data.basics, basic);
    data.basics.sort(compareNames);
  };

  /* Chords picked from the library or the defaults come along with the progression */
  const putProgression = (saved, pulled = []) => ctx.change(data => {
    pulled.forEach(chord => putChord(data, chord));
    upsert(data.progressions, saved);
  });

  const chordSearch = searchBlock({
    kind: 'chord',
    key: 'chords',
    noun: 'chords',
    placeholder: 'Search chords, e.g. F#m7',
    search: query => {
      const pool = new Map();
      for (const chord of [...CHORD_CATALOG, ...(ctx.extraChords?.() ?? []), ...ctx.read().chords]) pool.set(chord.id, chord);
      return searchChords(query, [...pool.values()]);
    },
    put: putChord,
    toItem: ({ id, name, frets, root }) => ({ id, name, frets: [...frets], root }),
    renderHit: chord => h('div', { class: 'item-main' },
      h('div', { class: 'item-name' }, chord.name),
      chordDiagram(chord)),
  });
  function define(kind, label, key, render, create, search) {
    const list = h('div', { class: `item-grid item-grid-${kind}` });
    const actions = h('span', { class: 'section-actions' });
    const toolbar = h('div', { class: 'section-tools' },
      button(`New ${kind}`, create, 'btn btn-small btn-primary', `add:${kind}`),
      search?.box, actions);
    const section = collapsible({ label, body: h('div', {}, toolbar, search?.results, list), collapsed: !ctx.expanded });
    host.append(section.el);
    sections[kind] = { list, actions, key, render, search };
  }

  define('chord', 'chords', 'chords', chordItem, () => chordDialog({
    onSave: saved => ctx.change(data => putChord(data, saved)),
  }), chordSearch);
  define('progression', 'progressions', 'progressions', progressionItem, () => progressionDialog({
    chords: ctx.read().chords,
    library: ctx.extraChords,
    beats: barBeats(),
    onSave: putProgression,
  }));
  define('basic', 'basics', 'basics', basicItem, () => basicDialog({ beats: barBeats(), onSave: saved => ctx.change(data => putBasic(data, saved)) }));

  function render() {
    const focused = host.contains(document.activeElement) ? document.activeElement.dataset.focusKey : null;
    const data = ctx.read();
    for (const [kind, section] of Object.entries(sections)) {
      section.list.replaceChildren(...(section.key === 'basics' ? basicsToShow() : data[section.key]).map(section.render));
      section.actions.replaceChildren(...(ctx.sectionActions?.(kind) ?? []));
      section.search?.renderResults();
    }
    if (focused) host.querySelector(`[data-focus-key="${focused}"]`)?.focus({ preventScroll: true });
  }

  render();
  return { render };
}
