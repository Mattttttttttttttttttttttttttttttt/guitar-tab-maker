import { LINE_BREAK, beatsPerBar, partBars, resolvePart, strumDirection } from './model.js';

const EPS = 1e-9;
const THIRD = 1 / 3;
const isThird = dur => Math.abs(dur - THIRD) < EPS;
const LINK_LABELS = { hammer: 'H', pull: 'P', slide: 'S' };
const SUFFIXES = { bend: '↑', vibrato: '~' };
/* Held strums draw their dashes in the gap between the third and fourth strings */
const STRUM_HOLD_ROW = 2.5;

const key = (string, at) => `${string}@${at}`;

function splitSpan(from, to) {
  if (from.bar === to.bar) return [{ bar: from.bar, r1: from.ratio, r2: to.ratio }];
  return [
    { bar: from.bar, r1: from.ratio, r2: 1, edge: 'right' },
    { bar: to.bar, r1: 0, r2: to.ratio, edge: 'left' },
  ];
}

function rhythm(quarters) {
  if (quarters >= 1 - EPS) {
    const whole = Math.floor(quarters + EPS);
    return { lines: 0, dot: quarters - whole > 0.25, dashes: whole - 1 };
  }
  if (quarters >= 0.75 - EPS) return { lines: 1, dot: true, dashes: 0 };
  if (quarters >= 0.5 - EPS) return { lines: 1, dot: false, dashes: 0 };
  if (quarters >= 0.375 - EPS) return { lines: 2, dot: true, dashes: 0 };
  if (quarters >= 0.25 - EPS) return { lines: 2, dot: false, dashes: 0 };
  return { lines: 3, dot: false, dashes: 0 };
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
  for (const t of techniques) {
    const isTie = t.type === 'tie';
    if (!isTie) numeric.add(key(t.string, t.at));
    if (SUFFIXES[t.type]) {
      suffixes.set(key(t.string, t.at), SUFFIXES[t.type]);
      continue;
    }
    if (!isTie) numeric.add(key(t.string, t.fromAt));
    const from = locate(t.fromAt);
    const to = locate(t.at);
    if (!from || !to) continue;
    splitSpan(from, to).forEach(({ bar, ...arc }, i) => {
      bars[bar].arcs.push({ ...arc, string: t.string - 1, label: i === 0 ? LINK_LABELS[t.type] ?? '' : '' });
    });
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
  bars.forEach((bar, b) => {
    const times = onsets.filter(t => locate(t)?.bar === b);
    const barEnd = (b + 1) * beats;
    /* A note that starts between beats and runs past the next one is cut at that beat and tied across */
    const items = [];
    times.forEach((t, i) => {
      const end = times[i + 1] ?? barEnd;
      const boundary = (groupOf(t) + 1) * groupLength;
      const third = isThird(sounding.get(t) ?? 0);
      const cut = !third && !restKinds.has(t) && t - groupOf(t) * groupLength > EPS && Math.min(end, t + (sounding.get(t) ?? 0)) > boundary + EPS;
      const pieces = cut ? [{ t, end: boundary }, { t: boundary, end, tied: true }] : [{ t, end }];
      for (const piece of pieces) {
        items.push({
          t: piece.t,
          ratio: (piece.t - b * beats) / beats,
          flags: third ? flagsFor(notated(sounding.get(t))) : flagsFor((piece.end - piece.t) * 4 / denominator),
          triple: tripleOf.get(t),
        });
      }
      const first = items.at(cut ? -2 : -1).ratio;
      const near = item => Math.abs(item.ratio - first) < EPS;
      const marks = bar.marks.filter(near);
      const strums = bar.strums.filter(near);
      if (cut) {
        const to = items.at(-1).ratio;
        const row = Math.min(...marks.map(m => m.string), ...strums.map(m => m.from));
        marks.forEach(m => bar.marks.push({ ...m, ratio: to }));
        strums.forEach(m => bar.strums.push({ ...m, ratio: to }));
        if (stemRows.has(t)) stemRows.set(boundary, stemRows.get(t));
        bar.rhythmTies.push({ r1: first, r2: to, row: Number.isFinite(row) ? row : 0 });
      } else if (t % groupLength < EPS || groupLength - (t % groupLength) < EPS) {
        const held = Math.floor((Math.min(end, t + (sounding.get(t) ?? 0)) - t) / groupLength + EPS) - 1;
        const rows = [...marks.map(m => m.string), ...(strums.length ? [STRUM_HOLD_ROW] : [])];
        for (let k = 1; k <= held && rows.length; k++) {
          const ratio = (t + k * groupLength - b * beats) / beats;
          rows.forEach(row => bar.holds.push({ ratio, row }));
        }
      }
    });
    for (const first of items.filter(item => item.triple !== undefined && Math.abs(item.t - item.triple) < EPS)) {
      const last = items.find(item => Math.abs(item.t - (first.t + 2 * THIRD)) < EPS);
      if (last) bar.tuplets.push({ r1: first.ratio, r2: last.ratio });
    }
    /* Rests of a quarter or longer stand alone; shorter ones keep a stem to carry beams */
    const bare = item => ['whole', 'half', 'quarter'].includes(restKinds.get(item.t)) && !stemRows.has(item.t);
    items.filter(item => !bare(item)).forEach(item => bar.stems.push({
      ratio: item.ratio,
      rows: [...new Set(stemRows.get(item.t) ?? [])].sort((a, b) => a - b),
    }));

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

  /* Jianpu melody row */
  const quarterBeats = denominator / 4;
  const melody = [...melodyNotes]
    .sort((a, b) => a.at - b.at)
    .map(m => ({ ...m, spot: locate(m.at), ...rhythm(m.dur * 4 / denominator) }))
    .filter(m => m.spot);

  for (const m of melody) {
    bars[m.spot.bar].melody.push({
      ratio: m.spot.ratio,
      digit: m.degree,
      acc: m.acc || 0,
      octave: m.octave || 0,
      lines: m.lines,
      dot: m.dot && m.dashes === 0,
    });
    for (let k = 1; k <= m.dashes; k++) {
      const spot = locate(m.at + k * quarterBeats);
      if (spot) bars[spot.bar].dashes.push({ ratio: spot.ratio, dot: m.dot && k === m.dashes });
    }
  }

  const ties = [];
  melody.forEach((m, i) => {
    if (!m.tie || !melody[i + 1]) return;
    for (const piece of splitSpan(m.spot, melody[i + 1].spot)) {
      const last = ties[ties.length - 1];
      if (last && last.bar === piece.bar && last.edge !== 'right' && Math.abs(last.r2 - piece.r1) < EPS) last.r2 = piece.r2;
      else ties.push(piece);
    }
  });
  for (const { bar, ...tie } of ties) bars[bar].melodyTies.push(tie);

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
    if (event.kind === 'pluck') return [{ at: event.at, dur: event.dur, string: event.lane + 1 }];
    const [low, high] = [Math.min(event.from, event.to), Math.max(event.from, event.to)];
    return Array.from({ length: high - low + 1 }, (_, i) => ({
      at: event.at, dur: event.dur, string: low + i + 1, strum: strumDirection(event), soft: !!event.soft && !event.arp, arp: !!event.arp,
    }));
  });
  const signature = [basic.length, 4];
  const [bar] = layoutResolved({ signature, count: 1, notes, techniques: [], rests: [], chordMarks: [], melody: [], lyrics: [] }).bars;
  return { ...bar, beats: basic.length, signature };
}
