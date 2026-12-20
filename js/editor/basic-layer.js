import { h } from '../ui/dom.js';
import { strumDirection } from '../model.js';
import { digitOf, prefs, tag } from './grid.js';
import { THIRD, tripletAt } from './ops.js';
import { onTrack } from './track.js';
import { isSingleStringLane } from './lane-label.js';
import { TECHNIQUES, TECHNIQUE_MARKS } from '../techniques.js';

const EPS = 1e-9;
const NOTE_KEYS = { o: 0, i: 1, j: 2, n: 3, b: 4 };
const MAX_FRET = 24;
const FRET_WINDOW_MS = 800;

const covers = (event, at) => event.at <= at + EPS && at < event.at + event.dur - EPS;
const span = event => [Math.min(event.from, event.to), Math.max(event.from, event.to)];
const sameAt = (event, at) => Math.abs(event.at - at) < EPS;
const byAt = (a, b) => a.at - b.at;
const findEvent = (state, item) => state.events.find(e => sameAt(e, item.at) && (item.slot === 'strum' || item.slot === 'rest' ? e.kind === item.slot : e.kind === 'pluck' && e.lane === item.lane));
const removeEvents = (state, items) => {
  const doomed = items.map(item => findEvent(state, item));
  state.events = state.events.filter(e => !doomed.includes(e));
};
const isTarget = (event, target) => event.kind === target.kind && sameAt(event, target.at) && (target.kind !== 'pluck' || event.lane === target.lane);

/* ── Edits on a basic being drafted: { labels, events, length } ── */

export function makeTriplet(state, items) {
  const ordered = [...items].sort((a, b) => a.at - b.at);
  const targets = ordered.map((item, index) => ({ event: findEvent(state, item), at: tripletAt(ordered[0].at, index) }));
  for (const { event, at } of targets) {
    event.at = at;
    event.dur = THIRD;
  }
  state.events.sort(byAt);
}

const trackTests = (lane, count) => [
  event => event.kind === 'pluck' && event.lane === lane,
  event => lanesOf(event, count).includes(lane),
];

/* A rest covers every lane there is, including lanes added later */
const lanesOf = (event, count) => {
  if (event.kind === 'rest') return Array.from({ length: count }, (_, i) => i);
  if (event.kind === 'pluck') return [event.lane];
  const [lo, hi] = span(event);
  return Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
};

/* What lies in the way of a claimed stretch is squeezed out of it: what began before is cut short, what began inside is pushed back behind it */
function squeezeEvents(state, claim, except) {
  const end = claim.at + claim.dur;
  const doomed = [];
  for (const event of state.events) {
    const finish = event.at + event.dur;
    if (event === except || event.at >= end - EPS || finish <= claim.at + EPS || !lanesOf(event, state.labels.length).some(lane => claim.lanes.includes(lane))) continue;
    if (event.at < claim.at - EPS) {
      event.dur = claim.at - event.at;
    } else if (finish > end + EPS && end < state.length - EPS) {
      event.at = end;
      event.dur = finish - end;
    } else {
      doomed.push(event);
    }
  }
  state.events = state.events.filter(event => !doomed.includes(event));
}

export function putPluck(state, at, dur, lane, fret) {
  state.events = state.events.filter(e => !(sameAt(e, at) && (e.kind !== 'pluck' || e.lane === lane)));
  const event = { at, dur, lane, kind: 'pluck', ...(fret != null && { fret }) };
  squeezeEvents(state, { at, dur, lanes: [lane] }, event);
  state.events.push(event);
  state.events.sort(byAt);
}

export function putStrum(state, at, dur, from, to, dir, soft, arp) {
  state.events = state.events.filter(e => !sameAt(e, at));
  const event = { at, dur, lane: from, kind: 'strum', from, to, dir, ...(soft && { soft }), ...(arp && { arp }) };
  squeezeEvents(state, { at, dur, lanes: lanesOf(event, state.labels.length) }, event);
  state.events.push(event);
  state.events.sort(byAt);
}

