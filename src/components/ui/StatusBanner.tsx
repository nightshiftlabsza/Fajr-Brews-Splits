import type { HTMLAttributes } from 'react';

export function StatusBanner({ urgent = false, ...props }: HTMLAttributes<HTMLDivElement> & { urgent?: boolean }) {
  return <div role={urgent ? 'alert' : 'status'} aria-atomic="true" {...props} />;
}
