export function restoreFocus(element) {
  if (!element?.isConnected) return;
  element.focus({ preventScroll: true });
  element.setAttribute('data-quiet-focus', '');
  element.addEventListener('blur', () => element.removeAttribute('data-quiet-focus'), { once: true });
}
