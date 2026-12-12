import { h } from '../ui/dom.js';
import { input } from '../ui/forms.js';
import { comboBox } from '../ui/combo.js';
import { BASIC_CATALOG } from '../basic-catalog.js';
import { compareNames } from '../model.js';

const DELAY_MS = 1000;
const normal = text => text.trim().toLowerCase();

const PULL_TEXT = {
  library: 'This will pull in the basic from your library.',
  default: 'This will pull in the basic from the default basics.',
};

/* "bg(4, 3, 2)" is a basic's name followed by the strings for its variables, one list for each */
export function parseBasicCall(text) {
  const open = text.indexOf('(');
  if (open < 0) return { name: text, args: null };
  const args = text.slice(open + 1).replace(/\).*$/, '').split(',').map(list => list.split(/[\s+&]+/)
    .filter(Boolean).map(atom => (atom.toUpperCase() === 'R' ? 'R' : Number(atom))).filter(atom => atom === 'R' || (atom >= 1 && atom <= 6)));
  return { name: text.slice(0, open), args };
}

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
  const combo = comboBox(field, () => {
    const all = [...own(), ...library(), ...BASIC_CATALOG].map(b => b.name);
    return [...new Set(all)].sort((a, b) => compareNames({ name: a }, { name: b }));
  });
  const el = h('div', { class: 'chord-input' }, combo.el, status);
  let timer = 0;
  let resolved = null;

  let resolvedArgs = null;

  const lookup = () => findBasic(parseBasicCall(field.value).name, { own: own(), library: library() });

  function resolve() {
    const found = lookup();
    const { args } = parseBasicCall(field.value);
    const key = JSON.stringify(args);
    if (found?.basic.id !== resolved?.id || (found && key !== resolvedArgs)) {
      resolved = found?.basic ?? null;
      resolvedArgs = key;
      onResolve(resolved, args);
    }
    return found;
  }

  /* Once the typed name is exactly one basic and no other name begins with it, there is nothing left to wait for */
  function resolveIfSettled() {
    const wanted = normal(parseBasicCall(field.value).name);
    if (!wanted) return;
    const names = new Set([...own(), ...library(), ...BASIC_CATALOG].map(b => normal(b.name)));
    const matching = [...names].filter(name => name.startsWith(wanted));
    if (matching.length === 1 && matching[0] === wanted) resolve();
  }

  function showStatus() {
    clearTimeout(timer);
    const { name } = parseBasicCall(field.value);
    const text = name.trim();
    const found = resolve();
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
    resolveIfSettled();
  });
  field.addEventListener('blur', showStatus);
  field.addEventListener('change', showStatus);
  if (value) showStatus();

  return {
    el,
    field,
    /* { basic, pull } where pull is a basic to add to the tab, { basic: null } for none, or { error } */
    read() {
      if (!field.value.trim()) return { basic: null };
      const found = resolve();
      if (!found) {
        showStatus();
        return { error: `“${field.value.trim()}” is not a basic.` };
      }
      return { basic: found.basic, pull: found.source === 'tab' ? null : structuredClone(found.basic) };
    },
  };
}
