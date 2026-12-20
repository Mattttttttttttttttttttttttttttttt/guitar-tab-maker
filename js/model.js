import { BASIC_CATALOG } from './basic-catalog.js';

export const STRINGS = [1, 2, 3, 4, 5, 6];

/* A typed strum covers the strings between its start and stop, or all of them */
export function strumStrings(note, strings) {
  if (note.from == null || note.to == null) return strings;
  const lo = Math.min(note.from, note.to);
  const hi = Math.max(note.from, note.to);
  return strings.filter(s => s >= lo && s <= hi);
}
export const PART_KINDS = ['intro', 'verse', 'pre-chorus', 'chorus', 'post-chorus', 'bridge', 'interlude', 'outro', 'other'];
/* A lyric containing this ends its line in the basic view, and is never printed */
export const LINE_BREAK = '^';
export const DEFAULT_TUNING = ['E', 'B', 'G', 'D', 'A', 'E'];

export const TAB_VERSION = 2;
const EPS = 1e-9;

export const clone = value => structuredClone(value);

export function uid(prefix) {
  return `${prefix}-${Math.random().toString(36).slice(2, 8)}`;
}

/* ── Defaults ── */

const DEFAULT_CHORDS = [
  { id: 'chord-c', name: 'C', frets: [0, 1, 0, 2, 3, null], root: 5 },
  { id: 'chord-g', name: 'G', frets: [3, 0, 0, 0, 2, 3], root: 6 },
  { id: 'chord-am', name: 'Am', frets: [0, 1, 2, 2, 0, null], root: 5 },
  { id: 'chord-f', name: 'F', frets: [1, 1, 2, 3, 3, 1], root: 6 },
];

export const defaultBasics = () => clone(BASIC_CATALOG).sort(compareNames);

export function defaultLibrary() {
  return { v: 1, chords: clone(DEFAULT_CHORDS).sort(compareChords), progressions: [], basics: defaultBasics() };
}

export function emptyTab(library) {
  const lib = clone(library);
  return {
    v: TAB_VERSION,
    title: '',
    artist: '',
    tuning: [...DEFAULT_TUNING],
    timeSignature: [4, 4],
    capo: '',
    key: '',
    chords: lib.chords,
    progressions: lib.progressions,
    basics: lib.basics,
    parts: [],
  };
}

/* ── Metadata helpers ── */

export function isValidCapo(text) {
  const value = text.trim();
  if (!value) return true;
  return value.split(',').every(item => {
    const part = item.trim();
    if (/^\d{1,2}$/.test(part)) return true;
    const range = part.match(/^(\d{1,2})-(\d{1,2})$/);
    return !!range && Number(range[1]) <= Number(range[2]);
  });
}

export const beatsPerBar = timeSignature => timeSignature[0];

const SMALLEST_STEP = 0.25;
const DISPLAY_DECIMALS = 3;

function contentEnd(part) {
  const spans = [...part.chords, ...part.notes, ...(part.melody ?? [])].map(item => item.at + item.dur);
  const lyrics = (part.lyrics ?? []).map(lyric => lyric.at + SMALLEST_STEP);
  return Math.max(0, ...spans, ...lyrics);
}

/* A part is as long as what has been written into it */
const writtenBars = (tab, part) => Math.ceil((contentEnd(part) - EPS) / beatsPerBar(part.timeSignature || tab.timeSignature));

export function partBars(tab, part) {
  return Math.max(1, writtenBars(tab, part));
}

const MIN_EDITOR_BARS = 4;

/* The editor shows one empty bar after the written ones, and never fewer than four bars */
export function partLength(tab, part) {
  return Math.max(MIN_EDITOR_BARS, writtenBars(tab, part) + 1) * beatsPerBar(part.timeSignature || tab.timeSignature);
}

export function partLabel(part) {
  const kind = part.kind[0].toUpperCase() + part.kind.slice(1);
  return part.number ? `${kind} ${part.number}` : kind;
}

export function isPlayed(chord, string) {
  return chord.frets[string - 1] != null;
}

export function chordAt(part, beat) {
  let found = null;
  for (const event of part.chords) {
    if (event.at <= beat + EPS && (!found || event.at >= found.at)) found = event;
  }
  return found;
}

/* ── Basic expansion ── */

