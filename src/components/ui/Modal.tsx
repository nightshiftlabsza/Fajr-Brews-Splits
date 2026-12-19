import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useDialogFocus } from './useDialogFocus';

interface Props {
  onClose: () => void;
  children: ReactNode;
  label?: string;
  labelledBy?: string;
  describedBy?: string;
}

export function Modal({ onClose, label, labelledBy, describedBy, children }: Props) {
  const ref = useDialogFocus(true, onClose);
  return createPortal(
    <div ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label={label}
      aria-labelledby={labelledBy} aria-describedby={describedBy} className="fb-modal-backdrop"
      onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="fb-modal-card" onClick={event => event.stopPropagation()}>{children}</div>
    </div>, document.body,
  );
}
