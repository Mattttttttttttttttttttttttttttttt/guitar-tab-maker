const INTRO_SECONDS = 1;
const ANCHOR_REFRESH_MS = 250;
const USER_SCROLL_PX = 2;

const smooth = p => p * p * (3 - 2 * p);
const pageTop = el => el.getBoundingClientRect().top + window.scrollY;

/* Bars in the order they are played, with repeats and endings followed; `again` marks the second time through a repeat */
function playingOrder(bars, from) {
  const order = [];
  let repeatFrom = from;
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
export function createAutoscroll(tab, view, onStop) {
  let frame = 0;
  let running = false;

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

  /* Bars in one system share a position, and so do all bars of a repeat group that fits on screen */
  function anchors() {
    const bars = view.bars();
    const spans = groupSpans();
    const systems = systemsOf();
    return barEls().map((el, i) => {
      const group = spans.get(bars[i].repeatId);
      if (group) return { group: bars[i].repeatId, system: -1, y: (group.top + group.bottom) / 2 };
      const system = el.closest('.tab-system');
      return { group: undefined, system: systems.indexOf(system), y: pageTop(system) + system.getBoundingClientRect().height / 2 };
    });
  }

  const tooTall = () => new Set([...groupSpans()].filter(([, s]) => s.bottom - s.top > window.innerHeight).map(([id]) => id));

  /* The first bar of the topmost system that is at least half on screen, where a reader would be looking */
  function barAtTop() {
    const els = barEls();
    const system = systemsOf().find(candidate => {
      const rect = candidate.getBoundingClientRect();
      return rect.top + rect.height / 2 >= 0;
    }) ?? systemsOf().at(-1);
    return view.bars()[els.indexOf(system.querySelector('.tab-bar'))].origin;
  }

  const scrollToCentre = y => window.scrollTo({ top: y - window.innerHeight / 2, behavior: 'instant' });

  function start() {
    if (running) return;
    const origin = barAtTop();
    const ids = tooTall();
    if (ids.size) view.setExpanded(ids);

    const bars = view.bars();
    let from = bars.findIndex(bar => bar.origin === origin);
    const group = bars[from].repeatId;
    if (group !== undefined) from = bars.findIndex(bar => bar.repeatId === group);
    const order = playingOrder(bars, from);
    const seconds = order.map(({ index }) => bars[index].beats * 60 / tab.bpm);
    const ends = seconds.map((_, i) => seconds.slice(0, i + 1).reduce((a, b) => a + b, 0));
    const total = ends.at(-1);

    /* The page drifts at a steady pace from one block of bars to the next. A repeat that fits on screen is held
       still the first time through, then drifts on to what follows, since its start need not be seen again */
    let blocks = [];
    let refreshed = -Infinity;
    const refresh = now => {
      if (now - refreshed < ANCHOR_REFRESH_MS) return;
      refreshed = now;
      const all = anchors();
      blocks = [];
      order.forEach(({ index, again }, step) => {
        const place = all[index];
        const key = place.group === undefined ? `s${place.system}` : `g${place.group}/${again}`;
        const block = blocks.at(-1);
        if (block?.key === key) {
          block.last = step;
        } else {
          blocks.push({ key, first: step, last: step, y: place.y, hold: place.group !== undefined && !again });
        }
      });
      blocks.forEach((block, i) => {
        block.begin = ends[block.first] - seconds[block.first];
        block.end = ends[block.last];
        block.to = block.hold ? block.y : (blocks[i + 1]?.y ?? block.y);
      });
    };

    const position = t => {
      const block = blocks.find(candidate => t < candidate.end) ?? blocks.at(-1);
      return block.y + (block.to - block.y) * (t - block.begin) / (block.end - block.begin);
    };

    const began = performance.now();
    refresh(began);
    const startY = window.scrollY;
    let last = startY;
    let step = 0;
    running = true;

    const tick = now => {
      if (!running) return;
      if (Math.abs(window.scrollY - last) > USER_SCROLL_PX) {
        stop();
        return;
      }
      refresh(now);
      const elapsed = (now - began) / 1000;
      if (elapsed < INTRO_SECONDS) {
        const y = blocks[0].y - window.innerHeight / 2;
        window.scrollTo({ top: startY + (y - startY) * smooth(elapsed / INTRO_SECONDS), behavior: 'instant' });
      } else {
        const t = elapsed - INTRO_SECONDS;
        if (t >= total) {
          stop();
          return;
        }
        step = ends.findIndex(end => t < end);
        scrollToCentre(position(t));
      }
      last = window.scrollY;
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);

    stop = () => {
      if (!running) return;
      running = false;
      cancelAnimationFrame(frame);
      const current = view.bars()[order[step].index].origin;
      if (ids.size) {
        view.setExpanded(new Set());
        const system = barEls()[view.bars().findIndex(bar => bar.origin === current)].closest('.tab-system');
        scrollToCentre(pageTop(system) + system.getBoundingClientRect().height / 2);
      }
      onStop();
    };
  }

  let stop = () => {};
  return { start, stop: () => stop(), isRunning: () => running };
}
