import { h } from './ui/dom.js';
import { DEFAULT_TUNING } from './model.js';
import { arrangeTab } from './arrange.js';
import { chordDiagram, diagramHeight } from './diagram.js';

const BEAT_PX = 24;
const NOTE_GAP_PX = 16;
const CHORD_GAP_PX = 56;
const FIRST_CHORD_CENTER_PX = 22;
const REPEAT_PAD_PX = 28;
const BAR_PAD_PX = 14;
const LEAD_PX = 44;
const LYRIC_PX = 14.4;
const LYRIC_GAP_PX = 6;
const LYRIC_EDGE_PX = 6;
/* How far a lyric may sit to the right of its beat so the columns can pack tighter */
const LYRIC_LEEWAY_PX = 10;
const FALLBACK_WIDTH = 900;
const MIN_LAYOUT_PX = 470;
const PRINT_WIDTH_PX = 664;
const PAGE_CONTENT_PX = 950;
const SYSTEM_GAP_PX = 20;
const ROW_PX = 12;
/* Printed string spacing of 2.23mm, as in the model tab */
const PRINT_ZOOM = (2.23 * 96 / 25.4) / ROW_PX;
const STEM_H_PX = 20;
const STEM_GAP_PX = 5;
const STAFF_ROWS = 5;
const DIAGRAM_NAME_PX = 13;
const DIAGRAM_GAP_PX = 4;

/* ── Sizing ── */

let measureContext = null;
let lyricFont = '';
function textWidth(text) {
  measureContext ??= document.createElement('canvas').getContext('2d');
  measureContext.font = `${LYRIC_PX}px ${lyricFont}`;
  return measureContext.measureText(text).width;
}

/*
 * Columns follow the lyrics: every onset in a bar gets a position that keeps
 * notes, chords and words clear of their neighbours, and anything between two
 * onsets is placed proportionally. bar.warp turns a beat ratio into a bar ratio.
 */
function measureBar(bar) {
  const key = ratio => Math.round(ratio * 1e6);
  const columns = new Map();
  const column = ratio => {
    if (!columns.has(key(ratio))) columns.set(key(ratio), { ratio, lyrics: [], chord: false });
    return columns.get(key(ratio));
  };
  bar.lyricLines.forEach(line => line.forEach(l => { l.dx = 0; }));
  const rowed = [bar.marks, bar.stems, bar.strums, bar.flags, bar.holds, bar.rests, bar.melody, bar.dashes];
  rowed.forEach(list => list.forEach(item => column(item.ratio)));
  bar.chords.forEach(c => { column(c.ratio).chord = true; });
  bar.lyricLines.forEach((line, k) => line.forEach(l => column(l.ratio).lyrics.push({ line: k, width: textWidth(l.text), ref: l })));

  const ordered = [...columns.values()].sort((a, b) => a.ratio - b.ratio);
  const lastLyric = [];
  let lastChord = null;
  let prev = { ratio: 0, x: 0 };
  for (const col of ordered) {
    let x = prev.x;
    if (col.ratio > 0) x += Math.max(NOTE_GAP_PX, (col.ratio - prev.ratio) * bar.beats * BEAT_PX);
    for (const { line, width } of col.lyrics) {
      const before = lastLyric[line];
      if (before) x = Math.max(x, before.at + (before.width + width) / 2 + LYRIC_GAP_PX - LYRIC_LEEWAY_PX);
    }
    if (col.chord && lastChord) x = Math.max(x, lastChord.x + CHORD_GAP_PX);
    col.x = x;
    for (const lyric of col.lyrics) {
      const before = lastLyric[lyric.line];
      const at = before ? Math.max(x, before.at + (before.width + lyric.width) / 2 + LYRIC_GAP_PX) : x;
      lyric.ref.dx = at - x;
      lastLyric[lyric.line] = { at, width: lyric.width };
    }
    if (col.chord) lastChord = { x: col.ratio === 0 ? Math.max(x, FIRST_CHORD_CENTER_PX) : x };
    prev = col;
  }
  const span = Math.ceil(Math.max(bar.beats * BEAT_PX, prev.x + Math.max(NOTE_GAP_PX, (1 - prev.ratio) * bar.beats * BEAT_PX)));

  const points = [{ ratio: 0, x: 0 }, ...ordered.filter(c => c.ratio > 0), { ratio: 1, x: span }];
  bar.warp = ratio => {
    if (ratio <= 0) return 0;
    if (ratio >= 1) return 1;
    let i = 1;
    while (points[i].ratio < ratio) i++;
    const [lo, hi] = [points[i - 1], points[i]];
    const t = hi.ratio === lo.ratio ? 0 : (ratio - lo.ratio) / (hi.ratio - lo.ratio);
    return (lo.x + (hi.x - lo.x) * t) / span;
  };

  let padLeft = BAR_PAD_PX;
  let padRight = BAR_PAD_PX;
  for (const line of bar.lyricLines) {
    if (!line.length) continue;
    const first = line.reduce((a, b) => (b.ratio < a.ratio ? b : a));
    const last = line.reduce((a, b) => (b.ratio > a.ratio ? b : a));
    padLeft = Math.max(padLeft, Math.ceil(textWidth(first.text) / 2) + LYRIC_EDGE_PX - Math.floor(bar.warp(first.ratio) * span + first.dx));
    padRight = Math.max(padRight, Math.ceil(textWidth(last.text) / 2) + LYRIC_EDGE_PX - Math.floor((1 - bar.warp(last.ratio)) * span - last.dx));
  }
  if (bar.repeatStart) padLeft = Math.max(padLeft, REPEAT_PAD_PX);
  if (bar.repeatEnd) padRight = Math.max(padRight, REPEAT_PAD_PX);
  bar.padLeft = padLeft;
  bar.padRight = padRight;
  bar.minWidth = span + padLeft + padRight;
}

