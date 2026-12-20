import { svg } from './ui/dom.js';
import { REST_GLYPHS } from './rests.js';

export const ROW_PX = 12;
export const STAFF_ROWS = 5;
export const STEM_H_PX = 20;

const STEM_GAP_PX = 5;
const BEAM_H_PX = 2;
const BEAM_PITCH_PX = 5;
const FLAG_W_PX = 6;
const HEAD_PX = 9;
const HOLD_PX = 12;
const MARK_HALF_PX = 3.18;
const ARC_TOP_PX = 10;
const ARC_H_PX = 7;
const LEVEL_ROWS = { clef: [0.95, 2.5, 4.05], signature: [1.5, 3.5], dots: [1.5, 3.5] };
const TUPLET_OFFSET_PX = 8;
const CLEF_X_PX = 14;
const LEAD_SIGNATURE_X_PX = 30;
const BAR_SIGNATURE_X_PX = 10;
const EPS = 1e-6;
const staffHeight = rows => rows * ROW_PX + 1;
const stemBottom = rows => rows * ROW_PX + STEM_H_PX;

const rowY = row => row * ROW_PX + 0.5;
const n = value => Math.round(value * 1000) / 1000;
const rect = (x, y, w, h) => `M${n(x)} ${n(y)}h${n(w)}v${n(h)}h${n(-w)}z`;
const poly = points => `M${points.map(([x, y]) => `${n(x)} ${n(y)}`).join('L')}z`;
const STEM_DOT_DX_PX = 4.5;
const STEM_DOT_DY_PX = 4;

const dot = (x, y, r) => `M${n(x - r)} ${n(y)}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`;
const escape = text => String(text).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);

/* A stem is soft when everything sounding on it is a soft strum */
function isSoftStem(bar, ratio) {
  const near = item => Math.abs(item.ratio - ratio) < EPS;
  const strums = bar.strums.filter(near);
  return strums.length > 0 && !bar.marks.some(near) && strums.every(s => s.soft);
}

/* A beam is cut at each stem it passes so every piece takes the colour of the stem on its left */
function beamPieces(bar, beam) {
  const inside = bar.stems.map(s => s.ratio).filter(r => r > beam.r1 + EPS && r < beam.r2 - EPS).sort((a, b) => a - b);
  const points = [beam.r1, ...inside, beam.r2];
  const isStem = ratio => bar.stems.some(s => Math.abs(s.ratio - ratio) < EPS);
  return points.slice(1).map((end, i) => {
    const start = points[i];
    return { from: start, to: end, soft: isSoftStem(bar, isStem(start) ? start : end) };
  });
}

function stemSpans(rows, staffRows) {
  const bottom = stemBottom(staffRows);
  if (!rows.length) return [[rowY(staffRows), bottom]];
  const spans = [];
  rows.slice(0, -1).forEach((row, i) => {
    const next = rows[i + 1];
    if ((next - row) * ROW_PX - STEM_GAP_PX * 2 > 3) spans.push([rowY(row) + STEM_GAP_PX, rowY(next) - STEM_GAP_PX]);
  });
  spans.push([rowY(rows.at(-1)) + STEM_GAP_PX, bottom]);
  return spans;
}

/* Solid, hollow and wavy arrows are each one outline, so shaft and head cannot drift apart */
function arrow(strum, x) {
  const top = rowY(strum.from);
  const bottom = rowY(strum.to);
  const up = strum.dir === 'up';
  const half = HEAD_PX / 2;
  const baseY = up ? top + HEAD_PX : bottom - HEAD_PX;
  const tipY = up ? top : bottom;
  const head = [[x, tipY], [x + half, baseY], [x - half, baseY]];
  if (strum.arp) return { kind: 'arp', head: poly(head), baseY };

  const shaft = strum.soft ? 0.5 : 1;
  const [shaftEnd, shaftStart] = up ? [bottom, baseY] : [baseY, top];
  const outline = up
    ? [[x, tipY], [x + half, baseY], [x + shaft, baseY], [x + shaft, shaftEnd], [x - shaft, shaftEnd], [x - shaft, baseY], [x - half, baseY]]
    : [[x - shaft, shaftStart], [x + shaft, shaftStart], [x + shaft, baseY], [x + half, baseY], [x, tipY], [x - half, baseY], [x - shaft, baseY]];
  if (!strum.soft) return { kind: 'solid', path: poly(outline) };

  const dir = up ? 1 : -1;
  const inner = [[x, tipY + dir * 3.1], [x + 2.2, tipY + dir * 7.3], [x - 2.2, tipY + dir * 7.3]];
  return { kind: 'soft', path: poly(outline) + poly(inner) };
}

function wave(x, from, to) {
  const tiles = Math.ceil((to - from) / 8);
  const d = Array.from({ length: tiles }, (_, k) => `M4 ${k * 8}Q7.5 ${k * 8 + 2} 4 ${k * 8 + 4}T4 ${k * 8 + 8}`).join('');
  return `<svg x="${n(x - 4)}" y="${n(from)}" width="8" height="${n(to - from)}"><path class="wave" d="${d}"/></svg>`;
}

