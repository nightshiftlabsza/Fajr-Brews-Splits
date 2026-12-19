import { LoadingButton } from '../ui/LoadingButton';
import { StatusBanner } from '../ui/StatusBanner';
import { useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { PersonLinkCandidate } from '../../types';
import { useAppStore } from '../../store/appStore';
import { SplitsLockup } from '../brand/SplitsLockup';

function formatCandidateDetail(candidate: PersonLinkCandidate): string {
  if (candidate.matchReason === 'email' && candidate.email) {
    return candidate.email;
  }

  if (candidate.matchReason === 'phone' && candidate.phone) {
    return candidate.phone;
  }

  if (candidate.email) {
    return candidate.email;
  }

  if (candidate.phone) {
    return candidate.phone;
  }

  return 'Name match';
}

export function PendingAccess() {
  const { user, signOut, linkResolution, confirmPersonLink } = useAppStore(
    useShallow((s) => ({
      user: s.user,
      signOut: s.signOut,
      linkResolution: s.linkResolution,
      confirmPersonLink: s.confirmPersonLink,
    }))
  );
  const [submittingPersonId, setSubmittingPersonId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

  async function handleConfirm(personId: string) {
    setSubmittingPersonId(personId);
    setError('');
    const nextError = await confirmPersonLink(personId);
    if (nextError) {
      setError(nextError);
    }
    setSubmittingPersonId(null);
  }

  function copyEmail() {
    if (user?.email) {
      void navigator.clipboard.writeText(user.email);
      setCopied(true);
      setTimeout(() => setCopied(false), 3000);
    }
  }

  const hasCandidates = linkResolution.status === 'needs-confirmation' || linkResolution.status === 'ambiguous';

  return (
    <div className="pending-access-shell">
      <div className="pending-access-card">
        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 'var(--space-6)' }}>
          <SplitsLockup size="large" />
        </div>
        <h1 style={{ marginBottom: 'var(--space-3)' }}>
          {hasCandidates ? 'Confirm your match' : 'Access pending'}
        </h1>
        <p style={{ marginBottom: 'var(--space-2)', color: 'var(--color-text-secondary)' }}>
          Signed in as:
        </p>
        <div
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 'var(--space-2)',
            marginBottom: 'var(--space-5)',
            background: 'var(--color-surface-raised)',
            padding: '6px 14px',
            borderRadius: 'var(--radius-full)',
            border: '1px solid var(--color-border)',
            maxWidth: '100%',
            flexWrap: 'wrap',
            boxSizing: 'border-box',
          }}
        >
          <strong
            style={{
              fontSize: '0.875rem',
              color: 'var(--color-text-primary)',
              overflowWrap: 'anywhere',
              wordBreak: 'break-all',
              textOverflow: 'ellipsis',
              overflow: 'hidden',
              minWidth: 0,
            }}
            title={user?.email}
          >
            {user?.email}
          </strong>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={copyEmail}
            style={{ padding: '2px 8px', fontSize: '0.75rem', height: 'auto', minHeight: 24, flexShrink: 0 }}
            title="Copy email address"
          >
            {copied ? '✓ Copied' : 'Copy email'}
          </button>
        </div>

        {linkResolution.status === 'needs-confirmation' && linkResolution.candidates[0] && (
          <div className="card card-padded" style={{ marginBottom: 'var(--space-4)', textAlign: 'left' }}>
            <div style={{ fontWeight: 700, color: 'var(--color-text-primary)', marginBottom: 'var(--space-2)' }}>
              Are you {linkResolution.candidates[0].name}?
            </div>
            <div style={{ fontSize: '0.875rem', color: 'var(--color-text-secondary)', marginBottom: 'var(--space-4)' }}>
              Link your profile ({formatCandidateDetail(linkResolution.candidates[0])}) to see your orders and invoices.
            </div>
            <LoadingButton loading={submittingPersonId === linkResolution.candidates[0].personId}
              className="btn btn-primary"
              onClick={() => handleConfirm(linkResolution.candidates[0].personId)}
              disabled={submittingPersonId === linkResolution.candidates[0].personId}
            >
              {'Yes, link my profile'}
            </LoadingButton>
          </div>
        )}

        {linkResolution.status === 'ambiguous' && linkResolution.candidates.length > 0 && (
          <div className="card card-padded" style={{ marginBottom: 'var(--space-4)', textAlign: 'left' }}>
            <div style={{ fontWeight: 700, color: 'var(--color-text-primary)', marginBottom: 'var(--space-2)' }}>
              We found a few possible matches for you.
            </div>
            <div style={{ fontSize: '0.875rem', color: 'var(--color-text-secondary)', marginBottom: 'var(--space-4)' }}>
              Pick your profile to see your orders and invoices.
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
              {linkResolution.candidates.map((candidate) => (
                <LoadingButton loading={submittingPersonId === candidate.personId}
                  key={candidate.personId}
                  className="btn btn-secondary"
                  style={{ justifyContent: 'space-between', textAlign: 'left' }}
                  onClick={() => handleConfirm(candidate.personId)}
                  disabled={submittingPersonId === candidate.personId}
                >
                  <span>
                    {candidate.name}
                    <span style={{ display: 'block', fontSize: '0.75rem', color: 'var(--color-text-muted)', marginTop: 2 }}>
                      {formatCandidateDetail(candidate)}
                    </span>
                  </span>
                  {'Link'}
                </LoadingButton>
              ))}
            </div>
          </div>
        )}

        {!hasCandidates && (
          <p style={{ marginBottom: 'var(--space-6)', color: 'var(--color-text-muted)', fontSize: '0.875rem' }}>
            We couldn't find your name in past orders under this email or phone number. Ask the order organiser to link your profile.
          </p>
        )}

        {error && (
          <StatusBanner urgent className="alert alert-error" style={{ marginBottom: 'var(--space-4)', textAlign: 'left' }}>
            {error}
          </StatusBanner>
        )}

        <button className="btn btn-secondary" onClick={signOut}>
          Sign out
        </button>
      </div>
    </div>
  );
}