function breakRows(bars, width) {
  const available = width - LEAD_PX;
  const rows = [];
  let row = [];
  let used = 0;
  for (const bar of bars) {
    if (row.length && used + bar.minWidth > available) {
      rows.push(row);
      row = [];
      used = 0;
    }
    row.push(bar);
    used += bar.minWidth;
  }
  if (row.length) rows.push(row);
  return rows;
}

/* ── Bar rows ── */

const vars = values => Object.entries(values).map(([k, v]) => `--${k}:${v}`).join(';');
const at = (className, values, ...children) => h('span', { class: className, style: vars(values) }, ...children);

function stemSegments(rows) {
  const gap = `${STEM_GAP_PX}px`;
  const tail = { a: STAFF_ROWS, ga: '0px', b: STAFF_ROWS, gb: 'var(--stem-h)' };
  if (!rows.length) return [tail];

  const segments = [];
  rows.slice(0, -1).forEach((row, i) => {
    const next = rows[i + 1];
    if ((next - row) * ROW_PX - STEM_GAP_PX * 2 > 3) {
      segments.push({ a: row, ga: gap, b: next, gb: `-${gap}` });
    }
  });
  segments.push({ ...tail, a: rows[rows.length - 1], ga: gap });
  return segments;
}

const staffLines = () => Array.from({ length: STAFF_ROWS + 1 }, (_, i) => at('staff-line', { i }));

const edgeClass = edge => (edge ? ` edge-${edge}` : '');

function renderStaff(bar, signature) {
  const w = bar.warp;
  const classes = ['bar-staff', bar.repeatStart && 'rep-start', bar.repeatEnd && 'rep-end'];
  return h('div', { class: classes.filter(Boolean).join(' ') },
    staffLines(),
    bar.stems.flatMap(s => stemSegments(s.rows).map(seg => at('stem', { r: w(s.ratio), ...seg }))),
    bar.beams.map(b => at('beam', { r1: w(b.r1), r2: w(b.r2), lvl: b.level })),
    bar.flags.map(f => at('flag', { r: w(f.ratio), lvl: f.level })),
    bar.arcs.map(a => at(`tab-arc${edgeClass(a.edge)}`, { r1: w(a.r1), r2: w(a.r2), i: a.string },
      a.label && h('span', { class: 'tab-arc-label' }, a.label))),
    bar.rhythmTies.map(t => at('rhythm-tie', { r1: w(t.r1), r2: w(t.r2), i: t.row })),
    bar.rests.map(r => at(`tab-rest ${r.kind}`, { r: w(r.ratio) }, h('span', { class: 'rest-glyph' }), r.dot && h('span', { class: 'rest-dot' }))),
    bar.holds.map(hd => at('tab-hold', { r: w(hd.ratio), i: hd.row })),
    bar.strums.map(s => at(`tab-strum ${s.dir}${s.arp ? ' arp' : s.soft ? ' soft' : ''}`, { r: w(s.ratio), from: s.from, to: s.to })),
    bar.marks.map(m => at(`tab-mark ${m.kind}`, { r: w(m.ratio), i: m.string }, m.kind === 'fret' && m.text)),
    signature && renderSignature(signature));
}

