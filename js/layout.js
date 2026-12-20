import { LINE_BREAK, beatsPerBar, partBars, resolvePart, strumDirection } from './model.js';
import { slurOf, splitNote } from './rhythm.js';
import { TECHNIQUES } from './techniques.js';

const EPS = 1e-9;
const THIRD = 1 / 3;
const isThird = dur => Math.abs(dur - THIRD) < EPS;
const LINK_LABELS = { hammer: 'H', pull: 'P', slide: 'S' };
const SUFFIXES = { bend: '↑', vibrato: '~' };
/* Held strums draw their dashes in the gap between the third and fourth strings */
const CENTRE_HOLD_ROW = 2.5;

const key = (string, at) => `${string}@${at}`;

function splitSpan(from, to) {
  if (from.bar === to.bar) return [{ bar: from.bar, r1: from.ratio, r2: to.ratio }];
  return [
    { bar: from.bar, r1: from.ratio, r2: 1, edge: 'right' },
    { bar: to.bar, r1: 0, r2: to.ratio, edge: 'left' },
  ];
}

function rhythm(quarters) {
  if (quarters >= 1 - EPS) return { lines: 0, dot: false };
  if (quarters >= 0.75 - EPS) return { lines: 1, dot: true };
  if (quarters >= 0.5 - EPS) return { lines: 1, dot: false };
  if (quarters >= 0.375 - EPS) return { lines: 2, dot: true };
  if (quarters >= 0.25 - EPS) return { lines: 2, dot: false };
  return { lines: 3, dot: false };
}

function flagsFor(quarters) {
  if (quarters <= 0.375 + EPS) return 2;
  return quarters <= 0.75 + EPS ? 1 : 0;
}

/* The rest symbol for a length in quarter notes, and whether it carries a dot */
function restShape(quarters) {
  const kinds = [[4, 'whole'], [2, 'half'], [1, 'quarter'], [0.5, 'eighth'], [0.25, 'sixteenth']];
  const [base, kind] = kinds.find(([length]) => quarters >= length - EPS) ?? kinds.at(-1);
  return { kind, dot: quarters >= base * 1.5 - EPS && quarters < base * 2 - EPS };
}

/*
 * Everything the staff shows, bar by bar, from notes that are already resolved.
 * `chordMarks` are { at, id, chord } in time order; `rests` are the rest notes.
 */
