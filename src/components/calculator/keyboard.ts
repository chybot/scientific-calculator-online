// Keep native navigation, composition and form controls in charge of their keys.
export function acceptsCalculatorKey(e: KeyboardEvent): boolean {
  if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return false;
  if (document.querySelector('[data-nav-disclosure] [aria-expanded="true"]')) return false;
  const target = e.target;
  if (target instanceof Element) {
    if (target.closest('header, nav, [data-nav-disclosure], a, input, textarea, select, summary, [contenteditable="true"]')) return false;
    if (target.closest('button') && !target.closest('button[data-calc-key]')) return false;
  }
  return true;
}
