import { StatusBanner } from '../ui/StatusBanner';
import { FormField } from '../ui/FormField';
import { useState, type ChangeEvent } from 'react';
import type { Bag } from '../../types';
import type { CoffeeDetailsForm } from '../../lib/coffeeFill';
import type { CoffeeInfo } from '../../lib/coffeeInfoParser';
import { CoffeeLinkFill } from './CoffeeLinkFill';
import { createEmptyBags } from '../../lib/allocationInference';
import { getListCurrencySymbol } from '../../lib/listPriceFormat';

export interface LotFormState extends CoffeeDetailsForm {
  name: string;
  foreignPricePerBag: string;
  gramsPerBag: string;
  initialBagCount: string;
  selectedBuyerIds: string[];
  bags: Bag[];
}

export interface LotEditorFormProps {
  form: LotFormState;
  error: string;
  isNew: boolean;
  currencyCode?: string | null;
  onChange: (form: LotFormState) => void;
  onFoundCoffee?: (info: CoffeeInfo) => Promise<boolean>;
  onSaveAndAssign?: () => void;
  onSaveLater: () => void;
  onCancel: () => void;
}

export function LotEditorForm({
  form,
  error,
  isNew,
  currencyCode,
  onChange,
  onFoundCoffee,
  onSaveAndAssign,
  onSaveLater,
  onCancel,
}: LotEditorFormProps) {
  function setField(key: keyof LotFormState) {
    return (e: ChangeEvent<HTMLInputElement>) => {
      const val = e.target.value;
      const nextForm = { ...form, [key]: val };

      // Resize bags when bag count changes
      if (key === 'initialBagCount') {
        const rawCount = val.trim();
        const parsedCount = parseInt(rawCount, 10);
        if (!isNaN(parsedCount) && parsedCount > 0) {
          nextForm.bags = form.bags.length < parsedCount
            ? [...form.bags, ...createEmptyBags(parsedCount - form.bags.length)]
            : form.bags.slice(0, parsedCount);
        }
      }

      onChange(nextForm);
    };
  }

  const currencySymbol = getListCurrencySymbol(currencyCode);
  const [detailsOpen, setDetailsOpen] = useState(false);

  function detailField(key: Exclude<keyof CoffeeDetailsForm, 'productUrl'>, label: string, placeholder: string) {
    const id = `coffee-${key}-input`;
    return (
      <div className="field">
        <label className="field-label" htmlFor={id}>{label}</label>
        <input id={id} className="input" value={form[key]} onChange={setField(key)} placeholder={placeholder} />
      </div>
    );
  }

  return (
    <form
      className="lot-editor-form-stack"
      onSubmit={(e) => {
        e.preventDefault();
        (onSaveAndAssign || onSaveLater)();
      }}
    >
      <CoffeeLinkFill
        form={form}
        onChange={onChange}
        onFoundCoffee={onFoundCoffee}
        onFilledDetails={() => setDetailsOpen(true)}
      />

      <div className="field">
        <FormField label="Coffee name *" errorId={error?.startsWith('Coffee name') ? 'LotEditorForm-error' : undefined}>
          <input
            id="coffee-name-input"
            className="input"
            value={form.name}
            onChange={setField('name')}
            placeholder="e.g. Ethiopia Daye Bensa"
            autoFocus
          />
        </FormField>
      </div>

      <div className="lot-specs-grid">
        <div className="field">
          <label className="field-label" htmlFor="coffee-price-input">Price per bag *</label>
          <div className="fb-currency-input-wrap">
            {currencySymbol && (
              <span className="fb-currency-prefix" aria-hidden="true">
                {currencySymbol}
              </span>
            )}
            <input
              id="coffee-price-input" aria-invalid={error?.startsWith('Price')} aria-describedby={error?.startsWith('Price') ? 'LotEditorForm-error' : undefined}
              className="input num-cell"
              type="number"
              value={form.foreignPricePerBag}
              onChange={setField('foreignPricePerBag')}
              min="0.01"
              step="0.01"
              placeholder="18.50"
            />
          </div>
        </div>

        <div className="field">
          <FormField label="Grams per bag *" errorId={error?.startsWith('Grams per bag') ? 'LotEditorForm-error' : undefined}>
            <input
              id="coffee-grams-input"
              className="input num-cell"
              type="number"
              value={form.gramsPerBag}
              onChange={setField('gramsPerBag')}
              min="1"
              step="1"
              placeholder="250"
            />
          </FormField>
        </div>

        <div className="field">
          <FormField label="Bags *" errorId={error?.startsWith('Bag') ? 'LotEditorForm-error' : undefined}>
            <input
              id="coffee-bags-input"
              className="input num-cell"
              type="number"
              value={form.initialBagCount}
              onChange={setField('initialBagCount')}
              min="1"
              step="1"
              placeholder="1"
            />
          </FormField>
        </div>
      </div>

      <details
        className="coffee-details-fields"
        open={detailsOpen}
        onToggle={(event) => setDetailsOpen(event.currentTarget.open)}
      >
        <summary>Coffee details</summary>
        <div className="coffee-details-grid">
          {detailField('country', 'Country', 'e.g. Ethiopia')}
          {detailField('region', 'Region', 'e.g. Sidama')}
          {detailField('variety', 'Variety', 'e.g. Heirloom')}
          {detailField('process', 'Process', 'e.g. Washed')}
          {detailField('tastingNotes', 'Tasting notes', 'e.g. peach, jasmine, honey')}
        </div>
      </details>

      {error && <StatusBanner urgent className="alert alert-error" id="LotEditorForm-error">{error}</StatusBanner>}

      <div className="lot-editor-actions">
        {isNew ? (
          <>
            <button
              type="submit"
              className="btn btn-primary"
            >
              Save & assign bags
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={onSaveLater}
            >
              Save only
            </button>
            <button type="button" className="btn btn-ghost" onClick={onCancel}>
              Cancel
            </button>
          </>
        ) : (
          <>
            <button type="submit" className="btn btn-primary">
              Save changes
            </button>
            <button type="button" className="btn btn-ghost" onClick={onCancel}>
              Cancel
            </button>
          </>
        )}
      </div>

    </form>
  );
}
