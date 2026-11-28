import { h } from '../ui/dom.js';
import { showMenu } from '../ui/menu.js';
import { confirmModal, iconButton } from '../ui/forms.js';
import {
  PART_KINDS, STRINGS, beatsPerBar, chordAt, partLabel, partLength, resolvePart,
} from '../model.js';
import * as ops from './ops.js';
import { showToolHelp } from './help.js';
import {
  applyProgression, chordEventDialog, duplicatePartDialog, progressionApplyDialog,
} from './part-dialogs.js';

const STEP = ops.STEP;
const STEP_PX = 22;
const LABEL_PX = 64;
const GUTTER_PX = 4;
const ORIGIN_PX = LABEL_PX + GUTTER_PX;
const MAX_FRET = 24;
const MAX_BARS = 64;
const FRET_WINDOW_MS = 800;

const STRING_KEYS = { o: 1, i: 2, j: 3, n: 4, b: 5 };
const LANES = ['chord', ...STRINGS.map(s => `s${s}`), 'melody', 'lyrics'];
const TOOLS = [
  { id: 'chords', label: 'Chords' },
  { id: 'guitar', label: 'Guitar' },
  { id: 'melody', label: 'Melody' },
  { id: 'lyrics', label: 'Lyrics' },
];
const TECHNIQUES = [
  { type: 'hammer', label: 'Hammer-on', mark: 'H', needsPrevious: true },
  { type: 'pull', label: 'Pull-off', mark: 'P', needsPrevious: true },
  { type: 'slide', label: 'Slide', mark: 'S', needsPrevious: true },
  { type: 'bend', label: 'Bend', mark: '↑' },
  { type: 'vibrato', label: 'Vibrato', mark: '~' },
  { type: 'tie', label: 'Tie', mark: '⌒', needsPrevious: true },
];
const MARKS = Object.fromEntries(TECHNIQUES.map(t => [t.type, t.mark]));

const cursors = new Map();
const registry = new Map();
const prefs = { dur: 0.5 };
const held = new Set();
let batch = new Set();
let batchWide = false;
let fretBuffer = { at: -1, string: 0, text: '', time: 0 };

function cursorFor(partId) {
  if (!cursors.has(partId)) cursors.set(partId, { at: 0, tool: 'guitar', string: 1, octave: 0, acc: 0 });
  return cursors.get(partId);
}

export function jumpTo(partId, at) {
  const cursor = cursorFor(partId);
  cursor.at = at;
  registry.get(partId)?.refresh();
}

export function setBadge(partId, count) {
  registry.get(partId)?.badge(count);
}

const durLabel = dur => (dur === 1 ? '1' : dur === 0.5 ? '½' : '¼');
const px = beats => beats * 4 * STEP_PX;
const ITEM_INSET_PX = 3;
const itemSpan = (at, dur, min = 4) => `left:${px(at) + ITEM_INSET_PX}px;width:${Math.max(px(dur) - ITEM_INSET_PX * 2, min)}px`;
const laneKind = lane => (lane.startsWith('s') ? 'guitar' : lane === 'chord' ? 'chords' : lane);

