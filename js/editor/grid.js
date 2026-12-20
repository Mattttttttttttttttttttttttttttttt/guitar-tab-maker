import { h } from '../ui/dom.js';
import { showMenu } from '../ui/menu.js';
import { snap, STEP } from './ops.js';

export const STEP_PX = 22;
export const LABEL_PX = 64;
export const GUTTER_PX = 4;
export const ITEM_INSET_PX = 3;
const RULER_PX = 20;
const DRAG_PX = 4;
const EDGE_PX = 28;
const SCROLL_PX = 24;
const EPS = 1e-9;
const NOTICE_MS = 3000;

export const prefs = { dur: 0.5, soft: false };

/* With Num Lock on, Shift turns a numpad digit into End, ↓ and the like; it is still the digit */
const numpadDigit = e => (e.shiftKey && e.getModifierState?.('NumLock') ? e.code.match(/^Numpad(\d)$/)?.[1] : undefined);
export const keyOf = e => numpadDigit(e) ?? (e.key.length === 1 ? e.key.toLowerCase() : e.key);
export const digitOf = e => e.code.match(/^(?:Digit|Numpad)(\d)$/)?.[1];
const MODIFIER_KEYS = ['Shift', 'Control', 'Alt', 'Meta'];
const TOGGLE_DELAY_MS = 250;

export const printable = e => e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey;

const durLabel = dur => (dur === 1 ? '1' : dur === 0.5 ? '½' : '¼');
const held = new Set();
let batch = new Map();
let batchWide = false;

const refId = (slot, at) => `${slot}@${at}`;
const overlaps = (a, b) => a.at < b.at + b.dur - EPS && b.at < a.at + a.dur - EPS && a.rows.some(row => b.rows.includes(row));

/* Marks an element as the item a selection refers to */
export const tag = (el, slot, at) => {
  el.dataset.ref = refId(slot, at);
  return el;
};

let clipboard = null;  /* [{ layer, slot, rows, rel, dur, data }] */

/*
 * A time grid made of rows. The rows come from layers; a layer is
 *   id, label          the tool it appears as
 *   rows()             [{ key, label }] label is text or an element
 *   render()           puts its items into api.lane(key)
 *   snap?(row, at)     start of the item under the cursor
 *   noteToken?(key)    what a held note key means; undefined ignores the key
 *   commit?(tokens, at, dur)
 *   key?(e, key)       its own keys
 *   menu?(row, at)     context-menu items
 *   selectionMenu?(items) context-menu items for a selection made only of this layer's items
 *   dblclick?(row, at)
 *   shiftVertical?(delta)
 *   status?()          text beside the toolbar
 *   strums?: true      the layer has strums, so the soft/harsh switch shows
 *   items()            [{ slot, at, dur, rows }] everything that can be selected
 *   move(items, delta, layerIds) the edit that moves those items; layerIds are the layers moving together
 *   scale(items, anchor, factor, layerIds) the edit that multiplies the items' starts, measured from the anchor, and their lengths
 *   stretches?: false  the item's length is not a duration, so scaling leaves it alone
 *   remove(items)      the edit that deletes those items
 *   copy(item)         a copy of the item's data
 *   paste(entries, replaced) the edit that writes copied entries, removing the items they replace
 *   fit?()             [{ at, to, width }] widths the columns between at and to must reach
 *
 * config: { id, cursor, ariaLabel, length(), perBar(), marks(), edit(mutate, options),
 *           layers(api), labelPx?, help?(layerId), extras?: [elements],
 *           sync?() refreshes whatever replaced this grid after an edit, onRefresh?() runs after each repaint, openChord?() the chord-here dialog, openProgression?() the apply-progression dialog }
 */
