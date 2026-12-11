import { chordAt, compareChords, compareNames, uid } from '../model.js';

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

export function putNote(part, note) {
  part.notes = part.notes.filter(n => !(same(n.at, note.at) && (n.rest || n.strum || n.string === note.string)));
  part.notes.push(note);
  part.notes.sort(byAt);
}

export function putRest(tab, part, at, dur) {
  removeNotes(tab, part, at, null);
  part.notes.push({ at, dur, string: null, rest: true });
  part.notes.sort(byAt);
}

export function putStrum(tab, part, at, dur, strum, soft, arp) {
  removeNotes(tab, part, at, null);
  part.notes.push({ at, dur, strum, ...(soft && { soft }), ...(arp && { arp }) });
  part.notes.sort(byAt);
}

export function removeNotes(tab, part, at, string) {
  const hit = n => !n.omit && same(n.at, at) && (string == null || stringOf(tab, part, n) === string);
  const removed = part.notes.filter(hit);
  for (const note of removed) {
    const target = stringOf(tab, part, note);
    part.techniques = part.techniques.filter(t => !(same(t.at, at) && t.string === target));
  }
  part.notes = part.notes.filter(n => !hit(n));
  return removed.length;
}

/* Silence notes a basic generates, without touching the basic */
export function omitGenerated(part, generated) {
  for (const note of generated) part.notes.push({ at: note.at, dur: note.dur, string: note.string, omit: true });
  part.notes.sort(byAt);
}

export function extendNotes(part, at, by, length) {
  let count = 0;
  for (const note of part.notes) {
    if (!note.omit && same(note.at + note.dur, at)) {
      note.dur = Math.min(note.dur + by, length - note.at);
      count++;
    }
  }
  return count;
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

const sameBasic = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/* Hand edits only make sense against the basic they were made for; a new basic starts the span afresh */
function resetSpan(part, from, to, clearTyped) {
  const inside = n => n.at >= from - EPS && n.at < to - EPS;
  part.notes = part.notes.filter(n => !inside(n) || (!n.omit && !clearTyped));
  if (clearTyped) part.techniques = part.techniques.filter(t => !inside(t));
}

export function setChordBasic(part, event, basic) {
  if (!sameBasic(event.basic, basic)) resetSpan(part, event.at, event.at + event.dur, !!basic);
  event.basic = basic;
}

export function putChordEvent(part, event) {
  const previous = part.chords.find(e => same(e.at, event.at));
  part.chords = part.chords.filter(e => !same(e.at, event.at));
  for (const e of part.chords) {
    if (e.at < event.at - EPS && e.at + e.dur > event.at + EPS) e.dur = event.at - e.at;
  }
  const next = part.chords.filter(e => e.at > event.at + EPS).sort(byAt)[0];
  const dur = next ? Math.min(event.dur, next.at - event.at) : event.dur;
  const placed = { ...event, dur, basic: previous ? previous.basic : null };
  part.chords.push(placed);
  part.chords.sort(byAt);
  if (previous) setChordBasic(part, placed, event.basic ?? null);
  else {
    resetSpan(part, placed.at, placed.at + dur, false);
    placed.basic = event.basic ?? null;
  }
}

export function chordEventAt(part, at) {
  return part.chords.find(e => e.at <= at + EPS && at < e.at + e.dur - EPS) ?? null;
}

export function removeChordEvent(part, at) {
  const target = chordEventAt(part, at);
  if (!target) return false;
  part.chords = part.chords.filter(e => e !== target);
  resetSpan(part, target.at, target.at + target.dur, false);
  return true;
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

const findNote = (tab, part, item) => part.notes.find(n => !n.omit && same(n.at, item.at) && slotOf(tab, part, n) === item.slot);
const stringOfSlot = slot => Number(slot.slice(1));
const generatedNote = (item, at = item.at) => ({ at, dur: item.dur, string: stringOfSlot(item.slot) });
const generatedNotes = item => (item.strings ?? [stringOfSlot(item.slot)]).map(string => ({ at: item.at, dur: item.dur, string }));

/* A strum a basic generated becomes a typed strum once it is moved or copied */
function strumFromGenerated(item, at = item.at) {
  const lo = Math.min(...item.strings);
  const hi = Math.max(...item.strings);
  const down = item.strum === 'down';
  return {
    at, dur: item.dur, strum: item.strum,
    ...(item.soft && { soft: true }),
    ...(item.arp && { arp: true }),
    ...(lo === 1 && hi === 6 ? {} : { from: down ? hi : lo, to: down ? lo : hi }),
  };
}

export function removeItems(tab, part, items) {
  const doomed = new Set();
  const generated = [];
  for (const item of items) {
    const note = findNote(tab, part, item);
    if (note) doomed.add(note);
    else generated.push(...generatedNotes(item));
  }
  part.techniques = part.techniques.filter(t => !items.some(i => i.slot === `s${t.string}` && same(t.at, i.at)));
  part.notes = part.notes.filter(n => !doomed.has(n));
  omitGenerated(part, generated);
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

export function moveItems(tab, part, items, delta, settle = true) {
  const found = items.map(item => ({ item, note: findNote(tab, part, item) }));
  const frets = found.map(({ note }) => (note && isPluck(note) ? fretOf(tab, part, note) : null));
  const techniques = part.techniques.filter(t => found.some(({ item, note }) => note && item.slot === `s${t.string}` && same(t.at, item.at)));
  const generated = found.filter(f => !f.note).map(f => f.item);
  for (const { note } of found) if (note) note.at += delta;
  for (const technique of techniques) technique.at += delta;
  if (settle) found.forEach(({ note }, i) => { if (note && frets[i] != null) settleFret(tab, part, note, frets[i]); });
  omitGenerated(part, generated.flatMap(generatedNotes));
  for (const item of generated) {
    if (item.strings) {
      part.notes.push(strumFromGenerated(item, item.at + delta));
      continue;
    }
    const note = generatedNote(item, item.at + delta);
    if (settle) settleFret(tab, part, note, item.fret);
    part.notes.push(note);
  }
  part.notes.sort(byAt);
}

export function copyItem(tab, part, item) {
  const note = findNote(tab, part, item);
  if (!note && item.strings) {
    const { at, ...strum } = strumFromGenerated(item);
    return strum;
  }
  if (!note) return { dur: item.dur, string: stringOfSlot(item.slot), ...(item.fret != null && { fret: item.fret }) };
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
  const targets = ordered.map((item, index) => ({ item, at: tripletAt(ordered[0].at, index) }));
  const found = targets.map(({ item }) => findNote(tab, part, item));
  const frets = found.map(note => (note && isPluck(note) ? fretOf(tab, part, note) : null));
  const linked = targets.map(({ item }, i) => (found[i]
    ? part.techniques.filter(t => item.slot === `s${t.string}` && same(t.at, item.at))
    : []));
  omitGenerated(part, targets.filter((_, i) => !found[i]).flatMap(({ item }) => generatedNotes(item)));
  targets.forEach(({ item, at }, i) => {
    const note = found[i];
    if (note) {
      note.at = at;
      note.dur = THIRD;
      linked[i].forEach(technique => { technique.at = at; });
      if (frets[i] != null) settleFret(tab, part, note, frets[i]);
      return;
    }
    if (item.strings) {
      part.notes.push({ ...strumFromGenerated(item, at), dur: THIRD });
      return;
    }
    const created = { ...generatedNote(item, at), dur: THIRD };
    settleFret(tab, part, created, item.fret);
    part.notes.push(created);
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
