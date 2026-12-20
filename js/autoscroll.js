const INTRO_SECONDS = 1;
const ANCHOR_REFRESH_MS = 250;
const USER_SCROLL_PX = 2;
const VIEW_MARGIN_PX = 16;
const POINTER_IDLE_MS = 3000;
/* A restart never nudges the page back by less than this; it waits for the timeline to catch up instead */
const BACKSTEP_PX = 80;

const smooth = p => p * p * (3 - 2 * p);
const pageTop = el => el.getBoundingClientRect().top + window.scrollY;

/* The part of the window below the fixed nav, where the tab can actually be seen */
const navHeight = () => document.getElementById('nav')?.getBoundingClientRect().bottom ?? 0;
export const visibleHeight = () => window.innerHeight - navHeight() - 2 * VIEW_MARGIN_PX;
const viewCentre = () => (window.innerHeight + navHeight()) / 2;

/* Bars in the order they are played, with repeats and endings followed; `again` marks the second time through a repeat */
function playingOrder(bars, from) {
  const order = [];
  let repeatFrom = bars.findLastIndex((bar, i) => i <= from && bar.repeatStart && bar.repeatId === bars[from].repeatId);
  if (repeatFrom < 0 || bars[from].repeatId === undefined) repeatFrom = from;
  let replaying = false;
  let group;
  for (let i = from; i < bars.length;) {
    const bar = bars[i];
    if (replaying && bar.repeatId !== group) replaying = false;
    if (bar.repeatStart && !replaying) repeatFrom = i;
    if (replaying && bar.volta?.number === 1) {
      i++;
      continue;
    }
    order.push({ index: i, again: replaying });
    if (bar.repeatEnd) {
      if (!replaying) {
        replaying = true;
        group = bar.repeatId;
        i = repeatFrom;
        continue;
      }
      replaying = false;
    }
    i++;
  }
  return order;
}

