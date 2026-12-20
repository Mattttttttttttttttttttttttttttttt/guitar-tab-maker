import { buildBasicSheet } from './basic-sheet.js';
import { formatLane, formatVariables } from './editor/lane-label.js';
import { layoutBasic } from './layout.js';
import { DEFAULT_TUNING } from './model.js';
import { BAR_LAYOUT_PX, renderBarSystems, renderLoneStaff } from './render.js';
import { ROW_PX } from './staff.js';
import { h } from './ui/dom.js';

const BEAT_PX = 12;
const ITEM_GAP_PX = 6;
const MIN_ZOOM = 0.8;
const COLUMN_GAP_PX = 14;
/* Staves are drawn small: this fraction of the viewer's size */
const TAB_SCALE = 0.5;
const BASIC_SCALE = 0.58;
const LABEL_PX = 11;
const HEAD_MARGIN_PX = 14;
const DEFINITION_GAP_PX = 10;

let measureContext = null;
function textWidth(text, font) {
  measureContext ??= document.createElement('canvas').getContext('2d');
  measureContext.font = font;
  return measureContext.measureText(text).width;
}

/* ── Definitions ── */

function renderChordDefinition(chord) {
  return h('div', { class: 'bs-def' },
    h('div', { class: 'bs-chord' },
      h('span', { class: 'bs-ink bs-chord-name' }, chord.name),
      h('span', { class: 'bs-frets' }, chord.frets.map(fret => h('span', {}, fret == null ? 'x' : String(fret))))));
}

function renderBasicDefinition(basic, host, fonts) {
  const variables = formatVariables(basic);
  const { svg, width } = renderLoneStaff(layoutBasic(basic), basic.lanes.length, host);
  const names = basic.lanes.map(formatLane);
  const gutter = Math.ceil(Math.max(...names.map(name => textWidth(name, fonts.label)))) + 4;
  const labels = names.map((name, i) => h('span', {
    class: 'bs-ink bs-lane-name', style: `top:${i * ROW_PX + 0.5}px;width:${gutter - 3}px`,
  }, name));
  return h('div', { class: 'bs-def' },
    h('div', { class: 'bs-basic' },
      h('div', { class: 'bs-ink bs-basic-name' }, variables ? `${basic.name}(${variables})` : basic.name),
      h('div', { class: 'tab bs-basic-staff', style: `--row:${ROW_PX}px;zoom:${BASIC_SCALE};padding-left:${gutter}px;width:${width}px` }, labels, svg)));
}

/*
 * The title and song details keep the top; basics and chords fill the free space beside
 * them, left of the title first and then between it and the details. What does not fit
 * there goes in a row underneath.
 */
function arrangeHead(head, items) {
  const origin = head.getBoundingClientRect();
  const box = el => {
    const r = el.getBoundingClientRect();
    return { x: r.left - origin.left, w: r.width, h: r.height };
  };
  const title = box(head.querySelector('.bs-title'));
  const info = box(head.querySelector('.bs-info'));
  const zones = [
    { at: 0, to: title.x - HEAD_MARGIN_PX },
    { at: title.x + title.w + HEAD_MARGIN_PX, to: info.x - HEAD_MARGIN_PX },
  ];
  let depth = Math.max(title.h, info.h);
  const overflow = [];
  for (const item of items) {
    const { w, h: height } = box(item);
    const zone = zones.find(z => z.at + w <= z.to + 0.5);
    if (!zone) {
      overflow.push(item);
      continue;
    }
    item.style.left = `${zone.at}px`;
    zone.at += w + DEFINITION_GAP_PX;
    depth = Math.max(depth, height);
  }
  let total = depth;
  if (overflow.length) {
    const band = h('div', { class: 'bs-band', style: `top:${depth + 6}px` }, overflow);
    head.append(band);
    total = depth + 6 + band.getBoundingClientRect().height;
  }
  head.style.height = `${total}px`;
}

/* ── Lyric lines ── */

/*
 * Chords and words share columns by beat. A column moves right only as far as the
 * widest neighbour before it needs, so lines follow their lyrics rather than the tab.
 */
function placeLine(line, fonts) {
  const columns = new Map();
  const column = at => {
    const key = Math.round(at * 1000);
    if (!columns.has(key)) columns.set(key, { at, chord: null, lyric: null });
    return columns.get(key);
  };
  line.chords.forEach(c => { column(c.at).chord = { text: c.name + (c.note ? `[${c.note}]` : ''), ...c }; });
  line.lyrics.forEach(l => { column(l.at).lyric = l; });

  let chordEnd = -Infinity;
  let lyricEnd = -Infinity;
  let reach = 0;
  const placed = [...columns.values()].sort((a, b) => a.at - b.at).map(col => {
    let x = col.at * BEAT_PX;
    if (col.chord) x = Math.max(x, chordEnd + ITEM_GAP_PX);
    if (col.lyric) x = Math.max(x, lyricEnd + ITEM_GAP_PX);
    if (col.chord) chordEnd = x + textWidth(col.chord.text, fonts.chord);
    if (col.lyric) lyricEnd = x + textWidth(col.lyric.text, fonts.lyric);
    reach = Math.max(reach, chordEnd, lyricEnd);
    return { ...col, x };
  });
  return { placed, width: Math.max(reach, line.beats * BEAT_PX) };
}

