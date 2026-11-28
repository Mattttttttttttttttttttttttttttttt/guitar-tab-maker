import { h } from '../ui/dom.js';
import { collapsible } from '../ui/collapse.js';
import { confirmModal, iconButton, notice } from '../ui/forms.js';
import { chordDiagram } from '../diagram.js';
import { basicDialog, chordDialog, progressionDialog } from './library-dialogs.js';

const upsert = (list, item) => {
  const i = list.findIndex(x => x.id === item.id);
  if (i < 0) list.push(item);
  else list[i] = item;
};

const button = (label, onclick, className = 'btn btn-small', focusKey) => h('button', { class: className, type: 'button', onclick, 'data-focus-key': focusKey }, label);


function basicSummary(basic) {
  const params = basic.params.length ? `(${basic.params.join(', ')})` : '';
  return `${basic.length} beats${params ? `, ${params}` : ''}`;
}

/*
 * ctx.read()        -> { chords, progressions, basics }
 * ctx.change(fn)    -> applies fn to the same object
 * ctx.usages(kind, id) -> string[]
 * ctx.itemActions?.(kind, item) -> element[]
 * ctx.sectionActions?.(kind) -> element[]
 * ctx.expanded -> start with every section open
 * ctx.removeLabel, ctx.removeScope -> wording of the remove action
 */
export function mountLibraryPanels(host, ctx) {
  const sections = {};
  const removeLabel = ctx.removeLabel ?? 'Remove';
  const removeScope = ctx.removeScope ?? 'from this tab';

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

  function actions(kind, item, edit) {
    return h('div', { class: 'item-actions' },
      iconButton('edit', `Edit ${item.name}`, edit, `${kind}:${item.id}:edit`),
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
        onSave: saved => ctx.change(data => upsert(data.chords, saved)),
      })));
  }

  function progressionItem(progression) {
    const { chords } = ctx.read();
    const label = progression.steps.map(s => `${chords.find(c => c.id === s.chord)?.name ?? '?'}${s.dur === 4 ? '' : ` ${s.dur}`}`).join(' · ');
    return h('div', { class: 'item' },
      h('div', { class: 'item-main' },
        h('div', { class: 'item-name' }, progression.name),
        h('div', { class: 'item-meta' }, label)),
      actions('progression', progression, () => progressionDialog({
        progression,
        chords,
        onSave: saved => ctx.change(data => upsert(data.progressions, saved)),
      })));
  }

  function basicItem(basic) {
    return h('div', { class: 'item' },
      h('div', { class: 'item-main' },
        h('div', { class: 'item-name' }, basic.name),
        h('div', { class: 'item-meta' }, basicSummary(basic))),
      actions('basic', basic, () => basicDialog({
        basic,
        onSave: saved => ctx.change(data => upsert(data.basics, saved)),
      })));
  }

  function define(kind, label, key, render, create) {
    const list = h('div', { class: `item-grid item-grid-${kind}` });
    const toolbar = h('div', { class: 'section-tools' });
    const section = collapsible({ label, body: h('div', {}, toolbar, list), collapsed: !ctx.expanded });
    host.append(section.el);
    sections[kind] = { list, toolbar, key, render, create };
  }

  define('chord', 'chords', 'chords', chordItem, () => chordDialog({
    onSave: saved => ctx.change(data => upsert(data.chords, saved)),
  }));
  define('progression', 'progressions', 'progressions', progressionItem, () => {
    const { chords } = ctx.read();
    if (!chords.length) {
      notice('No chords yet', 'Add a chord first.');
      return;
    }
    progressionDialog({ chords, onSave: saved => ctx.change(data => upsert(data.progressions, saved)) });
  });
  define('basic', 'basics', 'basics', basicItem, () => basicDialog({
    onSave: saved => ctx.change(data => upsert(data.basics, saved)),
  }));

  function render() {
    const focused = host.contains(document.activeElement) ? document.activeElement.dataset.focusKey : null;
    const data = ctx.read();
    for (const [kind, section] of Object.entries(sections)) {
      section.list.replaceChildren(...data[section.key].map(section.render));
      section.toolbar.replaceChildren(
        button('Add', section.create, 'btn btn-small btn-primary', `add:${kind}`),
        ...(ctx.sectionActions?.(kind) ?? []));
    }
    if (focused) host.querySelector(`[data-focus-key="${focused}"]`)?.focus({ preventScroll: true });
  }

  render();
  return { render };
}
