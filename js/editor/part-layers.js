import { h } from '../ui/dom.js';
import { STRINGS, chordAt, resolvePart, strumStrings } from '../model.js';
import * as ops from './ops.js';
import { digitOf, prefs, printable, tag } from './grid.js';
import { TECHNIQUES, TECHNIQUE_MARKS as MARKS } from '../techniques.js';

const MAX_FRET = 24;
const FRET_WINDOW_MS = 800;
const STRING_KEYS = { o: 1, i: 2, j: 3, n: 4, b: 5, ' ': 'R' };
const ALL_ROWS = STRINGS.map(s => `s${s}`);
const LYRIC_PADDING_PX = 12;

let measureContext = null;
function lyricWidth(text) {
  measureContext ??= document.createElement('canvas').getContext('2d');
  measureContext.font = `12.8px ${getComputedStyle(document.body).fontFamily}`;
  return measureContext.measureText(text).width;
}

/* The rows a typed strum covers, from its start and stop strings */
const strumRows = note => strumStrings(note, STRINGS).map(s => `s${s}`);

/*
 * ctx: { tab(), part(), openChord(), openProgression() }
 */
export function partLayers(api, ctx) {
  const { cursor } = api;
  const { tab, part } = ctx;
  const edit = api.edit;

  const delKey = key => key === 'Delete' || key === 'Backspace';
  const stringRow = () => Number(cursor.row.slice(1));

  /* Selection of a list of events that each start at a time */
  const timed = (key, row, width = event => event.dur, stretches = true) => ({
    stretches,
    items: () => part()[key].map(event => ({ slot: row, at: event.at, dur: width(event), rows: [row] })),
    move: (items, delta) => p => ops.moveTimed(p, key, items, delta),
    scale: (items, anchor, factor) => p => ops.scaleTimed(p, key, items, anchor, factor, stretches),
    remove: items => p => ops.removeTimed(p, key, items),
    copy: item => ops.copyTimed(part(), key, item),
    paste: (entries, replaced) => p => ops.pasteTimed(p, key, entries, replaced),
  });

  /* ── Chords ── */

  const chords = {
    id: 'chords',
    label: 'Chords',
    rows: () => [{ key: 'chord', label: 'Chords' }],
    render() {
      const { stamps } = resolvePart(tab(), part());
      for (const event of part().chords) {
        const chord = tab().chords.find(c => c.id === event.chord);
        const basic = stamps.get(event);
        api.lane('chord').append(tag(h('div', {
          class: 'pe-item pe-chord-item', style: api.span(event.at, event.dur),
        }, h('span', { class: 'pe-chord-name' }, chord?.name ?? '?'), basic && h('span', { class: 'pe-chord-basic' }, basic.name)), 'chord', event.at));
      }
    },
    ...timed('chords', 'chord'),
    snap: (row, at) => ops.chordEventAt(part(), at)?.at,
    dblclick: () => ctx.openChord(),
    key(e, key) {
      if (key === 'Enter' || key === 'x') {
        e.preventDefault();
        ctx.openChord();
      } else if (delKey(key)) {
        e.preventDefault();
        const at = cursor.at;
        edit((p, t) => ops.removeChordEvent(t, p, at));
      }
    },
    menu(row, at) {
      const event = ops.chordEventAt(part(), at);
      return [
        { label: event ? 'Edit chord…' : 'Chord here…', onSelect: ctx.openChord },
        { label: 'Apply progression…', onSelect: ctx.openProgression },
        ...(event ? [{ label: 'Delete chord', onSelect: () => edit((p, t) => ops.removeChordEvent(t, p, at)) }] : []),
      ];
    },
  };

  /* ── Guitar ── */

  const noteCovering = (string, at) => part().notes.find(n =>
    ops.stringOf(tab(), part(), n) === string && n.at <= at + 1e-9 && at < n.at + n.dur - 1e-9) ?? null;
  const strumCovering = at => part().notes.find(n => n.strum && n.at <= at + 1e-9 && at < n.at + n.dur - 1e-9) ?? null;

  /* Two digits typed in quick succession make one fret. The card is rebuilt after every edit, so the digits are remembered in the cursor */
  function typeFret(digit, wide) {
    const now = Date.now();
    const string = stringRow();
    const typing = api.state('fret', { at: -1, string: 0, text: '', time: 0 });
    const continuing = typing.at === cursor.at && typing.string === string && now - typing.time < FRET_WINDOW_MS;
    let text = continuing ? typing.text + digit : digit;
    if (Number(text) > MAX_FRET) text = digit;
    Object.assign(typing, { at: cursor.at, string, text, time: now });

    const fret = Number(text);
    const { at } = cursor;
    const dur = api.clampDur(wide ? 1 : prefs.dur);
    edit((p, t) => {
      const target = p.notes.find(n => n.at === at && ops.stringOf(t, p, n) === string);
      if (target && !wide) {
        target.fret = fret;
      } else {
        p.notes = p.notes.filter(n => n !== target);
        ops.putNote(t, p, { at, dur, string, fret });
      }
    });
  }

  const guitar = {
    id: 'guitar',
    label: 'Guitar',
    strums: true,
    rows: () => STRINGS.map(s => ({ key: `s${s}`, label: `${s} ${tab().tuning[s - 1] ?? ''}` })),
    render() {
      const t = tab();
      const p = part();
      const techniques = new Map(p.techniques.map(x => [`${x.at}@${x.string}`, x.type]));

      const chordOf = at => t.chords.find(c => c.id === chordAt(p, at)?.chord);
      /* × marks a note of the chord itself; a number is a fret that differs from it */
      const label = (string, at, fret) => (fret != null && fret === chordOf(at)?.frets[string - 1] ? '×' : fret ?? '');

      for (const note of p.notes) {
        if (note.rest) {
          for (const string of STRINGS) api.lane(`s${string}`).append(tag(h('div', { class: 'pe-item pe-rest', style: api.span(note.at, note.dur) }), 'rest', note.at));
        } else if (note.strum) {
          const rows = strumRows(note);
          api.lane(rows[0])?.append(tag(api.strumEl(note.at, note.dur, note.strum, rows.length, note.soft, note.arp), 'strum', note.at));
        } else {
          const string = ops.stringOf(t, p, note);
          if (!string) continue;
          const fret = note.fret ?? chordOf(note.at)?.frets[string - 1] ?? null;
          const mark = MARKS[techniques.get(`${note.at}@${string}`)] ?? '';
          api.lane(`s${string}`)?.append(tag(api.noteEl(note, label(string, note.at, fret), '', mark), `s${string}`, note.at));
        }
      }
    },
    items() {
      const t = tab();
      const p = part();
      return p.notes.flatMap(note => {
        const slot = ops.slotOf(t, p, note);
        if (!slot) return [];
        const rows = note.rest ? ALL_ROWS : note.strum ? strumRows(note) : [slot];
        return [{ slot, at: note.at, dur: note.dur, rows }];
      });
    },
    move: (items, delta, together) => (p, t) => ops.moveItems(t, p, items, delta, !together.includes('chords')),
    scale: (items, anchor, factor, together) => (p, t) => ops.scaleItems(t, p, items, anchor, factor, !together.includes('chords')),
    remove: items => (p, t) => ops.removeItems(t, p, items),
    copy: item => ops.copyItem(tab(), part(), item),
    paste: (entries, replaced) => (p, t) => ops.pasteItems(t, p, entries, replaced),
    snap: (row, at) => (noteCovering(Number(row.slice(1)), at) ?? strumCovering(at))?.at,
    noteToken: key => STRING_KEYS[key],
    commit(tokens, at, dur) {
      edit((p, t) => { for (const string of tokens) ops.putNote(t, p, { at, dur, string }); });
    },
    key(e, key) {
      const dur = api.clampDur(e.shiftKey ? 1 : prefs.dur);
      const at = cursor.at;
      if (key === 'q') {
        e.preventDefault();
        edit((p, t) => ops.putRest(t, p, at, dur));
        api.advance(dur);
      } else if (key === 'v' || key === 'r') {
        e.preventDefault();
        edit((p, t) => ops.putStrum(t, p, at, dur, key === 'v' ? 'down' : 'up', prefs.soft));
        api.advance(dur);
      } else if (key === 'e' || key === 't') {
        e.preventDefault();
        edit((p, t) => ops.putStrum(t, p, at, dur, key === 't' ? 'down' : 'up', false, true));
        api.advance(dur);
      } else if (key === 'x') {
        e.preventDefault();
        const string = stringRow();
        edit((p, t) => ops.putNote(t, p, { at, dur, string }));
        api.advance(dur);
      } else if (digitOf(e) != null) {
        e.preventDefault();
        if (!e.repeat) typeFret(digitOf(e), e.shiftKey);
      } else if (key === '-' || key === '_') {
        e.preventDefault();
        const by = e.shiftKey ? 1 : prefs.dur;
        const options = { selected: cursor.selection?.items, string: stringRow() };
        if (!ops.canExtendNotes(tab(), part(), at, by, api.length(), options)) return;
        edit((p, t) => ops.extendNotes(t, p, at, by, api.length(), options));
        api.advance(by);
      } else if (key === 'Enter') {
        e.preventDefault();
        api.advance(prefs.dur);
      } else if (delKey(key)) {
        e.preventDefault();
        const string = stringRow();
        edit((p, t) => ops.trimAt(t, p, at, string));
      }
    },
    selectionMenu(items) {
      const starts = new Set(items.map(item => item.at.toFixed(6)));
      if (items.length !== 3 || starts.size !== 3) return [];
      return [{
        label: 'Make triplet',
        onSelect: () => {
          const ordered = [...items].sort((a, b) => a.at - b.at);
          const moved = ordered.map((item, index) => ({ slot: item.slot, at: ops.tripletAt(ordered[0].at, index) }));
          api.keepSelection(moved, (p, t) => ops.makeTriplet(t, p, items));
        },
      }];
    },
    menu(row, at) {
      const p = part();
      const t = tab();
      const chordItem = { label: 'Chord here…', onSelect: ctx.openChord };
      const strum = strumCovering(at);
      if (strum) {
        const covered = strumStrings(strum, STRINGS);
        const [low, high] = [Math.min(...covered), Math.max(...covered)];
        const range = strum.strum === 'down' ? [low, high] : [high, low];
        return [
          {
            label: 'Strings',
            fields: [{ label: 'Start', value: range[0] }, { label: 'Stop', value: range[1] }],
            onApply: values => {
              const [from, to] = values.map(Number);
              const everything = !values.every(v => /^[1-6]$/.test(v)) || (Math.min(from, to) === 1 && Math.max(from, to) === 6);
              edit((part, tb) => ops.setStrumRange(tb, part, strum.at, everything ? null : [from, to]));
            },
          },
          ...(strum.arp ? [] : [{
            label: strum.soft ? 'Make harsh' : 'Make soft',
            onSelect: () => edit(part => {
              const target = part.notes.find(n => n.strum && n.at === strum.at);
              if (target.soft) delete target.soft;
              else target.soft = true;
            }),
          }]),
          { label: 'Delete strum', onSelect: () => edit((part, tb) => ops.removeNotes(tb, part, strum.at, null)) },
          chordItem,
        ];
      }
      const note = noteCovering(stringRow(), at);
      if (!note) return [chordItem];
      const string = ops.stringOf(t, p, note);
      const hasPrevious = p.notes.some(n => ops.stringOf(t, p, n) === string && n.at < note.at);
      const current = p.techniques.find(x => x.at === note.at && x.string === string);
      return [
        ...TECHNIQUES.map(x => ({
          label: x.label,
          disabled: x.needsPrevious && !hasPrevious,
          onSelect: () => edit(part => ops.setTechnique(part, note.at, string, x.type)),
        })),
        ...(current ? [{ label: 'Remove technique', onSelect: () => edit(part => ops.clearTechnique(part, note.at, string)) }] : []),
        { label: 'Delete note', onSelect: () => edit((part, tb) => ops.removeNotes(tb, part, note.at, string)) },
        chordItem,
      ];
    },
  };

  /* ── Melody ── */

  const melodyState = () => api.state('melody', { octave: 0, acc: 0 });

  function typeMelody(degree, wide) {
    const state = melodyState();
    const dur = api.clampDur(wide ? 1 : prefs.dur);
    const note = { at: cursor.at, dur, degree, octave: degree ? state.octave : 0 };
    if (degree && state.acc) note.acc = state.acc;
    state.acc = 0;
    edit(p => ops.putMelody(p, note));
    api.advance(dur);
  }

  const melody = {
    id: 'melody',
    label: 'Melody',
    rows: () => [{ key: 'melody', label: 'Melody' }],
    render() {
      for (const m of part().melody) {
        const text = `${m.acc ? (m.acc > 0 ? '♯' : '♭') : ''}${m.degree}${m.octave ? (m.octave > 0 ? '˙'.repeat(m.octave) : '.'.repeat(-m.octave)) : ''}`;
        api.lane('melody').append(tag(h('div', {
          class: 'pe-item pe-melody-item', style: api.span(m.at, m.dur),
        }, text, m.tie && h('span', { class: 'pe-mark' }, '⌒')), 'melody', m.at));
      }
    },
    ...timed('melody', 'melody'),
    snap: (row, at) => ops.melodyAt(part(), at)?.at,
    status() {
      const { octave, acc } = melodyState();
      return `Octave ${octave ? `${octave > 0 ? '+' : ''}${octave}` : '0'}${acc ? (acc > 0 ? ' ♯' : ' ♭') : ''}`;
    },
    shiftVertical(delta) {
      const state = melodyState();
      state.octave = Math.max(-2, Math.min(2, state.octave - delta));
      return true;
    },
    key(e, key) {
      const digit = digitOf(e);
      if (digit != null && Number(digit) <= 7) {
        e.preventDefault();
        typeMelody(Number(digit), e.shiftKey);
      } else if (key === '[' || key === ']') {
        e.preventDefault();
        const state = melodyState();
        const value = key === '[' ? -1 : 1;
        state.acc = state.acc === value ? 0 : value;
        api.refresh();
      } else if (key === '-' || key === '_') {
        e.preventDefault();
        const at = cursor.at;
        const by = e.shiftKey ? 1 : prefs.dur;
        if (!ops.canExtendMelody(part(), at, by, api.length())) return;
        edit(p => ops.extendMelody(p, at, by, api.length()));
        api.advance(by);
      } else if (key === 'Enter') {
        e.preventDefault();
        api.advance(prefs.dur);
      } else if (delKey(key)) {
        e.preventDefault();
        const at = cursor.at;
        edit(p => ops.trimMelody(p, at));
      }
    },
    menu(row, at) {
      const note = ops.melodyAt(part(), at);
      if (!note) return [];
      return [
        {
          label: note.tie ? 'Remove tie' : 'Tie to next',
          onSelect: () => edit(p => {
            const target = ops.melodyAt(p, note.at);
            if (target.tie) delete target.tie;
            else target.tie = true;
          }),
        },
        { label: 'Delete note', onSelect: () => edit(p => ops.removeMelody(p, note.at)) },
      ];
    },
  };

  /* ── Lyrics ── */

  function startLyric(initial) {
    const at = cursor.at;
    const existing = part().lyrics.find(l => l.at === at);
    const field = h('input', {
      class: 'pe-lyric-input', type: 'text', value: initial || existing?.text || '',
      style: `left:${api.left(at)}px`, 'aria-label': 'Lyric',
    });
    api.lane('lyrics').append(field);
    field.focus();
    field.setSelectionRange(field.value.length, field.value.length);

    let done = false;
    const finish = (save, refocus = true) => {
      if (done) return;
      done = true;
      const text = field.value;
      field.remove();
      if (refocus) api.focus();
      if (save) {
        cursor.at = at + prefs.dur;
        edit(p => ops.putLyric(p, at, text));
      }
    };
    field.addEventListener('keydown', e => {
      e.stopPropagation();
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); finish(true); }
      else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
    });
    field.addEventListener('blur', () => finish(true, false));
  }

  const lyrics = {
    id: 'lyrics',
    label: 'Lyrics',
    rows: () => [{ key: 'lyrics', label: 'Lyrics' }],
    render() {
      for (const lyric of part().lyrics) {
        api.lane('lyrics').append(tag(h('div', { class: 'pe-item pe-lyric-item', style: `left:${api.left(lyric.at)}px` }, lyric.text), 'lyrics', lyric.at));
      }
    },
    ...timed('lyrics', 'lyrics', () => ops.STEP, false),
    fit() {
      const sorted = [...part().lyrics].sort((a, b) => a.at - b.at);
      return sorted.map((lyric, i) => ({
        at: lyric.at,
        to: Math.min(sorted[i + 1]?.at ?? Infinity, Math.floor(lyric.at + 1e-9) + 1),
        width: lyricWidth(lyric.text) + LYRIC_PADDING_PX,
      }));
    },
    dblclick: () => startLyric(''),
    typeAhead: startLyric,
    key(e, key) {
      if (key === 'Enter' || key === 'x') {
        e.preventDefault();
        startLyric('');
      } else if (printable(e)) {
        e.preventDefault();
        startLyric(e.key);
      } else if (delKey(key)) {
        e.preventDefault();
        const at = cursor.at;
        edit(p => ops.putLyric(p, at, ''));
      }
    },
    menu(row, at) {
      if (!part().lyrics.some(l => l.at === at)) return [];
      return [
        { label: 'Edit lyric', onSelect: () => startLyric('') },
        { label: 'Delete lyric', onSelect: () => edit(p => ops.putLyric(p, at, '')) },
      ];
    },
  };

  return [chords, guitar, melody, lyrics];
}
