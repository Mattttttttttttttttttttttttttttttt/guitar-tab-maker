import { compareChords } from './model.js';

/* Built-in chords for searching: twelve roots, eight kinds, Cadd9 and G/F# */

const ROOTS = [
  { name: 'C', semitone: 0 },
  { name: 'C#', semitone: 1, alias: 'Db' },
  { name: 'D', semitone: 2 },
  { name: 'Eb', semitone: 3, alias: 'D#' },
  { name: 'E', semitone: 4 },
  { name: 'F', semitone: 5 },
  { name: 'F#', semitone: 6, alias: 'Gb' },
  { name: 'G', semitone: 7 },
  { name: 'Ab', semitone: 8, alias: 'G#' },
  { name: 'A', semitone: 9 },
  { name: 'Bb', semitone: 10, alias: 'A#' },
  { name: 'B', semitone: 11 },
];

/* Movable shapes, written low string to high string, relative to the barre fret */
const TYPES = ['', 'm', '6', '7', 'maj7', 'm7', 'sus2', 'sus4'];
const SHAPES = {
  '': { e: [0, 2, 2, 1, 0, 0], a: [null, 0, 2, 2, 2, 0] },
  m: { e: [0, 2, 2, 0, 0, 0], a: [null, 0, 2, 2, 1, 0] },
  6: { e: [0, 2, 2, 1, 2, 0], a: [null, 0, 2, 2, 2, 2] },
  7: { e: [0, 2, 0, 1, 0, 0], a: [null, 0, 2, 0, 2, 0] },
  maj7: { e: [0, 2, 1, 1, 0, 0], a: [null, 0, 2, 1, 2, 0] },
  m7: { e: [0, 2, 0, 0, 0, 0], a: [null, 0, 2, 0, 1, 0] },
  sus2: { e: [0, 2, 4, 4, 0, 0], a: [null, 0, 2, 2, 0, 0] },
  sus4: { e: [0, 2, 2, 2, 0, 0], a: [null, 0, 2, 2, 3, 0] },
};

/* Open and chosen layouts, low string to high string; x is a muted string */
const FIXED = {
  C: 'x32010', D: 'xx0232', E: '022100', G: '320003', A: 'x02220',
  Am: 'x02210', Dm: 'xx0231', Em: '022000',
  C6: 'x32210', D6: 'xx0202', E6: '022120', G6: '320000', A6: 'x02222',
  C7: 'x32310', D7: 'xx0212', E7: '020100', G7: '320001', A7: 'x02020', B7: 'x21202',
  Cmaj7: 'x32000', Dmaj7: 'xx0222', Emaj7: '021100', Fmaj7: '133210', Gmaj7: '320002', Amaj7: 'x02120',
  Am7: 'x02010', Dm7: 'xx0211', Em7: '022030', Bm7: 'x24232',
  Csus2: 'x30013', Dsus2: 'xx0230', Esus2: '024400', Asus2: 'x02200',
  Csus4: 'x33011', Dsus4: 'xx0233', Esus4: '022200', Gsus4: '3x0013', Asus4: 'x02230',
};

const parse = text => [...text].map(c => (c === 'x' ? null : Number(c))).reverse();

function movable(root, type) {
  const eFret = (root.semitone - 4 + 12) % 12;
  const aFret = (root.semitone - 9 + 12) % 12;
  const useE = eFret <= aFret;
  const base = useE ? eFret : aFret;
  return SHAPES[type][useE ? 'e' : 'a'].map(f => (f == null ? null : f + base)).reverse();
}

function build() {
  const chords = [];
  for (const root of ROOTS) {
    for (const type of TYPES) {
      const name = `${root.name}${type}`;
      const frets = FIXED[name] ? parse(FIXED[name]) : movable(root, type);
      chords.push({
        id: `chord-${name.toLowerCase().replace('#', 's')}`,
        name,
        alias: root.alias && `${root.alias}${type}`,
        frets,
        root: frets.findLastIndex(f => f != null) + 1,
      });
    }
    if (root.name === 'C') {
      chords.push({ id: 'chord-cadd9', name: 'Cadd9', frets: parse('x32030'), root: 5 });
    }
    if (root.name === 'G') {
      chords.push({ id: 'chord-g-over-fs', name: 'G/F#', frets: parse('2x0003'), root: 6 });
    }
  }
  return chords;
}

export const CHORD_CATALOG = build();

const normal = text => text.toLowerCase().replace(/\s+/g, '');
const ALIASES = new Map(CHORD_CATALOG.filter(chord => chord.alias).map(chord => [chord.id, chord.alias]));

/*
 * Chords from `pool` whose name or flat/sharp alias starts with the query.
 * An exact name comes first, then the usual chord order.
 */
export function searchChords(query, pool = CHORD_CATALOG) {
  const q = normal(query);
  if (!q) return [];
  const names = chord => [chord.name, chord.alias ?? ALIASES.get(chord.id)].filter(Boolean).map(normal);
  const exact = chord => names(chord).includes(q);
  return pool
    .filter(chord => names(chord).some(n => n.startsWith(q)))
    .sort((a, b) => Number(exact(b)) - Number(exact(a)) || compareChords(a, b));
}