function renderSignature(signature) {
  return h('span', { class: 'tab-ts' }, h('span', {}, signature[0]), h('span', {}, signature[1]));
}

function renderMelody(bar) {
  const w = bar.warp;
  return h('div', { class: 'bar-melody' },
    bar.melody.map(m => at('jp', { r: w(m.ratio), lines: m.lines },
      m.digit,
      m.acc !== 0 && h('span', { class: 'jp-acc' }, m.acc > 0 ? '♯' : '♭'),
      Array.from({ length: Math.abs(m.octave) }, (_, k) => at(`jp-oct ${m.octave > 0 ? 'up' : 'down'}`, { k })),
      m.dot && h('span', { class: 'jp-aug' }))),
    bar.melodyTies.map(t => at(`jp-tie${edgeClass(t.edge)}`, { r1: w(t.r1), r2: w(t.r2) })),
    bar.dashes.map(d => at('jp-dash', { r: w(d.ratio) }, d.dot && h('span', { class: 'jp-aug' }))),
    bar.underlines.map(u => at('jp-line', { r1: w(u.r1), r2: w(u.r2), lvl: u.level })));
}

function renderVolta({ number, first, last }) {
  const classes = ['volta', first && 'first', last && 'last'];
  return h('div', { class: classes.filter(Boolean).join(' ') }, first && h('span', { class: 'volta-label' }, `${number}.`));
}

function renderLyricLines(count, bar) {
  return Array.from({ length: count }, (_, k) =>
    h('div', { class: 'bar-lyrics' }, (bar?.lyricLines[k] ?? []).map(l => at('lyric', { r: bar.warp(l.ratio), dx: `${l.dx}px` }, l.text))));
}

function renderBar(bar, rows, stretch, showSignature) {
  const flex = stretch ? `${bar.minWidth} 0 ${bar.minWidth}px` : `0 0 ${bar.minWidth}px`;
  return h('div', { class: 'tab-bar', style: `flex:${flex};--pad-l:${bar.padLeft}px;--pad-r:${bar.padRight}px` },
    h('div', { class: 'bar-diagrams' },
      bar.volta && renderVolta(bar.volta),
      bar.chords.map(c => at(`diagram-box${c.ratio === 0 ? ' first' : ''}`, { r: bar.warp(c.ratio) },
        h('span', { class: 'diagram-name' }, c.chord.name),
        chordDiagram(c.chord)))),
    h('div', { class: 'bar-body' },
      renderStaff(bar, showSignature ? bar.signature : null),
      rows.melody && renderMelody(bar),
      renderLyricLines(rows.lyrics, bar)));
}

function renderLead(rows, signature) {
  return h('div', { class: 'tab-lead' },
    h('div', { class: 'bar-diagrams' }),
    h('div', { class: 'bar-body lead-body' },
      h('div', { class: 'bar-staff' },
        staffLines(),
        h('span', { class: 'tab-clef' }, h('span', {}, 'T'), h('span', {}, 'A'), h('span', {}, 'B')),
        signature && renderSignature(signature)),
      rows.melody && h('div', { class: 'bar-melody' }),
      renderLyricLines(rows.lyrics)));
}

/* Arcs on the top string, or labelled ones on the next, rise above the staff */
const hasTopArc = bar => bar.arcs.some(a => a.string === 0 || (a.string === 1 && a.label)) || bar.rhythmTies.some(t => t.row === 0);

function renderSystem(bars, isLast) {
  const rows = {
    melody: bars.some(b => b.melody.length > 0),
    lyrics: Math.max(0, ...bars.flatMap(b => b.lyricLines.map((line, k) => (line.length ? k + 1 : 0)))),
  };
  const [first] = bars;
  const classes = ['tab-system', bars.some(hasTopArc) && 'has-top-arcs', bars.some(b => b.volta) && 'has-volta'];
  const tallest = Math.max(0, ...bars.flatMap(b => b.chords.map(c => diagramHeight(c.chord))));
  const diagramsHeight = tallest ? tallest + DIAGRAM_NAME_PX + DIAGRAM_GAP_PX : 0;
  return h('div', { class: classes.filter(Boolean).join(' '), style: `--diagrams-h:${diagramsHeight}px` },
    renderLead(rows, first.showSignature ? first.signature : null),
    bars.map((bar, i) => renderBar(bar, rows, !isLast, i > 0 && bar.showSignature)));
}

