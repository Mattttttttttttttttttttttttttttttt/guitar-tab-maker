import { restoreFocus } from './focus.js';
import { h } from './dom.js';

let current = null;

export function closeMenu() {
  if (current) current();
}

export function showMenu({ x, y, items, label = 'Actions' }) {
  closeMenu();
  const opener = document.activeElement;

  /* An item with fields is a row of small inputs; Enter or Set hands their values to onApply */
  const controls = [];
  const rows = items.map(item => {
    if (!item.fields) {
      const button = h('button', {
        class: 'menu-item',
        type: 'button',
        role: 'menuitem',
        disabled: !!item.disabled,
        onclick: () => { close(); item.onSelect(); },
      }, item.label);
      controls.push(button);
      return button;
    }
    const inputs = item.fields.map(field => h('input', {
      class: 'menu-input', type: 'text', inputmode: 'numeric', maxlength: 2, value: field.value ?? '', 'aria-label': field.label,
    }));
    const apply = () => {
      const values = inputs.map(input => input.value.trim());
      close();
      item.onApply(values);
    };
    inputs.forEach(input => input.addEventListener('keydown', e => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      apply();
    }));
    const set = h('button', { class: 'menu-set', type: 'button', onclick: apply }, 'Set');
    controls.push(...inputs, set);
    return h('div', { class: 'menu-form', role: 'group', 'aria-label': item.label },
      ...item.fields.flatMap((field, i) => [h('label', {}, field.label, inputs[i])]), set);
  });
  const menu = h('div', { class: 'menu', role: 'menu', 'aria-label': label }, rows);

  document.body.append(menu);
  const { width, height } = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(8, Math.min(x, window.innerWidth - width - 8))}px`;
  menu.style.top = `${Math.max(8, Math.min(y, window.innerHeight - height - 8))}px`;

  const enabled = controls.filter(control => !control.disabled);
  enabled[0]?.focus({ preventScroll: true });

  function onPointerDown(e) { if (!menu.contains(e.target)) close(); }
  function onKeyDown(e) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopImmediatePropagation();
      close();
    } else if (['ArrowDown', 'ArrowUp', 'Home', 'End', 'Tab'].includes(e.key) && enabled.length) {
      e.preventDefault();
      const i = enabled.indexOf(document.activeElement);
      const forward = e.key === 'ArrowDown' || (e.key === 'Tab' && !e.shiftKey);
      const next = e.key === 'Home' ? 0
        : e.key === 'End' ? enabled.length - 1
        : (i + (forward ? 1 : -1) + enabled.length) % enabled.length;
      enabled[next].focus({ preventScroll: true });
    }
  }

  document.addEventListener('pointerdown', onPointerDown, true);
  document.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('blur', close);
  window.addEventListener('resize', close);
  window.addEventListener('scroll', close, true);

  function close() {
    if (current !== close) return;
    current = null;
    document.removeEventListener('pointerdown', onPointerDown, true);
    document.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('blur', close);
    window.removeEventListener('resize', close);
    window.removeEventListener('scroll', close, true);
    menu.remove();
    restoreFocus(opener);
  }
  current = close;
  return close;
}