function resolveAtom(atom, chord, bindings) {
  if (atom.range) {
    const ends = atom.range.flatMap(end => resolveAtom(end, chord, bindings));
    if (!ends.length) return [];
    const [low, high] = [Math.min(...ends), Math.max(...ends)];
    return STRINGS.filter(s => s >= low && s <= high && isPlayed(chord, s));
  }
  if (atom.add !== undefined) {
    return resolveAtom(atom.base, chord, bindings).map(s => s + atom.add).filter(s => STRINGS.includes(s));
  }
  if (typeof atom === 'string' && atom.startsWith('$')) {
    return (bindings[atom.slice(1)] || []).flatMap(inner => resolveAtom(inner, chord, {}));
  }
  return atom === 'R' ? [chord.root] : [atom];
}

function resolveLane(selector, chord, bindings) {
  if (selector.of) {
    return [...new Set(selector.of.flatMap(atom => resolveAtom(atom, chord, bindings)))];
  }
  const excluded = new Set(selector.except.flatMap(atom => resolveAtom(atom, chord, bindings)));
  return STRINGS.filter(s => !excluded.has(s) && isPlayed(chord, s));
}

function laneRange(from, to) {
  const lanes = [];
  const step = from <= to ? 1 : -1;
  for (let i = from; i !== to + step; i += step) lanes.push(i);
  return lanes;
}

/* A strum names its direction; older ones imply it from the lanes it runs between */
export const strumDirection = event => event.dir ?? (event.from <= event.to ? 'down' : 'up');

const isSingleStringLane = selector => selector?.of?.length === 1
  && (selector.of[0] === 'R' || (Number.isInteger(selector.of[0]) && selector.of[0] >= 1 && selector.of[0] <= 6));

/* The notes a basic writes over a chord, in the form of notes typed by hand */
export function expandBasic({ basic, args, chord, start, dur, phase }) {
  const notes = [];
  const techniques = [];
  const warnings = [];
  if (!(basic.length > 0)) return { notes, techniques, warnings: [`Basic ${basic.name} has no length.`] };

  const bindings = Object.fromEntries(basic.params.map((p, i) => [p, args[i] || []]));
  basic.params.forEach((p, i) => {
    if (!args[i]?.length && !basic.optional?.includes(p)) warnings.push(`Basic ${basic.name}: parameter ${p} has no value.`);
  });

  const continued = phase !== undefined;
  const loops = continued ? Math.ceil((phase + dur) / basic.length - EPS) : Math.floor(dur / basic.length + EPS);
  if (!continued && Math.abs(dur / basic.length - Math.round(dur / basic.length)) > EPS) {
    warnings.push(`${chord.name} lasts ${dur} beats, which is not a multiple of ${basic.name}'s ${basic.length}.`);
  }

  const unplayed = new Set();
  const play = (strings, at, length, { strum, soft, arp, fret } = {}) => {
    const played = strings.filter(string => {
      if (fret != null || isPlayed(chord, string)) return true;
      unplayed.add(string);
      return false;
    });
    if (strum && played.length > 1) {
      const low = Math.min(...played);
      const high = Math.max(...played);
      const down = strum === 'down';
      notes.push({
        at, dur: length, strum,
        ...(low === 1 && high === 6 ? {} : { from: down ? low : high, to: down ? high : low }),
        ...(soft && { soft }), ...(arp && { arp }),
      });
      return;
    }
    for (const string of played) notes.push({ at, dur: length, string, ...(fret != null && { fret }) });
  };

  for (let loop = 0; loop < loops; loop++) {
    const base = start - (phase ?? 0) + loop * basic.length;
    for (const event of basic.events) {
      const at = base + event.at;
      if (continued && (at < start - EPS || at >= start + dur - EPS)) continue;
      if (event.kind === 'rest') {
        notes.push({ at, dur: event.dur, string: null, rest: true });
      } else if (event.kind === 'pluck') {
        const lane = basic.lanes[event.lane];
        const fret = isSingleStringLane(lane) ? event.fret : undefined;
        const strings = resolveLane(lane, chord, bindings);
        play(strings, at, event.dur, { fret });
        if (event.technique && isSingleStringLane(lane) && strings.length === 1) {
          techniques.push({ at, string: strings[0], type: event.technique });
        }
      } else {
        const strings = [...new Set(laneRange(event.from, event.to)
          .flatMap(i => resolveLane(basic.lanes[i], chord, bindings)))];
        play(strings, at, event.dur, {
          strum: strumDirection(event), soft: event.soft, arp: event.arp,
        });
      }
    }
  }

  for (const string of unplayed) {
    warnings.push(`Basic ${basic.name}: string ${string} is not played in ${chord.name}.`);
  }
  return { notes, techniques, warnings };
}