function renderHead(tab) {
  const standard = tab.tuning.join() === DEFAULT_TUNING.join();
  const lines = [
    tab.key && `1 = ${tab.key}`,
    tab.capo && `Capo: ${tab.capo}`,
    tab.bpm && `BPM: ${tab.bpm}`,
    !standard && `Tuning: ${[...tab.tuning].reverse().join(' ')}`,
  ].filter(Boolean);
  return h('header', { class: 'tab-head' },
    h('h1', { class: 'tab-title' }, tab.title || 'Untitled'),
    tab.artist && h('p', { class: 'tab-artist' }, tab.artist),
    lines.length > 0 && h('div', { class: 'tab-meta' }, lines.map(text => h('div', {}, text))));
}

export function mountTab(container, tab) {
  const style = `--row:${ROW_PX}px;--stem-h:${STEM_H_PX}px`;
  const screen = h('article', { class: 'tab tab-screen', style }, h('div', { class: 'tab-fit' }));
  const sheet = h('article', { class: 'tab tab-print', style }, h('div', { class: 'tab-fit' }));
  container.append(screen, sheet);

  const bars = arrangeTab(tab);
  bars.forEach((bar, i) => {
    bar.showSignature = i === 0 || bars[i - 1].signature.join() !== bar.signature.join();
  });

  /* Bars are laid out at a width of their own, then scaled to the space available */
  const fitTo = space => {
    const width = Math.max(space, MIN_LAYOUT_PX);
    return { width, zoom: space / width, rows: breakRows(bars, width) };
  };
  const screenFit = () => {
    bars.forEach(measureBar);
    return fitTo(screen.clientWidth || FALLBACK_WIDTH);
  };

  const paint = (fit, { width, zoom, rows }) => {
    fit.style.cssText = `width:${width}px;zoom:${zoom}`;
    fit.replaceChildren(renderHead(tab), ...rows.map((row, i) => renderSystem(row, i === rows.length - 1)));
  };

  /* The print copy is split into fixed pages so every device prints the same sheets */
  const paintSheet = layout => {
    const fit = h('div', { class: 'tab-fit' });
    sheet.replaceChildren(fit);
    paint(fit, layout);
    const blocks = [...fit.children];
    const tops = blocks.map(block => block.getBoundingClientRect().top);
    const gap = SYSTEM_GAP_PX * layout.zoom;
    const heights = blocks.map((block, i) => (i + 1 < blocks.length ? tops[i + 1] - tops[i] : block.getBoundingClientRect().height + gap));

    const pages = [[]];
    let used = 0;
    blocks.forEach((block, i) => {
      const page = pages.at(-1);
      /* A page never ends on the heading alone */
      if (page.length > 1 && used + heights[i] > PAGE_CONTENT_PX) {
        pages.push([]);
        used = 0;
      }
      pages.at(-1).push(block);
      used += heights[i];
    });
    sheet.replaceChildren(...pages.map((nodes, i) => h('section', { class: 'print-page' },
      h('div', { class: 'tab-fit', style: `width:${layout.width}px;zoom:${layout.zoom}` }, nodes),
      h('div', { class: 'page-number' }, String(i + 1)))));
  };

  let drawnKey = '';
  const keyOf = rows => rows.map(r => r.length).join();
  function draw() {
    lyricFont = getComputedStyle(screen).fontFamily;
    const fit = screenFit();
    drawnKey = keyOf(fit.rows);
    paint(screen.firstChild, fit);
    paintSheet({ ...fitTo(PRINT_WIDTH_PX / PRINT_ZOOM), zoom: PRINT_ZOOM });
  }

  const observer = new ResizeObserver(() => {
    const fit = screenFit();
    if (keyOf(fit.rows) !== drawnKey) draw();
    else screen.firstChild.style.cssText = `width:${fit.width}px;zoom:${fit.zoom}`;
  });
  observer.observe(screen);
  draw();
  document.fonts?.ready.then(draw);
  return () => {
    observer.disconnect();
    screen.remove();
    sheet.remove();
  };
}
