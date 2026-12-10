import { h } from './dom.js';

/*
 * A dropdown of suggestions for a text field. options() gives the names to offer;
 * the field keeps whatever is typed, and choosing a suggestion fills it in.
 */
export function comboBox(field, options) {
  const list = h('div', { class: 'combo-list', role: 'listbox', hidden: true });
  const toggle = h('button', { class: 'combo-toggle', type: 'button', tabindex: -1, 'aria-label': 'Show options' });
  const el = h('div', { class: 'combo' }, field, toggle);
  let items = [];
  let active = -1;
  let choosing = false;

  const isOpen = () => !list.hidden;

  function place() {
    const box = field.getBoundingClientRect();
    list.style.left = `${box.left}px`;
    list.style.top = `${box.bottom + 4}px`;
    list.style.minWidth = `${box.width}px`;
    list.style.maxHeight = `${Math.max(120, window.innerHeight - box.bottom - 16)}px`;
  }

  function mark(index) {
    active = index;
    items.forEach((item, i) => item.classList.toggle('active', i === index));
    items[index]?.scrollIntoView({ block: 'nearest' });
  }

  function choose(name) {
    field.value = name;
    close();
    choosing = true;
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.dispatchEvent(new Event('change', { bubbles: true }));
    choosing = false;
  }

  function open(filter) {
    const wanted = filter.trim().toLowerCase();
    const names = options().filter(name => !wanted || name.toLowerCase().includes(wanted));
    if (!names.length) {
      close();
      return;
    }
    items = names.map(name => h('div', {
      class: 'combo-item', role: 'option',
      onmousedown: e => { e.preventDefault(); choose(name); },
    }, name));
    list.replaceChildren(...items);
    if (!list.isConnected) document.body.append(list);
    list.hidden = false;
    place();
    mark(-1);
  }

  function close() {
    list.hidden = true;
    list.remove();
    active = -1;
  }

  toggle.addEventListener('mousedown', e => {
    e.preventDefault();
    field.focus({ preventScroll: true });
    if (isOpen()) close();
    else open('');
  });
  field.addEventListener('input', () => { if (!choosing) open(field.value); });
  field.addEventListener('blur', close);
  field.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!isOpen()) open('');
      else mark((active + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length);
    } else if (e.key === 'Enter' && isOpen() && active >= 0) {
      e.preventDefault();
      choose(items[active].textContent);
    } else if (e.key === 'Escape' && isOpen()) {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  });
  window.addEventListener('resize', close);

  return { el };
}