function layoutResolved({ signature, count, notes, techniques, rests, chordMarks, melody: melodyNotes, lyrics }) {
  const beats = beatsPerBar(signature);
  const denominator = signature[1];
  const groupLength = denominator >= 8 ? (beats % 3 === 0 ? 3 : 2) : 1;
  const groupOf = at => Math.floor(at / groupLength + EPS);
  /* A triplet note is written as if it were half as long again */
  const notated = dur => dur * 4 / denominator * (isThird(dur) ? 1.5 : 1);

  const bars = Array.from({ length: count }, () => ({
    chords: [], marks: [], arcs: [], strums: [],
    stems: [], beams: [], flags: [], rhythmTies: [], holds: [], rests: [], tuplets: [],
    melody: [], melodyTies: [], dashes: [], underlines: [], lyrics: [],
  }));
  const locate = at => {
    const bar = Math.floor(at / beats + EPS);
    return bar >= 0 && bar < bars.length ? { bar, ratio: (at - bar * beats) / beats } : null;
  };

  /* Chord diagrams, only where the chord changes */
  let previous = null;
  for (const { at, id, chord } of chordMarks) {
    if (id === previous) continue;
    previous = id;
    const spot = locate(at);
    if (spot) bars[spot.bar].chords.push({ ratio: spot.ratio, chord });
  }

  /* Techniques decide which notes must show their fret number */
  const numeric = new Set();
  const suffixes = new Map();
  const links = [];
  for (const t of techniques) {
    const isTie = t.type === 'tie';
    if (!isTie) numeric.add(key(t.string, t.at));
    if (SUFFIXES[t.type]) {
      suffixes.set(key(t.string, t.at), SUFFIXES[t.type]);
      continue;
    }
    if (!isTie) numeric.add(key(t.string, t.fromAt));
    links.push(t);
  }

  /* Marks on the staff: x = chord tone, number = explicit fret */
  const unique = new Map();
  for (const note of notes) {
    const k = key(note.string, note.at);
    const existing = unique.get(k);
    if (!existing || (note.explicit && !existing.explicit)) unique.set(k, note);
  }

  const strumGroups = new Map();
  const plain = [];
  for (const note of unique.values()) {
    if (!note.strum) { plain.push(note); continue; }
    const id = `${note.at}@${note.strum}`;
    if (!strumGroups.has(id)) strumGroups.set(id, { at: note.at, dir: note.strum, soft: !!note.soft && !note.arp, arp: !!note.arp, notes: [] });
    strumGroups.get(id).notes.push(note);
  }
  for (const group of strumGroups.values()) {
    const rows = group.notes.map(n => n.string - 1);
    const from = Math.min(...rows);
    const to = Math.max(...rows);
    const spot = locate(group.at);
    if (to > from) {
      if (spot) bars[spot.bar].strums.push({ ratio: spot.ratio, from, to, dir: group.dir, soft: group.soft, arp: group.arp });
    } else {
      plain.push(...group.notes);
    }
  }

  const stemRows = new Map();
  for (const note of plain) {
    const spot = locate(note.at);
    if (!spot) continue;
    const k = key(note.string, note.at);
    let kind = 'x';
    let text = '';
    if (note.explicit || numeric.has(k)) {
      kind = 'fret';
      text = note.fret == null ? '?' : `${note.fret}${suffixes.get(k) ?? ''}`;
    }
    bars[spot.bar].marks.push({ ratio: spot.ratio, string: note.string - 1, kind, text });
    stemRows.set(note.at, [...(stemRows.get(note.at) ?? []), note.string - 1]);
  }

  /* Rhythm stems and beams from the onsets in each bar */
  const restKinds = new Map(rests.map(r => [r.at, restShape(notated(r.dur)).kind]));
  const onsets = [...new Set([...unique.values(), ...rests].map(n => n.at))].sort((a, b) => a - b);
  const sounding = new Map();
  for (const rest of rests) {
    const spot = locate(rest.at);
    if (spot) bars[spot.bar].rests.push({ ratio: spot.ratio, ...restShape(notated(rest.dur)) });
    sounding.set(rest.at, Math.max(sounding.get(rest.at) ?? 0, rest.dur));
  }
  for (const note of unique.values()) sounding.set(note.at, Math.max(sounding.get(note.at) ?? 0, note.dur));
  /* Three thirds of a beat in a row form a triplet, which is beamed as one */
  const onsetNear = at => onsets.find(o => Math.abs(o - at) < EPS);
  const tripleOf = new Map();
  for (const t of onsets) {
    if (tripleOf.has(t) || !isThird(sounding.get(t) ?? 0)) continue;
    const group = [0, 1, 2].map(k => onsetNear(t + k * THIRD));
    if (group.every(o => o !== undefined && isThird(sounding.get(o) ?? 0))) group.forEach(o => tripleOf.set(o, t));
  }
  const linked = (a, b) => b.flags && a.triple === b.triple && (a.triple !== undefined || groupOf(a.t) === groupOf(b.t));
  const splitOptions = { groupLength, barBeats: beats, denominator };
  const spotOf = at => locate(at);
  const marksAt = at => {
    const spot = spotOf(at);
    if (!spot) return { marks: [], strums: [] };
    const sameRatio = item => Math.abs(item.ratio - spot.ratio) < EPS;
    return { marks: bars[spot.bar].marks.filter(sameRatio), strums: bars[spot.bar].strums.filter(sameRatio) };
  };
  /* A note ends where the next onset begins */
  const lengthOf = (t, i) => Math.min(sounding.get(t) ?? 0, (onsets[i + 1] ?? Infinity) - t);

  const written = [];
  const tieSpans = [];
  const dashes = [];
  onsets.forEach((t, i) => {
    const third = isThird(sounding.get(t) ?? 0);
    const dur = third ? sounding.get(t) : lengthOf(t, i);
    if (restKinds.has(t) || third || dur <= EPS) {
      written.push({ t, dur, origin: t, third });
      return;
    }
    const pieces = splitNote({ at: t, dur }, splitOptions);
    pieces.forEach(piece => {
      if (piece.kind === 'hold') dashes.push({ at: piece.at, origin: t });
      else written.push({ t: piece.at, dur: piece.dur, origin: t, start: piece.start });
    });
    const slur = slurOf(pieces);
    if (slur) tieSpans.push({ ...slur, origin: t });
  });

  /* Pieces after a note's first are written again, with the same marks */
  const repeats = written.filter(item => item.start === false).map(item => ({ item, ...marksAt(item.origin) }));
  for (const { item, marks, strums } of repeats) {
    const spot = spotOf(item.t);
    if (!spot) continue;
    marks.forEach(m => bars[spot.bar].marks.push({ ...m, ratio: spot.ratio, text: m.text.replace(/[↑~]$/, '') }));
    strums.forEach(m => bars[spot.bar].strums.push({ ...m, ratio: spot.ratio }));
  }

  for (const { at, origin } of dashes) {
    const spot = spotOf(at);
    const { marks, strums } = marksAt(origin);
    const strings = [...new Set(marks.map(m => m.string))];
    const rows = strings.length + strums.length > 1 ? [CENTRE_HOLD_ROW] : strings.length ? strings : [CENTRE_HOLD_ROW];
    if (spot) rows.forEach(row => bars[spot.bar].holds.push({ ratio: spot.ratio, row }));
  }

  for (const { from, to, origin } of tieSpans) {
    const first = spotOf(from);
    const last = spotOf(to);
    if (!first || !last) continue;
    const { marks, strums } = marksAt(origin);
    const row = Math.min(...marks.map(m => m.string), ...strums.map(m => m.from));
    splitSpan(first, last).forEach(({ bar, ...span }) => bars[bar].rhythmTies.push({ ...span, row: Number.isFinite(row) ? row : 0 }));
  }

  /* A technique's arc leaves from the last written piece of the note before it, clear of that note's own slur */
  for (const t of links) {
    const lastPiece = written
      .filter(item => Math.abs(item.origin - t.fromAt) < EPS && item.t < t.at - EPS)
      .reduce((latest, item) => Math.max(latest, item.t), t.fromAt);
    const from = locate(lastPiece);
    const to = locate(t.at);
    if (!from || !to) continue;
    splitSpan(from, to).forEach(({ bar, ...arc }, i) => {
      bars[bar].arcs.push({ ...arc, string: t.string - 1, label: i === 0 ? LINK_LABELS[t.type] ?? '' : '' });
    });
  }

  bars.forEach((bar, b) => {
    const items = written
      .filter(item => spotOf(item.t)?.bar === b)
      .sort((x, y) => x.t - y.t)
      .map((item, i, list) => {
        const next = list[i + 1]?.t ?? (b + 1) * beats;
        const quarters = Math.min(item.dur, next - item.t) * 4 / denominator;
        return {
          t: item.t,
          dotted: !item.third && [1.5, 3].some(length => Math.abs(quarters - length) < EPS),
          ratio: (item.t - b * beats) / beats,
          flags: item.third ? flagsFor(notated(sounding.get(item.origin))) : flagsFor(Math.min(item.dur, next - item.t) * 4 / denominator),
          triple: tripleOf.get(item.origin),
          rows: [...new Set(stemRows.get(item.origin) ?? [])].sort((p, q) => p - q),
          bare: ['whole', 'half', 'quarter'].includes(restKinds.get(item.origin)) && !stemRows.has(item.origin),
        };
      });

    for (const first of items.filter(item => item.triple !== undefined && Math.abs(item.t - item.triple) < EPS)) {
      const last = items.find(item => Math.abs(item.t - (first.t + 2 * THIRD)) < EPS);
      if (last) bar.tuplets.push({ r1: first.ratio, r2: last.ratio });
    }
    /* Rests of a quarter or longer stand alone; shorter ones keep a stem to carry beams */
    items.filter(item => !item.bare).forEach(item => bar.stems.push({ ratio: item.ratio, rows: item.rows, dotted: item.dotted }));

    let i = 0;
    while (i < items.length) {
      if (!items[i].flags) { i++; continue; }
      let j = i;
      while (j + 1 < items.length && linked(items[j], items[j + 1])) j++;

      if (j === i) {
        bar.flags.push({ ratio: items[i].ratio, level: items[i].flags });
      } else {
        bar.beams.push({ r1: items[i].ratio, r2: items[j].ratio, level: 1 });
        let k = i;
        while (k <= j) {
          if (items[k].flags < 2) { k++; continue; }
          let m = k;
          while (m + 1 <= j && items[m + 1].flags >= 2) m++;
          if (m > k) {
            bar.beams.push({ r1: items[k].ratio, r2: items[m].ratio, level: 2 });
          } else if (k < j) {
            bar.beams.push({ r1: items[k].ratio, r2: items[k].ratio + (items[k + 1].ratio - items[k].ratio) * 0.35, level: 2 });
          } else {
            bar.beams.push({ r1: items[k].ratio - (items[k].ratio - items[k - 1].ratio) * 0.35, r2: items[k].ratio, level: 2 });
          }
          k = m + 1;
        }
      }
      i = j + 1;
    }
  });

  /* Jianpu melody row: the same beat pieces as the tab, with a dash for each continuation beat */
  const jianpuOptions = { ...splitOptions, jianpu: true };
  const melody = [];
  const melodySlurs = [];
  const sorted = [...melodyNotes].sort((a, b) => a.at - b.at);
  const owned = sorted.map((m, i) => {
    const dur = Math.min(m.dur, (sorted[i + 1]?.at ?? Infinity) - m.at);
    const pieces = splitNote({ at: m.at, dur }, jianpuOptions);
    const own = [];
    for (const piece of pieces) {
      const spot = locate(piece.at);
      if (!spot) continue;
      if (piece.kind === 'hold' && m.degree) {
        bars[spot.bar].dashes.push({ ratio: spot.ratio });
        continue;
      }
      const shape = piece.kind === 'hold' ? { lines: 0, dot: false } : rhythm(piece.dur * 4 / denominator);
      own.push({ ...m, at: piece.at, dur: piece.dur, spot, lines: shape.lines, dot: !!piece.dot && shape.dot, start: piece.start });
    }
    melody.push(...own);
    return { own, slur: m.degree ? slurOf(pieces) : null };
  });
  owned.forEach(({ own, slur }, i) => {
    if (slur && own.length > 1) melodySlurs.push({ from: own[0].spot, to: own.at(-1).spot });
    const next = owned[i + 1]?.own[0];
    if (sorted[i].tie && own.length && next) melodySlurs.push({ from: own.at(-1).spot, to: next.spot });
  });

  for (const m of melody) {
    bars[m.spot.bar].melody.push({
      ratio: m.spot.ratio,
      digit: m.degree,
      acc: m.start ? m.acc || 0 : 0,
      octave: m.octave || 0,
      lines: m.lines,
      dot: m.dot,
    });
  }

  const slurs = [];
  for (const slur of melodySlurs) {
    for (const piece of splitSpan(slur.from, slur.to)) {
      const last = slurs[slurs.length - 1];
      if (last && last.bar === piece.bar && last.edge !== 'right' && Math.abs(last.r2 - piece.r1) < EPS) last.r2 = piece.r2;
      else slurs.push(piece);
    }
  }
  for (const { bar, ...tie } of slurs) bars[bar].melodyTies.push(tie);

  const connects = (a, b, level) => Math.abs(a.at + a.dur - b.at) < EPS
    && a.spot.bar === b.spot.bar
    && groupOf(a.at) === groupOf(b.at)
    && a.lines >= level && b.lines >= level;
  for (let level = 1; level <= 3; level++) {
    let i = 0;
    while (i < melody.length) {
      if (melody[i].lines < level) { i++; continue; }
      let j = i;
      while (j + 1 < melody.length && connects(melody[j], melody[j + 1], level)) j++;
      bars[melody[i].spot.bar].underlines.push({ r1: melody[i].spot.ratio, r2: melody[j].spot.ratio, level });
      i = j + 1;
    }
  }

  for (const lyric of lyrics) {
    const spot = locate(lyric.at);
    const text = lyric.text.includes(LINE_BREAK) ? lyric.text.replaceAll(LINE_BREAK, '').trim() : lyric.text;
    if (spot && text) bars[spot.bar].lyrics.push({ ratio: spot.ratio, text });
  }

  return { bars, beats };
}

