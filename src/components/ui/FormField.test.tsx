/** @vitest-environment jsdom */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { FormField } from './FormField';
import { LoadingButton } from './LoadingButton';
import { LiveAnnouncer, announce } from './LiveAnnouncer';
import { Modal } from './Modal';

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('wires labels, hints, errors, busy names and repeated announcements', () => {
  vi.useFakeTimers();
  const node = document.createElement('div');
  const root = createRoot(node);
  act(() => root.render(<>
    <FormField label="Price" hint="In rand" error="Enter a price"><input /></FormField>
    <LoadingButton loading>Save</LoadingButton><LiveAnnouncer />
  </>));
  const input = node.querySelector('input');
  expect(input?.labels?.[0].textContent).toBe('Price');
  expect(input?.getAttribute('aria-invalid')).toBe('true');
  expect(input?.getAttribute('aria-describedby')?.split(' ')).toEqual([
    node.querySelector('.field-hint')?.id, node.querySelector('[role="alert"]')?.id,
  ]);
  expect(node.querySelector('button:disabled[aria-busy="true"]')?.textContent).toBe('Save');
  for (let i = 0; i < 2; i++) {
    act(() => announce('Saved'));
    act(() => vi.advanceTimersByTime(60));
    expect(node.querySelector('[role="status"]')?.textContent).toBe('Saved');
  }
  act(() => root.unmount());
});

it('keeps the background inert until the last dialog closes and restores focus', () => {
  const node = document.body.appendChild(document.createElement('div'));
  const trigger = document.body.appendChild(document.createElement('button'));
  const root = createRoot(node);
  const close = vi.fn();
  const outer = <Modal label="Outer" onClose={close}><button>First</button></Modal>;
  trigger.focus();
  act(() => root.render(outer));
  const first = document.activeElement;
  act(() => root.render(<>{outer}<Modal label="Inner" onClose={close}><button>Second</button></Modal></>));
  trigger.focus();
  expect(document.activeElement?.textContent).toBe('Second');
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  expect(close).toHaveBeenCalledOnce();
  act(() => root.render(outer));
  expect(trigger.hasAttribute('inert')).toBe(true);
  expect(document.activeElement).toBe(first);
  act(() => root.unmount());
  expect(trigger.hasAttribute('inert')).toBe(false);
  expect(document.activeElement).toBe(trigger);
  trigger.remove();
  node.remove();
});
