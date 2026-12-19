import { useLayoutEffect, useRef, type RefObject } from 'react';

const stack: HTMLElement[] = [];
const inert = new Map<Element, number>();
let overflow = '';

export function useDialogFocus(open: boolean, close: () => void, initial?: RefObject<HTMLElement>) {
  const ref = useRef<HTMLDivElement>(null);
  const dismiss = useRef(close);
  dismiss.current = close;
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!open || !dialog) return;
    const trigger = document.activeElement;
    if (!stack.length) {
      overflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
    }
    stack.push(dialog);
    const background = Array.from(document.body.children).filter(el =>
      !el.contains(dialog) && (!el.hasAttribute('inert') || inert.has(el)));
    for (const el of background) {
      inert.set(el, (inert.get(el) ?? 0) + 1);
      el.setAttribute('inert', '');
    }
    const top = () => stack[stack.length - 1] === dialog;
    function visible(element: HTMLElement) {
      for (let el: HTMLElement | null = element; el && el !== dialog; el = el.parentElement) {
        const style = getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden') return false;
      }
      return true;
    }
    const controls = () => Array.from(dialog.querySelectorAll<HTMLElement>(
      'button, a[href], input, select, textarea, [tabindex], [contenteditable="true"]'
    )).filter(el => el.tabIndex >= 0 && !el.matches(':disabled, [type="hidden"]') &&
      !el.closest('[hidden], [inert], [aria-hidden="true"]') &&
      visible(el));
    const focus = () => (controls()[0] ?? dialog).focus();
    function contain(event: FocusEvent) {
      if (top() && event.target instanceof Node && !dialog?.contains(event.target)) focus();
    }
    function key(event: KeyboardEvent) {
      if (!top() || event.defaultPrevented) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        dismiss.current();
      } else if (event.key === 'Tab') {
        const items = controls();
        const i = items.findIndex(el => el === document.activeElement);
        if (i < 0 || (event.shiftKey ? i === 0 : i === items.length - 1)) {
          event.preventDefault();
          (items[event.shiftKey ? items.length - 1 : 0] ?? dialog)?.focus();
        }
      }
    }
    window.addEventListener('keydown', key);
    document.addEventListener('focusin', contain);
    if (initial?.current && dialog.contains(initial.current)) initial.current.focus();
    if (!dialog.contains(document.activeElement)) focus();
    return () => {
      window.removeEventListener('keydown', key);
      document.removeEventListener('focusin', contain);
      const restore = top();
      stack.splice(stack.indexOf(dialog), 1);
      for (const el of background) {
        const count = (inert.get(el) ?? 1) - 1;
        if (count) inert.set(el, count);
        else {
          inert.delete(el);
          el.removeAttribute('inert');
        }
      }
      if (!stack.length) document.body.style.overflow = overflow;
      if (restore && trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  }, [open, initial]);
  return ref;
}