/* ── Part resolution ── */

const byTime = (a, b) => a.at - b.at || a.string - b.string;

function checkTechnique(technique, notes) {
  const target = notes.find(n => n.string === technique.string && Math.abs(n.at - technique.at) < EPS);
  if (!target) return { message: `No note on string ${technique.string} for this ${technique.type}.` };
  if (!['hammer', 'pull', 'slide', 'tie'].includes(technique.type)) return { resolved: { ...technique } };

  const previous = notes
    .filter(n => n.fret != null && n.string === technique.string && n.at < technique.at - EPS)
    .sort(byTime)
    .pop();
  if (!previous) return { message: `A ${technique.type} needs a previous note on string ${technique.string}.` };
  if (target.fret == null) return { message: `A ${technique.type} needs a fretted note on string ${technique.string}.` };

  const from = previous.fret;
  const to = target.fret;
  const valid = technique.type === 'hammer' ? from < to
    : technique.type === 'pull' ? from > to
    : technique.type === 'slide' ? from !== to
    : from === to;
  if (!valid) return { message: `${technique.type[0].toUpperCase() + technique.type.slice(1)} from fret ${from} to ${to} is not possible.` };
  return { resolved: { ...technique, from, to, fromAt: previous.at } };
}

/* The notes a strum plays on a chord, one per string */
function strumNotes(note, chord) {
  return strumStrings(note, STRINGS).filter(string => isPlayed(chord, string)).map(string => ({
    at: note.at, dur: note.dur, string, fret: chord.frets[string - 1], explicit: false, strum: note.strum,
    ...(note.soft && { soft: true }), ...(note.arp && { arp: true }),
  }));
}

/* What typed entries play, one note per string */
function resolveTyped(tab, part, warn) {
  const chords = new Map(tab.chords.map(c => [c.id, c]));
  const notes = [];
  const chordless = [];
  for (const note of part.notes) {
    if (note.rest) continue;
    const event = chordAt(part, note.at);
    const chord = event && chords.get(event.chord);
    if (note.strum) {
      if (!chord) { warn('A strum needs a chord above it.', note.at); continue; }
      notes.push(...strumNotes(note, chord));
      continue;
    }
    const string = note.string === 'R' ? chord?.root : note.string;
    if (!string) { chordless.push(note); continue; }
    const fret = note.fret ?? chord?.frets[string - 1] ?? null;
    if (fret == null && chord) warn(`String ${string} has no fret here.`, note.at);
    else if (fret == null) chordless.push(note);
    notes.push({ at: note.at, dur: note.dur, string, fret, explicit: note.fret != null });
  }
  if (chordless.length) {
    const count = chordless.length;
    warn(`${partLabel(part)}: ${count} ${count === 1 ? '× note has' : '× notes have'} no chord above ${count === 1 ? 'it' : 'them'}.`, chordless[0].at);
  }
  return notes;
}

const rounded = beats => beats.toFixed(6);
const signature = n => [rounded(n.at), rounded(n.dur), n.rest ? 'rest' : n.string, n.fret, n.strum ?? '', n.soft ? 1 : 0, n.arp ? 1 : 0].join('|');

/*
 * The basic whose notes fill a chord exactly as written: the one the chord was given,
 * or any basic without variables. A basic is only a marker for a pattern; the notes belong to the part.
 */
