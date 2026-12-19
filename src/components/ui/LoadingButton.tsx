import { forwardRef, type ButtonHTMLAttributes } from 'react';

export const LoadingButton = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { loading: boolean }>(
  function LoadingButton({ loading, disabled, children, ...props }, ref) {
    return <button {...props} ref={ref} disabled={loading || disabled} aria-busy={loading}>
      {loading && <span aria-hidden="true" className="spinner" />}
      {children}
    </button>;
  },
);
