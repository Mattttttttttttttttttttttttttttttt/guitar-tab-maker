import { h } from '../ui/dom.js';
import { openModal } from '../ui/modal.js';

const MOVING = [
  ['← →', 'Move the cursor by the current step'],
  ['Page Up, Page Down', 'Previous or next bar'],
  ['Home, End', 'Start or end of the part'],
  ['↑ ↓', 'Move to the row above or below, which also switches the tool'],
  ['Alt 1 – 4', 'Chords, Guitar, Melody, Lyrics'],
  ['F', 'Switch the step between ½ and ¼ beat'],
  ['Ctrl Z, Ctrl Shift Z', 'Undo, redo'],
];

const HELP = {
  chords: {
    title: 'Chords',
    about: 'Chords decide which chord is playing at each point of the part, and which basic (picking or strumming pattern) fills it in. Each chord block runs until the next one starts.',
    keys: [
      ['Enter, double-click', 'Add or edit the chord at the cursor, with its basic'],
      ['Delete', 'Remove the chord at the cursor'],
      ['Right-click', 'Edit or remove a chord, or apply a whole progression'],
    ],
  },
  guitar: {
    title: 'Guitar',
    about: 'Notes you add by hand on top of what the basics play. A note takes its fret from the chord above it unless you type one. Click a string row to choose where, or use the keys.',
    keys: [
      ['O I J N B', 'Strings 1 to 5 at the cursor. Hold several and release together to play them as one'],
      ['Space', 'The root string of the current chord'],
      ['Shift with a note key', 'Full beat instead of the step'],
      ['0 – 9', 'Type the fret for the selected string; two digits in a row make frets up to 24'],
      ['-', 'Hold the previous note for one more step'],
      ['Q', 'Rest for one step (Shift: a full beat)'],
      ['Enter', 'Move on without adding anything'],
      ['Delete, Backspace', 'Remove the note at the cursor'],
      ['Right-click a note', 'Hammer-on, pull-off, slide, bend, vibrato or tie'],
    ],
  },
  melody: {
    title: 'Melody',
    about: 'The numbered notation row above the lyrics. Notes are scale degrees of the tab’s key, and each one starts where the cursor is.',
    keys: [
      ['1 – 7', 'Add that scale degree'],
      ['0', 'Rest'],
      ['Shift with a digit', 'Full beat instead of the step'],
      ['Shift ↑, Shift ↓', 'Raise or lower the octave of the next notes'],
      ['[  ]', 'Flat or sharp the next note'],
      ['-', 'Hold the previous note for one more step'],
      ['Delete, Backspace', 'Remove the note at the cursor'],
      ['Right-click a note', 'Tie it to the next note'],
    ],
  },
  lyrics: {
    title: 'Lyrics',
    about: 'Words sit on the beat where you type them. Confirming a word moves the cursor to the next note, so you can sing through the part.',
    keys: [
      ['Any letter, Enter', 'Start typing a word at the cursor'],
      ['Enter, Tab', 'Confirm the word and move to the next note'],
      ['Escape', 'Cancel'],
      ['Delete, Backspace', 'Remove the word at the cursor'],
    ],
  },
};

const list = rows => h('dl', { class: 'keys' }, rows.flatMap(([key, text]) => [h('dt', {}, h('kbd', {}, key)), h('dd', {}, text)]));

export function showToolHelp(tool) {
  const { title, about, keys } = HELP[tool];
  openModal({
    label: `${title} help`,
    content: h('div', { class: 'form' },
      h('h2', { class: 'form-title' }, title),
      h('p', { class: 'form-text' }, about),
      h('h3', { class: 'help-heading' }, 'In this tool'),
      list(keys),
      h('h3', { class: 'help-heading' }, 'Everywhere'),
      list(MOVING)),
  });
}
