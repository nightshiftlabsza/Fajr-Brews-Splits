import { LoadingButton } from '../ui/LoadingButton';
import { StatusBanner } from '../ui/StatusBanner';
import { Icon } from '../ui/Icon';
import { announce } from '../ui/LiveAnnouncer';
import { useState } from 'react';
import type { Order, Person, PersonCalculation } from '../../types';
import { copyPaymentSummary, openWhatsApp, openEmail } from '../../lib/sharing';
import { useAppStore } from '../../store/appStore';

interface Props {
  order: Order;
  person: Person;
  payer: Person | undefined;
  calc: PersonCalculation;
  showPrint?: boolean;
  pdfOnly?: boolean;
}

export function InvoiceActions({ order, person, payer, calc, showPrint = true, pdfOnly = false }: Props) {
  const [copying, setCopying] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [copied, setCopied] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const theme = useAppStore((state) => state.settings.theme);
  const payload = { order, person, payer, calc };

  async function handleCopy() {
    setCopying(true);
    setActionError(null);
    try {
      await copyPaymentSummary(payload);
      setCopied(true);
      announce('Payment summary copied');
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to copy. Please try again.');
    } finally {
      setCopying(false);
    }
  }

  async function handlePDF() {
    setGenerating(true);
    setActionError(null);
    try {
      const { generateInvoicePDF } = await import('../../lib/pdf');
      await generateInvoicePDF(order, person, payer, calc, theme);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to generate PDF. Please try again.');
    } finally {
      setGenerating(false);
    }
  }

  function handlePrint() {
    window.print();
  }

  return (
    <div className={pdfOnly ? 'quick-pdf' : undefined}>
    {actionError && (
      <StatusBanner urgent className="alert alert-error" style={{ marginBottom: 'var(--space-3)', fontSize: '0.8125rem' }}>{actionError}</StatusBanner>
    )}
    <div className="invoice-actions" style={{ display: 'flex', gap: 'var(--space-2)', flexWrap: 'wrap' }}>
      <LoadingButton type="button" className={pdfOnly ? 'btn btn-ghost btn-sm' : 'btn btn-primary btn-sm'}
        aria-label={pdfOnly ? `Download PDF for ${person.name}` : undefined} onClick={handlePDF} loading={generating}>
        <Icon name="download" size={14} />
        {pdfOnly ? 'PDF' : 'Download PDF'}
      </LoadingButton>

      {!pdfOnly && (
        <>
          <LoadingButton className="btn btn-secondary btn-sm" onClick={handleCopy} loading={copying}>
            {copied ? (
              <>✓ Copied</>
            ) : (
              <>
                <Icon name="copy" size={14} />
                Copy payment summary
              </>
            )}
          </LoadingButton>

          <button
            className="btn btn-secondary btn-sm"
            onClick={() => openWhatsApp(payload)}
            title={person.phone ? `WhatsApp ${person.phone}` : 'Open WhatsApp (no phone on record)'}
          >
            <Icon name="whatsapp" size={14} />
            WhatsApp
          </button>

          <button
            className="btn btn-secondary btn-sm"
            onClick={() => openEmail(payload)}
            title={person.email ? `Email ${person.email}` : 'Open email (no address on record)'}
          >
            <Icon name="mail" size={14} />
            Email
          </button>

          {showPrint && (
            <button className="btn btn-ghost btn-sm" onClick={handlePrint}>
              <Icon name="printer" size={14} />
              Print
            </button>
          )}
        </>
      )}
    </div>
    </div>
  );
}