/* A line too long to read at a fair size is broken in two where the words are half way, and each half again if needed */
function fitRows(line, available, fonts) {
  const { width } = placeLine(line, fonts);
  const times = [...new Set([...line.chords, ...line.lyrics].map(item => item.at))].sort((a, b) => a - b);
  if (width * MIN_ZOOM <= available || times.length < 2) return [line];
  const cut = times[Math.ceil(times.length / 2)];
  const tabOf = (keep, offset) => {
    const kept = line.tab?.filter(item => keep(item.at)).map(item => ({ ...item, at: item.at - offset }));
    return kept?.length ? kept : null;
  };
  const half = (keep, offset, beats) => ({
    beats,
    tab: tabOf(keep, offset),
    chords: line.chords.filter(item => keep(item.at)).map(item => ({ ...item, at: item.at - offset })),
    lyrics: line.lyrics.filter(item => keep(item.at)).map(item => ({ ...item, at: item.at - offset })),
  });
  return [
    ...fitRows(half(at => at < cut, 0, cut), available, fonts),
    ...fitRows(half(at => at >= cut, cut, line.beats - cut), available, fonts),
  ];
}

function renderWords(line, available, fonts) {
  const { placed, width } = placeLine(line, fonts);
  const zoom = Math.min(1, available / width);
  return h('div', { class: 'bs-words', style: `width:${width}px;zoom:${zoom}` },
    line.chords.length > 0 && h('div', { class: 'bs-chords' }, placed.filter(c => c.chord).map(c => h('span', { class: 'bs-ink bs-chord-label', style: `left:${c.x}px` },
      c.chord.name, c.chord.note && h('span', { class: 'bs-note' }, `[${c.chord.note}]`)))),
    line.lyrics.length > 0 && h('div', { class: 'bs-lyrics' }, placed.filter(c => c.lyric).map(c => h('span', { class: 'bs-lyric', style: `left:${c.x}px` }, c.lyric.text))));
}

/* Only the bars that override the basic are written, each above the words it sits over */
function renderTab(row, available, host) {
  const bars = row.tab.map(item => item.bar);
  const share = Math.min(1, bars.length / Math.max(1, Math.round(row.beats / bars[0].beats)));
  const space = available * share;
  const layoutWidth = Math.max(BAR_LAYOUT_PX, space / TAB_SCALE);
  return h('div', { class: 'tab bs-tab', style: `--row:${ROW_PX}px` },
    h('div', { class: 'tab-fit', style: `width:${layoutWidth}px;zoom:${space / layoutWidth}` }, renderBarSystems(bars, layoutWidth, host)));
}

function renderLine(line, available, fonts, host) {
  const rows = line.chords.length || line.lyrics.length ? fitRows(line, available, fonts) : [line];
  return h('div', { class: 'bs-line' }, rows.map(row => [
    row.tab && renderTab(row, available, host),
    (row.chords.length > 0 || row.lyrics.length > 0) && renderWords(row, available, fonts),
  ]));
}

function renderPart(part, available, fonts, host) {
  const head = [part.label, part.basic, part.replaced && 'substitute last line for:'].filter(Boolean).join(', ');
  return h('section', { class: 'bs-part' },
    h('h2', { class: 'bs-part-head' }, `[${head}]`),
    part.lines.map(line => renderLine(line, available, fonts, host)));
}

/* ── Sheet ── */

function renderInfo(tab) {
  const standard = tab.tuning.join() === DEFAULT_TUNING.join();
  return [
    tab.bpm && `BPM: ${tab.bpm}`,
    tab.capo && `Capo: ${tab.capo}`,
    tab.key && `Key: ${tab.key}`,
    tab.timeSignature.join() !== '4,4' && `Time: ${tab.timeSignature.join('/')}`,
    !standard && `Tuning: ${[...tab.tuning].reverse().join(' ')}`,
  ].filter(Boolean).map(text => h('div', {}, text));
}

export function mountBasicView(container, tab, columns = 2) {
  const sheetData = buildBasicSheet(tab);
  const sheet = h('article', { class: 'bs-sheet' });
  container.append(sheet);
  let count = columns;

  function draw() {
    const style = getComputedStyle(sheet);
    const width = sheet.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const available = Math.floor((width - COLUMN_GAP_PX * (count - 1)) / count);
    const fonts = { chord: `600 11.5px ${style.fontFamily}`, lyric: `12.5px ${style.fontFamily}`, label: `600 ${LABEL_PX}px ${style.fontFamily}` };
    sheet.style.setProperty('--columns', count);

    const items = [
      ...sheetData.basics.map(basic => renderBasicDefinition(basic, sheet, fonts)),
      ...sheetData.chords.map(renderChordDefinition),
    ];
    const head = h('header', { class: 'bs-head' },
      h('div', { class: 'bs-title' },
        h('h1', {}, tab.title || 'Untitled'),
        tab.artist && h('p', {}, tab.artist)),
      h('div', { class: 'bs-info' }, renderInfo(tab)),
      items);
    sheet.replaceChildren(head, h('div', { class: 'bs-body' }, sheetData.parts.map(part => renderPart(part, available, fonts, sheet))));
    arrangeHead(head, items);
  }

  let drawnWidth = 0;
  const observer = new ResizeObserver(() => {
    if (sheet.clientWidth === drawnWidth) return;
    drawnWidth = sheet.clientWidth;
    draw();
  });
  observer.observe(sheet);
  draw();
  document.fonts?.ready.then(draw);

  return {
    sheet,
    setColumns(next) {
      count = next;
      draw();
    },
    destroy() {
      observer.disconnect();
      sheet.remove();
    },
  };
}