/* An arch from x1 to x2; at a bar line it keeps its apex there, so the two halves of a slur meet in one smooth curve */
function arc(x1, x2, row, edge) {
  const top = rowY(row) - ARC_TOP_PX;
  const base = top + ARC_H_PX;
  const ry = ARC_H_PX - 0.5;
  const width = x2 - x1;
  if (edge === 'right') return { top, d: `M${n(x1 + 0.5)} ${n(base)}A${n(width - 0.5)} ${ry} 0 0 1 ${n(x2)} ${n(base - ry)}` };
  if (edge === 'left') return { top, d: `M${n(x1)} ${n(base - ry)}A${n(width - 0.5)} ${ry} 0 0 1 ${n(x2 - 0.5)} ${n(base)}` };
  return { top, d: `M${n(x1 + 0.5)} ${n(base)}A${n((width - 1) / 2)} ${ry} 0 0 1 ${n(x2 - 0.5)} ${n(base)}` };
}

function restShape(rest, x) {
  const glyph = REST_GLYPHS[rest.kind];
  const y = rowY(2.5);
  const left = x - glyph.w * ROW_PX / 2;
  const top = y + glyph.top * ROW_PX + (rest.kind === 'whole' ? 1 : 0);
  const [bw, bh] = glyph.box;
  const glyphTag = `<path class="ink" transform="translate(${n(left)} ${n(top)}) scale(${(glyph.w * ROW_PX / bw).toFixed(5)} ${(glyph.h * ROW_PX / bh).toFixed(5)})" d="${glyph.path}"/>`;
  const dotPath = rest.dot ? dot(x + glyph.w * ROW_PX / 2 + 3.5, y + glyph.dotY * ROW_PX, 1.5) : '';
  return { glyphTag, dotPath };
}

/*
 * One SVG draws the whole staff of a system in a single coordinate space, so
 * stems, beams, arrows and marks that share a beat share exactly the same x.
 * `lead` is the opening line and clef; `bars` are { bar, x, w, signature }.
 */