export function createGrid(config) {
  const { cursor, length, perBar, labelPx = LABEL_PX } = config;
  const originPx = labelPx + GUTTER_PX;
  cursor.last ??= {};
  cursor.layers ??= {};

  const laneEls = {};
  const lastAt = () => length() - STEP;
  const clampAt = at => Math.max(0, Math.min(at, lastAt()));
  const gridAt = at => clampAt(snap(at));

  /* Columns are a step wide. A beat that needs more room is stretched as a whole, so its notes stay in proportion */
  let offsets = [0];

  function fitColumns() {
    const steps = Math.max(1, Math.round(length() / STEP));
    const perBeat = Math.round(1 / STEP);
    const scales = Array(Math.ceil(steps / perBeat)).fill(1);
    const beatPx = beat => STEP_PX * perBeat * scales[beat];
    const spanPx = (at, to) => {
      let total = 0;
      for (let beat = Math.floor(at + EPS); beat < to - EPS; beat++) {
        total += (Math.min(to, beat + 1) - Math.max(at, beat)) * beatPx(beat);
      }
      return total;
    };

    for (const layer of layers) {
      for (const need of layer.fit?.() ?? []) {
        const to = Math.min(need.to, steps * STEP);
        const beat = Math.floor(need.at + EPS);
        const have = spanPx(need.at, to);
        if (to <= need.at || beat >= scales.length || have >= need.width) continue;
        const unscaled = (Math.min(to, beat + 1) - need.at) * STEP_PX * perBeat;
        const others = have - unscaled * scales[beat];
        scales[beat] = Math.max(scales[beat], (need.width - others) / unscaled);
      }
    }

    offsets = [0];
    for (let i = 0; i < steps; i++) offsets.push(offsets[i] + STEP_PX * scales[Math.floor(i / perBeat)]);
  }

  const x = at => {
    const column = Math.max(0, at) / STEP;
    const i = Math.min(Math.floor(column + EPS), offsets.length - 1);
    const next = offsets[i + 1] ?? offsets[i];
    return offsets[i] + (column - i) * (next - offsets[i]);
  };

  const columnAt = pixels => {
    let i = 0;
    while (i < offsets.length - 2 && offsets[i + 1] <= pixels) i++;
    return i;
  };

  const beatAt = pixels => {
    if (pixels <= 0) return 0;
    const i = columnAt(pixels);
    const width = (offsets[i + 1] ?? offsets[i]) - offsets[i];
    return (i + (width ? Math.min(1, (pixels - offsets[i]) / width) : 0)) * STEP;
  };

  const span = (at, dur, min = 4) => `left:${x(at) + ITEM_INSET_PX}px;width:${Math.max(x(at + dur) - x(at) - ITEM_INSET_PX * 2, min)}px`;

  const edit = (mutate, options) => {
    cursor.selection = null;
    return config.edit(mutate, options);
  };

  const api = {
    cursor,
    edit,
    length,
    perBar,
    x,
    span,
    left: at => x(at) + ITEM_INSET_PX,
    noteEl: (note, text, extra = '', mark = '') => h('div', {
      class: `pe-item pe-note ${extra}`,
      style: span(note.at, note.dur, 16),
    }, text, mark && h('span', { class: 'pe-mark' }, mark)),
    strumEl: (at, dur, dir, rows, soft, arp) => h('div', {
      class: `pe-item pe-strum ${dir}${soft && !arp ? ' soft' : ''}${arp ? ' arp' : ''}`,
      style: `${span(at, dur, 16)};--rows:${rows}`,
    }, arp ? (dir === 'down' ? '↡' : '↟') : dir === 'down' ? '↓' : '↑'),
    lane: key => laneEls[key],
    clampDur: dur => Math.max(STEP, Math.min(dur, length() - cursor.at)),
    dur: () => prefs.dur,
    state: (layerId, initial) => (cursor.layers[layerId] ??= initial),
    focus: () => grid.focus({ preventScroll: true }),
    refresh: () => refresh(),
    advance: by => { cursor.at = gridAt(cursor.at + by); refresh(); config.sync?.(); },
    moveTo: at => { cursor.at = gridAt(at); refresh(); config.sync?.(); },
    keepSelection: (items, mutate) => {
      cursor.selection = { items: remembered(items) };
      cursor.at = clampAt(Math.min(...items.map(item => item.at)));
      applyKeepingSelection([mutate]);
    },
  };
  const layers = config.layers(api);
  const rowKeys = () => layers.flatMap(layer => layer.rows().map(row => row.key));
  const layerOf = key => layers.find(layer => layer.rows().some(row => row.key === key));
  const current = () => layerOf(cursor.row) ?? layers[0];

  /* ── Elements ── */

  const toolButtons = layers.length > 1 ? layers.map(layer => h('button', {
    class: 'tool', type: 'button', tabindex: -1, dataset: { tool: layer.id },
    onclick: () => { selectLayer(layer); api.focus(); },
  }, layer.label)) : [];
  const stepButton = h('button', {
    class: 'btn btn-small', type: 'button', title: 'Default note length (F)', 'data-focus-key': `${config.id}:step`,
    onclick: () => { toggleDur(); api.focus(); },
  });
  const helpButton = h('button', {
    class: 'btn btn-small btn-icon', type: 'button', 'aria-label': 'How this works', title: 'How this works',
    'data-focus-key': `${config.id}:help`, onclick: () => config.help(current().id),
  }, '?');
  const strumButton = h('button', {
    class: 'btn btn-small', type: 'button', title: 'Soft or harsh strum (S)', 'data-focus-key': `${config.id}:strum`,
    onclick: () => { toggleStrum(); api.focus(); },
  });
  const status = h('span', { class: 'pe-status', 'aria-live': 'polite' });
  let notice = null;
  let noticeTimer = null;
  const toolbar = h('div', { class: 'pe-toolbar' },
    toolButtons.length > 0 && h('div', { class: 'tools', role: 'group', 'aria-label': 'Input tool' }, toolButtons),
    stepButton, strumButton, helpButton, status,
    h('span', { class: 'spacer' }),
    config.extras);

  const cursorEl = h('div', { class: 'pe-cursor' });
  const marquee = h('div', { class: 'pe-marquee' });
  const grid = h('div', {
    class: 'pe-grid', tabindex: 0, role: 'application', 'aria-label': config.ariaLabel(),
    dataset: { part: config.id }, 'data-focus-key': `${config.id}:grid`,
  });
  const scroller = h('div', { class: 'pe-scroll' }, grid);

  /* ── Build ── */

  function build() {
    fitColumns();
    grid.style.setProperty('--lane-w', `${x(length())}px`);
    grid.style.setProperty('--label-w', `${labelPx}px`);
    grid.style.setProperty('--gutter', `${GUTTER_PX}px`);
    grid.setAttribute('aria-label', config.ariaLabel());

    const ruler = h('div', { class: 'pe-row pe-ruler' }, h('div', { class: 'pe-label' }),
      h('div', { class: 'pe-lane' }, config.marks().map(mark => h('span', {
        class: 'pe-bar-number', style: `left:${x(mark.at)}px`,
      }, mark.text))));
    const rows = [ruler];
    for (const key of Object.keys(laneEls)) delete laneEls[key];
    for (const layer of layers) {
      for (const row of layer.rows()) {
        laneEls[row.key] = h('div', { class: 'pe-lane', dataset: { lane: row.key } });
        rows.push(h('div', { class: `pe-row pe-${row.key}`, dataset: { row: row.key } },
          h('div', { class: 'pe-label' }, row.label), laneEls[row.key]));
      }
    }
    layers.forEach(layer => layer.render());

    const lines = [];
    for (let beat = 0; beat < length() - EPS; beat++) {
      lines.push(h('div', { class: `pe-vline${beat % perBar() === 0 ? ' bar' : ''}`, style: `left:${x(beat)}px` }));
    }
    grid.replaceChildren(...rows, h('div', { class: 'pe-lines', style: `left:${originPx}px;top:${RULER_PX}px;width:${x(length())}px` }, lines), cursorEl);
    refresh();
  }

  function refresh() {
    const keys = rowKeys();
    if (!keys.includes(cursor.row)) cursor.row = keys.at(-1) ?? keys[0];
    cursor.at = clampAt(cursor.at);
    const layer = current();
    cursor.last[layer.id] = cursor.row;

    const width = Math.max(x(cursor.at + Math.min(prefs.dur, length() - cursor.at)) - x(cursor.at), STEP_PX);
    cursorEl.style.left = `${originPx + x(cursor.at) - 1}px`;
    cursorEl.style.width = `${width}px`;

    grid.querySelectorAll('.pe-row[data-row]').forEach(row => row.classList.toggle('active', row.dataset.row === cursor.row));
    toolButtons.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.tool === layer.id)));
    stepButton.textContent = `Step ${durLabel(prefs.dur)}`;
    strumButton.hidden = !layer.strums;
    strumButton.textContent = `Strum ${prefs.soft ? 'soft' : 'harsh'}`;
    status.textContent = notice ?? layer.status?.() ?? '';

    paintSelection();
    config.onRefresh?.();

    const reveal = () => {
      const left = originPx + x(cursor.at);
      const view = scroller.clientWidth;
      if (left - labelPx < scroller.scrollLeft) scroller.scrollLeft = Math.max(0, left - labelPx - 24);
      else if (left + width > scroller.scrollLeft + view) scroller.scrollLeft = left + width - view + 24;
    };
    reveal();
    if (!scroller.isConnected) requestAnimationFrame(reveal);
  }

  function toggleDur() {
    prefs.dur = prefs.dur === 0.5 ? 0.25 : 0.5;
    refresh();
  }

  /* In lyrics, F waits a moment: a key typed right after it makes F the first letter of a lyric instead */
  let pendingToggle = null;

  function flushToggle() {
    if (!pendingToggle) return;
    clearTimeout(pendingToggle.timer);
    pendingToggle = null;
    toggleDur();
  }

  function moveBy(sign, span) {
    if (cursor.selection) moveSelection(sign * span);
    else api.advance(sign * span);
  }

  function toggleStrum() {
    prefs.soft = !prefs.soft;
    refresh();
  }

  function selectLayer(layer) {
    cursor.row = cursor.last[layer.id] ?? layer.rows()[0].key;
    refresh();
  }

  function moveRow(delta) {
    const keys = rowKeys();
    cursor.row = keys[Math.max(0, Math.min(keys.length - 1, keys.indexOf(cursor.row) + delta))];
  }

  /* ── Selection ── */

  const itemsOf = layer => (layer.items?.() ?? []).map(item => ({ ...item, layer }));
  const allItems = () => layers.flatMap(itemsOf);
  const idOf = item => refId(item.slot, item.at);
  const selectedItems = () => {
    const ids = new Set((cursor.selection?.items ?? []).map(idOf));
    return allItems().filter(item => ids.has(idOf(item)));
  };
  const byLayer = items => layers.map(layer => [layer, items.filter(item => item.layer === layer)]).filter(([, group]) => group.length);
  const remembered = items => items.map(({ slot, at }) => ({ slot, at }));

  function paintSelection() {
    grid.querySelectorAll('.selected').forEach(el => el.classList.remove('selected'));
    if (!cursor.selection) return;
    const live = selectedItems();
    if (!live.length) {
      cursor.selection = null;
      return;
    }
    cursor.selection.items = remembered(live);
    for (const item of live) {
      grid.querySelectorAll(`[data-ref="${idOf(item)}"]`).forEach(el => el.classList.add('selected'));
    }
  }

  function select(items) {
    cursor.selection = items.length ? { items: remembered(items) } : null;
    if (items.length) cursor.at = clampAt(Math.min(...items.map(item => item.at)));
    refresh();
  }

  /* Applies an edit that keeps the selection, which must already name the new positions */
  function applyKeepingSelection(mutations) {
    config.edit((...args) => mutations.forEach(mutate => mutate(...args)));
    refresh();
    config.sync?.();
  }

  function moveSelection(delta) {
    const moving = selectedItems();
    if (!moving.length) return;
    const ids = new Set(moving.map(idOf));
    const staying = allItems().filter(item => !ids.has(idOf(item)));
    const moved = moving.map(item => ({ ...item, at: item.at + delta }));
    const blocked = moved.some(item => item.at < -EPS || item.at + item.dur > length() + EPS
      || staying.some(other => other.layer === item.layer && overlaps(item, other)));
    if (blocked) return;
    cursor.selection = { items: remembered(moved) };
    cursor.at = clampAt(Math.min(...moved.map(item => item.at)));
    const groups = byLayer(moving);
    const together = groups.map(([layer]) => layer.id);
    applyKeepingSelection(groups.map(([layer, group]) => layer.move(group, delta, together)));
  }

  function warn(text) {
    notice = text;
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => { notice = null; refresh(); }, NOTICE_MS);
    refresh();
  }

  /* Plays the selection at twice or half the speed, starting where it starts */
  function scaleSelection(factor) {
    const chosen = selectedItems();
    if (!chosen.length) return;
    const anchor = Math.min(...chosen.map(item => item.at));
    const scaled = chosen.map(item => {
      const stretches = item.layer.stretches !== false;
      return { ...item, at: anchor + (item.at - anchor) * factor, dur: stretches ? item.dur * factor : item.dur };
    });
    const onGrid = value => Math.abs(value / STEP - Math.round(value / STEP)) < EPS;
    if (factor < 1) {
      const stretched = scaled.filter(item => item.layer.stretches !== false);
      if (stretched.some(item => item.dur < STEP - EPS)) {
        warn('Can\'t speed up: a 16th can\'t get shorter');
        return;
      }
      if (scaled.some(item => !onGrid(item.at)) || stretched.some(item => !onGrid(item.dur))) {
        warn('Can\'t speed up: a note would fall between 16ths');
        return;
      }
    }
    const ids = new Set(chosen.map(idOf));
    const staying = allItems().filter(item => !ids.has(idOf(item)));
    if (scaled.some(item => item.at + item.dur > length() + EPS)) {
      warn('Can\'t slow down: it would run past the end');
      return;
    }
    if (scaled.some(item => staying.some(other => other.layer === item.layer && overlaps(item, other)))) {
      warn(`Can't ${factor < 1 ? 'speed up' : 'slow down'}: a later note is in the way`);
      return;
    }
    cursor.selection = { items: remembered(scaled) };
    cursor.at = clampAt(anchor);
    const groups = byLayer(chosen);
    const together = groups.map(([layer]) => layer.id);
    applyKeepingSelection(groups.map(([layer, group]) => layer.scale(group, anchor, factor, together)));
  }

  function copySelection() {
    const chosen = selectedItems();
    if (!chosen.length) return false;
    const base = Math.min(...chosen.map(item => item.at));
    clipboard = chosen.map(item => ({
      layer: item.layer.id, slot: item.slot, rows: item.rows, rel: item.at - base, dur: item.dur, data: item.layer.copy(item),
    }));
    return true;
  }

  function cutSelection() {
    if (!copySelection()) return false;
    const groups = byLayer(selectedItems());
    edit((...args) => groups.forEach(([layer, group]) => layer.remove(group)(...args)));
    config.sync?.();
    return true;
  }

  function deleteSelection() {
    const groups = byLayer(selectedItems());
    if (!groups.length) return false;
    edit((...args) => groups.forEach(([layer, group]) => layer.remove(group)(...args)));
    config.sync?.();
    return true;
  }

  function pasteAtCursor() {
    if (!clipboard) return false;
    const keys = rowKeys();
    const entries = clipboard.map(entry => ({ ...entry, at: cursor.at + entry.rel }));
    const fits = entries.every(entry => layers.some(layer => layer.id === entry.layer) && entry.rows.every(row => keys.includes(row)));
    if (!fits) return true;
    const everything = allItems();
    const mutations = layers.flatMap(layer => {
      const mine = entries.filter(entry => entry.layer === layer.id);
      if (!mine.length) return [];
      const replaced = everything.filter(item => item.layer === layer && mine.some(entry => overlaps(entry, item)));
      return [layer.paste(mine, replaced)];
    });
    cursor.selection = { items: remembered(entries) };
    applyKeepingSelection(mutations);
    return true;
  }

  /* ── Pointer ── */

  let drag = null;

  function pick(e, laneEl) {
    const rect = laneEl.getBoundingClientRect();
    cursor.row = laneEl.dataset.lane;
    const pixels = e.clientX - rect.left;
    const time = beatAt(pixels);
    const hit = current().snap?.(cursor.row, time);
    cursor.at = hit == null || Math.abs(time - hit) >= STEP - EPS ? gridAt(columnAt(pixels) * STEP) : clampAt(hit);
    refresh();
  }

  function endDrag(apply) {
    if (!drag) return;
    const { rect, moving } = drag;
    drag = null;
    document.removeEventListener('mousemove', onDragMove);
    document.removeEventListener('mouseup', onDragEnd);
    marquee.remove();
    if (!apply) return;
    if (!moving) {
      cursor.selection = null;
      refresh();
      return;
    }
    const origin = grid.getBoundingClientRect();
    const rows = new Set(rowKeys().filter(key => {
      const box = laneEls[key].getBoundingClientRect();
      return box.top - origin.top < rect.y1 && box.bottom - origin.top > rect.y0;
    }));
    const from = beatAt(rect.x0 - originPx);
    const to = beatAt(rect.x1 - originPx);
    select(allItems().filter(item => item.rows.some(row => rows.has(row)) && item.at < to - EPS && item.at + item.dur > from + EPS));
  }

  function onDragMove(e) {
    if (!drag.moving && Math.hypot(e.clientX - drag.clientX, e.clientY - drag.clientY) < DRAG_PX) return;
    drag.moving = true;
    const bounds = scroller.getBoundingClientRect();
    if (e.clientX > bounds.right - EDGE_PX) scroller.scrollLeft += SCROLL_PX;
    else if (e.clientX < bounds.left + labelPx + EDGE_PX) scroller.scrollLeft -= SCROLL_PX;

    const origin = grid.getBoundingClientRect();
    const px = e.clientX - origin.left;
    const py = e.clientY - origin.top;
    drag.rect = { x0: Math.min(drag.x, px), x1: Math.max(drag.x, px), y0: Math.min(drag.y, py), y1: Math.max(drag.y, py) };
    marquee.style.cssText = `left:${drag.rect.x0}px;top:${drag.rect.y0}px;width:${drag.rect.x1 - drag.rect.x0}px;height:${drag.rect.y1 - drag.rect.y0}px`;
    if (!marquee.isConnected) grid.append(marquee);
  }

  const onDragEnd = () => endDrag(true);

  /* Ctrl or Cmd with a click adds the item under the pointer to the selection, or takes it out */
  function toggleSelected(e, laneEl) {
    const row = laneEl.dataset.lane;
    const time = beatAt(e.clientX - laneEl.getBoundingClientRect().left);
    const hit = allItems().find(item => item.rows.includes(row) && item.at <= time + EPS && time < item.at + item.dur - EPS);
    if (!hit) return;
    const chosen = selectedItems();
    const next = chosen.some(item => idOf(item) === idOf(hit)) ? chosen.filter(item => idOf(item) !== idOf(hit)) : [...chosen, hit];
    cursor.selection = next.length ? { items: remembered(next) } : null;
    refresh();
  }

  grid.addEventListener('mousedown', e => {
    const lane = e.target.closest('.pe-lane[data-lane]');
    if (e.button !== 0 || !lane || e.target.closest('input')) return;
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) {
      api.focus();
      toggleSelected(e, lane);
      return;
    }
    pick(e, lane);
    api.focus();
    const origin = grid.getBoundingClientRect();
    drag = { x: e.clientX - origin.left, y: e.clientY - origin.top, clientX: e.clientX, clientY: e.clientY, moving: false, rect: null };
    document.addEventListener('mousemove', onDragMove);
    document.addEventListener('mouseup', onDragEnd);
  });

  grid.addEventListener('dblclick', e => {
    const lane = e.target.closest('.pe-lane[data-lane]');
    if (lane) current().dblclick?.(cursor.row, cursor.at);
  });

  grid.addEventListener('contextmenu', e => {
    const lane = e.target.closest('.pe-lane[data-lane]');
    if (!lane) return;
    e.preventDefault();
    pick(e, lane);
    api.focus();
    const groups = byLayer(selectedItems());
    const selection = groups.length === 1 ? groups[0][0].selectionMenu?.(groups[0][1]) ?? [] : [];
    const speed = cursor.selection ? [
      { label: 'Speed up', onSelect: () => scaleSelection(0.5) },
      { label: 'Slow down', onSelect: () => scaleSelection(2) },
    ] : [];
    const items = [...selection, ...speed, ...(current().menu?.(cursor.row, cursor.at) ?? [])];
    if (items.length) showMenu({ x: e.clientX, y: e.clientY, items, label: 'Note actions' });
  });

  /* ── Keyboard ── */

  function commitBatch() {
    if (!batch.size) return;
    const tokens = [...batch.values()];
    const dur = api.clampDur(batchWide ? 1 : prefs.dur);
    const at = cursor.at;
    batch = new Map();
    batchWide = false;
    current().commit(tokens, at, dur);
    api.advance(dur);
  }

  function onKeyDown(e) {
    if (e.target.matches('input, select, textarea')) return;
    const key = keyOf(e);

    if (pendingToggle && !MODIFIER_KEYS.includes(e.key)) {
      const { text } = pendingToggle;
      if (current().typeAhead && printable(e)) {
        clearTimeout(pendingToggle.timer);
        pendingToggle = null;
        e.preventDefault();
        current().typeAhead(text + e.key);
        return;
      }
      flushToggle();
    }

    if (e.ctrlKey || e.metaKey) {
      if (e.altKey) return;
      if (key === 'ArrowLeft' || key === 'ArrowRight') {
        e.preventDefault();
        moveBy(key === 'ArrowRight' ? 1 : -1, perBar());
        return;
      }
      if (e.shiftKey || !['c', 'x', 'v'].includes(key)) return;
      const act = { c: copySelection, x: cutSelection, v: pasteAtCursor }[key];
      if (act()) e.preventDefault();
      return;
    }
    if (e.target.closest('button, a') && (e.key === 'Enter' || e.key === ' ')) return;

    if ((key === 'Delete' || key === 'Backspace') && cursor.selection && deleteSelection()) {
      e.preventDefault();
      return;
    }

    if (key === 'Escape' && (drag?.moving || cursor.selection)) {
      e.preventDefault();
      e.stopPropagation();
      endDrag(false);
      cursor.selection = null;
      refresh();
      return;
    }

    if (e.altKey) {
      const layer = layers[Number(digitOf(e)) - 1];
      if (layer) { e.preventDefault(); selectLayer(layer); }
      return;
    }

    const layer = current();
    const handled = (() => {
      switch (key) {
        case 'ArrowRight':
        case 'ArrowLeft': {
          moveBy(key === 'ArrowRight' ? 1 : -1, e.shiftKey ? 1 : prefs.dur);
          return true;
        }
        case 'PageDown': api.advance(perBar()); return true;
        case 'PageUp': api.advance(-perBar()); return true;
        case 'Home': api.moveTo(0); return true;
        case 'End': api.moveTo(lastAt()); return true;
        case 'ArrowUp':
        case 'ArrowDown': {
          const delta = key === 'ArrowUp' ? -1 : 1;
          if (!(e.shiftKey && layer.shiftVertical?.(delta))) moveRow(delta);
          refresh();
          return true;
        }
        case 'f':
          if (layer.typeAhead) pendingToggle = { text: e.key, timer: setTimeout(flushToggle, TOGGLE_DELAY_MS) };
          else toggleDur();
          return true;
        case 'c':
          if (e.shiftKey || !config.openChord || layer.id === 'lyrics') return false;
          config.openChord();
          return true;
        case 'p':
          if (e.shiftKey || !config.openProgression || layer.id === 'lyrics') return false;
          config.openProgression();
          return true;
        case 's': if (!layer.strums) return false; toggleStrum(); return true;
        default: return false;
      }
    })();
    if (handled) { e.preventDefault(); return; }

    const token = layer.noteToken?.(key);
    if (token !== undefined) {
      e.preventDefault();
      if (e.repeat) return;
      held.add(key);
      batch.set(key, token);
      if (e.shiftKey) batchWide = true;
      return;
    }
    layer.key?.(e, key);
  }

  function onKeyUp(e) {
    if (!held.delete(keyOf(e))) return;
    if (!held.size) commitBatch();
  }

  /* Keyboard shortcuts work anywhere in the container except while typing in a field */
  function attach(container) {
    const typing = el => el?.matches?.('input, select, textarea') && !el.classList.contains('pe-lyric-input');
    const setShortcuts = el => container.classList.toggle('shortcuts', !!el && container.contains(el) && !typing(el));
    container.addEventListener('keydown', onKeyDown);
    container.addEventListener('keyup', onKeyUp);
    container.addEventListener('focusin', e => setShortcuts(e.target));
    container.addEventListener('focusout', e => {
      setShortcuts(e.relatedTarget);
      if (!container.contains(e.relatedTarget)) held.clear();
    });
  }

  return { api, grid, scroller, toolbar, build, refresh, attach, focus: api.focus };
}
