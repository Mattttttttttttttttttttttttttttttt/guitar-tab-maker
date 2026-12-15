const EPS = 1e-9;
const HALF_QUARTER = 0.5;

const near = (a, b) => Math.abs(a - b) < EPS;

/*
 * Cuts a note into the pieces a reader sees, one per beat group it touches.
 * Options: groupLength (beats per group), barBeats, denominator (of the time signature),
 * jianpu (a dotted eighth may stay whole there, but is split in tab).
 * A piece is { at, dur, kind, start, dot }: 'note' pieces are written out, 'hold' pieces are
 * continuation beats written as a dash, `start` marks the real attack, `dot` a dotted piece.
 */
export function splitNote({ at, dur }, { groupLength, barBeats, denominator, jianpu = false }) {
  const end = at + dur;
  const cuts = [at, end];
  for (const size of new Set([groupLength, barBeats])) {
    for (let k = Math.floor(at / size + EPS) + 1; k * size < end - EPS; k++) cuts.push(k * size);
  }
  cuts.sort((a, b) => a - b);
  const points = cuts.filter((point, i) => i === 0 || point - cuts[i - 1] > EPS);

  const quarters = beats => beats * 4 / denominator;
  const pieces = [];
  points.slice(1).forEach((to, i) => {
    const from = points[i];
    const groupStart = Math.floor(from / groupLength + EPS) * groupLength;
    const groupEnd = Math.min(groupStart + groupLength, (Math.floor(from / barBeats + EPS) + 1) * barBeats);
    const segmentStart = Math.max(groupStart, Math.floor(from / barBeats + EPS) * barBeats);
    const whole = near(from, segmentStart) && near(to, groupEnd);

    if (i > 0 && whole) {
      pieces.push({ at: from, dur: to - from, kind: 'hold', start: false });
      return;
    }
    const start = i === 0;
    if (near(quarters(to - from), 0.75)) {
      const offset = quarters(from - groupStart);
      const aligned = near(offset / HALF_QUARTER, Math.round(offset / HALF_QUARTER));
      if (jianpu && aligned) {
        pieces.push({ at: from, dur: to - from, kind: 'note', start, dot: true });
        return;
      }
      const middle = groupStart + (Math.floor(offset / HALF_QUARTER + EPS) + 1) * HALF_QUARTER * denominator / 4;
      pieces.push({ at: from, dur: middle - from, kind: 'note', start }, { at: middle, dur: to - middle, kind: 'note', start: false });
      return;
    }
    pieces.push({ at: from, dur: to - from, kind: 'note', start });
  });
  return pieces;
}

/* The one slur over every written piece of a note, or null when it has fewer than two */
export function slurOf(pieces) {
  const written = pieces.filter(piece => piece.kind === 'note');
  return written.length > 1 ? { from: written[0].at, to: written.at(-1).at } : null;
}