export function buildPartCard(ctx, partId) {
  const { store } = ctx;
  const cursor = cursorFor(partId);
  const part = () => store.tab.parts.find(p => p.id === partId);
  const perBar = () => beatsPerBar(part().timeSignature || store.tab.timeSignature);
  const length = () => partLength(store.tab, part());
  const lastAt = () => length() - STEP;
  const clampAt = at => Math.max(0, Math.min(ops.snap(at), lastAt()));
  const clampDur = dur => Math.max(STEP, Math.min(dur, length() - cursor.at));

  const edit = (mutate, options = {}) =>
    store.commit(tab => mutate(tab.parts.find(p => p.id === partId), tab), { part: partId, ...options });

  /* ── Header ── */

  const key = name => `${partId}:${name}`;

  const kind = h('select', { class: 'input input-small', 'aria-label': 'Part type', 'data-focus-key': key('kind') },
    PART_KINDS.map(k => h('option', { value: k, selected: k === part().kind }, k)));
  const number = h('input', {
    class: 'input input-small input-number', type: 'number', min: 1, placeholder: '#',
    value: part().number ?? '', 'aria-label': 'Part number',
  });
  const bars = h('input', {
    class: 'input input-small input-number', type: 'number', min: 1, max: MAX_BARS,
    value: part().bars, 'aria-label': 'Bars', 'data-focus-key': key('bars'),
  });
  const signature = h('input', {
    class: 'input input-small input-signature', type: 'text',
    placeholder: store.tab.timeSignature.join('/'),
    value: part().timeSignature ? part().timeSignature.join('/') : '', 'aria-label': 'Time signature', 'data-focus-key': key('time'),
  });
  const badge = h('span', { class: 'badge', hidden: true });
  const title = h('span', { class: 'pe-title' }, partLabel(part()));

  kind.addEventListener('change', () => edit(p => { p.kind = kind.value; }));
  number.addEventListener('input', () => {
    edit(p => { p.number = number.value ? Math.max(1, Number(number.value)) : null; }, { key: `number-${partId}`, quiet: true });
    title.textContent = partLabel(part());
  });
  bars.addEventListener('change', () => {
    const value = Math.max(1, Math.min(MAX_BARS, Math.round(Number(bars.value)) || 1));
    edit((p, tab) => ops.setBars(tab, p, value));
  });
  signature.addEventListener('change', () => {
    const match = signature.value.trim().match(/^(\d{1,2})\s*\/\s*(\d{1,2})$/);
    edit((p, tab) => {
      if (match && [2, 4, 8, 16].includes(Number(match[2]))) p.timeSignature = [Number(match[1]), Number(match[2])];
      else delete p.timeSignature;
      ops.setBars(tab, p, p.bars);
    });
  });

  const move = delta => store.commit(tab => {
    const i = tab.parts.findIndex(p => p.id === partId);
    const j = i + delta;
    if (j < 0 || j >= tab.parts.length) return;
    [tab.parts[i], tab.parts[j]] = [tab.parts[j], tab.parts[i]];
  });

  const small = (label, onclick, props = {}) => h('button', { class: 'btn btn-small', type: 'button', onclick, ...props }, label);
  const index = store.tab.parts.findIndex(p => p.id === partId);

  const body = h('div', { class: 'pe-body' });
  const collapsed = ctx.collapsed.has(partId);
  body.hidden = collapsed;
  const toggle = small(collapsed ? 'Show' : 'Hide', () => {
    body.hidden = !body.hidden;
    toggle.textContent = body.hidden ? 'Show' : 'Hide';
    if (body.hidden) ctx.collapsed.add(partId);
    else ctx.collapsed.delete(partId);
  }, { 'data-focus-key': key('toggle') });

  const head = h('div', { class: 'pe-head' },
    title, kind, number,
    h('label', { class: 'pe-field' }, h('span', {}, 'Bars'), bars),
    h('label', { class: 'pe-field' }, h('span', {}, 'Time'), signature),
    badge,
    h('span', { class: 'spacer' }),
    iconButton('up', 'Move earlier', () => move(-1), key('up'), index === 0),
    iconButton('down', 'Move later', () => move(1), key('down'), index === store.tab.parts.length - 1),
    small('Duplicate to', () => duplicatePartDialog({
      tab: store.tab,
      part: part(),
      onApply: (copy, at) => store.commit(tab => { tab.parts.splice(at, 0, copy); }),
    }), { 'data-focus-key': key('duplicate') }),
    small('Delete', () => confirmModal({
      title: `Delete ${partLabel(part())}?`,
      onConfirm: () => store.commit(tab => { tab.parts = tab.parts.filter(p => p.id !== partId); }),
    }), { 'data-focus-key': key('delete') }),
    toggle);

  /* ── Toolbar ── */

  const toolButtons = TOOLS.map(tool => h('button', {
    class: 'tool', type: 'button', tabindex: -1, dataset: { tool: tool.id },
    onclick: () => { cursor.tool = tool.id; refresh(); grid.focus({ preventScroll: true }); },
  }, tool.label));
  const stepButton = h('button', {
    class: 'btn btn-small', type: 'button', title: 'Default note length (F)', 'data-focus-key': key('step'),
    onclick: () => { toggleDur(); grid.focus({ preventScroll: true }); },
  });
  const helpButton = h('button', {
    class: 'btn btn-small btn-icon', type: 'button', 'aria-label': 'How this tool works', title: 'How this tool works',
    'data-focus-key': key('help'), onclick: () => showToolHelp(cursor.tool),
  }, '?');
  const melodyStatus = h('span', { class: 'pe-status' });
  const toolbar = h('div', { class: 'pe-toolbar' },
    h('div', { class: 'tools', role: 'group', 'aria-label': 'Input tool' }, toolButtons),
    stepButton, helpButton, melodyStatus,
    h('span', { class: 'spacer' }),
    small('Chord here', () => openChord(), { 'data-focus-key': key('chord') }),
    small('Progression', () => openProgression(), { 'data-focus-key': key('progression') }));

  /* ── Grid ── */

  const cursorEl = h('div', { class: 'pe-cursor' });
  const grid = h('div', {
    class: 'pe-grid', tabindex: 0, role: 'application', 'aria-label': `${partLabel(part())} editor`,
    dataset: { part: partId }, 'data-focus-key': key('grid'),
  });
  const scroller = h('div', { class: 'pe-scroll' }, grid);
  const laneEls = {};

  function build() {
    const tab = store.tab;
    const p = part();
    const total = px(length());
    grid.style.setProperty('--lane-w', `${total}px`);
    grid.style.setProperty('--bar-w', `${px(perBar())}px`);
    grid.style.setProperty('--beat-w', `${px(1)}px`);
    grid.style.setProperty('--label-w', `${LABEL_PX}px`);
    grid.style.setProperty('--gutter', `${GUTTER_PX}px`);

    const { notes: resolved } = resolvePart(tab, p);
    const techniques = new Map(p.techniques.map(t => [`${t.at}@${t.string}`, t.type]));
    const rows = [];

    const ruler = h('div', { class: 'pe-row pe-ruler' }, h('div', { class: 'pe-label' }),
      h('div', { class: 'pe-lane' },
        Array.from({ length: p.bars }, (_, b) => h('span', {
          class: 'pe-bar-number', style: `left:${px(b * perBar())}px`,
        }, b + 1))));
    rows.push(ruler);

    for (const lane of LANES) {
      const label = lane === 'chord' ? 'Chords'
        : lane === 'melody' ? 'Melody'
        : lane === 'lyrics' ? 'Lyrics'
        : `${lane.slice(1)} ${tab.tuning[Number(lane.slice(1)) - 1] ?? ''}`;
      const laneEl = h('div', { class: 'pe-lane', dataset: { lane } });
      laneEls[lane] = laneEl;
      rows.push(h('div', { class: `pe-row pe-${lane}`, dataset: { row: lane } }, h('div', { class: 'pe-label' }, label), laneEl));
    }

    for (const event of p.chords) {
      const chord = tab.chords.find(c => c.id === event.chord);
      const basic = event.basic && tab.basics.find(b => b.id === event.basic.id);
      laneEls.chord.append(h('div', {
        class: 'pe-item pe-chord-item', style: itemSpan(event.at, event.dur),
      }, h('span', { class: 'pe-chord-name' }, chord?.name ?? '?'), basic && h('span', { class: 'pe-chord-basic' }, basic.name)));
    }

    for (const note of resolved.filter(n => n.generated)) {
      laneEls[`s${note.string}`]?.append(noteEl(note, note.mute ? null : note.fret, 'generated', ''));
    }
    for (const note of p.notes) {
      if (note.rest) {
        for (const string of STRINGS) laneEls[`s${string}`].append(restEl(note));
        continue;
      }
      const string = ops.stringOf(tab, p, note);
      if (!string) continue;
      const event = chordAt(p, note.at);
      const chord = tab.chords.find(c => c.id === event?.chord);
      const fret = note.mute ? null : note.fret ?? chord?.frets[string - 1] ?? null;
      const mark = MARKS[techniques.get(`${note.at}@${string}`)] ?? '';
      laneEls[`s${string}`]?.append(noteEl(note, fret, note.mute ? 'mute' : '', mark));
    }

    for (const m of p.melody) {
      const text = `${m.acc ? (m.acc > 0 ? '♯' : '♭') : ''}${m.degree}${m.octave ? (m.octave > 0 ? '˙'.repeat(m.octave) : '.'.repeat(-m.octave)) : ''}`;
      laneEls.melody.append(h('div', {
        class: 'pe-item pe-melody-item', style: itemSpan(m.at, m.dur),
      }, text, m.tie && h('span', { class: 'pe-mark' }, '⌒')));
    }
    for (const lyric of p.lyrics) {
      laneEls.lyrics.append(h('div', { class: 'pe-item pe-lyric-item', style: `left:${px(lyric.at) + ITEM_INSET_PX}px` }, lyric.text));
    }

    grid.replaceChildren(...rows, cursorEl);
    refresh();
  }

  function restEl(note) {
    return h('div', { class: 'pe-item pe-rest', style: itemSpan(note.at, note.dur) });
  }

  function noteEl(note, fret, extra, mark) {
    return h('div', {
      class: `pe-item pe-note ${extra}`,
      style: itemSpan(note.at, note.dur, 16),
    }, note.mute ? '×' : fret ?? '', mark && h('span', { class: 'pe-mark' }, mark));
  }

  /* ── Cursor and chrome ── */

  function refresh() {
    cursor.at = clampAt(cursor.at);
    const width = Math.max(px(Math.min(prefs.dur, length() - cursor.at)), STEP_PX);
    cursorEl.style.left = `${ORIGIN_PX + px(cursor.at) - 1}px`;
    cursorEl.style.width = `${width}px`;

    const active = cursor.tool === 'guitar' ? `s${cursor.string}` : cursor.tool === 'chords' ? 'chord' : cursor.tool;
    grid.querySelectorAll('.pe-row[data-row]').forEach(row => row.classList.toggle('active', row.dataset.row === active));
    toolButtons.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.tool === cursor.tool)));
    stepButton.textContent = `Step ${durLabel(prefs.dur)}`;

    const octave = cursor.octave ? `${cursor.octave > 0 ? '+' : ''}${cursor.octave}` : '0';
    melodyStatus.textContent = cursor.tool === 'melody' ? `Octave ${octave}${cursor.acc ? (cursor.acc > 0 ? ' ♯' : ' ♭') : ''}` : '';

    const left = ORIGIN_PX + px(cursor.at);
    const view = scroller.clientWidth;
    if (left - LABEL_PX < scroller.scrollLeft) scroller.scrollLeft = Math.max(0, left - LABEL_PX - 24);
    else if (left + width > scroller.scrollLeft + view) scroller.scrollLeft = left + width - view + 24;
  }

  function toggleDur() {
    prefs.dur = prefs.dur === 0.5 ? 0.25 : 0.5;
    refresh();
  }

  const ROW_ORDER = ['chords', ...STRINGS.map(s => `guitar${s}`), 'melody', 'lyrics'];

  function moveRow(delta) {
    const current = cursor.tool === 'guitar' ? `guitar${cursor.string}` : cursor.tool;
    const next = ROW_ORDER[Math.max(0, Math.min(ROW_ORDER.length - 1, ROW_ORDER.indexOf(current) + delta))];
    if (next.startsWith('guitar')) {
      cursor.tool = 'guitar';
      cursor.string = Number(next.slice(6));
    } else {
      cursor.tool = next;
    }
  }

  const advance = by => { cursor.at = clampAt(cursor.at + by); refresh(); };

  /* ── Pointer ── */

  function pick(e, lane) {
    const rect = lane.getBoundingClientRect();
    cursor.at = clampAt(Math.floor((e.clientX - rect.left) / STEP_PX) * STEP);
    cursor.tool = laneKind(lane.dataset.lane);
    if (cursor.tool === 'guitar') cursor.string = Number(lane.dataset.lane.slice(1));

    const p = part();
    const snapTo = item => { if (item) cursor.at = item.at; };
    if (cursor.tool === 'chords') snapTo(ops.chordEventAt(p, cursor.at));
    else if (cursor.tool === 'melody') snapTo(ops.melodyAt(p, cursor.at));
    else if (cursor.tool === 'guitar') snapTo(noteCovering(cursor.string, cursor.at));
    refresh();
  }

  function noteCovering(string, at) {
    return part().notes.find(n => ops.stringOf(store.tab, part(), n) === string && n.at <= at + 1e-9 && at < n.at + n.dur - 1e-9) ?? null;
  }

  grid.addEventListener('mousedown', e => {
    const lane = e.target.closest('.pe-lane[data-lane]');
    if (e.button !== 0 || !lane || e.target.closest('input')) return;
    e.preventDefault();
    pick(e, lane);
    grid.focus({ preventScroll: true });
  });

  grid.addEventListener('dblclick', e => {
    const lane = e.target.closest('.pe-lane[data-lane]');
    if (lane?.dataset.lane === 'chord') openChord();
    else if (lane?.dataset.lane === 'lyrics') startLyric('');
  });

  grid.addEventListener('contextmenu', e => {
    const lane = e.target.closest('.pe-lane[data-lane]');
    if (!lane) return;
    e.preventDefault();
    pick(e, lane);
    grid.focus({ preventScroll: true });
    const items = menuItems();
    if (items.length) showMenu({ x: e.clientX, y: e.clientY, items, label: 'Note actions' });
  });

  function menuItems() {
    const p = part();
    const tab = store.tab;
    const chordItems = [{ label: 'Chord here…', onSelect: openChord }];

    if (cursor.tool === 'chords') {
      const event = ops.chordEventAt(p, cursor.at);
      return [
        { label: event ? 'Edit chord…' : 'Chord here…', onSelect: openChord },
        { label: 'Apply progression…', onSelect: openProgression },
        ...(event ? [{ label: 'Delete chord', onSelect: () => edit(part => ops.removeChordEvent(part, cursor.at)) }] : []),
      ];
    }

    if (cursor.tool === 'guitar') {
      const note = noteCovering(cursor.string, cursor.at);
      if (!note) return chordItems;
      const string = ops.stringOf(tab, p, note);
      const hasPrevious = p.notes.some(n => ops.stringOf(tab, p, n) === string && n.at < note.at && !n.mute);
      const current = p.techniques.find(t => t.at === note.at && t.string === string);
      return [
        ...TECHNIQUES.map(t => ({
          label: t.label,
          disabled: note.mute || (t.needsPrevious && !hasPrevious),
          onSelect: () => edit(part => ops.setTechnique(part, note.at, string, t.type)),
        })),
        ...(current ? [{ label: 'Remove technique', onSelect: () => edit(part => ops.clearTechnique(part, note.at, string)) }] : []),
        { label: 'Delete note', onSelect: () => edit((part, t) => ops.removeNotes(t, part, note.at, string)) },
        ...chordItems,
      ];
    }

    if (cursor.tool === 'melody') {
      const note = ops.melodyAt(p, cursor.at);
      if (!note) return [];
      return [
        {
          label: note.tie ? 'Remove tie' : 'Tie to next',
          onSelect: () => edit(part => {
            const target = ops.melodyAt(part, note.at);
            if (target.tie) delete target.tie;
            else target.tie = true;
          }),
        },
        { label: 'Delete note', onSelect: () => edit(part => ops.removeMelody(part, note.at)) },
      ];
    }

    const lyric = p.lyrics.find(l => l.at === cursor.at);
    return lyric ? [
      { label: 'Edit lyric', onSelect: () => startLyric('') },
      { label: 'Delete lyric', onSelect: () => edit(part => ops.putLyric(part, cursor.at, '')) },
    ] : [];
  }

  /* ── Dialogs ── */

  function openChord() {
    chordEventDialog({
      tab: store.tab,
      part: part(),
      at: cursor.at,
      onApply: event => edit(p => ops.putChordEvent(p, event)),
    });
  }

  function openProgression() {
    progressionApplyDialog({
      tab: store.tab,
      at: cursor.at,
      onApply: (progression, basic) => edit((p, tab) => applyProgression(tab, p, cursor.at, progression, basic)),
    });
  }

  /* ── Lyrics ── */

  function startLyric(initial) {
    const existing = part().lyrics.find(l => l.at === cursor.at);
    const field = h('input', {
      class: 'pe-lyric-input', type: 'text', value: initial || existing?.text || '',
      style: `left:${px(cursor.at) + ITEM_INSET_PX}px`, 'aria-label': 'Lyric',
    });
    laneEls.lyrics.append(field);
    field.focus();
    field.setSelectionRange(field.value.length, field.value.length);

    let done = false;
    const at = cursor.at;
    const finish = save => {
      if (done) return;
      done = true;
      const text = field.value;
      field.remove();
      if (save) {
        cursor.at = nextOnset(at);
        edit(p => ops.putLyric(p, at, text));
      }
      grid.focus({ preventScroll: true });
    };
    field.addEventListener('keydown', e => {
      e.stopPropagation();
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); finish(true); }
      else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
    });
    field.addEventListener('blur', () => finish(true));
  }

  function nextOnset(at) {
    const generated = resolvePart(store.tab, part()).notes.filter(n => n.generated);
    const next = ops.onsets(part(), generated).find(x => x > at + 1e-9);
    return clampAt(next ?? at + prefs.dur);
  }

  /* ── Keyboard ── */

  function commitBatch() {
    if (!batch.size) return;
    const keys = [...batch];
    const dur = clampDur(batchWide ? 1 : prefs.dur);
    const at = cursor.at;
    batch = new Set();
    batchWide = false;
    edit(p => {
      for (const key of keys) ops.putNote(p, { at, dur, string: key === ' ' ? 'R' : STRING_KEYS[key] });
    });
    advance(dur);
  }

  function typeFret(digit) {
    const now = Date.now();
    const continuing = fretBuffer.at === cursor.at && fretBuffer.string === cursor.string && now - fretBuffer.time < FRET_WINDOW_MS;
    let text = continuing ? fretBuffer.text + digit : digit;
    if (Number(text) > MAX_FRET) text = digit;
    fretBuffer = { at: cursor.at, string: cursor.string, text, time: now };

    const fret = Number(text);
    const { at, string } = cursor;
    const dur = clampDur(prefs.dur);
    edit((p, tab) => {
      const target = p.notes.find(n => n.at === at && ops.stringOf(tab, p, n) === string);
      if (target) {
        target.fret = fret;
        delete target.mute;
      } else {
        ops.putNote(p, { at, dur, string, fret });
      }
    });
  }

  function typeMelody(degree, wide) {
    const dur = clampDur(wide ? 1 : prefs.dur);
    const note = { at: cursor.at, dur, degree, octave: degree ? cursor.octave : 0 };
    if (degree && cursor.acc) note.acc = cursor.acc;
    cursor.acc = 0;
    edit(p => ops.putMelody(p, note));
    advance(dur);
  }

  const printable = e => e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey;
  const digitOf = e => e.code.match(/^(?:Digit|Numpad)(\d)$/)?.[1];

  function onKeyDown(e) {
    if (e.ctrlKey || e.metaKey || e.target.matches('input, select, textarea')) return;
    if (e.target.closest('button, a') && (e.key === 'Enter' || e.key === ' ')) return;
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;

    if (e.altKey) {
      const tool = TOOLS[Number(digitOf(e)) - 1];
      if (tool) { e.preventDefault(); cursor.tool = tool.id; refresh(); }
      return;
    }

    const handled = (() => {
      switch (key) {
        case 'ArrowRight': advance(prefs.dur); return true;
        case 'ArrowLeft': advance(-prefs.dur); return true;
        case 'PageDown': advance(perBar()); return true;
        case 'PageUp': advance(-perBar()); return true;
        case 'Home': cursor.at = 0; refresh(); return true;
        case 'End': cursor.at = lastAt(); refresh(); return true;
        case 'ArrowUp':
        case 'ArrowDown': {
          const delta = key === 'ArrowUp' ? -1 : 1;
          if (e.shiftKey && cursor.tool === 'melody') cursor.octave = Math.max(-2, Math.min(2, cursor.octave - delta));
          else moveRow(delta);
          refresh();
          return true;
        }
        case 'f': toggleDur(); return true;
        default: return false;
      }
    })();
    if (handled) { e.preventDefault(); return; }

    if (cursor.tool === 'guitar') guitarKey(e, key);
    else if (cursor.tool === 'melody') melodyKey(e, key);
    else if (cursor.tool === 'lyrics') lyricKey(e, key);
    else chordKey(e, key);
  }

  function guitarKey(e, key) {
    if (key in STRING_KEYS || key === ' ') {
      e.preventDefault();
      if (e.repeat) return;
      held.add(key);
      batch.add(key);
      if (e.shiftKey) batchWide = true;
    } else if (key === 'q') {
      e.preventDefault();
      const dur = clampDur(e.shiftKey ? 1 : prefs.dur);
      const at = cursor.at;
      edit((p, tab) => ops.putRest(tab, p, at, dur));
      advance(dur);
    } else if (digitOf(e) != null && !e.shiftKey) {
      e.preventDefault();
      typeFret(digitOf(e));
    } else if (key === '-') {
      e.preventDefault();
      const by = prefs.dur;
      const at = cursor.at;
      edit(p => ops.extendNotes(p, at, by, length()));
      advance(by);
    } else if (key === 'Enter') {
      e.preventDefault();
      advance(prefs.dur);
    } else if (key === 'Delete' || key === 'Backspace') {
      e.preventDefault();
      const at = cursor.at;
      const string = noteCovering(cursor.string, at) ? cursor.string : null;
      edit((p, tab) => ops.removeNotes(tab, p, at, string));
    }
  }

  function melodyKey(e, key) {
    const digit = digitOf(e);
    if (digit != null && Number(digit) <= 7) {
      e.preventDefault();
      typeMelody(Number(digit), e.shiftKey);
    } else if (key === '[' || key === ']') {
      e.preventDefault();
      const value = key === '[' ? -1 : 1;
      cursor.acc = cursor.acc === value ? 0 : value;
      refresh();
    } else if (key === '-') {
      e.preventDefault();
      const by = prefs.dur;
      const at = cursor.at;
      edit(p => ops.extendMelody(p, at, by, length()));
      advance(by);
    } else if (key === 'Delete' || key === 'Backspace') {
      e.preventDefault();
      const at = cursor.at;
      edit(p => ops.removeMelody(p, at));
    }
  }

  function lyricKey(e, key) {
    if (key === 'Enter') {
      e.preventDefault();
      startLyric('');
    } else if (printable(e)) {
      e.preventDefault();
      startLyric(e.key);
    } else if (key === 'Delete' || key === 'Backspace') {
      e.preventDefault();
      const at = cursor.at;
      edit(p => ops.putLyric(p, at, ''));
    }
  }

  function chordKey(e, key) {
    if (key === 'Enter') {
      e.preventDefault();
      openChord();
    } else if (key === 'Delete' || key === 'Backspace') {
      e.preventDefault();
      const at = cursor.at;
      edit(p => ops.removeChordEvent(p, at));
    }
  }

  function onKeyUp(e) {
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (!held.delete(key)) return;
    if (!held.size) commitBatch();
  }

  /* ── Assemble ── */

  body.append(toolbar, scroller);
  const card = h('section', { class: 'part-card', dataset: { part: partId } }, head, body);
  const typing = el => el?.matches?.('input, select, textarea') && !el.classList.contains('pe-lyric-input');
  const setShortcuts = el => card.classList.toggle('shortcuts', !!el && card.contains(el) && !typing(el));
  card.addEventListener('keydown', onKeyDown);
  card.addEventListener('keyup', onKeyUp);
  card.addEventListener('focusin', e => setShortcuts(e.target));
  card.addEventListener('focusout', e => {
    setShortcuts(e.relatedTarget);
    if (!card.contains(e.relatedTarget)) held.clear();
  });

  registry.set(partId, {
    refresh,
    badge: count => {
      badge.hidden = count === 0;
      badge.textContent = count === 1 ? '1 warning' : `${count} warnings`;
    },
    focus: () => grid.focus({ preventScroll: true }),
    scroller,
  });
  build();
  return card;
}

export function focusPart(partId) {
  registry.get(partId)?.focus();
}

export function partScroller(partId) {
  return registry.get(partId)?.scroller;
}
