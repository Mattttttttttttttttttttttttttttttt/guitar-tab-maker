import { onTrack } from './track.js';
import { STRINGS, chordAt, compareChords, compareNames, expandBasic, resolvePart, strumStrings, uid } from '../model.js';

const EPS = 1e-9;
export const STEP = 0.25;
export const THIRD = 1 / 3;
const NUMBERED_KINDS = ['verse', 'chorus', 'pre-chorus', 'post-chorus', 'bridge'];

const same = (a, b) => Math.abs(a - b) < EPS;
const byAt = (a, b) => a.at - b.at;

export const snap = at => Math.round(at / STEP) * STEP;

export function stringOf(tab, part, note) {
  if (note.string !== 'R') return note.string;
  const event = chordAt(part, note.at);
  return tab.chords.find(c => c.id === event?.chord)?.root ?? null;
}

/* ── Guitar ── */

const reach = note => note.at + note.dur;
const rowsOf = (tab, part, note) => (note.rest ? STRINGS : note.strum ? strumStrings(note, STRINGS) : [stringOf(tab, part, note)]);
const coversAt = (note, at) => note.at <= at + EPS && at < reach(note) - EPS;

function discard(tab, part, notes) {
  for (const note of notes) {
    const string = stringOf(tab, part, note);
    part.techniques = part.techniques.filter(t => !(same(t.at, note.at) && t.string === string));
  }
  part.notes = part.notes.filter(n => !notes.includes(n));
}

/*
 * Two notes never share a string at the same time. What lies in the way of a claimed stretch is squeezed out of it:
 * what began before the stretch is cut short, what began inside it is pushed back behind it.
 * A rest has no attack, so one that surrounds the stretch keeps both of its sides.
 */
function squeeze(tab, part, claim, except = null) {
  const end = claim.at + claim.dur;
  const doomed = [];
  const added = [];
  for (const note of part.notes) {
    const inTheWay = note !== except && note.at < end - EPS && reach(note) > claim.at + EPS
      && rowsOf(tab, part, note).some(row => claim.rows.includes(row));
    if (!inTheWay) continue;
    const finish = reach(note);
    if (note.at < claim.at - EPS) {
      note.dur = claim.at - note.at;
      if (note.rest && finish > end + EPS) added.push({ at: end, dur: finish - end, string: null, rest: true });
    } else if (finish > end + EPS) {
      const string = stringOf(tab, part, note);
      for (const technique of part.techniques) {
        if (same(technique.at, note.at) && technique.string === string) technique.at = end;
      }
      note.at = end;
      note.dur = finish - end;
    } else {
      doomed.push(note);
    }
  }
  discard(tab, part, doomed);
  part.notes.push(...added);
  part.notes.sort(byAt);
  part.techniques.sort(byAt);
}

/* A note replaces what starts with it and squeezes out what it overlaps */
function claim(tab, part, note) {
  const rows = rowsOf(tab, part, note);
  discard(tab, part, part.notes.filter(n => n !== note && same(n.at, note.at) && rowsOf(tab, part, n).some(row => rows.includes(row))));
  squeeze(tab, part, { at: note.at, dur: note.dur, rows }, note);
}

function place(tab, part, note) {
  claim(tab, part, note);
  part.notes.push(note);
  part.notes.sort(byAt);
}

/* A strum covers the strings between its start and stop; no range means all of them */
export function setStrumRange(tab, part, at, range) {
  const strum = part.notes.find(n => n.strum && same(n.at, at));
  if (range) [strum.from, strum.to] = range;
  else { delete strum.from; delete strum.to; }
  claim(tab, part, strum);
}

export const putNote = place;
export const putRest = (tab, part, at, dur) => place(tab, part, { at, dur, string: null, rest: true });
export const putStrum = (tab, part, at, dur, strum, soft, arp) =>
  place(tab, part, { at, dur, strum, ...(soft && { soft }), ...(arp && { arp }) });

export function removeNotes(tab, part, at, string) {
  const removed = part.notes.filter(n => same(n.at, at) && (string == null || stringOf(tab, part, n) === string));
  discard(tab, part, removed);
  return removed.length;
}

/*
 * Delete cuts a held note short when the cursor is in its middle, and removes it when the cursor is at its start.
 * Notes on the cursor's track are the ones; with none there, every held note is.
 */