/* Scrolls the page so the bar being played stays in the middle of the screen */
export function createAutoscroll(tab, view, { onStart, onStop }) {
  let frame = 0;
  let running = false;
  let restarting = false;

  const systemsOf = () => [...view.screen.querySelectorAll('.tab-system')];
  const barEls = () => [...view.screen.querySelectorAll('.tab-bar')];

  /* Page position of the first system to the last one of every repeat group */
  function groupSpans() {
    const bars = view.bars();
    const spans = new Map();
    barEls().forEach((el, i) => {
      const id = bars[i].repeatId;
      if (id === undefined) return;
      const rect = el.closest('.tab-system').getBoundingClientRect();
      const top = rect.top + window.scrollY;
      const old = spans.get(id);
      spans.set(id, { top: Math.min(old?.top ?? top, top), bottom: Math.max(old?.bottom ?? 0, top + rect.height) });
    });
    return spans;
  }

  /* Every bar has the centre of its own system and, in a repeat, of the whole repeat */
  function anchors() {
    const bars = view.bars();
    const spans = groupSpans();
    const systems = systemsOf();
    return barEls().map((el, i) => {
      const span = spans.get(bars[i].repeatId);
      const system = el.closest('.tab-system');
      const line = pageTop(system) + system.getBoundingClientRect().height / 2;
      return {
        group: span ? bars[i].repeatId : undefined,
        system: systems.indexOf(system),
        line,
        centre: span ? (span.top + span.bottom) / 2 : line,
      };
    });
  }

  /* The first bar of the topmost system that is at least half on screen, where a reader would be looking */
  function barAtTop() {
    const els = barEls();
    const system = systemsOf().find(candidate => {
      const rect = candidate.getBoundingClientRect();
      return rect.top + rect.height / 2 >= 0;
    }) ?? systemsOf().at(-1);
    return view.bars()[els.indexOf(system.querySelector('.tab-bar'))].origin;
  }

  function start(fromOrigin) {
    if (running) return;
    const origin = fromOrigin ?? barAtTop();

    const bars = view.bars();
    let from = bars.findIndex(bar => bar.origin === origin);
    const group = bars[from].repeatId;
    if (group !== undefined && fromOrigin === undefined) from = bars.findIndex(bar => bar.repeatId === group);
    const order = playingOrder(bars, from);
    const seconds = order.map(({ index }) => bars[index].beats * 60 / tab.bpm);
    const ends = seconds.map((_, i) => seconds.slice(0, i + 1).reduce((a, b) => a + b, 0));
    const total = ends.at(-1);

    /* The page drifts at a steady pace from one line to the next. The first time through a repeat that fits on
       screen, it stops once the whole repeat is in view; the second time it drifts on to what follows */
    let blocks = [];
    let refreshed = -Infinity;
    const refresh = now => {
      if (now - refreshed < ANCHOR_REFRESH_MS) return;
      refreshed = now;
      const all = anchors();
      blocks = [];
      order.forEach(({ index, again }, step) => {
        const place = all[index];
        const replay = place.group !== undefined && again;
        const key = replay ? `g${place.group}/${again}` : `s${place.system}`;
        const block = blocks.at(-1);
        if (block?.key === key) {
          block.last = step;
        } else {
          blocks.push({
            key, first: step, last: step,
            y: replay ? place.centre : place.line,
            cap: place.group !== undefined && !again ? place.centre : Infinity,
          });
        }
        if (block?.key === key && place.group !== undefined && !again) block.cap = Math.min(block.cap, place.centre);
      });
      blocks.forEach((block, i) => {
        block.begin = ends[block.first] - seconds[block.first];
        block.end = ends[block.last];
        block.to = blocks[i + 1]?.y ?? block.y;
      });
    };

    const position = time => {
      const t = Math.max(0, time);
      const block = blocks.find(candidate => t < candidate.end) ?? blocks.at(-1);
      return Math.min(block.cap, block.y + (block.to - block.y) * (t - block.begin) / (block.end - block.begin));
    };

    const began = performance.now();
    refresh(began);
    const startY = window.scrollY;
    let last = startY;
    let step = 0;
    running = true;
    view.screen.classList.add('autoscrolling');
    onStart();
    let lit = null;
    const highlight = () => {
      const system = barEls()[order[step].index]?.closest('.tab-system');
      if (system === lit && lit?.isConnected) return;
      view.screen.querySelectorAll('.tab-system.playing').forEach(el => el !== system && el.classList.remove('playing'));
      lit = system;
      lit?.classList.add('playing');
    };

    /* Small steps backwards are held; larger ones, to a line well above, are eased into */
    const place = y => {
      const target = Math.max(0, y - viewCentre());
      const behind = last - target;
      window.scrollTo({ top: behind > 0 && behind < BACKSTEP_PX ? last : target, behavior: 'instant' });
    };

    const tick = now => {
      if (!running) return;
      if (Math.abs(window.scrollY - last) > USER_SCROLL_PX) {
        stop();
        return;
      }
      refresh(now);
      const elapsed = (now - began) / 1000;
      if (elapsed < INTRO_SECONDS) {
        const y = position(0) - viewCentre();
        const eased = startY + (y - startY) * smooth(elapsed / INTRO_SECONDS);
        window.scrollTo({ top: y < last && last - y < BACKSTEP_PX ? last : eased, behavior: 'instant' });
      } else {
        const t = elapsed - INTRO_SECONDS;
        if (t >= total) {
          stop();
          return;
        }
        step = ends.findIndex(end => t < end);
        place(position(t));
      }
      highlight();
      last = window.scrollY;
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);

    stop = () => {
      if (!running) return;
      running = false;
      cancelAnimationFrame(frame);
      if (restarting) return;
      view.screen.querySelectorAll('.tab-system.playing').forEach(el => el.classList.remove('playing'));
      view.screen.classList.remove('autoscrolling');
      onStop();
    };
  }

  let stop = () => {};

  /* The hover tint on a line fades once the pointer has been still for a while */
  let idleTimer = 0;
  let pointer = null;
  const wake = e => {
    /* The browser repeats the last mouse position when the page scrolls under a still pointer */
    if (e && pointer && e.clientX === pointer.x && e.clientY === pointer.y) return;
    if (e) pointer = { x: e.clientX, y: e.clientY };
    view.screen.classList.remove('pointer-idle');
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => view.screen.classList.add('pointer-idle'), POINTER_IDLE_MS);
  };
  document.addEventListener('mousemove', wake);
  wake();
  view.screen.classList.add('autoscrollable');

  /* A click on a measure starts autoscroll from the start of it, or carries it on from there */
  view.onBarClick(({ bar }) => {
    if (!bar || window.getSelection()?.toString()) return;
    restarting = true;
    stop();
    restarting = false;
    start(bar.origin);
  });
  return { start, stop: () => stop(), isRunning: () => running };
}
