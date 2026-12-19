import { cloneElement, useId, type ReactElement, type ReactNode, type HTMLAttributes } from 'react';
import { StatusBanner } from './StatusBanner';

interface Props {
  children: ReactElement<HTMLAttributes<HTMLElement>>;
  label: ReactNode;
  hint?: ReactNode;
  error?: string;
  errorId?: string;
  hiddenLabel?: boolean;
}

export function FormField({ label, hint, error, errorId, hiddenLabel, children }: Props) {
  const generated = useId();
  const id = children.props.id || generated;
  const describedBy = [children.props['aria-describedby'], hint && id + '-hint', errorId || (error && id + '-error')]
    .filter(Boolean).join(' ');
  return <>
    <label htmlFor={id} className={hiddenLabel ? 'sr-only' : 'field-label'}>{label}</label>
    {cloneElement(children, {
      id,
      'aria-invalid': Boolean(error || errorId) || children.props['aria-invalid'],
      'aria-describedby': describedBy || undefined,
    })}
    {hint && <span id={id + '-hint'} className="field-hint">{hint}</span>}
    {error && <StatusBanner urgent id={id + '-error'} className="alert alert-error">{error}</StatusBanner>}
  </>;
}