export function putRest(state, at, dur) {
  state.events = state.events.filter(e => !sameAt(e, at));
  const event = { at, dur, kind: 'rest' };
  squeezeEvents(state, { at, dur, lanes: lanesOf(event, state.labels.length) }, event);
  state.events.push(event);
  state.events.sort(byAt);
}

export function removeLane(state, index) {
  state.labels.splice(index, 1);
  const last = state.labels.length - 1;
  const shift = lane => Math.min(lane > index ? lane - 1 : lane, last);
  state.events = state.events
    .filter(e => !(e.kind === 'pluck' && e.lane === index))
    .map(e => (e.kind === 'pluck' ? { ...e, lane: shift(e.lane) }
      : e.kind === 'rest' ? e
      : { ...e, lane: shift(e.from), from: shift(e.from), to: shift(e.to) }));
}

/* Moves a lane to a new place in the list; its notes and the strums' lane ranges follow */
export function moveLane(state, from, to) {
  const order = state.labels.map((_, i) => i);
  order.splice(to, 0, ...order.splice(from, 1));
  const place = new Map(order.map((old, now) => [old, now]));
  state.labels = order.map(old => state.labels[old]);
  state.events = state.events.map(e => (e.kind === 'pluck' ? { ...e, lane: place.get(e.lane) }
    : e.kind === 'rest' ? e
    : { ...e, lane: place.get(e.from), from: place.get(e.from), to: place.get(e.to) }));
}

export function setLength(state, length) {
  state.length = length;
  state.events = state.events
    .filter(e => e.at < length - EPS)
    .map(e => ({ ...e, dur: Math.min(e.dur, length - e.at) }));
}

/*
 * The single layer of the basic editor: one row per lane, labels supplied by the dialog.
 * ctx: { state(), labelFor(index) }
 */
