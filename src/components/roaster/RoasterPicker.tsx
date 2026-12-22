import { StatusBanner } from '../ui/StatusBanner';
import { FormField } from '../ui/FormField';
import { Fragment, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { Order, Roaster, RoasterFeatureStatus, RoasterSnapshot } from '../../types';
import { isValidRoasterLogoFile, normalizeRoasterName } from '../../lib/roasters';
import { Icon } from '../ui/Icon';
import { RoasterAvatar } from './RoasterAvatar';
import {
  getLibraryLogoUrl,
  loadRoasterLibrary,
  searchRoasterLibrary,
  type LibraryRoaster,
} from '../../lib/roasterLibrary';

const MAX_LOGO_SIZE_BYTES = 5 * 1024 * 1024;

interface RoasterPickerProps {
  orders: Order[];
  roasters: Roaster[];
  selectedRoasterId: string | null;
  selectedRoasterSnapshot?: RoasterSnapshot | null;
  featureStatus: RoasterFeatureStatus;
  featureMessage?: string | null;
  canManageRoasters: boolean;
  onSelectRoaster: (roaster: Roaster | null) => void;
  onCreateRoaster: (data: { name: string; logoFile?: File | null; logoUrl?: string }) => Promise<Roaster>;
}

export function RoasterPicker({
  orders,
  roasters,
  selectedRoasterId,
  selectedRoasterSnapshot,
  featureStatus,
  featureMessage,
  canManageRoasters,
  onSelectRoaster,
  onCreateRoaster,
}: RoasterPickerProps) {
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [search, setSearch] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [createName, setCreateName] = useState('');
  const [createLogoFile, setCreateLogoFile] = useState<File | null>(null);
  const [createError, setCreateError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [library, setLibrary] = useState<LibraryRoaster[] | null>(null);
  const [libraryFailed, setLibraryFailed] = useState(false);
  const [suggestError, setSuggestError] = useState('');
  const savingSuggestion = useRef(false);

  const selectedRoaster = roasters.find((roaster) => roaster.id === selectedRoasterId) ?? null;
  const selectedRoasterDisplay = selectedRoaster ?? (
    selectedRoasterSnapshot?.name
      ? {
        id: selectedRoasterSnapshot.id ?? 'snapshot',
        name: selectedRoasterSnapshot.name,
        logoUrl: selectedRoasterSnapshot.logoUrl,
      }
      : null
  );
  const creationAvailable = canManageRoasters && (featureStatus === 'ready' || featureStatus === 'empty');
  const pickerDisabled = featureStatus === 'unavailable' || !canManageRoasters;
  const inlineWarning = featureStatus === 'unavailable'
    ? (featureMessage ?? 'Roasters are unavailable until the Supabase roaster migration is applied.')
    : (!canManageRoasters && featureStatus === 'unsupported-for-user')
      ? 'The organiser can change the roaster.'
      : featureMessage ?? '';

  const roasterUsage = useMemo(() => {
    const usage = new Map<string, string>();
    for (const order of orders) {
      if (!order.roasterId) {
        continue;
      }
      const current = usage.get(order.roasterId);
      if (!current || order.orderDate > current) {
        usage.set(order.roasterId, order.orderDate);
      }
    }
    return usage;
  }, [orders]);

  const visibleRoasters = useMemo(() => {
    const normalizedSearch = normalizeRoasterName(search);
    return [...roasters]
      .filter((roaster) => (
        !normalizedSearch ||
        normalizeRoasterName(roaster.name).includes(normalizedSearch)
      ))
      .sort((left, right) => {
        const leftUsed = roasterUsage.get(left.id) ?? '';
        const rightUsed = roasterUsage.get(right.id) ?? '';
        if (leftUsed !== rightUsed) {
          return rightUsed.localeCompare(leftUsed);
        }
        return left.name.localeCompare(right.name);
      });
  }, [roasters, roasterUsage, search]);

  const suggestions = useMemo(
    () => searchRoasterLibrary(library ?? [], search, roasters.map((roaster) => roaster.name)),
    [library, roasters, search],
  );

  const duplicateMatch = useMemo(() => {
    const normalizedCreateName = normalizeRoasterName(createName);
    if (!normalizedCreateName) {
      return null;
    }

    return roasters.find((roaster) => normalizeRoasterName(roaster.name) === normalizedCreateName) ?? null;
  }, [createName, roasters]);

  const choices: { id: string; label: string; logoUrl?: string; choose: () => void }[] = visibleRoasters.map(roaster => ({
    label: roaster.name,
    id: roaster.id,
    choose: () => onSelectRoaster(roaster),
  }));
  const firstSuggestionIndex = choices.length;
  if (creationAvailable) {
    for (const suggestion of suggestions) {
      choices.push({
        id: `library-${suggestion.id}`,
        label: suggestion.name,
        logoUrl: getLibraryLogoUrl(suggestion),
        choose: () => void saveSuggestion(suggestion),
      });
    }
  }
  if (creationAvailable && !roasters.some(r => normalizeRoasterName(r.name) === normalizeRoasterName(search))) {
    choices.push({
      id: 'create',
      label: 'Add a roaster that isn\'t listed',
      choose: () => {
        setCreateName(search.trim());
        setCreateOpen(true);
      },
    });
  }
  if (selectedRoasterDisplay && !search) {
    choices.push({ id: 'clear', label: 'Remove selection', choose: () => onSelectRoaster(null) });
  }

  async function saveSuggestion(suggestion: LibraryRoaster) {
    if (savingSuggestion.current) return;
    savingSuggestion.current = true;
    setSuggestError('');
    try {
      await onCreateRoaster({ name: suggestion.name, logoUrl: getLibraryLogoUrl(suggestion) });
    } catch (error) {
      setSuggestError(error instanceof Error ? error.message : 'Failed to save the roaster.');
    } finally {
      savingSuggestion.current = false;
    }
  }

  function close() {
    setOpen(false);
    setSearch('');
    setActive(-1);
  }

  function choose(index: number) {
    choices[index]?.choose();
    close();
  }

  function finishCreate() {
    setCreateOpen(false);
    setCreateError('');
    setCreateLogoFile(null);
    window.requestAnimationFrame?.(() => input.current?.focus());
  }

  useEffect(() => {
    if (!open || !creationAvailable) return;
    let cancelled = false;
    loadRoasterLibrary().then((entries) => {
      if (!cancelled) setLibrary(entries);
    }).catch(() => {
      // Suggestions are optional; the saved list and add-by-hand still work.
      if (!cancelled) setLibraryFailed(true);
    });
    return () => { cancelled = true; };
  }, [open, creationAvailable]);

  useEffect(() => {
    if (!open && input.current === document.activeElement) input.current?.select();
    if (open && active >= 0) {
      document.getElementById(`${listId}-${active}`)?.scrollIntoView?.({ block: 'nearest' });
    }
  }, [active, open, listId]);

  function handleLogoChange(file: File | null) {
    if (!file) {
      setCreateLogoFile(null);
      setCreateError('');
      return;
    }

    setCreateLogoFile(null);
    if (!isValidRoasterLogoFile(file)) {
      setCreateError('Logo must be a PNG, JPG, or WEBP file.');
      return;
    }

    if (file.size > MAX_LOGO_SIZE_BYTES) {
      setCreateError('Logo must be smaller than 5MB.');
      return;
    }

    setCreateError('');
    setCreateLogoFile(file);
  }

  async function handleCreateRoaster() {
    const trimmedName = createName.trim().replace(/\s+/g, ' ');
    if (!trimmedName) {
      setCreateError('Roaster name is required.');
      return;
    }

    if (duplicateMatch) {
      setCreateError(`"${duplicateMatch.name}" already exists. Select the saved roaster instead.`);
      return;
    }

    setSubmitting(true);
    setCreateError('');

    try {
      await onCreateRoaster({
        name: trimmedName,
        logoFile: createLogoFile,
      });
      finishCreate();
    } catch (error) {
      setCreateError(error instanceof Error ? error.message : 'Failed to save the roaster.');
    } finally {
      setSubmitting(false);
    }
  }

  if (createOpen && creationAvailable) {
    return (
      <div className="roaster-create-panel" onKeyDown={event => {
        if (event.key === 'Escape' && !submitting) finishCreate();
      }}>
        <div className="field">
          <FormField label="Roaster name" errorId={createError && !createError.startsWith('Logo') ? 'RoasterPicker-error' : undefined}>
            <input id="create-roaster-name" className="input" autoFocus value={createName}
              disabled={submitting}
              onChange={event => setCreateName(event.target.value)}
              onKeyDown={event => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  void handleCreateRoaster();
                }
              }} />
          </FormField>
        </div>
        <div className="field">
          <FormField label="Logo (optional)" errorId={createError.startsWith('Logo') ? 'RoasterPicker-error' : undefined}>
            <input id="create-roaster-logo" type="file" disabled={submitting}
              accept=".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp"
              onChange={event => handleLogoChange(event.target.files?.[0] ?? null)} />
          </FormField>
          <span>PNG, JPG or WEBP up to 5 MB</span>
        </div>
        {createError && <StatusBanner urgent className="setup-error" id="RoasterPicker-error">{createError}</StatusBanner>}
        <div className="wizard-inline-actions">
          {duplicateMatch ? (
            <button type="button" className="btn btn-secondary" disabled={submitting}
              onClick={() => { onSelectRoaster(duplicateMatch); finishCreate(); }}>
              Use existing
            </button>
          ) : (
            <button type="button" className="btn btn-secondary" disabled={submitting}
              onClick={() => void handleCreateRoaster()}>
              {submitting ? 'Saving…' : 'Save roaster'}
            </button>
          )}
          <button type="button" className="btn btn-ghost" disabled={submitting} onClick={finishCreate}>Cancel</button>
        </div>
      </div>
    );
  }

  return (
    <div className="field">
      <label className="field-label" htmlFor="roaster-search">Roaster</label>
      <div className="roaster-combo">
        <input id="roaster-search" ref={input} className="input" role="combobox"
          autoComplete="off" aria-autocomplete="list" aria-expanded={open}
          aria-controls={open ? listId : undefined}
          aria-activedescendant={open && choices[active] ? `${listId}-${active}` : undefined}
          disabled={pickerDisabled} title={selectedRoasterDisplay?.name}
          placeholder={pickerDisabled ? 'No roaster selected' : open ? 'Search roasters' : 'Select roaster'}
          value={open ? search : selectedRoasterDisplay?.name ?? ''}
          onClick={() => setOpen(true)}
          onBlur={close}
          onChange={event => {
            setSearch(event.target.value);
            setSuggestError('');
            setActive(-1);
            setOpen(true);
          }}
          onFocus={event => event.target.select()}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'Escape' && open) {
              event.stopPropagation();
              close();
            } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              setOpen(true);
              const last = choices.length - 1;
              setActive(event.key === 'ArrowDown' ? (active >= last ? 0 : active + 1) : (active <= 0 ? last : active - 1));
            } else if (event.key === 'Enter') {
              event.preventDefault();
              if (!open) setOpen(true);
              else choose(active < 0 ? 0 : active);
            }
          }} />
        <Icon name="chevron-down" size={16} />
        {open && (
          <div className="roaster-options" id={listId} role="listbox" aria-label="Roasters">
            {!visibleRoasters.length && !suggestions.length && !(search && creationAvailable && !library && !libraryFailed) && <p role="option" aria-disabled="true" aria-selected="false">{search ? 'No matching roasters' : 'No saved roasters'}</p>}
            {choices.map((choice, index) => (
              <Fragment key={choice.id}>
                {index === firstSuggestionIndex && suggestions.length > 0 && (
                  <p className="roaster-options-label" role="presentation">Suggested roasters</p>
                )}
                <div id={`${listId}-${index}`} role="option"
                  aria-selected={choice.id === selectedRoasterId}
                  className={index === active ? 'is-active' : ''}
                  onMouseDown={event => event.preventDefault()}
                  onClick={() => choose(index)}>
                  {choice.id === 'create' && <Icon name="plus" size={16} />}
                  {choice.logoUrl && <RoasterAvatar name={choice.label} logoUrl={choice.logoUrl} size={40} className="roaster-option-logo" />}
                  {choice.label}
                  {choice.id === selectedRoasterId && <Icon name="check" size={16} />}
                </div>
              </Fragment>
            ))}
          </div>
        )}
      </div>
      {suggestError && <StatusBanner urgent className="setup-error">{suggestError}</StatusBanner>}
      {inlineWarning && <StatusBanner urgent className="alert alert-warning">{inlineWarning}</StatusBanner>}
    </div>
  );
}
