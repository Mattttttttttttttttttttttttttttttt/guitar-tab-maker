import { h, icon } from './dom.js';
import { openModal } from './modal.js';

export const iconButton = (name, label, onclick, focusKey, disabled = false) => h('button', {
  class: 'btn btn-small btn-icon', type: 'button', 'aria-label': label, title: label, 'data-focus-key': focusKey, disabled, onclick,
}, icon(name));

export function field(label, control, hint) {
  return h('label', { class: 'field' },
    h('span', { class: 'field-label' }, label),
    control,
    hint && h('span', { class: 'field-hint' }, hint));
}

export const input = (props = {}) => h('input', { class: 'input', type: 'text', autocomplete: 'off', ...props });

export function select(options, value, props = {}) {
  return h('select', { class: 'input', ...props }, options.map(option => h('option', {
    value: option.value,
    selected: String(option.value) === String(value),
  }, option.label)));
}

export function formModal({ title, body, submitLabel = 'Save', cancelLabel = 'Cancel', focusSubmit = false, onSubmit, onClose, extra }) {
  const error = h('div', { class: 'form-error', role: 'alert', hidden: true });
  const cancel = h('button', { class: 'btn', type: 'button' }, cancelLabel);
  const form = h('form', { class: 'form', novalidate: true },
    h('h2', { class: 'form-title' }, title),
    body,
    error,
    h('div', { class: 'form-actions' },
      extra,
      h('span', { class: 'spacer' }),
      cancel,
      h('button', { class: 'btn btn-primary', type: 'submit', 'data-autofocus': focusSubmit }, submitLabel)));

  const modal = openModal({ content: form, label: title, onClose });
  cancel.addEventListener('click', modal.close);
  form.addEventListener('submit', e => {
    e.preventDefault();
    const problem = onSubmit();
    if (problem) {
      error.textContent = problem;
      error.hidden = false;
    } else {
      modal.close();
    }
  });
  return modal;
}

export function notice(title, text) {
  const body = h('div', { class: 'form' },
    h('h2', { class: 'form-title' }, title),
    typeof text === 'string' ? h('p', { class: 'form-text' }, text) : text,
    h('div', { class: 'form-actions' }, h('span', { class: 'spacer' }),
      h('button', { class: 'btn btn-primary', type: 'button', 'data-autofocus': true, onclick: () => modal.close() }, 'OK')));
  const modal = openModal({ content: body, label: title, size: 'small' });
  return modal;
}

export function confirmModal({ title, text, confirmLabel = 'Delete', onConfirm }) {
  const body = h('div', { class: 'form' },
    h('h2', { class: 'form-title' }, title),
    text && h('p', { class: 'form-text' }, text),
    h('div', { class: 'form-actions' }, h('span', { class: 'spacer' }),
      h('button', { class: 'btn', type: 'button', onclick: () => modal.close() }, 'Cancel'),
      h('button', {
        class: 'btn btn-danger',
        type: 'button',
        onclick: () => { modal.close(); onConfirm(); },
      }, confirmLabel)));
  const modal = openModal({ content: body, label: title, size: 'small' });
  return modal;
}
