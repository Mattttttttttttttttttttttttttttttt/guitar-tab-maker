import { mountNav } from '../nav.js';
import { h } from '../ui/dom.js';
import { createAutoscroll, visibleHeight } from '../autoscroll.js';
import { mountBasicView } from '../basic-view.js';
import { mountTab } from '../render.js';
import { duplicateTab, isLocalId, loadTab } from '../store.js';

const EDITOR = new URL('../../edit/', import.meta.url);
const VIEWER = new URL('../../tab/', import.meta.url);

const urlFor = (base, id) => {
  const url = new URL(base);
  url.searchParams.set('id', id);
  return url.href;
};

mountNav();

const actions = document.getElementById('actions');
const root = document.getElementById('tab-root');
const id = new URLSearchParams(location.search).get('id') ?? document.body.dataset.tab;
const tab = id ? await loadTab(id) : null;

if (!tab) {
  root.append(h('p', { class: 'view-missing' }, 'Tab not found.'));
} else {
  if (id !== document.body.dataset.tab) document.title = `${tab.title || 'Untitled'} · Guitar Tab Maker`;
  if (isLocalId(id)) {
    actions.append(h('a', { class: 'btn', href: urlFor(EDITOR, id) }, 'Edit'));
  }
  actions.append(h('button', {
    class: 'btn',
    type: 'button',
    onclick: () => {
      const copy = duplicateTab(tab);
      if (copy) location.href = urlFor(VIEWER, copy.id);
    },
  }, 'Duplicate'));
  const view = mountTab(root, tab, { fitHeight: visibleHeight });
  let scroll = null;
  let scroller = null;
  if (tab.bpm > 0) {
    scroller = h('button', { class: 'btn autoscroll-btn', type: 'button' }, 'Autoscroll');
    scroll = createAutoscroll(tab, view, {
      onStart: () => {
        scroller.style.minWidth = `${scroller.offsetWidth}px`;
        scroller.textContent = 'Stop';
      },
      onStop: () => { scroller.textContent = 'Autoscroll'; },
    });
    scroller.onclick = () => {
      if (scroll.isRunning()) {
        scroll.stop();
        return;
      }
      scroll.start();
    };
  }

  let basic = null;
  const pageRule = h('style', {}, '@page { size: letter portrait; margin: 0.25in }');
  const columns = h('select', { class: 'btn view-select', 'aria-label': 'Columns', hidden: true },
    [2, 3].map(n => h('option', { value: n }, `${n} columns`)));
  columns.onchange = () => basic?.setColumns(Number(columns.value));
  const switcher = h('button', { class: 'btn', type: 'button' }, 'Basic view');

  const showMode = mode => {
    const inBasic = mode === 'basic';
    scroll?.stop();
    if (inBasic) basic ??= mountBasicView(root, tab, Number(columns.value));
    root.dataset.mode = mode;
    if (inBasic) document.head.append(pageRule);
    else pageRule.remove();
    if (basic) basic.sheet.hidden = !inBasic;
    columns.hidden = !inBasic;
    if (scroller) scroller.hidden = inBasic;
    switcher.textContent = inBasic ? 'Tab view' : 'Basic view';
    const url = new URL(location.href);
    if (inBasic) url.searchParams.set('view', 'basic');
    else url.searchParams.delete('view');
    history.replaceState(null, '', url);
  };
  switcher.onclick = () => showMode(root.dataset.mode === 'basic' ? 'tab' : 'basic');

  actions.append(switcher);
  if (scroller) actions.append(scroller);
  actions.append(columns, h('button', { class: 'btn', type: 'button', onclick: () => window.print() }, 'Print'));

  /* Both labels take the width of the longer one, so the buttons beside it never shift */
  const widest = Math.max(...['Basic view', 'Tab view'].map(text => {
    switcher.textContent = text;
    return switcher.offsetWidth;
  }));
  switcher.textContent = 'Basic view';
  switcher.style.minWidth = `${widest}px`;
  if (new URLSearchParams(location.search).get('view') === 'basic') showMode('basic');
}
