import { h } from '../ui/dom.js';
import { input } from '../ui/forms.js';
import { CHORD_CATALOG } from '../chord-catalog.js';

const DELAY_MS = 1000;
const normal = text => text.trim().toLowerCase();

const SOURCES = [
  ['tab', null],
  ['library', 'This will pull in the chord from your library.'],
  ['default', 'This will pull in the chord from the default chords.'],
];

/* A chord by name, from this list first, then the library, then the default chords */
export function findChord(text, { own, library = [] }) {
  const wanted = text.trim();
  if (!wanted) return null;
  const pools = { tab: own, library, default: CHORD_CATALOG };
  for (const [source] of SOURCES) {
    const names = chord => [chord.name, chord.alias].filter(Boolean);
    const exact = pools[source].find(chord => names(chord).includes(wanted));
    const loose = pools[source].find(chord => names(chord).some(name => normal(name) === normal(wanted)));
    const chord = exact ?? loose;
    if (chord) return { chord, source };
  }
  return null;
}

/*
 * A text field for choosing a chord by name. It checks what was typed a second
 * after typing stops and says whether the chord exists or would be pulled in.
 * own() and library() give the lists to look in.
 */
export function chordInput({ own, library = () => [], value = '', ...props }) {
  const status = h('div', { class: 'chord-status', 'aria-live': 'polite', hidden: true });
  const field = input({ value, autocomplete: 'off', ...props });
  const el = h('div', { class: 'chord-input' }, field, status);
  let timer = 0;

  const lookup = () => findChord(field.value, { own: own(), library: library() });

  function showStatus() {
    clearTimeout(timer);
    const text = field.value.trim();
    const found = lookup();
    const pull = found && SOURCES.find(([source]) => source === found.source)[1];
    status.hidden = !text || (found && !pull);
    status.className = `chord-status ${found ? 'info' : 'warn'}`;
    status.replaceChildren(
      h('span', { class: 'chord-status-icon', 'aria-hidden': 'true' }, found ? 'ⓘ' : '⚠'),
      found ? pull : 'Nonexistent chord');
  }

  field.addEventListener('input', () => {
    clearTimeout(timer);
    status.hidden = true;
    timer = setTimeout(showStatus, DELAY_MS);
  });
  field.addEventListener('blur', showStatus);
  if (value) showStatus();

  return {
    el,
    field,
    /* { chord, pull } where pull is a chord to add to the tab, or { error } */
    read() {
      const found = lookup();
      if (!found) {
        showStatus();
        return { error: field.value.trim() ? `“${field.value.trim()}” is not a chord.` : 'Choose a chord.' };
      }
      const { id, name, frets, root } = found.chord;
      return { chord: found.chord, pull: found.source === 'tab' ? null : { id, name, frets: [...frets], root } };
    },
  };
}
