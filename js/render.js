import { h, svg } from './ui/dom.js';
import { DEFAULT_TUNING } from './model.js';
import { arrangeTab } from './arrange.js';
import { DIAGRAM_ANCHOR_PX, DIAGRAM_WIDTH_PX, chordDiagram, diagramHeight } from './diagram.js';
import { ROW_PX, renderStaff } from './staff.js';

const BEAT_PX = 24;
const NOTE_GAP_PX = 16;
const CHORD_GAP_PX = 56;
const REPEAT_PAD_PX = 28;
const BAR_PAD_PX = 14;
const MELODY_ROW_PX = 42;
const LYRIC_ROW_PX = 24;
const MELODY_REPEAT_PX = 22;
const REPEAT_SIGN_PX = 11;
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
  let firstChordX = null;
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
    if (col.chord) {
      lastChord = { x };
      firstChordX ??= x;
    }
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
    const edgeLeft = LYRIC_EDGE_PX + (bar.signStart ? REPEAT_SIGN_PX : 0);
    const edgeRight = LYRIC_EDGE_PX + (bar.signEnd ? REPEAT_SIGN_PX : 0);
    padLeft = Math.max(padLeft, Math.ceil(textWidth(first.text) / 2) + edgeLeft - Math.floor(bar.warp(first.ratio) * span + first.dx));
    padRight = Math.max(padRight, Math.ceil(textWidth(last.text) / 2) + edgeRight - Math.floor((1 - bar.warp(last.ratio)) * span - last.dx));
  }
  if (lastChord) {
    padLeft = Math.max(padLeft, DIAGRAM_ANCHOR_PX - firstChordX);
    padRight = Math.max(padRight, DIAGRAM_WIDTH_PX - DIAGRAM_ANCHOR_PX - (span - lastChord.x));
  }
  if (bar.repeatStart) padLeft = Math.max(padLeft, REPEAT_PAD_PX);
  if (bar.repeatEnd) padRight = Math.max(padRight, REPEAT_PAD_PX);
  bar.padLeft = padLeft;
  bar.padRight = padRight;
  bar.minWidth = span + padLeft + padRight;
}

const contentRows = bar => Math.max(0, ...bar.lyricLines.map((line, k) => (line.length ? k + 1 : 0)));