export function trimAt(tab, part, at, string) {
  const targets = onTrack(part.notes.filter(n => coversAt(n, at)), ...trackTests(tab, part, string));
  discard(tab, part, targets.filter(n => n.at >= at - EPS));
  for (const note of targets) if (note.at < at - EPS) note.dur = at - note.at;
}

const trackTests = (tab, part, string) => [
  n => !n.strum && !n.rest && stringOf(tab, part, n) === string,
  n => rowsOf(tab, part, n).includes(string),
];

/*
 * Holding a note longer pushes back whatever followed it.
 * With a selection only the selected notes are held. Otherwise the notes ending at the cursor on its track are,
 * or all of them when none is.
 */
function extensionTargets(tab, part, at, by, length, { selected, string }) {
  const growable = part.notes
    .filter(n => same(reach(n), at))
    .filter(n => Math.min(n.dur + by, length - n.at) > n.dur + EPS);
  if (selected) return growable.filter(note => selected.some(item => item.slot === slotOf(tab, part, note) && same(item.at, note.at)));
  return onTrack(growable, ...trackTests(tab, part, string));
}

export const canExtendNotes = (...args) => extensionTargets(...args).length > 0;

export function extendNotes(tab, part, at, by, length, options) {
  for (const note of extensionTargets(tab, part, at, by, length, options)) {
    const dur = Math.min(note.dur + by, length - note.at);
    squeeze(tab, part, { at, dur: dur - note.dur, rows: rowsOf(tab, part, note) }, note);
    note.dur = dur;
  }
}

export function setTechnique(part, at, string, type) {
  clearTechnique(part, at, string);
  part.techniques.push({ at, string, type });
  part.techniques.sort(byAt);
}

export function clearTechnique(part, at, string) {
  part.techniques = part.techniques.filter(t => !(same(t.at, at) && t.string === string));
}

/* ── Melody ── */

export function putMelody(part, note) {
  const end = note.at + note.dur;
  part.melody = part.melody.flatMap(m => {
    const mEnd = m.at + m.dur;
    if (mEnd <= note.at + EPS || m.at >= end - EPS) return [m];
    if (m.at < note.at - EPS) {
      const { tie, ...rest } = m;
      return [{ ...rest, dur: note.at - m.at }];
    }
    if (mEnd > end + EPS) return [{ ...m, at: end, dur: mEnd - end }];
    return [];
  });
  part.melody.push(note);
  part.melody.sort(byAt);
}

export function melodyAt(part, at) {
  return part.melody.find(m => m.at <= at + EPS && at < m.at + m.dur - EPS) ?? null;
}

export function removeMelody(part, at) {
  const target = melodyAt(part, at);
  if (target) part.melody = part.melody.filter(m => m !== target);
  return !!target;
}

/* Delete cuts a held melody note short when the cursor is in its middle */
export function trimMelody(part, at) {
  const target = melodyAt(part, at);
  if (!target) return;
  if (target.at < at - EPS) {
    target.dur = at - target.at;
    delete target.tie;
  } else {
    part.melody = part.melody.filter(m => m !== target);
  }
}

export function canExtendMelody(part, at, by, length) {
  const previous = part.melody.find(m => same(m.at + m.dur, at));
  return !!previous && Math.min(previous.dur + by, length - previous.at) > previous.dur + EPS;
}

export function extendMelody(part, at, by, length) {
  const previous = part.melody.find(m => same(m.at + m.dur, at));
  if (!previous) return false;
  part.melody = part.melody.filter(m => m !== previous);
  putMelody(part, { ...previous, dur: Math.min(previous.dur + by, length - previous.at) });
  return true;
}

/* ── Lyrics ── */

export function putLyric(part, at, text) {
  part.lyrics = part.lyrics.filter(l => !same(l.at, at));
  if (text.trim()) part.lyrics.push({ at, text: text.trim() });
  part.lyrics.sort(byAt);
}

/* ── Chord events ── */

function clearSpan(part, from, to) {
  const inside = item => item.at >= from - EPS && item.at < to - EPS;
  part.notes = part.notes.filter(n => !inside(n));
  part.techniques = part.techniques.filter(t => !inside(t));
}

