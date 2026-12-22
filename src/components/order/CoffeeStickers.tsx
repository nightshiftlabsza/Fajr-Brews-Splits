import { useState } from 'react';
import type { Order } from '../../types';
import { StickerSheet } from './StickerSheet';

export function CoffeeStickers({ order }: { order: Order }) {
  const [openLotId, setOpenLotId] = useState<string | null>(null);
  const openLot = order.lots.find((lot) => lot.id === openLotId);
  if (order.lots.length === 0) return null;

  return (
    <section className="wizard-panel coffee-stickers">
      <div className="wizard-card-title">Stickers</div>
      <ul className="coffee-stickers-list">
        {order.lots.map((lot) => (
          <li key={lot.id} className="coffee-stickers-row">
            <span className="coffee-stickers-name">{lot.name}</span>
            <button type="button" className="btn btn-secondary btn-sm" aria-label={`Stickers for ${lot.name}`} onClick={() => setOpenLotId(lot.id)}>
              Stickers
            </button>
          </li>
        ))}
      </ul>
      {openLot && <StickerSheet key={openLot.id} order={order} lot={openLot} onClose={() => setOpenLotId(null)} />}
    </section>
  );
}