/* The small signs mark where the words or melody repeat, so a repeat that carries neither gets none */
function measureBars(bars) {
  const hasWords = bar => bar.lyricLines.some(line => line.length);
  const sung = new Set(bars.filter(bar => bar.melody.length || hasWords(bar)).map(bar => bar.repeatId));
  const worded = new Set(bars.filter(hasWords).map(bar => bar.repeatId));
  for (const bar of bars) {
    /* A repeat keeps a line for each playthrough, empty ones included, so a playthrough without words stays visible */
    bar.lyricRows = worded.has(bar.repeatId) ? bar.lyricLines.length : contentRows(bar);
    const shown = bar.repeatId !== undefined && sung.has(bar.repeatId);
    bar.signStart = Boolean(bar.repeatStart && shown);
    bar.signEnd = Boolean(bar.repeatEnd && shown);
    measureBar(bar);
  }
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

const spanOf = ({ bar, w }) => w - bar.padLeft - bar.padRight;

/* A tie over a bar line is one arch drawn from the first bar, so it matches the ties inside a bar */
function renderTies(item, next, joined) {
  const { bar, w } = item;
  return bar.melodyTies.filter(t => !joined.has(t)).map(t => {
    const partner = t.edge === 'right' && next?.bar.melodyTies.find(u => u.edge === 'left');
    if (!partner) return at(`jp-tie${edgeClass(t.edge)}`, { r1: bar.warp(t.r1), r2: bar.warp(t.r2) });
    joined.add(partner);
    const left = bar.padLeft + spanOf(item) * bar.warp(t.r1);
    const right = next.bar.padLeft + spanOf(next) * next.bar.warp(partner.r2);
    return h('span', { class: 'jp-tie', style: `left:${left}px;width:${w - left + right}px` });
  });
}

/* The staff's repeat sign again, scaled to a row of text: a thick and a thin line, then two dots */
function repeatSigns(bar, height, top) {
  const dotRadius = Math.min(2, Math.max(1.2, height / 14));
  const mark = `<svg width="11" height="${height}" viewBox="0 0 11 ${height}" fill="currentColor" aria-hidden="true">`
    + `<rect x="0" width="2" height="${height}"/><rect x="3.5" width="1" height="${height}"/>`
    + `<circle cx="8" cy="${height * 0.35}" r="${dotRadius}"/><circle cx="8" cy="${height * 0.65}" r="${dotRadius}"/></svg>`;
  return [bar.signStart && 'start', bar.signEnd && 'end'].filter(Boolean)
    .map(side => h('span', { class: `repeat-sign ${side}`, style: `top:${top}px` }, svg(mark)));
}

function renderMelody(item, next, joined) {
  const { bar } = item;
  const w = bar.warp;
  return h('div', { class: 'bar-melody' },
    bar.melody.map(m => at('jp', { r: w(m.ratio), lines: m.lines },
      m.digit,
      m.acc !== 0 && h('span', { class: 'jp-acc' }, m.acc > 0 ? '♯' : '♭'),
      Array.from({ length: Math.abs(m.octave) }, (_, k) => at(`jp-oct ${m.octave > 0 ? 'up' : 'down'}`, { k })),
      m.dot && h('span', { class: 'jp-aug' }))),
    renderTies(item, next, joined),
    bar.dashes.map(d => at('jp-dash', { r: w(d.ratio) })),
    bar.underlines.map(u => at('jp-line', { r1: w(u.r1), r2: w(u.r2), lvl: u.level })),
    repeatSigns(bar, MELODY_REPEAT_PX, (MELODY_ROW_PX - MELODY_REPEAT_PX) / 2));
}

function renderVolta({ number, first, last }) {
  const classes = ['volta', first && 'first', last && 'last'];
  return h('div', { class: classes.filter(Boolean).join(' ') }, first && h('span', { class: 'volta-label' }, `${number}.`));
}

function renderLyricLines(count, bar, signs = []) {
  return Array.from({ length: count }, (_, k) =>
    h('div', { class: 'bar-lyrics' }, k === 0 && signs, (bar?.lyricLines[k] ?? []).map(l => at('lyric', { r: bar.warp(l.ratio), dx: `${l.dx}px` }, l.text))));
}

function renderBar(item, rows, next, joined) {
  const { bar, w } = item;
  return h('div', { class: 'tab-bar', 'data-part': bar.partId, 'data-at': bar.partAt, style: `width:${w}px;--pad-l:${bar.padLeft}px;--pad-r:${bar.padRight}px` },
    h('div', { class: 'bar-diagrams' },
      bar.volta && renderVolta(bar.volta),
      bar.chords.map(c => at('diagram-box', { r: bar.warp(c.ratio) },
        h('span', { class: 'diagram-name' }, c.chord.name),
        chordDiagram(c.chord)))),
    h('div', { class: 'bar-body' },
      h('div', { class: 'bar-staff' }),
      rows.melody && renderMelody(item, next, joined),
      renderLyricLines(rows.lyrics, bar, !rows.melody && rows.lyrics ? repeatSigns(bar, rows.lyrics * LYRIC_ROW_PX, 0) : [])));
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
    lyrics: Math.max(0, ...bars.map(b => b.lyricRows ?? contentRows(b))),
  };
  const [first] = bars;
  const classes = ['tab-system', bars.some(hasTopArc) && 'has-top-arcs', bars.some(b => b.tuplets.length) && 'has-tuplets', bars.some(b => b.volta) && 'has-volta'];
  const tallest = Math.max(0, ...bars.flatMap(b => b.chords.map(c => diagramHeight(c.chord))));
  const diagramsHeight = tallest ? tallest + DIAGRAM_NAME_PX + DIAGRAM_GAP_PX : 0;
  const lead = leadWidth(first);
  const placed = placeBars(bars, lead, width, !isLast);
  const end = placed.at(-1);
  const joined = new Set();
  return h('div', { class: classes.filter(Boolean).join(' '), style: `--diagrams-h:${diagramsHeight}px` },
    renderStaff({ width: end.x + end.w, lead: { signature: first.showSignature ? first.signature : null }, bars: placed }),
    renderLead(rows, lead),
    placed.map((item, i) => renderBar(item, rows, placed[i + 1], joined)));
}

