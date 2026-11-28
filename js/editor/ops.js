import { chordAt, partLength, uid } from '../model.js';

const EPS = 1e-9;
export const STEP = 0.25;
const NUMBERED_KINDS = ['verse', 'chorus', 'pre-chorus', 'bridge'];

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
  part.notes = part.notes.filter(n => !(same(n.at, note.at) && (n.rest || n.string === note.string)));
  part.notes.push(note);
  part.notes.sort(byAt);
}

export function putRest(tab, part, at, dur) {
  removeNotes(tab, part, at, null);
  part.notes.push({ at, dur, string: null, rest: true });
  part.notes.sort(byAt);
}

export function removeNotes(tab, part, at, string) {
  const hit = n => same(n.at, at) && (string == null || stringOf(tab, part, n) === string);
  const removed = part.notes.filter(hit);
  for (const note of removed) {
    const target = stringOf(tab, part, note);
    part.techniques = part.techniques.filter(t => !(same(t.at, at) && t.string === target));
  }
  part.notes = part.notes.filter(n => !hit(n));
  return removed.length;
}

export function extendNotes(part, at, by, length) {
  let count = 0;
  for (const note of part.notes) {
    if (same(note.at + note.dur, at)) {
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

export function putChordEvent(part, event) {
  part.chords = part.chords.filter(e => !same(e.at, event.at));
  for (const e of part.chords) {
    if (e.at < event.at - EPS && e.at + e.dur > event.at + EPS) e.dur = event.at - e.at;
  }
  const next = part.chords.filter(e => e.at > event.at + EPS).sort(byAt)[0];
  const dur = next ? Math.min(event.dur, next.at - event.at) : event.dur;
  part.chords.push({ ...event, dur });
  part.chords.sort(byAt);
}

export function chordEventAt(part, at) {
  return part.chords.find(e => e.at <= at + EPS && at < e.at + e.dur - EPS) ?? null;
}

export function removeChordEvent(part, at) {
  const target = chordEventAt(part, at);
  if (target) part.chords = part.chords.filter(e => e !== target);
  return !!target;
}

/* ── Parts ── */

export function newPart(tab, kind) {
  const count = tab.parts.filter(p => p.kind === kind).length;
  const number = NUMBERED_KINDS.includes(kind) || count ? count + 1 : null;
  return { id: uid('part'), kind, number, bars: 4, chords: [], notes: [], techniques: [], melody: [], lyrics: [] };
}

export function setBars(tab, part, bars) {
  part.bars = bars;
  const length = partLength(tab, part);
  const keep = item => item.at < length - EPS;
  const clip = item => (item.dur != null ? { ...item, dur: Math.min(item.dur, length - item.at) } : item);
  for (const key of ['chords', 'notes', 'melody']) part[key] = part[key].filter(keep).map(clip);
  part.techniques = part.techniques.filter(keep);
  part.lyrics = part.lyrics.filter(keep);
}

export function onsets(part, generatedNotes) {
  const all = [...part.notes, ...generatedNotes, ...part.melody, ...part.lyrics].map(i => i.at);
  return [...new Set(all)].sort((a, b) => a - b);
}