/* A basic is written into the part as ordinary notes, replacing whatever the chord spans */
function writeBasic(tab, part, event, previousDur = event.dur) {
  clearSpan(part, event.at, event.at + Math.max(event.dur, previousDur));
  const chord = tab.chords.find(c => c.id === event.chord);
  const basic = tab.basics.find(b => b.id === event.basic?.id);
  if (!chord || !basic) return;
  if (event.phase === undefined) squeeze(tab, part, { at: event.at, dur: event.dur, rows: STRINGS });
  const expanded = expandBasic({ basic, args: event.basic.args, chord, start: event.at, dur: event.dur, phase: event.phase });
  part.notes.push(...expanded.notes);
  part.techniques.push(...expanded.techniques);
  part.notes.sort(byAt);
  part.techniques.sort(byAt);
}

/* Whether the notes under a chord are still exactly what its basic wrote */
const unedited = (tab, part) => {
  const { stamps } = resolvePart(tab, part);
  return event => !!event.basic && stamps.has(event);
};

export function setChordBasic(tab, part, event, basic) {
  const wasUnedited = unedited(tab, part)(event);
  event.basic = basic;
  if (basic) writeBasic(tab, part, event);
  else if (wasUnedited) clearSpan(part, event.at, event.at + event.dur);
}

export function putChordEvent(tab, part, event) {
  const isUnedited = unedited(tab, part);
  const before = new Map(part.chords.map(e => [e, { dur: e.dur, unedited: isUnedited(e) }]));
  const previous = part.chords.find(e => same(e.at, event.at));
  part.chords = part.chords.filter(e => e !== previous);
  for (const e of part.chords) {
    if (e.at < event.at - EPS && e.at + e.dur > event.at + EPS) e.dur = event.at - e.at;
  }
  const next = part.chords.filter(e => e.at > event.at + EPS).sort(byAt)[0];
  const dur = next ? Math.min(event.dur, next.at - event.at) : event.dur;
  const placed = { ...event, dur, basic: event.basic ?? null };
  part.chords.push(placed);
  part.chords.sort(byAt);

  for (const [e, was] of before) {
    if (e !== previous && was.unedited && e.dur !== was.dur) writeBasic(tab, part, e, was.dur);
  }
  const old = before.get(previous);
  if (placed.basic) writeBasic(tab, part, placed, old?.dur);
  else if (!placed.basic && old?.unedited) clearSpan(part, previous.at, previous.at + old.dur);
}

export function chordEventAt(part, at) {
  return part.chords.find(e => e.at <= at + EPS && at < e.at + e.dur - EPS) ?? null;
}

export function removeChordEvent(tab, part, at) {
  const target = chordEventAt(part, at);
  if (!target) return false;
  const wasUnedited = unedited(tab, part)(target);
  part.chords = part.chords.filter(e => e !== target);
  if (wasUnedited) clearSpan(part, target.at, target.at + target.dur);
  return true;
}

/* Removes every chord that begins within a span, with the notes its basic wrote */
export function clearChords(tab, part, from, to) {
  for (const event of [...part.chords]) {
    if (event.at >= from - EPS && event.at < to - EPS) removeChordEvent(tab, part, event.at);
  }
}

/* Bring a chord from the library or the defaults into a tab */
export function pullChord(tab, chord) {
  if (tab.chords.some(c => c.id === chord.id)) return;
  tab.chords.push(chord);
  tab.chords.sort(compareChords);
}

/* Bring a basic from the library or the defaults into a tab */
export function pullBasic(tab, basic) {
  if (tab.basics.some(b => b.id === basic.id)) return;
  tab.basics.push(basic);
  tab.basics.sort(compareNames);
}

/* ── Parts ── */

export function newPart(tab, kind) {
  const count = tab.parts.filter(p => p.kind === kind).length;
  const number = NUMBERED_KINDS.includes(kind) || count ? count + 1 : null;
  return { id: uid('part'), kind, number, chords: [], notes: [], techniques: [], melody: [], lyrics: [] };
}

/* ── Selections: moving, copying and replacing items by their slot and start ── */

export const slotOf = (tab, part, note) => {
  if (note.rest) return 'rest';
  if (note.strum) return 'strum';
  const string = stringOf(tab, part, note);
  return string ? `s${string}` : null;
};

const findNote = (tab, part, item) => part.notes.find(n => same(n.at, item.at) && slotOf(tab, part, n) === item.slot);

export function removeItems(tab, part, items) {
  const doomed = items.map(item => findNote(tab, part, item)).filter(Boolean);
  part.techniques = part.techniques.filter(t => !items.some(i => i.slot === `s${t.string}` && same(t.at, i.at)));
  part.notes = part.notes.filter(n => !doomed.includes(n));
}

