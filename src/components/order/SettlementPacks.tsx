import { FormField } from '../ui/FormField';
import { useMemo, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { InvoiceActions } from '../invoice/InvoiceActions';
import { InvoiceView } from '../invoice/InvoiceView';
import { formatGrams, formatZAR, generatePaymentReference, todayISO } from '../../lib/formatters';
import { useAppStore } from '../../store/appStore';
import { PaymentStatusChip } from './PaymentStatusChip';
import { Icon } from '../ui/Icon';
import { amountStillDue } from '../../lib/invoiceFormatter';
import '../../styles/settlement.css';
import type { CalculationResult, Order, PaymentRecord, PaymentStatus, Person } from '../../types';

interface Props {
  order: Order;
  people: Person[];
  result: CalculationResult;
  invoices?: boolean;
  title?: string;
  description?: string;
  onPaymentChange?: (personId: string, record: PaymentRecord) => void;
  paymentEditingEnabled?: boolean;
  visiblePersonIds?: string[];
}

export function SettlementPacks({
  order,
  people,
  result,
  title = 'Participants & invoices',
  invoices = false,
  description,
  onPaymentChange,
  paymentEditingEnabled = false,
  visiblePersonIds,
}: Props) {
  const { user, linkedPersonId, memberRole } = useAppStore(
    useShallow((s) => ({
      user: s.user,
      linkedPersonId: s.linkedPersonId,
      memberRole: s.memberRole,
    }))
  );
  const [editingPayment, setEditingPayment] = useState<string | null>(null);
  const [expandedPersonId, setExpandedPersonId] = useState<string | null>(() => visiblePersonIds?.length === 1 ? visiblePersonIds[0] : null);

  const isWorkspaceManager = memberRole === 'owner' || memberRole === 'admin';
  const isOwner = !order.ownerId || order.ownerId === user?.id || isWorkspaceManager;

  const personMap = useMemo(
    () => new Map(people.map((person) => [person.id, person])),
    [people],
  );
  const payer = order.payerId ? personMap.get(order.payerId) : undefined;

  // Identify if logged-in user is a participant in this order
  const currentPersonId = useMemo(() => {
    if (linkedPersonId && people.some((p) => p.id === linkedPersonId)) {
      return linkedPersonId;
    }
    if (user?.email) {
      const normalizedEmail = user.email.toLowerCase().trim();
      const matched = people.find((p) => p.email && p.email.toLowerCase().trim() === normalizedEmail);
      if (matched) return matched.id;
    }
    return null;
  }, [linkedPersonId, user?.email, people]);

  // The payer receives the money, so they may record payments too.
  const isPayer = Boolean(currentPersonId && currentPersonId === order.payerId);
  const canEditPayments = paymentEditingEnabled && (isOwner || isPayer);

  const personal = visiblePersonIds !== undefined;
  const ids = result.personIds.filter(id => {
    if (visiblePersonIds && !visiblePersonIds.includes(id)) return false;
    const calc = result.personCalcs[id];
    return calc && (id !== order.payerId || calc.totalGrams !== 0 || calc.totalFinal !== 0 || order.payments[id]);
  });

  const totalDue = ids.reduce((sum, id) => sum + amountStillDue(order, id, result.personCalcs[id].totalFinal), 0);

  return (
    <section className={`settlement-packs-section balance-list${invoices ? ' with-pdfs' : ''}`}>
      <h2 className="entry-title">{invoices && personal ? 'Your invoice' : title}</h2>
      {description && <p className={invoices ? 'sr-only' : undefined}>{description}</p>}
      {!ids.length && <p>No share assigned to you in this order.</p>}
      {ids.length > 0 && (
        <div className="balance-grid balance-head" aria-hidden="true">
          <span>Person</span>
          <span>Share</span>
          <span>Payment</span>
          <span>Still owed</span>
        </div>
      )}
      <div className="balance-rows">
        {ids.map((personId) => {
          const person = personMap.get(personId);
          const resolvedPerson: Person = person ?? {
            id: personId,
            workspaceId: order.workspaceId,
            name: 'Deleted Person',
            phone: '',
            email: '',
            note: '',
            createdAt: '',
            updatedAt: '',
          };
          const calc = result.personCalcs[personId];
          const payment = order.payments[personId];
          const status = payment?.status || 'unpaid';
          const isExpanded = expandedPersonId === personId;
          const own = personId === order.payerId;
          const due = amountStillDue(order, personId, calc.totalFinal);
          const toggle = () => {
            setEditingPayment(null);
            setExpandedPersonId(isExpanded ? null : personId);
          };
          const action = isExpanded ? 'Hide details' : 'View details';
          return (
            <div key={personId} className="settlement-pack balance-row">
              <div className="balance-grid">
                <button type="button" className="balance-person" aria-expanded={isExpanded} aria-controls={isExpanded ? "preview-" + personId : undefined} onClick={toggle}>
                  <strong>{resolvedPerson.name}{personId === currentPersonId && ' (you)'}</strong>
                  <span>{invoices ? generatePaymentReference(order, resolvedPerson.name) : formatGrams(calc.totalGrams)}</span>
                </button>
                <span className="balance-share"><span className="sr-only">Share </span>{formatZAR(calc.totalFinal)}</span>
                <div className="balance-status">
                  {own ? <span>Order payer</span> : (
                    <PaymentStatusChip
                      status={status}
                      readOnly={!canEditPayments}
                      personName={resolvedPerson.name}
                      onStatusChange={(newStatus: PaymentStatus) => {
                        if (!onPaymentChange) return;
                        const datePaid = payment?.datePaid || todayISO();
                        if (newStatus === 'paid') {
                          onPaymentChange(personId, { status: 'paid', amountPaid: calc.totalFinal, datePaid });
                        } else if (newStatus === 'partial') {
                          setEditingPayment(personId);
                          onPaymentChange(personId, { status: 'partial', amountPaid: payment?.amountPaid || 0, datePaid });
                        } else {
                          onPaymentChange(personId, { status: 'unpaid' });
                        }
                      }}
                    />
                  )}
                </div>
                <strong className={`balance-due${due === 0 ? ' settled' : ''}`}>
                  <span className="sr-only">Still owed </span>{formatZAR(due)}
                </strong>
                {invoices && !isExpanded && <InvoiceActions order={order} person={resolvedPerson} payer={payer} calc={calc} pdfOnly />}
                <button type="button" className="balance-toggle" aria-expanded={isExpanded} aria-controls={isExpanded ? "preview-" + personId : undefined}
                  aria-label={`${action} for ${resolvedPerson.name}`} onClick={toggle}>
                  <span className="sr-only">{action}</span>
                  <Icon name={isExpanded ? 'chevron-up' : 'chevron-down'} size={16} />
                </button>
              </div>
              {!own && canEditPayments && onPaymentChange && status === 'partial' && (
                <div className="balance-partial" hidden={!isExpanded && editingPayment !== personId}>
                  <div className="field summary-partial-field-amount">
                    <label className="field-label" htmlFor={`received-${personId}`}>Amount paid (ZAR)</label>
                    <div className="rand-input">
                      <span className="input-prefix-zar" aria-hidden="true">R</span>
                      <input
                        className="input input-with-prefix num-cell"
                        style={{ minHeight: 44, fontSize: '1rem' }}
                        aria-describedby={payment?.amountPaid && payment.amountPaid > 0 ? "due-" + personId : undefined}
                        id={`received-${personId}`} type="number"
                        value={payment?.amountPaid ?? ''}
                        onChange={(e) => onPaymentChange(personId, {
                          status: 'partial',
                          amountPaid: parseFloat(e.target.value) || 0,
                          datePaid: payment?.datePaid || todayISO(),
                        })}
                        min="0"
                        step="0.01"
                      />
                    </div>
                    {payment?.amountPaid !== undefined && payment.amountPaid > 0 && (
                      <span id={"due-" + personId} className="field-hint compact-hint num-cell">
                        Outstanding: {formatZAR(due)}
                      </span>
                    )}
                  </div>
                  <div className="field summary-partial-field-date">
                    <FormField label="Date paid">
                      <input
                        className="input"
                        id={`paid-date-${personId}`} type="date"
                        value={payment?.datePaid || todayISO()}
                        onChange={(e) => onPaymentChange(personId, {
                          ...payment,
                          status: 'partial',
                          datePaid: e.target.value,
                        })}
                      />
                    </FormField>
                  </div>
                  {!isExpanded && (
                    <button type="button" className="btn btn-ghost" onClick={() => setEditingPayment(null)}>Done</button>
                  )}
                </div>
              )}
              {isExpanded && (
                <div id={"preview-" + personId} className="balance-preview">
                  <InvoiceActions order={order} person={resolvedPerson} payer={payer} calc={calc} />
                  <InvoiceView order={order} person={resolvedPerson} payer={payer} calc={calc} />
                </div>
              )}
            </div>
          );
        })}
      </div>
      {invoices && !personal && ids.length > 0 && (
        <div className="review-total">
          <h3 className="entry-title">Total amount due{payer ? ` to ${payer.name}` : ''}</h3>
          <strong>{formatZAR(totalDue)}</strong>
        </div>
      )}
    </section>
  );
}
