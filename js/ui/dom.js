export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value === false || value == null) continue;
    if (key === 'class') el.className = value;
    else if (key === 'dataset') Object.assign(el.dataset, value);
    else if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else el.setAttribute(key, value === true ? '' : value);
  }
  el.append(...children.flat(Infinity).filter(c => c !== false && c != null));
  return el;
}

export function svg(markup) {
  const tpl = document.createElement('template');
  tpl.innerHTML = markup.trim();
  return tpl.content.firstElementChild;
}

const STROKE = 'viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"';

const ICONS = {
  chevron: `<svg ${STROKE}><path d="m6 9 6 6 6-6"/></svg>`,
  close: `<svg ${STROKE}><path d="M18 6 6 18M6 6l12 12"/></svg>`,
  plus: `<svg ${STROKE}><path d="M12 5v14M5 12h14"/></svg>`,
  heart: `<svg ${STROKE}><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>`,
  up: `<svg ${STROKE}><path d="m18 15-6-6-6 6"/></svg>`,
  down: `<svg ${STROKE}><path d="m6 9 6 6 6-6"/></svg>`,
  edit: `<svg ${STROKE}><path d="M13 21h8"/><path d="M20.07 7.39 7.1 20.41a2 2 0 0 1-1.42.59H4a1 1 0 0 1-1-1v-1.7c0-.53.21-1.04.58-1.42L16.55 3.87c3.01-2.52 6.02 1.01 3.52 3.52Z"/><path d="m15.31 5.31 3.42 3.42"/></svg>`,
  grip: `<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="9" cy="6" r="1.6"/><circle cx="15" cy="6" r="1.6"/><circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="9" cy="18" r="1.6"/><circle cx="15" cy="18" r="1.6"/></svg>`,
  duplicate: `<svg ${STROKE}><rect x="3" y="9" width="12" height="12" rx="2"/><path d="M7 9V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-4M9 12.5v5M6.5 15h5"/></svg>`,
  trash: `<svg ${STROKE}><path d="M4 6h16M16 6l-.27-.82c-.26-.79-.4-1.18-.64-1.47a2 2 0 0 0-.8-.58C14 3 13.52 3 12.69 3h-1.38c-.83 0-1.25 0-1.6.13a2 2 0 0 0-.81.58c-.24.29-.37.68-.63 1.47L8 6M18 6v10.2c0 1.68 0 2.52-.33 3.16a3 3 0 0 1-1.31 1.31C15.72 21 14.88 21 13.2 21h-2.4c-1.68 0-2.52 0-3.16-.33a3 3 0 0 1-1.31-1.31C6 18.72 6 17.88 6 16.2V6M14 10v7M10 10v7"/></svg>`,
};

export const icon = name => svg(ICONS[name]);

/* Focuses a field with its whole text selected, as arriving by arrow key should */
export function focusAll(el) {
  if (!el) return;
  el.focus();
  el.select?.();
}
