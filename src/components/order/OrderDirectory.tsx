import { useMemo, type ReactNode } from 'react';
import type { Order, Roaster } from '../../types';
import { useAppStore } from '../../store/appStore';
import { getPastOrderSummary } from '../../lib/pastOrderSummary';
import { getSuggestedWizardStep } from '../../lib/orderWizard';
import { resolveOrderRoaster } from '../../lib/roasters';
import { formatDateShort, formatZAR } from '../../lib/formatters';
import { Icon } from '../ui/Icon';
import '../../styles/order-directory.css';

export const initialOrderFilter = { search: '', status: '' };
type Filter = typeof initialOrderFilter;

interface DirectorySource {
  orders: Order[];
  roasters: Roaster[];
  names: Record<string, string>;
  past?: boolean;
  personal?: boolean;
}

interface Props {
  rows: ReturnType<typeof useOrderRows>;
  past?: boolean;
  personal?: boolean;
  filter: Filter;
  onFilter: (value: Filter) => void;
  onOpen?: (order: Order) => void;
  actions?: (order: Order) => ReactNode;
}

export function useOrderRows({ orders, roasters, names, past, personal }: DirectorySource) {
  const linkedId = useAppStore(s => s.linkedPersonId);
  const role = useAppStore(s => s.memberRole);
  const userId = useAppStore(s => s.user?.id);
  return useMemo(() => orders.map(order => {
    const own = personal || order.participantView || order.sharedPlan !== undefined ||
      (order.ownerId && order.ownerId !== userId && role !== 'owner' && role !== 'admin');
    const summary = getPastOrderSummary(order, names, own ? linkedId ?? null : undefined);
    const roaster = resolveOrderRoaster(order, roasters)?.name;
    const payer = order.payerId && names[order.payerId];
    const date = formatDateShort(order.orderDate);
    const name = order.name || 'Untitled Order';
    const search = [name, date, order.orderDate, payer, roaster, ...order.lots.map(lot => lot.name)]
      .join(' ').toLowerCase();
    const step = past ? 'summary' : getSuggestedWizardStep(order);
    const next = { setup: 'Finish setup', coffees: order.lots.length ? 'Check splits' : 'Add coffees',
      goods: 'Enter costs', summary: 'Needs review' }[step];
    const due = step === 'summary' ? summary.outstanding : null;
    const status = summary.isValid && step === 'summary' && due === null ? 'unassigned' : due === null ? 'review' : due > 0 ? 'due' : 'settled';
    const label = !summary.isValid || step !== 'summary' ? next
      : due === null ? 'No share' : due === 0 ? (own && order.payerId === linkedId ? 'You paid' : 'Settled') : formatZAR(due);
    const note = due && own ? 'You owe' : due
      ? summary.owingCount + (summary.owingCount === 1 ? ' person owes' : ' people owe')
      : null;
    return { order, date, name, search, payer, roaster, status, label, note, summary };
  }), [orders, names, roasters, past, personal, linkedId, userId, role]);

}

export function OrderDirectory({ rows, past, personal, filter, onFilter, onOpen, actions }: Props) {
  const terms = filter.search.trim().toLowerCase().split(/\s+/);
  const matches = rows.filter(row => (!filter.status || row.status === filter.status) &&
    terms.every(term => row.search.includes(term)));
  const section = past ? 'past' : 'active';
  return (
    <div className="order-directory">
      <div className="directory-tools">
        <label>
          <Icon name="search" size={17} />
          <input type="search" className="input" aria-label={'Search ' + section + ' orders'}
            placeholder="Search" value={filter.search}
            onChange={e => onFilter({ ...filter, search: e.target.value })} />
          <span aria-hidden="true">Order, roaster, coffee, payer or date</span>
        </label>
        <select className="input" aria-label={'Filter ' + section + ' orders'} value={filter.status}
          onChange={e => onFilter({ ...filter, status: e.target.value })}>
          <option value="">All orders</option>
          <option value="due">Outstanding</option>
          <option value="settled">Settled</option>
          <option value="review">{past ? 'Needs review' : 'In progress'}</option>
        </select>
      </div>
      <span role="status" className="sr-only">{matches.length} of {rows.length} orders</span>
      {matches.length === 0 ? (
        <div className="directory-empty">
          No matching orders
          <button className="btn btn-ghost" onClick={() => onFilter(initialOrderFilter)}>Clear filters</button>
        </div>
      ) : (
        <div className="directory-grid directory-labels" aria-hidden="true">
          <span>Order</span><span>Payer</span><span>Order total</span><span>{personal ? 'Your balance' : 'Outstanding'}</span>
        </div>
      )}
      {matches.map(({ order, name, date, payer, roaster, status, label, note, summary }) => {
        const content = <>
          <span className="directory-name">
            <strong>{name}</strong>
            <small>{[date, roaster, order.status === 'locked' ? 'Locked' : null].filter(Boolean).join(' · ')}</small>
          </span>
          <span className="directory-payer">
            {payer || 'Unassigned'}
            <small>{summary.lotCount} {summary.lotCount === 1 ? 'coffee' : 'coffees'}</small>
          </span>
          <span className="directory-total">{order.goodsTotalZar > 0 ? formatZAR(summary.totalZar) : '—'}</span>
          <span className={'directory-balance is-' + status}>
            <strong>{label}</strong>
            {note && <small>{note}</small>}
          </span>
        </>;
        const controls = actions?.(order);
        return (
          <div className="directory-row" key={order.id}>
            {onOpen ? (
              <button className="directory-grid" type="button" onClick={() => onOpen(order)}>
                <span className="sr-only">{past ? 'Open order' : 'Choose an order to edit'} </span>
                {content}
              </button>
            ) : <div className="directory-grid">{content}</div>}
            {controls ? (
              <details onKeyDown={e => {
                if (e.key === 'Escape') {
                  e.currentTarget.open = false;
                  e.currentTarget.querySelector('summary')?.focus();
                }
              }}>
                <summary aria-label={'Actions for ' + name}><Icon name="dots" size={20} /></summary>
                <div onClick={e => e.currentTarget.closest('details')?.removeAttribute('open')}>{controls}</div>
              </details>
            ) : onOpen && <Icon name="arrow-right" className="directory-arrow" />}
          </div>
        );
      })}
    </div>
  );
}
