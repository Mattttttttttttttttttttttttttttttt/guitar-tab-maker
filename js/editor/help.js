import { h } from '../ui/dom.js';
import { openModal } from '../ui/modal.js';

const MOVING = [
  ['← →', 'Move the cursor by the current step'],
  ['Page Up, Page Down', 'Previous or next bar'],
  ['Home, End', 'Start or end of the part'],
  ['↑ ↓', 'Move to the row above or below, which also switches the tool'],
  ['Alt 1 – 4', 'Chords, Guitar, Melody, Lyrics'],
  ['F', 'Switch the step between ½ and ¼ beat'],
  ['Drag', 'Select what the box touches in the current tool'],
  ['← → with a selection', 'Move it by the step (Shift: a full beat). A move that would collide with something else or leave the part does nothing'],
  ['Delete, Backspace with a selection', 'Delete everything selected'],
  ['Ctrl C, Ctrl X, Ctrl V', 'Copy or cut the selection, then paste it at the cursor over whatever is there'],
  ['Escape', 'Clear the selection'],
  ['Ctrl Z, Ctrl Shift Z', 'Undo, redo'],
];

const CHORD_HERE = ['C', 'Chord here: add or edit the chord at the cursor (not in the lyrics tool, where C types a word)'];

const HELP = {
  chords: {
    title: 'Chords',
    about: 'Chords decide which chord is playing at each point of the part, and which basic (picking or strumming pattern) fills it in. Each chord block runs until the next one starts.',
    keys: [
      ['Enter, X, double-click', 'Add or edit the chord at the cursor, with its basic'],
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
      ['X', 'A note on the selected string at the cursor (Shift: a full beat)'],
      ['Shift with a note key', 'Full beat instead of the step'],
      ['0 – 9', 'Type the fret for the selected string; two digits in a row make frets up to 24'],
      ['-', 'Hold the previous note for one more step'],
      ['V', 'Down strum across the strings of the current chord (Shift: a full beat)'],
      ['R', 'Up strum across the strings of the current chord (Shift: a full beat)'],
      ['S', 'Switch new strums between harsh and soft'],
      ['E', 'Arpeggio up across the strings of the current chord (Shift: a full beat)'],
      ['T', 'Arpeggio down across the strings of the current chord (Shift: a full beat)'],
      ['Right-click a strum', 'Make it soft or harsh, or set the strings it starts and stops on (a low strum starts on 6 and stops on 3, say)'],
      ['Q', 'Rest for one step (Shift: a full beat)'],
      ['Enter', 'Move on without adding anything'],
      ['Delete, Backspace', 'Remove the note at the cursor'],
      ['Right-click a note', 'Hammer-on, pull-off, slide, bend, vibrato or tie'],
      ['Right-click three selected notes', 'Make triplet: the three notes (each starting at a different time) become thirds of a beat, beginning where the first one starts, and are drawn beamed together under a 3'],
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
      ['Enter', 'Move on by one step without adding anything'],
      ['Delete, Backspace', 'Remove the note at the cursor'],
      ['Right-click a note', 'Tie it to the next note'],
    ],
  },
  lyrics: {
    title: 'Lyrics',
    about: 'Words sit on the beat where you type them. Confirming a word moves the cursor on by one step, so you can sing through the part.',
    keys: [
      ['Any letter, Enter', 'Start typing a word at the cursor'],
      ['X', 'Open an empty word box at the cursor, like Enter'],
      ['Enter, Tab', 'Confirm the word and move on by one step'],
      ['Escape', 'Cancel'],
      ['Delete, Backspace', 'Remove the word at the cursor'],
    ],
  },
};

HELP.basic = {
  title: 'Basics',
  about: 'A basic is a picking or strumming pattern that repeats while a chord lasts. Each row is a lane: the label on the left says which strings that lane plays, and you place notes on the lanes in time. Using the basic on a chord fills the variables in with strings.',
  sections: [
    ['Variables', [
      ['x, y', 'Names for strings that are chosen each time the basic is used. Separate them with commas'],
      ['x?', 'An optional variable: it may be left empty when the basic is used'],
    ]],
    ['Lane labels', [
      ['R', 'The root string of the chord'],
      ['1 – 6', 'One fixed string'],
      ['x', 'A variable you declared above; each one has its own colour'],
      ['x-1, R+2', 'A string counted from another. If x is 2, x-1 is 1. Strings beyond 1 to 6 are skipped'],
      ['R&x&3', 'Several together: join them with &'],
      ['1~R', 'Every string from the first to the root; R~1 is the same. Either end can be a variable'],
      ['-R&x', 'Every string of the chord except those: start with -'],
    ]],
  ],
  keys: [
    ['O I J N B', 'A note on lanes 1 to 5 at the cursor. Hold several and release together to play them as one'],
    ['Space, X', 'A note on the selected lane at the cursor (Shift: a full beat)'],
    ['Shift with a note key', 'Full beat instead of the step'],
    ['V', 'Down strum from the first lane to the last (Shift: a full beat)'],
    ['R', 'Up strum from the last lane to the first (Shift: a full beat)'],
    ['S', 'Switch new strums between harsh and soft'],
    ['E', 'Arpeggio up from the last lane to the first (Shift: a full beat)'],
    ['T', 'Arpeggio down from the first lane to the last (Shift: a full beat)'],
    ['-', 'Hold the previous note for one more step'],
    ['Enter', 'Move on without adding anything'],
    ['Delete, Backspace', 'Remove the note or strum at the cursor'],
    ['Right-click a strum', 'Make it soft or harsh, set the lanes it starts and stops on, or delete it'],
    ['Right-click three selected notes', 'Make triplet: the three notes (each starting at a different time) become thirds of a beat, beginning where the first one starts. The triplet has to fit inside the basic'],
  ],
};

const list = rows => h('dl', { class: 'keys' }, rows.flatMap(([key, text]) => [h('dt', {}, h('kbd', {}, key)), h('dd', {}, text)]));

export function showToolHelp(tool) {
  const { title, about, keys, sections = [] } = HELP[tool];
  openModal({
    label: `${title} help`,
    content: h('div', { class: 'form' },
      h('h2', { class: 'form-title' }, title),
      h('p', { class: 'form-text' }, about),
      ...sections.flatMap(([heading, rows]) => [h('h3', { class: 'help-heading' }, heading), list(rows)]),
      h('h3', { class: 'help-heading' }, 'In this tool'),
      list(keys),
      h('h3', { class: 'help-heading' }, 'Everywhere'),
      list(tool === 'basic' || tool === 'lyrics' ? MOVING : [...MOVING, CHORD_HERE])),
  });
}