const fretAt = (tab, part, at, string) => tab.chords.find(c => c.id === chordAt(part, at)?.chord)?.frets[string - 1] ?? null;
const isPluck = note => !note.rest && !note.strum && typeof note.string === 'number';
const fretOf = (tab, part, note) => note.fret ?? fretAt(tab, part, note.at, note.string);

/* A fret that matches the chord it lands on is the chord's own note, so it is stored as none */
function settleFret(tab, part, note, fret) {
  if (fret == null) return;
  if (fret === fretAt(tab, part, note.at, note.string)) delete note.fret;
  else note.fret = fret;
}

/* Moves or rescales the items' notes and the techniques tied to them; `place` maps a start to its new one */
function reposition(tab, part, items, place, settle, rescale = 1) {
  const notes = items.map(item => findNote(tab, part, item)).filter(Boolean);
  const frets = notes.map(note => (isPluck(note) ? fretOf(tab, part, note) : null));
  const techniques = part.techniques.filter(t => items.some(item => item.slot === `s${t.string}` && same(t.at, item.at)));
  for (const note of notes) {
    note.at = place(note.at);
    note.dur *= rescale;
  }
  for (const technique of techniques) technique.at = place(technique.at);
  if (settle) notes.forEach((note, i) => { if (frets[i] != null) settleFret(tab, part, note, frets[i]); });
  part.notes.sort(byAt);
  part.techniques.sort(byAt);
}

export const moveItems = (tab, part, items, delta, settle = true) => reposition(tab, part, items, at => at + delta, settle);

/* Everything keeps its place relative to the anchor, with starts and lengths multiplied by the factor */
export const scaleItems = (tab, part, items, anchor, factor, settle = true) =>
  reposition(tab, part, items, at => anchor + (at - anchor) * factor, settle, factor);

export function copyItem(tab, part, item) {
  const note = findNote(tab, part, item);
  const { at, ...rest } = note;
  const fret = isPluck(note) ? fretOf(tab, part, note) : null;
  return structuredClone({ ...rest, ...(fret != null && { fret }) });
}

export function pasteItems(tab, part, entries, replaced) {
  removeItems(tab, part, replaced);
  for (const entry of entries) {
    const note = { ...structuredClone(entry.data), at: entry.at };
    if (isPluck(note)) settleFret(tab, part, note, note.fret);
    part.notes.push(note);
  }
  part.notes.sort(byAt);
}

/* Three items become a triplet: each lasts a third of a beat, the first keeping its start */
export const tripletAt = (start, index) => start + index * THIRD;

export function makeTriplet(tab, part, items) {
  const ordered = [...items].sort((a, b) => a.at - b.at);
  const targets = ordered.map((item, index) => ({ item, at: tripletAt(ordered[0].at, index), note: findNote(tab, part, item) }));
  const frets = targets.map(({ note }) => (isPluck(note) ? fretOf(tab, part, note) : null));
  const linked = targets.map(({ item }) => part.techniques.filter(t => item.slot === `s${t.string}` && same(t.at, item.at)));
  targets.forEach(({ at, note }, i) => {
    note.at = at;
    note.dur = THIRD;
    linked[i].forEach(technique => { technique.at = at; });
    if (frets[i] != null) settleFret(tab, part, note, frets[i]);
  });
  part.notes.sort(byAt);
  part.techniques.sort(byAt);
}

/* Chords, melody and lyrics are lists of events that start at a time */
export function moveTimed(part, key, items, delta) {
  const found = items.map(item => part[key].find(e => same(e.at, item.at)));
  for (const event of found) if (event) event.at += delta;
  part[key].sort(byAt);
}

export function scaleTimed(part, key, items, anchor, factor, stretch) {
  const found = items.map(item => part[key].find(e => same(e.at, item.at)));
  for (const event of found) {
    if (!event) continue;
    event.at = anchor + (event.at - anchor) * factor;
    if (stretch && event.dur != null) event.dur *= factor;
  }
  part[key].sort(byAt);
}

export function removeTimed(part, key, items) {
  part[key] = part[key].filter(e => !items.some(item => same(e.at, item.at)));
}

export function copyTimed(part, key, item) {
  const { at, ...rest } = part[key].find(e => same(e.at, item.at));
  return structuredClone(rest);
}

export function pasteTimed(part, key, entries, replaced) {
  removeTimed(part, key, replaced);
  for (const entry of entries) part[key].push({ ...structuredClone(entry.data), at: entry.at });
  part[key].sort(byAt);
}
