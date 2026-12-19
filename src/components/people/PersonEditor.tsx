import { LoadingButton } from '../ui/LoadingButton';
import { StatusBanner } from '../ui/StatusBanner';
import { FormField } from '../ui/FormField';
import { useEffect, useState } from 'react';

export interface PersonFormValues {
  name: string;
  phone: string;
  email: string;
  note: string;
}

interface PersonEditorProps {
  initialValues?: Partial<PersonFormValues>;
  title?: string;
  description?: string;
  error?: string;
  saving?: boolean;
  submitLabel?: string;
  cancelLabel?: string;
  autoFocus?: boolean;
  onSave: (values: PersonFormValues) => void | Promise<void>;
  onCancel: () => void;
}

const emptyValues: PersonFormValues = {
  name: '',
  phone: '',
  email: '',
  note: '',
};

export function PersonEditor({
  initialValues,
  title,
  description,
  error,
  saving = false,
  submitLabel = 'Save',
  cancelLabel = 'Cancel',
  autoFocus = true,
  onSave,
  onCancel,
}: PersonEditorProps) {
  const [form, setForm] = useState<PersonFormValues>({
    ...emptyValues,
    ...initialValues,
  });

  useEffect(() => {
    setForm({
      ...emptyValues,
      ...initialValues,
    });
  }, [initialValues]);

  function setField(key: keyof PersonFormValues) {
    return (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      setForm((current) => ({ ...current, [key]: e.target.value }));
  }

  function handleFormSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!saving) {
      void onSave(form);
    }
  }

  return (
    <form onSubmit={handleFormSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
      {title && (
        <div>
          <div className="wizard-card-title">{title}</div>
          {description && (
            <p className="wizard-card-copy" style={{ marginTop: 'var(--space-2)' }}>
              {description}
            </p>
          )}
        </div>
      )}

      <div className="grid-2">
        <div className="field">
          <FormField label="Name *" errorId={error ? 'PersonEditor-error' : undefined}>
            <input
              id="person-form-name"
              className="input"
              value={form.name}
              onChange={setField('name')}
              placeholder="Full name"
              autoFocus={autoFocus}
              required
            />
          </FormField>
        </div>
        <div className="field">
          <FormField label="Phone">
            <input
              id="person-form-phone"
              className="input"
              type="tel"
              value={form.phone}
              onChange={setField('phone')}
              placeholder="+27 82 xxx xxxx"
            />
          </FormField>
        </div>
      </div>

      <div className="field">
        <FormField label="Email">
          <input
            id="person-form-email"
            className="input"
            type="email"
            value={form.email}
            onChange={setField('email')}
            placeholder="optional"
          />
        </FormField>
      </div>

      <div className="field">
        <FormField label="Note">
          <textarea
            id="person-form-note"
            className="textarea"
            value={form.note}
            onChange={setField('note')}
            placeholder="Optional note"
            rows={3}
          />
        </FormField>
      </div>

      {error && <StatusBanner urgent className="alert alert-error" id="PersonEditor-error">{error}</StatusBanner>}

      <div style={{ display: 'flex', gap: 'var(--space-3)', flexWrap: 'wrap', justifyContent: 'flex-end', marginTop: 'var(--space-2)' }}>
        <button type="button" className="btn btn-ghost" onClick={onCancel} disabled={saving}>
          {cancelLabel}
        </button>
        <LoadingButton loading={saving} type="submit" className="btn btn-primary" disabled={saving}>
          {submitLabel}
        </LoadingButton>
      </div>
    </form>
  );
}
