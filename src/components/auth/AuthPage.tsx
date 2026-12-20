import { LoadingButton } from '../ui/LoadingButton';
import { StatusBanner } from '../ui/StatusBanner';
import { FormField } from '../ui/FormField';
import { useEffect, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useAppStore } from '../../store/appStore';
import { HOME_PATH } from '../../lib/appConfig';
import { SplitsLockup } from '../brand/SplitsLockup';

type Mode = 'login' | 'signup' | 'success' | 'forgot' | 'recovery';

function updatePath(path: string, options: { replace?: boolean } = {}): void {
  if (typeof window === 'undefined') return;
  if (options.replace) {
    window.history.replaceState({}, document.title, path);
  } else {
    window.history.pushState({}, document.title, path);
  }
  window.dispatchEvent(new PopStateEvent('popstate'));
}

interface AuthPageProps {
  initialMode?: Extract<Mode, 'login' | 'recovery'>;
  onRecoveryComplete?: () => void;
  onNavigateToSignIn?: () => void;
  initialError?: string;
  initialNotice?: string;
  onTitleChange?: (title: string) => void;
}

export function AuthPage({
  initialMode = 'login',
  onRecoveryComplete,
  onNavigateToSignIn,
  initialError = '',
  initialNotice = '',
  onTitleChange,
}: AuthPageProps) {
  const { signIn, signUp, requestPasswordReset, updatePassword } = useAppStore(
    useShallow((s) => ({
      signIn: s.signIn,
      signUp: s.signUp,
      requestPasswordReset: s.requestPasswordReset,
      updatePassword: s.updatePassword,
    }))
  );
  const [mode, setMode] = useState<Mode>(initialMode);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [error, setError] = useState(initialError);
  const [notice, setNotice] = useState(initialNotice);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setMode(initialMode);
    setError(initialError);
    setNotice(initialNotice);
    setPassword('');
    setConfirmPassword('');
  }, [initialMode, initialError, initialNotice]);

  useEffect(() => {
    const titles = {
      login: 'Sign in', signup: 'Create account', success: 'Account created',
      forgot: 'Request password reset', recovery: 'Reset password',
    };
    onTitleChange?.(titles[mode]);
  }, [mode, onTitleChange]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setNotice('');
    setLoading(true);

    try {
      if (mode === 'login') {
        const err = await signIn(email, password);
        if (err) setError(err);
      } else if (mode === 'signup') {
        const result = await signUp(email, password, fullName, phone);
        if (result.error) {
          setError(result.error);
        } else if (!result.signedIn) {
          setMode('success');
        }
      } else if (mode === 'forgot') {
        const err = await requestPasswordReset(email);
        if (err) {
          setError(err);
        } else {
          setNotice('Reset link sent. Check your email, then open the link to choose a new password.');
        }
      } else if (mode === 'recovery') {
        if (password.length < 6) {
          setError('Your new password must be at least 6 characters.');
          return;
        }

        if (password !== confirmPassword) {
          setError('The new passwords do not match.');
          return;
        }

        const err = await updatePassword(password);
        if (err) {
          setError(err);
        } else {
          if (typeof window !== 'undefined') {
            window.history.replaceState({}, document.title, `${window.location.pathname}${window.location.search}`);
          }
          onRecoveryComplete?.();
          setMode('login');
          setPassword('');
          setConfirmPassword('');
          setNotice('Password updated. Sign in with your new password.');
        }
      }
    } finally {
      setLoading(false);
    }
  }

  if (mode === 'success') {
    return (
      <div className="auth-shell">
        <div className="auth-card">
          <div className="auth-brand">
            <SplitsLockup size="large" />
          </div>
          <StatusBanner className="alert alert-success" style={{ marginBottom: 0 }}>
            <h1>Account created.</h1>
            <br />
            Check your email to confirm your address. After you sign in, Fajr Brews will try to match
            you to any orders you were already part of.
          </StatusBanner>
          <button
            className="btn btn-secondary w-full mt-4"
            onClick={() => setMode('login')}
          >
            Back to sign in
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="auth-shell">
      <div className="auth-card">
        <div className="auth-brand">
          <SplitsLockup size="large" />
        </div>

        <h1 className="auth-tagline">
          {mode === 'forgot'
            ? 'Send yourself a password reset email'
            : mode === 'recovery'
              ? 'Choose a new password for your account'
              : 'Split coffee orders with friends'}
        </h1>

        {(mode === 'login' || mode === 'signup') ? (
          <div className="auth-tabs">
            <button
              className={`auth-tab ${mode === 'login' ? 'active' : ''}`}
              aria-pressed={mode === 'login'}
              onClick={() => { setMode('login'); setError(''); setNotice(''); }}
              type="button"
            >
              Sign in
            </button>
            <button
              className={`auth-tab ${mode === 'signup' ? 'active' : ''}`}
              aria-pressed={mode === 'signup'}
              onClick={() => { setMode('signup'); setError(''); setNotice(''); }}
              type="button"
            >
              Create account
            </button>
          </div>
        ) : (
          <div className="auth-mode-banner">
            {mode === 'forgot' ? 'Reset password' : 'Set new password'}
          </div>
        )}

        <form onSubmit={handleSubmit} className="auth-form">
          {mode === 'signup' && (
            <>
              <div className="field">
                <FormField label="Full name" errorId={error ? 'AuthPage-error' : undefined}>
                  <input
                    id="fullName"
                    className="input"
                    type="text"
                    placeholder="Your name"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    required
                    autoComplete="name"
                  />
                </FormField>
              </div>

              <div className="field">
                <FormField label="Phone number" errorId={error ? 'AuthPage-error' : undefined}>
                  <input
                    id="phone"
                    className="input"
                    type="tel"
                    placeholder="Optional, but helps match older orders"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    autoComplete="tel"
                  />
                </FormField>
              </div>
            </>
          )}

          {mode !== 'recovery' && (
            <div className="field">
              <FormField label="Email address" errorId={error ? 'AuthPage-error' : undefined}>
                <input
                  id="email"
                  className="input"
                  type="email"
                  placeholder="you@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  autoComplete="email"
                  autoFocus={mode !== 'signup' && !window.matchMedia?.('(pointer: coarse)').matches}
                />
              </FormField>
            </div>
          )}

          {mode !== 'forgot' && (
            <div className="field">
              <FormField label={mode === 'recovery' ? 'New password' : 'Password'} errorId={error ? 'AuthPage-error' : undefined} hint={mode !== 'login' ? 'At least 6 characters' : undefined}>
                <input
                  id="password"
                  className="input"
                  type="password"
                  placeholder={mode === 'login' ? '••••••••' : 'Min 6 characters'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  minLength={mode === 'login' ? undefined : 6}
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  autoFocus={mode === 'recovery' && !window.matchMedia?.('(pointer: coarse)').matches}
                />
              </FormField>
            </div>
          )}

          {mode === 'recovery' && (
            <div className="field">
              <FormField label="Confirm new password" errorId={error ? 'AuthPage-error' : undefined}>
                <input
                  id="confirmPassword"
                  className="input"
                  type="password"
                  placeholder="Repeat new password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  required
                  minLength={6}
                  autoComplete="new-password"
                />
              </FormField>
            </div>
          )}

          {notice && (
            <StatusBanner className="alert alert-info">{notice}</StatusBanner>
          )}

          {error && (
            <StatusBanner urgent className="alert alert-error" id="AuthPage-error">{error}</StatusBanner>
          )}

          <LoadingButton loading={loading}
            type="submit"
            className="btn btn-primary btn-lg w-full"
            disabled={loading}
          >
            {mode === 'login' ? 'Sign in'
              : mode === 'signup' ? 'Create account'
                : mode === 'forgot' ? 'Send reset link'
                  : 'Update password'}
          </LoadingButton>
        </form>

        {mode === 'login' && (
          <div className="auth-aux">
            <button
              className="auth-link"
              type="button"
              onClick={() => {
                setMode('forgot');
                setError('');
                setNotice('');
              }}
            >
              Forgot password?
            </button>
          </div>
        )}

        <p className="auth-footer">
          {mode === 'login' ? (
            <>No account? <button className="auth-link" type="button" onClick={() => { setMode('signup'); setError(''); setNotice(''); }}>Create one</button></>
          ) : mode === 'signup' ? (
            <>Already have an account? <button className="auth-link" type="button" onClick={() => { setMode('login'); setError(''); setNotice(''); }}>Sign in</button></>
          ) : mode === 'forgot' ? (
            <>Remembered it? <button className="auth-link" type="button" onClick={() => { setMode('login'); setError(''); setNotice(''); updatePath(HOME_PATH); onNavigateToSignIn?.(); }}>Back to sign in</button></>
          ) : (
            <>Need the sign-in form? <button className="auth-link" type="button" onClick={() => { setMode('login'); setError(''); setNotice(''); updatePath(HOME_PATH); onNavigateToSignIn?.(); }}>Back to sign in</button></>
          )}
        </p>
      </div>

      <style>{`
        .auth-shell {
          min-height: 100vh;
          display: flex;
          align-items: center;
          justify-content: center;
          background: var(--color-bg);
          padding: var(--space-4);
        }

        .auth-card {
          width: 100%;
          max-width: 420px;
          margin: 40px auto;
          background: var(--color-surface);
          border: 1px solid var(--color-border);
          border-radius: var(--radius-lg);
          box-shadow: none;
          padding: var(--space-8);
        }

        @media (max-width: 600px) {
          .auth-shell {
            min-height: 100svh;
            align-items: flex-start;
            padding: max(28px, env(safe-area-inset-top)) 22px max(16px, env(safe-area-inset-bottom));
          }
          .auth-shell .auth-card {
            margin: clamp(0px, 10svh - 42px, 56px) auto 0;
            background: none;
            border: 0;
            padding: 0;
          }
          .auth-shell .auth-tab, .auth-shell .auth-link { min-height: 44px; }
          .auth-shell .auth-form .input { background: var(--color-surface); min-height: 48px; }
          .auth-shell .auth-aux { margin-top: 6px; }
          .auth-shell .auth-footer { margin-top: 8px; }
          .auth-card:has(.auth-tabs) .auth-footer { display: none; }
        }

        .auth-brand {
          display: flex;
          justify-content: center;
          margin-bottom: var(--space-4);
        }

        .auth-tagline {
          text-align: center;
          font-size: 0.875rem;
          color: var(--color-text-muted);
          margin-bottom: var(--space-6);
        }

        .auth-tabs {
          display: grid;
          grid-template-columns: 1fr 1fr;
          border: 1.5px solid var(--color-border);
          border-radius: var(--radius-sm);
          overflow: hidden;
          margin-bottom: var(--space-6);
        }

        .auth-tab {
          padding: var(--space-3);
          border: none;
          background: transparent;
          cursor: pointer;
          font-size: 0.875rem;
          font-weight: 600;
          color: var(--color-text-muted);
          transition: background-color var(--transition-fast), color var(--transition-fast);
        }

        .auth-tab + .auth-tab {
          border-left: 1.5px solid var(--color-border);
        }

        .auth-tab:hover {
          background: var(--color-surface-raised);
          color: var(--color-text-primary);
        }

        .auth-tab.active {
          background: var(--color-accent);
          color: var(--color-text-inverse);
        }

        .auth-form {
          display: flex;
          flex-direction: column;
          gap: var(--space-4);
        }

        .auth-mode-banner {
          border: 1px solid var(--color-border);
          border-radius: var(--radius-sm);
          padding: var(--space-3);
          margin-bottom: var(--space-6);
          text-align: center;
          font-size: 0.875rem;
          font-weight: 700;
          color: var(--color-text-primary);
          background: var(--color-surface-raised);
        }

        .auth-aux {
          display: flex;
          justify-content: flex-end;
          margin-top: var(--space-4);
        }

        .auth-footer {
          text-align: center;
          font-size: 0.8125rem;
          color: var(--color-text-muted);
          margin-top: var(--space-5);
        }

        .auth-link {
          background: none;
          border: none;
          cursor: pointer;
          color: var(--color-accent);
          font-size: inherit;
          font-weight: 600;
          text-decoration: underline;
        }

        .auth-link:hover {
          opacity: 0.8;
        }
      `}</style>
    </div>
  );
}
