import { h } from '../ui/dom.js';
import { input } from '../ui/forms.js';
import { BASIC_CATALOG } from '../basic-catalog.js';
import { compareNames } from '../model.js';

const DELAY_MS = 1000;
const normal = text => text.trim().toLowerCase();

const PULL_TEXT = {
  library: 'This will pull in the basic from your library.',
  default: 'This will pull in the basic from the default basics.',
};

let listCount = 0;

/* A basic by name, from this list first, then the library, then the default basics; a beginning of a name will do */
export function findBasic(text, { own, library = [] }) {
  const wanted = normal(text);
  if (!wanted) return null;
  const pools = [['tab', own], ['library', library], ['default', BASIC_CATALOG]]
    .map(([source, basics]) => [source, [...basics].sort(compareNames)]);
  for (const matches of [name => name === wanted, name => name.startsWith(wanted)]) {
    for (const [source, basics] of pools) {
      const basic = basics.find(b => matches(normal(b.name)));
      if (basic) return { basic, source };
    }
  }
  return null;
}

/*
 * A search field for choosing a basic by name; empty means no basic. A second
 * after typing stops it says whether the basic exists or would be pulled in.
 * own() and library() give the lists to look in; onResolve(basic) follows the match.
 */
export function basicInput({ own, library = () => [], value = '', onResolve = () => {}, ...props }) {
  const status = h('div', { class: 'chord-status', 'aria-live': 'polite', hidden: true });
  const field = input({ value, autocomplete: 'off', ...props });
  const names = h('datalist', { id: `basic-names-${listCount++}` });
  field.setAttribute('list', names.id);
  const el = h('div', { class: 'chord-input' }, field, names, status);
  let timer = 0;
  let resolved = null;

  const lookup = () => findBasic(field.value, { own: own(), library: library() });

  function fillNames() {
    const all = [...own(), ...library(), ...BASIC_CATALOG].map(b => b.name);
    names.replaceChildren(...[...new Set(all)].sort((a, b) => compareNames({ name: a }, { name: b })).map(name => h('option', { value: name })));
  }

  function showStatus() {
    clearTimeout(timer);
    const text = field.value.trim();
    const found = lookup();
    if (found?.basic.id !== resolved?.id) {
      resolved = found?.basic ?? null;
      onResolve(resolved);
    }
    const notes = found ? [
      normal(found.basic.name) !== normal(text) && `Using ${found.basic.name}.`,
      PULL_TEXT[found.source],
    ].filter(Boolean) : [];
    status.hidden = !text || (found && !notes.length);
    status.className = `chord-status ${found ? 'info' : 'warn'}`;
    status.replaceChildren(
      h('span', { class: 'chord-status-icon', 'aria-hidden': 'true' }, found ? 'ⓘ' : '⚠'),
      found ? notes.join(' ') : 'Nonexistent basic');
  }

  field.addEventListener('input', () => {
    clearTimeout(timer);
    status.hidden = true;
    timer = setTimeout(showStatus, DELAY_MS);
  });
  field.addEventListener('blur', showStatus);
  field.addEventListener('change', showStatus);
  fillNames();
  if (value) showStatus();

  return {
    el,
    field,
    /* { basic, pull } where pull is a basic to add to the tab, { basic: null } for none, or { error } */
    read() {
      if (!field.value.trim()) return { basic: null };
      const found = lookup();
      if (!found) {
        showStatus();
        return { error: `“${field.value.trim()}” is not a basic.` };
      }
      return { basic: found.basic, pull: found.source === 'tab' ? null : structuredClone(found.basic) };
    },
  };
}