export function renderStaff({ width, lead, bars, rows: staffRows = STAFF_ROWS, clef = true }) {
  const STAFF_H = staffHeight(staffRows);
  const STEM_BOTTOM = stemBottom(staffRows);
  const layers = {
    beamSoft: [], beamInk: [], stemSoft: [], stemInk: [], arcs: [], arcsSoft: [], labels: [], rests: [], dots: [],
    holds: [], tuplets: [], strumInk: [], strumDim: [], waves: [], crosses: [], frets: [], lines: [], text: [],
  };
  const drawArc = ({ x1, x2, row, edge, label, soft }) => {
    const shape = arc(x1, x2, row, edge);
    (soft ? layers.arcsSoft : layers.arcs).push(shape.d);
    if (label) layers.labels.push(`<text class="arc-label" x="${n((x1 + x2) / 2)}" y="${n(shape.top - 2)}">${escape(label)}</text>`);
  };
  const strings = Array.from({ length: staffRows + 1 }, (_, i) => `M0 ${rowY(i)}H${width}`).join('');

  const letters = (clef ? ['T', 'A', 'B'] : []).map((letter, i) => `<text class="clef" x="${CLEF_X_PX}" y="${n(rowY(LEVEL_ROWS.clef[i]))}">${letter}</text>`);
  layers.text.push(...letters);
  const signText = (signature, x) => signature.map((value, i) => `<text class="sig" x="${x}" y="${n(rowY(LEVEL_ROWS.signature[i]))}">${value}</text>`);
  if (lead.signature) layers.text.push(...signText(lead.signature, LEAD_SIGNATURE_X_PX));

  const pendingArcs = [];
  for (const [index, { bar, x, w, signature }] of bars.entries()) {
    const span = w - bar.padLeft - bar.padRight;
    const px = ratio => x + bar.padLeft + span * bar.warp(ratio);

    for (const beam of bar.beams) {
      const y = STEM_BOTTOM - (beam.level - 1) * BEAM_PITCH_PX - BEAM_H_PX;
      for (const piece of beamPieces(bar, beam)) {
        const left = px(piece.from) - 0.5;
        (piece.soft ? layers.beamSoft : layers.beamInk).push(rect(left, y, px(piece.to) + 0.5 - left, BEAM_H_PX));
      }
    }
    for (const flag of bar.flags) {
      const y = STEM_BOTTOM - (flag.level - 1) * BEAM_PITCH_PX - BEAM_H_PX;
      (isSoftStem(bar, flag.ratio) ? layers.beamSoft : layers.beamInk).push(rect(px(flag.ratio) - 0.5, y, FLAG_W_PX + 0.5, BEAM_H_PX));
    }
    for (const stem of bar.stems) {
      const target = isSoftStem(bar, stem.ratio) ? layers.stemSoft : layers.stemInk;
      for (const [from, to] of stemSpans(stem.rows, staffRows)) target.push(rect(px(stem.ratio) - 0.5, from, 1, to - from));
      if (stem.dotted) layers.dots.push(dot(px(stem.ratio) + STEM_DOT_DX_PX, STEM_BOTTOM - STEM_DOT_DY_PX, 1.5));
    }

    for (const { r1, r2 } of bar.tuplets) layers.tuplets.push(`<text class="tuplet" x="${n((px(r1) + px(r2)) / 2)}" y="${STEM_BOTTOM + TUPLET_OFFSET_PX}">3</text>`);

    const addArc = (r1, r2, edge, row, label) => {
      const soft = isSoftStem(bar, edge === 'left' ? r2 : r1);
      pendingArcs.push({ index, row, label, soft, edge, x1: edge === 'left' ? x : px(r1), x2: edge === 'right' ? x + w : px(r2) });
    };
    bar.arcs.forEach(a => addArc(a.r1, a.r2, a.edge, a.string, a.label));
    bar.rhythmTies.forEach(t => addArc(t.r1, t.r2, t.edge, t.row));

    for (const rest of bar.rests) {
      const shape = restShape(rest, px(rest.ratio));
      layers.rests.push(shape.glyphTag);
      if (shape.dotPath) layers.dots.push(shape.dotPath);
    }
    for (const hold of bar.holds) layers.holds.push(`M${n(px(hold.ratio) - HOLD_PX / 2)} ${n(rowY(hold.row))}h${HOLD_PX}`);

    for (const strum of bar.strums) {
      const x0 = px(strum.ratio);
      const shape = arrow(strum, x0);
      if (shape.kind === 'solid') layers.strumInk.push(shape.path);
      else if (shape.kind === 'soft') layers.strumDim.push(shape.path);
      else {
        layers.strumInk.push(shape.head);
        const [from, to] = strum.dir === 'up' ? [rowY(strum.from) + HEAD_PX, rowY(strum.to)] : [rowY(strum.from), shape.baseY];
        layers.waves.push(wave(x0, from, to));
      }
    }

    for (const mark of bar.marks) {
      const x0 = px(mark.ratio);
      const y = rowY(mark.string);
      if (mark.kind === 'fret') layers.frets.push(`<text class="fret" x="${n(x0)}" y="${n(y)}">${escape(mark.text)}</text>`);
      else layers.crosses.push(`M${n(x0 - MARK_HALF_PX)} ${n(y - MARK_HALF_PX)}L${n(x0 + MARK_HALF_PX)} ${n(y + MARK_HALF_PX)}M${n(x0 + MARK_HALF_PX)} ${n(y - MARK_HALF_PX)}L${n(x0 - MARK_HALF_PX)} ${n(y + MARK_HALF_PX)}`);
    }

    layers.lines.push(rect(x + w - 1, 0, 1, STAFF_H));
    if (bar.repeatStart) {
      layers.lines.push(rect(x, 0, 3, STAFF_H), rect(x + 5, 0, 1, STAFF_H));
      LEVEL_ROWS.dots.forEach(row => layers.lines.push(dot(x + 12, rowY(row), 2)));
    }
    if (bar.repeatEnd) {
      layers.lines.push(rect(x + w - 3, 0, 3, STAFF_H), rect(x + w - 6, 0, 1, STAFF_H));
      LEVEL_ROWS.dots.forEach(row => layers.lines.push(dot(x + w - 12, rowY(row), 2)));
    }
    if (signature) layers.text.push(...signText(signature, x + BAR_SIGNATURE_X_PX));
  }

  /* A slur over a bar line is one arch; only a slur cut by a line break keeps its half */
  const used = new Set();
  pendingArcs.forEach((a, i) => {
    if (used.has(i) || a.edge === 'left') return;
    if (a.edge === 'right') {
      const j = pendingArcs.findIndex((b, k) => !used.has(k) && b.edge === 'left' && b.index === a.index + 1 && b.row === a.row);
      if (j >= 0) {
        used.add(j);
        a = { ...a, edge: undefined, x2: pendingArcs[j].x2 };
      }
    }
    drawArc(a);
  });
  pendingArcs.forEach((a, i) => { if (!used.has(i) && a.edge === 'left') drawArc(a); });

  const fill = (cls, list) => (list.length ? `<path class="${cls}" d="${list.join('')}"/>` : '');
  const markup = [
    `<path class="string" d="${strings}"/>`,
    fill('soft', layers.beamSoft), fill('ink', layers.beamInk),
    fill('soft', layers.stemSoft), fill('ink', layers.stemInk),
    fill('line', layers.arcs), fill('line soft-line', layers.arcsSoft), ...layers.labels,
    ...layers.rests, fill('ink', layers.dots),
    fill('hold', layers.holds),
    fill('ink', layers.strumInk), fill('dim', layers.strumDim), ...layers.waves,
    fill('line cross', layers.crosses),
    ...layers.frets,
    ...layers.tuplets,
    fill('ink', layers.lines),
    ...layers.text,
  ].join('');
  return svg(`<svg class="staff-svg" width="${width}" height="${STEM_BOTTOM}" viewBox="0 0 ${width} ${STEM_BOTTOM}" aria-hidden="true">${markup}</svg>`);
}
