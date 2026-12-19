import { LoadingButton } from './LoadingButton';
import { Modal } from './Modal';
import { Icon } from './Icon';

export interface ConfirmModalProps {
  isOpen: boolean;
  title: string;
  description: string;
  confirmText?: string;
  cancelText?: string;
  variant?: 'danger' | 'primary' | 'warning';
  isLoading?: boolean;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}

export function ConfirmModal({
  isOpen,
  title,
  description,
  confirmText = 'Confirm',
  cancelText = 'Cancel',
  variant = 'danger',
  isLoading = false,
  onConfirm,
  onCancel,
}: ConfirmModalProps) {
  if (!isOpen) return null;

  const confirmBtnClass =
    variant === 'danger'
      ? 'btn btn-danger'
      : variant === 'warning'
        ? 'btn btn-warning'
        : 'btn btn-primary';

  return (
    <Modal labelledBy="fb-modal-title" describedBy="fb-modal-description" onClose={() => {
      if (!isLoading) onCancel();
    }}>
        <div className="fb-modal-header">
          <div className="fb-modal-icon" aria-hidden="true">
            <Icon name={variant === 'danger' || variant === 'warning' ? 'warning' : 'info'} size={20} />
          </div>
          <div>
            <h2 id="fb-modal-title" className="fb-modal-title">{title}</h2>
            <p id="fb-modal-description" className="fb-modal-description">{description}</p>
          </div>
        </div>

        <div className="fb-modal-actions">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={onCancel}
            disabled={isLoading}
          >
            {cancelText}
          </button>
          <LoadingButton loading={isLoading}
            type="button"
            className={confirmBtnClass}
            onClick={() => void onConfirm()}
            disabled={isLoading}
            autoFocus={false}
          >
            {confirmText}
          </LoadingButton>
        </div>
    </Modal>
  );
}
