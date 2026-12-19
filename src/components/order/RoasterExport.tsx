import { useState } from 'react';
import type { Order } from '../../types';

export function RoasterExport({ order }: { order: Order }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!order.lots.length) return null;

  async function download() {
    setBusy(true);
    setError('');
    try {
      const { roasterWorkbook } = await import('../../lib/roasterWorkbook');
      const file = new Blob([new Uint8Array(roasterWorkbook(order))], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      const url = URL.createObjectURL(file);
      const anchor = document.createElement('a');
      anchor.href = url;
      const date = /^\d{4}-\d{2}-\d{2}$/.test(order.orderDate) ? `-${order.orderDate}` : '';
      anchor.download = `coffee-order${date}.xlsx`;
      document.body.appendChild(anchor);
      try {
        anchor.click();
      } finally {
        anchor.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 30000);
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not download the Excel file. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button type="button" className="btn btn-secondary btn-sm" onClick={download} disabled={busy}
        title="Coffee names, bag sizes, quantities, list prices and totals only">
        {busy ? 'Preparing Excel…' : 'Excel for roaster'}
      </button>
      {error && <span className="alert alert-error" role="alert">{error}</span>}
    </>
  );
}