function matchBasic(tab, part, event, notes) {
  const chord = tab.chords.find(c => c.id === event.chord);
  const end = event.at + event.dur;
  if (!chord) return null;

  const inside = n => n.at >= event.at - EPS && n.at < end - EPS;
  const written = [...notes.filter(inside), ...part.notes.filter(n => n.rest && inside(n))].map(signature).sort().join();
  const candidates = [
    ...(event.basic ? [event.basic] : []),
    ...tab.basics.filter(b => !b.params.length).map(b => ({ id: b.id, args: [] })),
  ];
  for (const { id, args } of candidates) {
    const basic = tab.basics.find(b => b.id === id);
    if (!basic) continue;
    const result = expandBasic({ basic, args, chord, start: event.at, dur: event.dur, phase: event.phase });
    const expected = result.notes.flatMap(n => (n.rest ? [n] : n.strum ? strumNotes(n, chord) : [{
      at: n.at, dur: n.dur, string: n.string, fret: n.fret ?? chord.frets[n.string - 1],
    }])).map(signature).sort().join();
    if (expected && expected === written) return { basic, warnings: result.warnings };
  }
  return null;
}

export function resolvePart(tab, part) {
  const chords = new Map(tab.chords.map(c => [c.id, c]));
  const warnings = [];
  const warn = (message, at) => warnings.push({ message, partId: part.id, at });

  for (const event of part.chords) {
    if (!chords.has(event.chord)) warn('A chord event refers to a missing chord.', event.at);
    else if (event.basic && !tab.basics.some(b => b.id === event.basic.id)) warn(`${chords.get(event.chord).name} refers to a missing basic.`, event.at);
  }

  const notes = resolveTyped(tab, part, warn).sort(byTime);

  for (const string of STRINGS) {
    const onString = notes.filter(n => n.string === string);
    for (let i = 1; i < onString.length; i++) {
      const prev = onString[i - 1];
      if (onString[i].at < prev.at + prev.dur - EPS && onString[i].at > prev.at + EPS && onString[i].fret !== prev.fret) {
        warn(`Notes overlap on string ${string}.`, onString[i].at);
      }
    }
  }

  const stamps = new Map();
  for (const event of part.chords) {
    const match = matchBasic(tab, part, event, notes);
    if (!match) continue;
    stamps.set(event, match.basic);
    match.warnings.forEach(message => warn(message, event.at));
  }

  const techniques = [];
  for (const technique of part.techniques) {
    const { message, resolved } = checkTechnique(technique, notes);
    if (message) warn(message, technique.at);
    else techniques.push(resolved);
  }
  warnBarCoverage(tab, part, notes, warn);
  return { notes, techniques, warnings, stamps };
}

/* ── Tabs written before basics became ordinary notes ── */

export function upgradeTab(tab) {
  if (tab.v !== 1) return tab;
  tab.v = TAB_VERSION;
  const chords = new Map(tab.chords.map(c => [c.id, c]));
  const basics = new Map(tab.basics.map(b => [b.id, b]));
  for (const part of tab.parts) {
    part.techniques ??= [];
    const typed = resolveTyped(tab, { ...part, notes: part.notes.filter(n => !n.omit) }, () => {});
    const silenced = (string, at) => part.notes.some(n => (n.omit && n.string === string && Math.abs(n.at - at) < EPS)
      || (n.rest && at >= n.at - EPS && at < n.at + n.dur - EPS))
      || typed.some(n => n.string === string && Math.abs(n.at - at) < EPS);
    const written = [];
    for (const event of part.chords) {
      const chord = chords.get(event.chord);
      const basic = event.basic && basics.get(event.basic.id);
      if (!chord || !basic) continue;
      const expanded = expandBasic({ basic, args: event.basic.args, chord, start: event.at, dur: event.dur });
      for (const note of expanded.notes) {
        if (!note.strum) {
          if (!silenced(note.string, note.at)) written.push(note);
          continue;
        }
        const kept = strumNotes(note, chord).map(n => n.string).filter(string => !silenced(string, note.at));
        if (kept.length === strumNotes(note, chord).length) written.push(note);
        else if (kept.length > 1) {
          const low = Math.min(...kept);
          const high = Math.max(...kept);
          const down = note.strum === 'down';
          written.push({ ...note, from: down ? low : high, to: down ? high : low });
        } else {
          kept.forEach(string => written.push({ at: note.at, dur: note.dur, string }));
        }
      }
      part.techniques.push(...expanded.techniques.filter(technique => !silenced(technique.string, technique.at)));
    }
    part.notes = [...part.notes, ...written].sort((a, b) => a.at - b.at);
    part.techniques.sort(byTime);
  }
  return tab;
}

