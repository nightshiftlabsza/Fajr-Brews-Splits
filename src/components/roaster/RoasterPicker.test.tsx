/** @vitest-environment jsdom */

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Roaster } from '../../types';
import { loadRoasterLibrary } from '../../lib/roasterLibrary';
import { RoasterPicker } from './RoasterPicker';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function makeRoaster(id: string, name: string): Roaster {
  return { id, workspaceId: 'workspace-1', name, createdAt: '2026-03-18T00:00:00.000Z', updatedAt: '2026-03-18T00:00:00.000Z' };
}

describe('RoasterPicker library suggestions', () => {
  let container: HTMLDivElement;
  let root: Root;
  const onSelectRoaster = vi.fn();
  const onCreateRoaster = vi.fn();

  function renderPicker(roasters: Roaster[] = []) {
    act(() => {
      root.render(
        <RoasterPicker
          orders={[]}
          roasters={roasters}
          selectedRoasterId={null}
          featureStatus="ready"
          canManageRoasters
          onSelectRoaster={onSelectRoaster}
          onCreateRoaster={onCreateRoaster}
        />,
      );
    });
  }

  async function typeSearch(value: string) {
    const input = container.querySelector<HTMLInputElement>('#roaster-search');
    await act(async () => { input?.click(); await loadRoasterLibrary(); });
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(input, value);
      input?.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  }

  const optionTexts = () => Array.from(container.querySelectorAll('[role="option"]')).map((o) => o.textContent?.trim());

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    onSelectRoaster.mockReset();
    onCreateRoaster.mockReset().mockResolvedValue(makeRoaster('new', 'Dak Coffee Roasters'));
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('suggests Dak Coffee Roasters first, with its logo, under a plain label', async () => {
    renderPicker();
    await typeSearch('dak');
    expect(optionTexts()[0]).toBe('Dak Coffee Roasters');
    expect(container.textContent).toContain('Suggested roasters');
    const logo = container.querySelector<HTMLImageElement>('[role="option"] img');
    expect(logo?.getAttribute('src')).toBe('/roaster-logos/dak-coffee-roasters.png');
  });

  it('finds La Cabra and Toby\'s Estate', async () => {
    renderPicker();
    await typeSearch('la cab');
    expect(optionTexts()[0]).toBe('La Cabra');
    await typeSearch('tobys');
    expect(optionTexts()[0]).toBe("Toby's Estate");
  });

  it('shows saved roasters first and hides suggestions already saved', async () => {
    renderPicker([makeRoaster('r1', 'Dak Coffee Roasters'), makeRoaster('r2', 'Dak Test')]);
    await typeSearch('dak');
    const texts = optionTexts();
    expect(texts.filter((t) => t === 'Dak Coffee Roasters')).toHaveLength(1);
    expect(container.querySelector('[role="option"] img')).toBeNull();
    expect(container.textContent).not.toContain('Suggested roasters');
  });

  it('keeps the add-by-hand option with the new wording', async () => {
    renderPicker();
    await typeSearch('dak');
    const texts = optionTexts();
    expect(texts[texts.length - 1]).toBe("Add a roaster that isn't listed");
  });

  it('saves a picked suggestion with its logo, once', async () => {
    renderPicker();
    await typeSearch('dak');
    const option = container.querySelectorAll<HTMLElement>('[role="option"]')[0];
    await act(async () => {
      option.click();
      option.click();
    });
    expect(onCreateRoaster).toHaveBeenCalledTimes(1);
    expect(onCreateRoaster).toHaveBeenCalledWith({
      name: 'Dak Coffee Roasters',
      logoUrl: '/roaster-logos/dak-coffee-roasters.png',
    });
  });

  it('shows the error when saving a suggestion fails', async () => {
    onCreateRoaster.mockRejectedValue(new Error('Could not save right now.'));
    renderPicker();
    await typeSearch('dak');
    await act(async () => { container.querySelectorAll<HTMLElement>('[role="option"]')[0].click(); });
    expect(container.querySelector('.setup-error')?.textContent).toContain('Could not save right now.');
  });

  it('offers no suggestions when the person cannot add roasters', async () => {
    act(() => {
      root.render(
        <RoasterPicker orders={[]} roasters={[]} selectedRoasterId={null} featureStatus="ready"
          canManageRoasters={false} onSelectRoaster={onSelectRoaster} onCreateRoaster={onCreateRoaster} />,
      );
    });
    expect(container.querySelector<HTMLInputElement>('#roaster-search')?.disabled).toBe(true);
  });
});