export function layoutPart(tab, part) {
  const { notes, techniques } = resolvePart(tab, part);
  const known = new Map(tab.chords.map(c => [c.id, c]));
  return layoutResolved({
    signature: part.timeSignature || tab.timeSignature,
    count: partBars(tab, part),
    notes,
    techniques,
    rests: part.notes.filter(n => n.rest),
    chordMarks: [...part.chords].sort((a, b) => a.at - b.at)
      .filter(event => known.has(event.chord))
      .map(event => ({ at: event.at, id: event.chord, chord: known.get(event.chord) })),
    melody: part.melody || [],
    lyrics: part.lyrics,
  });
}

/* A basic drawn as one bar, with a line for each lane instead of each string */
export function layoutBasic(basic) {
  const notes = basic.events.flatMap(event => {
    if (event.kind === 'rest') return [];
    if (event.kind === 'pluck') return [{
      at: event.at, dur: event.dur, string: event.lane + 1,
      ...(event.fret != null && { fret: event.fret, explicit: true }),
    }];
    const [low, high] = [Math.min(event.from, event.to), Math.max(event.from, event.to)];
    return Array.from({ length: high - low + 1 }, (_, i) => ({
      at: event.at, dur: event.dur, string: low + i + 1, strum: strumDirection(event), soft: !!event.soft && !event.arp, arp: !!event.arp,
    }));
  });
  const techniques = basic.events.flatMap(event => {
    if (event.kind !== 'pluck' || !event.technique) return [];
    const previous = basic.events
      .filter(note => note.kind === 'pluck' && note.lane === event.lane && note.at < event.at)
      .sort((a, b) => a.at - b.at)
      .at(-1);
    if (TECHNIQUES.find(technique => technique.type === event.technique)?.needsPrevious && !previous) return [];
    return [{
      at: event.at,
      string: event.lane + 1,
      type: event.technique,
      ...(previous && { fromAt: previous.at }),
    }];
  });
  const signature = [basic.length, 4];
  const [bar] = layoutResolved({ signature, count: 1, notes, techniques, rests: basic.events.filter(event => event.kind === 'rest'), chordMarks: [], melody: [], lyrics: [] }).bars;
  return { ...bar, beats: basic.length, signature };
}
