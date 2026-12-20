import { BASIC_CATALOG } from './basic-catalog.js';
import { CHORD_CATALOG } from './chord-catalog.js';
import { layoutPart } from './layout.js';
import { LINE_BREAK, beatsPerBar, partBars, partLabel, resolvePart } from './model.js';

export const DEFAULT_BARS_PER_LINE = 2;
const EPS = 1e-9;

const DEFAULT_BASIC_IDS = new Set(BASIC_CATALOG.map(basic => basic.id));
const DEFAULT_CHORDS = new Map(CHORD_CATALOG.map(chord => [chord.id, chord.frets.join()]));

const capitalised = word => word[0].toUpperCase() + word.slice(1);
const formatArgs = args => (args ?? []).map(atoms => atoms.join('&')).join(', ');
const barOf = (at, beats) => Math.floor(at / beats + EPS);

/*
 * A ^ in a lyric ends the line after the bar that holds it. With other text after the ^ it
 * starts the line at that bar instead. Without one, lines run a fixed number of bars.
 */
function lineStarts(part, beats, bars, perLine) {
  const forced = new Set();
  for (const { at, text } of part.lyrics ?? []) {
    if (!text.includes(LINE_BREAK)) continue;
    const opens = text.trim().startsWith(LINE_BREAK) && text.replaceAll(LINE_BREAK, '').trim() !== '';
    forced.add(barOf(at, beats) + (opens ? 0 : 1));
  }
  const starts = [0];
  for (let bar = 1; bar < bars; bar++) {
    if (forced.has(bar) || bar - starts.at(-1) >= perLine) starts.push(bar);
  }
  return starts;
}

/* How a chord's basic is written after its name: arguments alone for the part's basic, otherwise its name too */
function bracket(basic, args, partBasic) {
  if (!basic) return '';
  const given = formatArgs(args);
  if (basic.id === partBasic?.id) return given;
  return given ? `${basic.name}(${given})` : basic.name;
}

function commonBasic(stamps) {
  const counts = new Map();
  for (const basic of stamps.values()) counts.set(basic, (counts.get(basic) ?? 0) + 1);
  let best = null;
  for (const [basic, count] of counts) if (!best || count > counts.get(best)) best = basic;
  return best;
}

function describePart(tab, part) {
  const signature = part.timeSignature || tab.timeSignature;
  const beats = beatsPerBar(signature);
  const bars = partBars(tab, part);
  const perLine = tab.barsPerLine > 0 ? tab.barsPerLine : DEFAULT_BARS_PER_LINE;
  const { notes, stamps } = resolvePart(tab, part);
  const staff = layoutPart(tab, part).bars;
  const chords = new Map(tab.chords.map(c => [c.id, c]));
  const partBasic = commonBasic(stamps);

  const spans = [...stamps.keys()].map(event => [event.at, event.at + event.dur]);
  const written = [...notes, ...part.notes.filter(n => n.rest)]
    .filter(n => !spans.some(([from, to]) => n.at >= from - EPS && n.at < to - EPS));
  const needsTab = new Set(written.map(n => barOf(n.at, beats)));

  const starts = lineStarts(part, beats, bars, perLine);
  const lines = starts.map((first, i) => {
    const end = starts[i + 1] ?? bars;
    const [from, to] = [first * beats, end * beats];
    const within = at => at >= from - EPS && at < to - EPS;
    const barsOf = staff.slice(first, end);
    const tab = barsOf
      .map(({ chords: _chords, lyrics: _lyrics, ...bar }, k) => ({
        at: k * beats, bar: { ...bar, chords: [], beats, signature, showSignature: false, lyricLines: [[]] },
      }))
      .filter((_, k) => needsTab.has(first + k));
    return {
      beats: (end - first) * beats,
      chords: part.chords.filter(event => within(event.at)).sort((a, b) => a.at - b.at).map(event => {
        const basic = stamps.get(event);
        const args = basic && event.basic?.id === basic.id ? event.basic.args : [];
        return { at: event.at - from, name: chords.get(event.chord)?.name ?? '?', note: bracket(basic, args, partBasic) };
      }),
      lyrics: (part.lyrics ?? []).filter(lyric => within(lyric.at))
        .map(lyric => ({ at: lyric.at - from, text: lyric.text.replaceAll(LINE_BREAK, '').trim() }))
        .filter(lyric => lyric.text),
      tab: tab.length ? tab : null,
    };
  });
  return { part, lines, basic: partBasic, stamps };
}

const lineKey = line => JSON.stringify([line.chords, line.lyrics, line.tab]);

/* An earlier part of the same kind this one repeats, in full or but for its last line */
function findOriginal(described, index) {
  const earlier = described.slice(0, index).filter(other => other.part.kind === described[index].part.kind).reverse();
  const keys = described[index].lines.map(lineKey);
  const same = (other, count) => other.lines.length === keys.length
    && other.lines.slice(0, count).every((line, i) => lineKey(line) === keys[i]);
  const whole = earlier.find(other => same(other, keys.length));
  if (whole) return { original: whole, replaced: false };
  const nearly = keys.length > 1 && earlier.find(other => same(other, keys.length - 1));
  return nearly ? { original: nearly, replaced: true } : null;
}

function usedItems(described, tab) {
  const basics = new Map();
  const chords = new Map();
  const byId = new Map(tab.chords.map(c => [c.id, c]));
  for (const { part, stamps } of described) {
    for (const event of part.chords) {
      const chord = byId.get(event.chord);
      if (chord && DEFAULT_CHORDS.get(chord.id) !== chord.frets.join()) chords.set(chord.id, chord);
      const basic = stamps.get(event);
      if (basic && !DEFAULT_BASIC_IDS.has(basic.id)) basics.set(basic.id, basic);
    }
  }
  return { basics: [...basics.values()], chords: [...chords.values()] };
}

export function buildBasicSheet(tab) {
  const described = tab.parts.map(part => describePart(tab, part));
  const parts = described.map((info, index) => {
    const found = findOriginal(described, index);
    if (!found) return { label: partLabel(info.part), basic: info.basic?.name ?? null, lines: info.lines };
    const { original, replaced } = found;
    return {
      label: capitalised(info.part.kind),
      basic: info.basic && info.basic.id !== original.basic?.id ? info.basic.name : null,
      replaced,
      lines: replaced ? info.lines.slice(-1) : [],
    };
  });
  return { parts, ...usedItems(described, tab) };
}
