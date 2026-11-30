import { h } from './dom.js';

/*
 * A text input whose characters are coloured by `tokenize(text)`, which returns
 * [{ text, kind, variable }]. The input's own text is transparent over a mirror.
 */
export function codeInput({ value = '', tokenize, ...props }) {
  const mirror = h('div', { class: 'code-mirror', 'aria-hidden': 'true' });
  const field = h('input', {
    class: 'input code-field', type: 'text', autocomplete: 'off', spellcheck: false, value, ...props,
  });
  const el = h('div', { class: 'code-input' }, mirror, field);

  function update() {
    mirror.replaceChildren(...tokenize(field.value).map(piece => h('span', {
      class: `tok tok-${piece.kind}${piece.variable >= 0 ? ` tok-var-${piece.variable % 6}` : ''}`,
    }, piece.text)), h('span', {}, ' '));
    mirror.scrollLeft = field.scrollLeft;
  }

  field.addEventListener('input', update);
  field.addEventListener('scroll', () => { mirror.scrollLeft = field.scrollLeft; });
  update();
  return { el, input: field, update };
}
