import { h } from './ui/dom.js';
import { DEFAULT_TUNING } from './model.js';
import { arrangeTab } from './arrange.js';
import { chordDiagram, diagramHeight } from './diagram.js';
import { ROW_PX, renderStaff } from './staff.js';

const BEAT_PX = 24;
const NOTE_GAP_PX = 16;
const CHORD_GAP_PX = 56;
const FIRST_CHORD_CENTER_PX = 22;
const REPEAT_PAD_PX = 28;
const BAR_PAD_PX = 14;
/* The system's opening line and TAB clef, with room for a time signature when one is shown */
const LEAD_PX = 26;
const LEAD_SIGNATURE_PX = 42;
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
/* Printed string spacing of 2.23mm, as in the model tab */
const PRINT_ZOOM = (2.23 * 96 / 25.4) / ROW_PX;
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

const leadWidth = bar => (bar.showSignature ? LEAD_SIGNATURE_PX : LEAD_PX);

function breakRows(bars, width) {
  const rows = [];
  let row = [];
  let used = 0;
  let lead = 0;
  for (const bar of bars) {
    if (row.length && used + bar.minWidth > width - lead) {
      rows.push(row);
      row = [];
      used = 0;
    }
    if (!row.length) lead = leadWidth(bar);
    row.push(bar);
    used += bar.minWidth;
  }
  if (row.length) rows.push(row);
  return rows;
}

/* ── Bar rows ── */

const vars = values => Object.entries(values).map(([k, v]) => `--${k}:${v}`).join(';');
const at = (className, values, ...children) => h('span', { class: className, style: vars(values) }, ...children);

const edgeClass = edge => (edge ? ` edge-${edge}` : '');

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

function renderBar({ bar, w }, rows) {
  return h('div', { class: 'tab-bar', style: `width:${w}px;--pad-l:${bar.padLeft}px;--pad-r:${bar.padRight}px` },
    h('div', { class: 'bar-diagrams' },
      bar.volta && renderVolta(bar.volta),
      bar.chords.map(c => at(`diagram-box${c.ratio === 0 ? ' first' : ''}`, { r: bar.warp(c.ratio) },
        h('span', { class: 'diagram-name' }, c.chord.name),
        chordDiagram(c.chord)))),
    h('div', { class: 'bar-body' },
      h('div', { class: 'bar-staff' }),
      rows.melody && renderMelody(bar),
      renderLyricLines(rows.lyrics, bar)));
}

function renderLead(rows, width) {
  return h('div', { class: 'tab-lead', style: `width:${width}px` },
    h('div', { class: 'bar-diagrams' }),
    h('div', { class: 'bar-body lead-body' },
      h('div', { class: 'bar-staff' }),
      rows.melody && h('div', { class: 'bar-melody' }),
      renderLyricLines(rows.lyrics)));
}

/* Bars take their minimum width; a stretched row shares the spare space in proportion, in whole pixels */
function placeBars(bars, lead, width, stretch) {
  const total = bars.reduce((sum, bar) => sum + bar.minWidth, 0);
  const scale = stretch ? Math.max(1, (width - lead) / total) : 1;
  let used = 0;
  return bars.map((bar, i) => {
    const x = lead + Math.round(used * scale);
    used += bar.minWidth;
    return { bar, x, w: lead + Math.round(used * scale) - x, signature: i > 0 && bar.showSignature ? bar.signature : null };
  });
}

/* Arcs on the top string, or labelled ones on the next, rise above the staff */
const hasTopArc = bar => bar.arcs.some(a => a.string === 0 || (a.string === 1 && a.label)) || bar.rhythmTies.some(t => t.row === 0);

function renderSystem(bars, isLast, width) {
  const rows = {
    melody: bars.some(b => b.melody.length > 0),
    lyrics: Math.max(0, ...bars.flatMap(b => b.lyricLines.map((line, k) => (line.length ? k + 1 : 0)))),
  };
  const [first] = bars;
  const classes = ['tab-system', bars.some(hasTopArc) && 'has-top-arcs', bars.some(b => b.tuplets.length) && 'has-tuplets', bars.some(b => b.volta) && 'has-volta'];
  const tallest = Math.max(0, ...bars.flatMap(b => b.chords.map(c => diagramHeight(c.chord))));
  const diagramsHeight = tallest ? tallest + DIAGRAM_NAME_PX + DIAGRAM_GAP_PX : 0;
  const lead = leadWidth(first);
  const placed = placeBars(bars, lead, width, !isLast);
  const end = placed.at(-1);
  return h('div', { class: classes.filter(Boolean).join(' '), style: `--diagrams-h:${diagramsHeight}px` },
    renderStaff({ width: end.x + end.w, lead: { signature: first.showSignature ? first.signature : null }, bars: placed }),
    renderLead(rows, lead),
    placed.map(item => renderBar(item, rows)));
}

/* Bars laid out on their own at a fixed width, for pages that place them themselves */
export function renderBarSystems(bars, width, fontHost) {
  lyricFont = getComputedStyle(fontHost).fontFamily;
  bars.forEach(measureBar);
  return breakRows(bars, width).map(row => renderSystem(row, false, width));
}

export const BAR_LAYOUT_PX = MIN_LAYOUT_PX;

/* One bar of staff with `strings` lines, drawn alone: { svg, width } */
export function renderLoneStaff(bar, strings, fontHost) {
  lyricFont = getComputedStyle(fontHost).fontFamily;
  Object.assign(bar, { chords: [], lyricLines: [[]], showSignature: false });
  measureBar(bar);
  const width = bar.minWidth;
  return {
    width,
    svg: renderStaff({ width, lead: { signature: null }, bars: [{ bar, x: 0, w: width, signature: null }], rows: strings - 1, clef: false }),
  };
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
  const style = `--row:${ROW_PX}px`;
  const screen = h('article', { class: 'tab tab-screen', style }, h('div', { class: 'tab-fit' }));
  const sheet = h('article', { class: 'tab tab-print', style }, h('div', { class: 'tab-fit' }));
  container.append(screen, sheet);

  let bars = [];
  const arrange = expanded => {
    bars = arrangeTab(tab, expanded);
    bars.forEach((bar, i) => {
      bar.showSignature = i === 0 || bars[i - 1].signature.join() !== bar.signature.join();
    });
  };
  arrange(new Set());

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
    fit.replaceChildren(renderHead(tab), ...rows.map((row, i) => renderSystem(row, i === rows.length - 1, width)));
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

  let drawn = { width: 0, key: '' };
  const keyOf = rows => rows.map(r => r.length).join();
  const paintScreen = fit => {
    drawn = { width: fit.width, key: keyOf(fit.rows) };
    paint(screen.firstChild, fit);
  };
  function draw() {
    lyricFont = getComputedStyle(screen).fontFamily;
    paintScreen(screenFit());
    paintSheet({ ...fitTo(PRINT_WIDTH_PX / PRINT_ZOOM), zoom: PRINT_ZOOM });
  }

  const observer = new ResizeObserver(() => {
    const fit = screenFit();
    if (fit.width !== drawn.width || keyOf(fit.rows) !== drawn.key) paintScreen(fit);
    else screen.firstChild.style.cssText = `width:${fit.width}px;zoom:${fit.zoom}`;
  });
  observer.observe(screen);
  draw();
  document.fonts?.ready.then(draw);
  return {
    screen,
    bars: () => bars,
    setExpanded(expanded) {
      arrange(expanded);
      draw();
    },
    destroy() {
      observer.disconnect();
      screen.remove();
      sheet.remove();
    },
  };
}
