import { chordAt } from './model.js';
import { layoutPart } from './layout.js';

const EPS = 1e-9;

/*
 * A bar's chord is the one in effect as it starts plus any changes within it, so a bar that opens a chord
 * matches the bar after it that carries the same chord on without a diagram.
 */
function buildEntry(tab, part) {
  const signature = part.timeSignature || tab.timeSignature;
  const { bars, beats } = layoutPart(tab, part);
  const print = ({ lyrics, chords, ...bar }, i) => JSON.stringify([
    bar,
    chordAt(part, i * beats)?.chord ?? null,
    chords.filter(c => c.ratio > EPS).map(c => [c.ratio, c.chord.name, c.chord.frets]),
    signature,
  ]);
  return {
    prints: bars.map(print),
    lyrics: bars.map(bar => bar.lyrics),
    bars: bars.map(({ lyrics, ...bar }, i) => ({ ...bar, beats, signature, lyricLines: [lyrics], partId: part.id, partAt: i * beats })),
  };
}

const hasLyrics = entry => entry.lyrics.some(bar => bar.length);
const opensWithLyrics = entry => entry.lyrics[0].length > 0;

/* Two parts share a repeat only if their lyric lines start together, or neither has any, so blank space never leaves a reader guessing */
const sameLyricStart = (a, b) => opensWithLyrics(a) === opensWithLyrics(b) && (opensWithLyrics(a) || hasLyrics(a) === hasLyrics(b));

function commonPrefix(a, b) {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  return n;
}

function addLyricLine(target, source, count) {
  const own = JSON.stringify(target.lyrics.slice(0, count));
  const other = JSON.stringify(source.lyrics.slice(0, count));
  if (own === other || target.added?.has(other)) return;
  (target.added ??= new Set()).add(other);
  for (let i = 0; i < count; i++) target.bars[i].lyricLines.push(source.lyrics[i]);
}

function splitEndings(first, second, maxRepeat) {
  const shared = commonPrefix(first.prints, second.prints);
  const longest = Math.max(first.bars.length, second.bars.length);
  if (shared === 0 || shared * 2 < longest || shared === first.bars.length || shared === second.bars.length) return null;
  if (shared + (first.bars.length - shared) + (second.bars.length - shared) > maxRepeat) return null;

  addLyricLine(first, second, shared);
  const head = first.bars.slice(0, shared);
  const tailOne = first.bars.slice(shared);
  const tailTwo = second.bars.slice(shared);
  head[0].repeatStart = true;
  tailOne.forEach((bar, i) => { bar.volta = { number: 1, first: i === 0, last: i === tailOne.length - 1 }; });
  tailOne[tailOne.length - 1].repeatEnd = true;
  tailTwo.forEach((bar, i) => { bar.volta = { number: 2, first: i === 0 }; });
  return [...head, ...tailOne, ...tailTwo];
}

const slice = (entry, from, count) => ({
  lyrics: entry.lyrics.slice(from, from + count),
  bars: entry.bars.slice(from, from + count),
});

const sameRun = (prints, a, b, count) => {
  for (let k = 0; k < count; k++) if (prints[a + k] !== prints[b + k]) return false;
  return true;
};

/* Folds a part's own repeats, taking the longest stretch that is immediately played again, up to maxRepeat bars */
function foldWithin(entry, markGroup, maxRepeat) {
  const folded = [];
  let at = 0;
  while (at < entry.bars.length) {
    let size = Math.min(Math.floor((entry.bars.length - at) / 2), maxRepeat);
    let first = null;
    let second = null;
    for (; size >= 1; size--) {
      if (!sameRun(entry.prints, at, at + size, size)) continue;
      first = slice(entry, at, size);
      second = slice(entry, at + size, size);
      if (sameLyricStart(first, second)) break;
      first = null;
    }
    if (!first) {
      folded.push(entry.bars[at++]);
      continue;
    }
    addLyricLine(first, second, size);
    first.bars[0].repeatStart = true;
    first.bars[size - 1].repeatEnd = true;
    markGroup(first.bars);
    folded.push(...first.bars);
    at += size * 2;
  }
  return folded;
}

/* A repeat plays twice, so at most two parts share one. No repeat is longer than maxRepeat bars; what is longer is written out */
export function arrangeTab(tab, maxRepeat = Infinity) {
  const entries = tab.parts.map(part => buildEntry(tab, part));
  const arranged = [];
  let groups = 0;
  const markGroup = bars => {
    const id = groups++;
    bars.forEach(bar => { bar.repeatId = id; });
  };

  let i = 0;
  while (i < entries.length) {
    const entry = entries[i++];
    if (!entry.bars.length) continue;

    const next = entries[i];
    const repeated = next && next.bars.length === entry.bars.length && entry.bars.length <= maxRepeat
      && commonPrefix(entry.prints, next.prints) === entry.bars.length
      && sameLyricStart(entry, next);
    if (repeated) {
      addLyricLine(entry, next, entry.bars.length);
      i++;
      entry.bars[0].repeatStart = true;
      entry.bars[entry.bars.length - 1].repeatEnd = true;
      markGroup(entry.bars);
      arranged.push(...entry.bars);
      continue;
    }

    const endings = i < entries.length ? splitEndings(entry, entries[i], maxRepeat) : null;
    if (endings) {
      i++;
      markGroup(endings);
    }
    arranged.push(...(endings ?? foldWithin(entry, markGroup, maxRepeat)));
  }
  arranged.forEach((bar, index) => { bar.origin = index; });
  return arranged;
}