/* Bars laid out on their own at a fixed width, for pages that place them themselves */
export function renderBarSystems(bars, width, fontHost) {
  lyricFont = getComputedStyle(fontHost).fontFamily;
  measureBars(bars);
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

/*
 * `fitHeight` gives the height a repeat may take on screen; longer ones are written out in full there, never in print.
 * `onBarClick` and the returned `onBarClick(handler)` receive { partId, at, bar, el } for a click on a measure:
 * the part and beat it came from, its arranged bar and its element.
 */
export function mountTab(container, tab, { onBarClick, fitHeight } = {}) {
  const style = `--row:${ROW_PX}px`;
  const screen = h('article', { class: 'tab tab-screen', style }, h('div', { class: 'tab-fit' }));
  const sheet = h('article', { class: 'tab tab-print', style }, h('div', { class: 'tab-fit' }));
  container.append(screen, sheet);
  const barHandlers = new Set();
  const listenForBars = handler => {
    barHandlers.add(handler);
    return () => barHandlers.delete(handler);
  };
  screen.addEventListener('click', e => {
    const el = e.target.closest('.tab-bar[data-part]');
    if (!el) return;
    const bar = bars[[...screen.querySelectorAll('.tab-bar')].indexOf(el)];
    barHandlers.forEach(handler => handler({ partId: el.dataset.part, at: Number(el.dataset.at), bar, el, event: e }));
  });
  if (onBarClick) {
    screen.classList.add('clickable');
    listenForBars(onBarClick);
  }

  const arrange = maxRepeat => {
    const list = arrangeTab(tab, maxRepeat);
    list.forEach((bar, i) => {
      bar.showSignature = i === 0 || list[i - 1].signature.join() !== bar.signature.join();
    });
    return list;
  };
  let bars = arrange(Infinity);
  const printBars = arrange(Infinity);

  /* Bars are laid out at a width of their own, then scaled to the space available */
  const fitTo = (space, list) => {
    const width = Math.max(space, MIN_LAYOUT_PX);
    return { width, zoom: space / width, rows: breakRows(list, width) };
  };
  const screenFit = () => {
    measureBars(bars);
    return fitTo(screen.clientWidth || FALLBACK_WIDTH, bars);
  };

  /* The size in bars and the height on screen of the tallest repeat */
  function tallestRepeat() {
    const spans = new Map();
    screen.querySelectorAll('.tab-bar').forEach((el, i) => {
      const id = bars[i].repeatId;
      if (id === undefined) return;
      const rect = el.closest('.tab-system').getBoundingClientRect();
      const span = spans.get(id) ?? { size: 0, top: Infinity, bottom: -Infinity };
      spans.set(id, { size: span.size + 1, top: Math.min(span.top, rect.top), bottom: Math.max(span.bottom, rect.bottom) });
    });
    return [...spans.values()].map(s => ({ size: s.size, height: s.bottom - s.top })).sort((a, b) => b.height - a.height)[0];
  }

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

  /* Repeats that would not fit on the screen are shortened, and written out in full if they cannot be */
  function settle() {
    let cap = Infinity;
    for (let attempt = 0; ; attempt++) {
      bars = arrange(cap);
      paintScreen(screenFit());
      const limit = fitHeight?.();
      const tall = limit ? tallestRepeat() : null;
      if (!tall || tall.height <= limit) return;
      cap = attempt >= 3 ? 0 : Math.min(tall.size - 1, Math.floor(tall.size * limit / tall.height));
    }
  }

  function draw() {
    lyricFont = getComputedStyle(screen).fontFamily;
    settle();
    measureBars(printBars);
    paintSheet({ ...fitTo(PRINT_WIDTH_PX / PRINT_ZOOM, printBars), zoom: PRINT_ZOOM });
  }

  const observer = new ResizeObserver(() => {
    const fit = screenFit();
    if (fit.width !== drawn.width || keyOf(fit.rows) !== drawn.key) settle();
    else screen.firstChild.style.cssText = `width:${fit.width}px;zoom:${fit.zoom}`;
  });
  observer.observe(screen);
  draw();
  document.fonts?.ready.then(draw);
  return {
    screen,
    bars: () => bars,
    onBarClick: listenForBars,
    destroy() {
      observer.disconnect();
      screen.remove();
      sheet.remove();
    },
  };
}
