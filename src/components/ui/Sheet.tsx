import { useId, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useDialogFocus } from './useDialogFocus';
import { Icon } from './Icon';

export interface SheetProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
  fullHeight?: boolean;
  initialFocusRef?: RefObject<HTMLElement>;
  className?: string;
  ariaLabel?: string;
}

export function Sheet({
  isOpen,
  onClose,
  title,
  description,
  children,
  footer,
  fullHeight = false,
  initialFocusRef,
  className = '',
  ariaLabel,
}: SheetProps) {
  const titleId = useId();
  const descId = useId();
  const sheetRef = useDialogFocus(isOpen, onClose, initialFocusRef);
  if (!isOpen) return null;

  return createPortal(
    <div
      className="fb-sheet-portal"
      role="presentation"
    >
      {/* Backdrop */}
      <div
        className="fb-sheet-backdrop"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Sheet Dialog Surface */}
      <div
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        aria-describedby={description ? descId : undefined}
        aria-label={!title ? ariaLabel : undefined}
        tabIndex={-1}
        className={`fb-sheet-surface ${fullHeight ? 'is-full-height' : ''} ${className}`.trim()}
      >
        {/* Grab bar for mobile affordance */}
        <div className="fb-sheet-grab-bar" aria-hidden="true">
          <span className="fb-sheet-grab-handle" />
        </div>

        {/* Header */}
        <div className="fb-sheet-header">
          <div className="fb-sheet-header-text">
            {title && (
              <h2 id={titleId} className="fb-sheet-title">
                {title}
              </h2>
            )}
            {description && (
              <p id={descId} className="fb-sheet-description">
                {description}
              </p>
            )}
          </div>
          <button
            type="button"
            className="fb-sheet-close-btn btn btn-ghost"
            onClick={onClose}
            aria-label="Close sheet"
          >
            <Icon name="close" size={16} />
          </button>
        </div>

        {/* Scrollable Content Body */}
        <div className="fb-sheet-body">
          {children}
        </div>

        {/* Optional Footer */}
        {footer && (
          <div className="fb-sheet-footer">
            {footer}
          </div>
        )}
      </div>
    </div>, document.body,
  );
}