function coveredBeats(spans, start, end) {
  let total = 0;
  let reach = start;
  for (const [from, to] of [...spans].sort((a, b) => a[0] - b[0])) {
    const clippedFrom = Math.max(from, reach, start);
    const clippedTo = Math.min(to, end);
    if (clippedTo > clippedFrom) total += clippedTo - clippedFrom;
    reach = Math.max(reach, clippedTo);
  }
  return total;
}

function warnBarCoverage(tab, part, notes, warn) {
  const perBar = beatsPerBar(part.timeSignature || tab.timeSignature);
  const rests = part.notes.filter(n => n.rest);
  const layers = [
    ['guitar part', [...notes, ...rests].map(n => [n.at, n.at + n.dur])],
    ['melody', (part.melody ?? []).map(m => [m.at, m.at + m.dur])],
  ];
  for (const [name, spans] of layers) {
    if (!spans.length) continue;
    const filledBeats = Array.from({ length: partBars(tab, part) }, (_, bar) => coveredBeats(spans, bar * perBar, (bar + 1) * perBar));
    const lastUsed = filledBeats.findLastIndex(filled => filled > EPS);
    for (let bar = 0; bar <= lastUsed; bar++) {
      const filled = filledBeats[bar];
      if (filled < perBar - EPS) {
        warn(`${partLabel(part)}, bar ${bar + 1}: the ${name} fills ${Number(filled.toFixed(DISPLAY_DECIMALS))} of ${perBar} beats.`, bar * perBar);
      }
    }
  }
}

export function validateTab(tab) {
  const warnings = [];
  if (!isValidCapo(tab.capo || '')) warnings.push({ message: 'Capo must look like "0,7" or "1-3".' });
  for (const chord of tab.chords) {
    if (chord.frets.length !== STRINGS.length || !isPlayed(chord, chord.root)) {
      warnings.push({ message: `Chord ${chord.name}: the root must be a played string.`, chordId: chord.id });
    }
  }
  for (const part of tab.parts) warnings.push(...resolvePart(tab, part).warnings);
  return warnings;
}

/* ── Usage lookup, for blocking deletes ── */

export function findUsages(tab, kind, id) {
  const usages = [];
  if (kind === 'chord') {
    for (const p of tab.progressions) {
      if (p.steps.some(s => s.chord === id)) usages.push(`Progression ${p.name}`);
    }
  }
  for (const part of tab.parts) {
    const count = part.chords.filter(e => (kind === 'chord' ? e.chord === id : e.basic?.id === id)).length;
    if (count) usages.push(`${partLabel(part)} (${count})`);
  }
  return usages;
}

/* ── Order ── */

export const compareNames = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });


const ACCIDENTAL_RANK = { '': 0, '#': 1, b: 2 };
const QUALITY_RANK = { '': 0, m: 1, min: 1, maj: 2 };

function chordSortKey(name) {
  const [base, ...rest] = name.split('/');
  const match = base.match(/^([A-G])([#b]?)(.*)$/);
  if (!match) return null;
  const [, letter, accidental, suffix] = match;
  const key = { letter, accidental: ACCIDENTAL_RANK[accidental], slash: rest.length > 0, suffix, category: 2, number: 0, quality: 0 };
  const main = suffix.match(/^(m|min|maj)?(\d+)?$/);
  const sus = suffix.match(/^sus(\d+)?$/);
  if (main) Object.assign(key, { category: 0, quality: QUALITY_RANK[main[1] ?? ''], number: Number(main[2] ?? 0) });
  else if (sus) Object.assign(key, { category: 1, number: Number(sus[1] ?? 0) });
  return key;
}

const text = (a, b) => a.localeCompare(b, undefined, { numeric: true });

/* Base note, then slash chords last, then major/minor by number, then sus, then the rest */
export function compareChords(a, b) {
  const x = chordSortKey(a.name);
  const y = chordSortKey(b.name);
  if (!x || !y) return Number(!x) - Number(!y) || text(a.name, b.name);
  return text(x.letter, y.letter) || x.accidental - y.accidental || Number(x.slash) - Number(y.slash)
    || (x.slash ? text(a.name, b.name) : 0)
    || x.category - y.category || x.number - y.number || x.quality - y.quality
    || text(x.suffix, y.suffix);
}