export function basicLayer(api, ctx) {
  const { cursor, edit } = api;
  const laneIndex = () => Number(cursor.row.slice(4));
  const strumAt = (lane, at) => ctx.state().events.find(e => {
    if (e.kind !== 'strum' || !covers(e, at)) return false;
    const [lo, hi] = span(e);
    return lane >= lo && lane <= hi;
  });
  const pluckAt = (lane, at) => ctx.state().events.find(e => e.kind === 'pluck' && e.lane === lane && covers(e, at));
  const restAt = at => ctx.state().events.find(e => e.kind === 'rest' && covers(e, at));
  const eventAt = (lane, at) => pluckAt(lane, at) ?? strumAt(lane, at) ?? restAt(at);
  const count = () => ctx.state().labels.length;

  const last = () => ctx.state().labels.length - 1;
  const fullStrum = down => (down ? [0, last(), 'down'] : [last(), 0, 'up']);
  const canFret = lane => isSingleStringLane(ctx.state().labels[lane] ?? '');

  const pluckHere = (at, dur, lanes) => edit(s => lanes.forEach(lane => putPluck(s, at, dur, lane)));

  function typeFret(digit, wide) {
    const lane = laneIndex();
    const at = cursor.at;
    const now = Date.now();
    const typing = api.state('fret', { at: -1, lane: -1, text: '', time: 0 });
    const continuing = typing.at === at && typing.lane === lane && now - typing.time < FRET_WINDOW_MS;
    let text = continuing ? typing.text + digit : digit;
    if (Number(text) > MAX_FRET) text = digit;
    Object.assign(typing, { at, lane, text, time: now });

    edit(s => {
      const event = s.events.find(e => e.kind === 'pluck' && e.lane === lane && sameAt(e, at));
      if (event && !wide) {
        event.fret = Number(text);
      } else {
        putPluck(s, at, api.clampDur(wide ? 1 : prefs.dur), lane, Number(text));
      }
    });
  }

  return [{
    id: 'basic',
    label: 'Lanes',
    strums: true,
    rows: () => ctx.state().labels.map((_, i) => ({ key: `lane${i}`, label: ctx.labelFor(i) })),
    render() {
      for (const event of ctx.state().events) {
        if (event.kind === 'rest') {
          for (let lane = 0; lane < count(); lane++) {
            api.lane(`lane${lane}`)?.append(tag(h('div', { class: 'pe-item pe-rest', style: api.span(event.at, event.dur) }), 'rest', event.at));
          }
        } else if (event.kind === 'pluck') {
          api.lane(`lane${event.lane}`)?.append(tag(api.noteEl(event, event.fret ?? '•', '', TECHNIQUE_MARKS[event.technique] ?? ''), `p${event.lane}`, event.at));
        } else {
          const [lo, hi] = span(event);
          api.lane(`lane${lo}`)?.append(tag(api.strumEl(event.at, event.dur, strumDirection(event), hi - lo + 1, event.soft, event.arp), 'strum', event.at));
        }
      }
    },
    items: () => ctx.state().events.map(event => {
      if (event.kind === 'rest') return { slot: 'rest', at: event.at, dur: event.dur, rows: lanesOf(event, count()).map(lane => `lane${lane}`) };
      if (event.kind === 'pluck') return { slot: `p${event.lane}`, at: event.at, dur: event.dur, rows: [`lane${event.lane}`], lane: event.lane };
      const [lo, hi] = span(event);
      return { slot: 'strum', at: event.at, dur: event.dur, rows: Array.from({ length: hi - lo + 1 }, (_, i) => `lane${lo + i}`) };
    }),
    move: (items, delta) => s => {
      for (const event of items.map(item => findEvent(s, item))) if (event) event.at += delta;
      s.events.sort(byAt);
    },
    scale: (items, anchor, factor) => s => {
      for (const event of items.map(item => findEvent(s, item))) {
        if (!event) continue;
        event.at = anchor + (event.at - anchor) * factor;
        event.dur *= factor;
      }
      s.events.sort(byAt);
    },
    remove: items => s => removeEvents(s, items),
    copy: item => {
      const { at, ...rest } = findEvent(ctx.state(), item);
      return structuredClone(rest);
    },
    paste: (entries, replaced) => s => {
      removeEvents(s, replaced);
      for (const entry of entries) s.events.push({ ...structuredClone(entry.data), at: entry.at });
      s.events.sort(byAt);
    },
    snap: (row, at) => eventAt(Number(row.slice(4)), at)?.at,
    selectionMenu(items) {
      const starts = new Set(items.map(item => item.at.toFixed(6)));
      const first = Math.min(...items.map(item => item.at));
      if (items.length !== 3 || starts.size !== 3 || first + 1 > ctx.state().length + EPS) return [];
      return [{
        label: 'Make triplet',
        onSelect: () => {
          const ordered = [...items].sort((a, b) => a.at - b.at);
          const moved = ordered.map((item, index) => ({ slot: item.slot, at: tripletAt(first, index) }));
          api.keepSelection(moved, s => makeTriplet(s, items));
        },
      }];
    },
    noteToken(key) {
      if (key === ' ') return laneIndex();
      return Object.hasOwn(NOTE_KEYS, key) && NOTE_KEYS[key] <= last() ? NOTE_KEYS[key] : undefined;
    },
    commit(tokens, at, dur) {
      edit(s => tokens.forEach(lane => putPluck(s, at, dur, lane)));
    },
    key(e, key) {
      const at = cursor.at;
      const dur = api.clampDur(e.shiftKey ? 1 : prefs.dur);
      if (key === 'q') {
        e.preventDefault();
        edit(s => putRest(s, at, dur));
        api.advance(dur);
      } else if (key === 'v' || key === 'r') {
        e.preventDefault();
        const [from, to, dir] = fullStrum(key === 'v');
        edit(s => putStrum(s, at, dur, from, to, dir, prefs.soft));
        api.advance(dur);
      } else if (key === 'e' || key === 't') {
        e.preventDefault();
        const [from, to, dir] = fullStrum(key === 't');
        edit(s => putStrum(s, at, dur, from, to, dir, false, true));
        api.advance(dur);
      } else if (key === 'x') {
        e.preventDefault();
        pluckHere(at, dur, [laneIndex()]);
        api.advance(dur);
      } else if (digitOf(e) != null && canFret(laneIndex())) {
        e.preventDefault();
        if (!e.repeat) typeFret(digitOf(e), e.shiftKey);
      } else if (key === '-' || key === '_') {
        e.preventDefault();
        const by = e.shiftKey ? 1 : prefs.dur;
        const slotOf = event => (event.kind === 'pluck' ? `p${event.lane}` : event.kind);
        const selected = cursor.selection?.items;
        const targets = state => {
          const growable = state.events
            .filter(event => Math.abs(event.at + event.dur - at) < EPS)
            .filter(event => Math.min(event.dur + by, state.length - event.at) > event.dur + EPS);
          return selected
            ? growable.filter(event => selected.some(item => item.slot === slotOf(event) && sameAt(event, item.at)))
            : onTrack(growable, ...trackTests(laneIndex(), count()));
        };
        if (!targets(ctx.state()).length) return;
        edit(s => {
          for (const event of targets(s)) {
            const dur = Math.min(event.dur + by, s.length - event.at);
            squeezeEvents(s, { at, dur: dur - event.dur, lanes: lanesOf(event, count()) }, event);
            event.dur = dur;
          }
        });
        api.advance(by);
      } else if (key === 'Enter') {
        e.preventDefault();
        api.advance(prefs.dur);
      } else if (key === 'Delete' || key === 'Backspace') {
        e.preventDefault();
        const targets = onTrack(ctx.state().events.filter(x => covers(x, at)), ...trackTests(laneIndex(), count()));
        if (!targets.length) return;
        edit(s => {
          const doomed = [];
          for (const target of targets) {
            const event = s.events.find(x => isTarget(x, target));
            if (event.at < at - EPS) event.dur = at - event.at;
            else doomed.push(event);
          }
          s.events = s.events.filter(x => !doomed.includes(x));
        });
      }
    },
    menu(row, at) {
      const lane = Number(row.slice(4));
      const rest = restAt(at);
      if (rest) return [{ label: 'Delete rest', onSelect: () => edit(s => { s.events = s.events.filter(x => !isTarget(x, rest)); }) }];
      const strum = strumAt(lane, at);
      if (strum) {
        const lanes = last() + 1;
        return [
          ...(strum.arp ? [] : [{
            label: strum.soft ? 'Make harsh' : 'Make soft',
            onSelect: () => edit(s => {
              const target = s.events.find(x => isTarget(x, strum));
              if (target.soft) delete target.soft;
              else target.soft = true;
            }),
          }]),
          {
            label: 'Lanes',
            fields: [{ label: 'Start', value: strum.from + 1 }, { label: 'Stop', value: strum.to + 1 }],
            onApply: values => {
              const [from, to] = values.map(v => Number(v) - 1);
              if (!values.every(v => /^\d+$/.test(v)) || from < 0 || to < 0 || from >= lanes || to >= lanes) return;
              edit(s => {
                const target = s.events.find(x => x.kind === 'strum' && sameAt(x, strum.at));
                target.from = from;
                target.to = to;
                target.lane = from;
                if (from !== to) target.dir = from < to ? 'down' : 'up';
              });
            },
          },
          { label: 'Delete strum', onSelect: () => edit(s => { s.events = s.events.filter(x => !isTarget(x, strum)); }) },
        ];
      }
      const pluck = pluckAt(lane, at);
      if (!pluck) return [];
      const singleString = isSingleStringLane(ctx.state().labels[lane] ?? '');
      const hasPrevious = ctx.state().events.some(event => event.kind === 'pluck' && event.lane === lane && event.at < pluck.at);
      return [
        ...(pluck.fret != null && singleString ? [
          ...TECHNIQUES.map(technique => ({
            label: technique.label,
            disabled: technique.needsPrevious && !hasPrevious,
            onSelect: () => edit(s => {
              const target = s.events.find(event => event.kind === 'pluck' && event.lane === lane && sameAt(event, pluck.at));
              target.technique = technique.type;
            }),
          })),
          ...(pluck.technique ? [{
            label: 'Remove technique',
            onSelect: () => edit(s => {
              const target = s.events.find(event => event.kind === 'pluck' && event.lane === lane && sameAt(event, pluck.at));
              delete target.technique;
            }),
          }] : []),
        ] : []),
        {
          label: 'Delete note',
          onSelect: () => edit(s => { s.events = s.events.filter(x => !isTarget(x, pluck)); }),
        },
      ];
    },
  }];
}
