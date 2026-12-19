import { Suspense, lazy, useLayoutEffect, useEffect, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useAppStore } from './store/appStore';
import type { ThemeMode } from './types';
import { Header } from './components/layout/Header';
import { SplitsLockup } from './components/brand/SplitsLockup';
import type { AppTab } from './types';
import { HOME_PATH, RESET_PASSWORD_PATH } from './lib/appConfig';
import { supabase } from './lib/supabase';

import './styles/globals.css';
import { StatusBanner } from './components/ui/StatusBanner';
import { LiveAnnouncer, announce } from './components/ui/LiveAnnouncer';

const AuthPage = lazy(() => import('./components/auth/AuthPage').then(m => ({ default: m.AuthPage })));
const PendingAccess = lazy(() => import('./components/auth/PendingAccess').then(m => ({ default: m.PendingAccess })));
const OrderPage = lazy(() => import('./components/pages/OrderPage').then(m => ({ default: m.OrderPage })));
const PeoplePage = lazy(() => import('./components/pages/PeoplePage').then(m => ({ default: m.PeoplePage })));
const MyStatsPage = lazy(() => import('./components/pages/MyStatsPage').then(m => ({ default: m.MyStatsPage })));
const HistoryPage = lazy(() => import('./components/pages/HistoryPage').then(m => ({ default: m.HistoryPage })));
const ResetPasswordPage = lazy(() => import('./components/auth/ResetPasswordPage').then(m => ({ default: m.ResetPasswordPage })));
const SettingsPage = lazy(() => import('./components/pages/SettingsPage').then(m => ({ default: m.SettingsPage })));

function isRecoveryHash(hash: string): boolean {
  return hash.includes('type=recovery');
}

export function parseAuthHashError(hash: string): string | null {
  if (!hash || !hash.includes('error=')) {
    return null;
  }
  const cleanHash = hash.startsWith('#') ? hash.slice(1) : hash;
  const params = new URLSearchParams(cleanHash);
  const errorCode = params.get('error_code');
  const errorDescription = params.get('error_description');

  if (errorCode === 'otp_expired') {
    return 'This password reset link has expired. Please request a new reset link.';
  }
  if (errorDescription) {
    return errorDescription.replace(/\+/g, ' ');
  }
  if (params.get('error')) {
    return 'Authentication error from link. Please try signing in again.';
  }
  return null;
}

function getCurrentPath(): string {
  if (typeof window === 'undefined') {
    return HOME_PATH;
  }

  return window.location.pathname || HOME_PATH;
}

export function updatePath(
  path: string,
  options: { replace?: boolean; preserveSearch?: boolean; preserveHash?: boolean } = {},
): void {
  if (typeof window === 'undefined') {
    return;
  }

  const { replace = false, preserveSearch = false, preserveHash = false } = options;
  const nextUrl = `${path}${preserveSearch ? window.location.search : ''}${preserveHash ? window.location.hash : ''}`;

  if (replace) {
    window.history.replaceState({}, document.title, nextUrl);
  } else {
    window.history.pushState({}, document.title, nextUrl);
  }

  window.dispatchEvent(new PopStateEvent('popstate'));
}

export function getAuthReinitializeOptions(isInitialized: boolean): { silent?: boolean } {
  return isInitialized ? { silent: true } : {};
}

export function formatSnapshotSavedAt(isoString: string): string {
  try {
    const date = new Date(isoString);
    if (Number.isNaN(date.getTime())) return isoString;
    const diffMs = Date.now() - date.getTime();
    const diffMins = Math.floor(diffMs / (60 * 1000));
    const diffHours = Math.floor(diffMins / 60);
    const diffDays = Math.floor(diffHours / 24);

    if (diffMins < 1) return 'just now';
    if (diffMins < 60) return `${diffMins}m ago`;
    if (diffHours < 24) return `${diffHours}h ago`;
    if (diffDays === 1) return 'yesterday';
    if (diffDays < 30) return `${diffDays}d ago`;

    return date.toLocaleDateString();
  } catch {
    return isoString;
  }
}

export default function App() {
  useEffect(() => { void import('./styles/print.css'); }, []);
  return <>
    <a href="#main" className="skip-link">Skip to main content</a>
    <LiveAnnouncer />
    <Suspense fallback={<main id="main" tabIndex={-1} role="main"><p role="status">Loading…</p></main>}>
      <AppView />
    </Suspense>
  </>;
}

function AppView() {
  const {
    initialize,
    isInitialized,
    isSyncing,
    error,
    snapshotSavedAt,
    user,
    accessStatus,
    loadArchives, archivesLoaded, linkedPersonId, memberRole, refreshParticipantPlans,
    hasSharedPlan,
    linkResolution,
    dismissLinkResolution,
    confirmPersonLink,
  } = useAppStore(
    useShallow((s) => ({
      initialize: s.initialize,
      isInitialized: s.isInitialized,
      isSyncing: s.isSyncing,
      error: s.error,
      snapshotSavedAt: s.snapshotSavedAt,
      user: s.user,
      accessStatus: s.accessStatus,
      loadArchives: s.loadArchives, archivesLoaded: s.archivesLoaded,
      linkedPersonId: s.linkedPersonId, memberRole: s.memberRole, refreshParticipantPlans: s.refreshParticipantPlans,
      hasSharedPlan: s.orders.some(order => order.sharedPlan && order.status === 'planning' && !order.isArchived),
      linkResolution: s.linkResolution,
      dismissLinkResolution: s.dismissLinkResolution,
      confirmPersonLink: s.confirmPersonLink,
    }))
  );
  const [listRequest, setListRequest] = useState(() => new URLSearchParams(window.location.search).has('joinOrder') ? 0 : 1);
  const [currentTab, setCurrentTab] = useState<AppTab>('order');
  const [authTitle, setAuthTitle] = useState('Sign in');
  const [authMode, setAuthMode] = useState<'default' | 'recovery'>(() => (
    typeof window !== 'undefined' && isRecoveryHash(window.location.hash) ? 'recovery' : 'default'
  ));
  const [authError, setAuthError] = useState<string | null>(() => (
    typeof window !== 'undefined' ? parseAuthHashError(window.location.hash) : null
  ));
  const [currentPath, setCurrentPath] = useState(getCurrentPath);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [archiveError, setArchiveError] = useState(false);
  const tabScrollPositionsRef = useRef<Record<AppTab, number>>({
    order: 0,
    people: 0,
    'my-stats': 0,
    history: 0,
    settings: 0,
  });

  useEffect(() => {
    const handlePopState = () => {
      setCurrentPath(getCurrentPath());
    };

    window.addEventListener('popstate', handlePopState);
    handlePopState();

    const handleVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        useAppStore.getState().saveSnapshot();
      }
    };
    const handlePageHide = () => {
      useAppStore.getState().saveSnapshot();
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('pagehide', handlePageHide);
    }

    const hashError = parseAuthHashError(window.location.hash);
    if (hashError) {
      setAuthError(hashError);
      if (typeof window !== 'undefined') {
        window.history.replaceState({}, document.title, window.location.pathname + window.location.search);
      }
    } else if (isRecoveryHash(window.location.hash) && window.location.pathname !== RESET_PASSWORD_PATH) {
      updatePath(RESET_PASSWORD_PATH, {
        replace: true,
        preserveSearch: true,
        preserveHash: true,
      });
    }

    void initialize();

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      // Token refresh doesn't change user identity or data — skip re-init
      if (event === 'TOKEN_REFRESHED' || event === 'INITIAL_SESSION') return;

      const currentUser = useAppStore.getState().user;
      if (event === 'SIGNED_IN') {
        setAuthError(null);
        if (currentUser && currentUser.id === session?.user?.id) {
          return;
        }
        if (getCurrentPath() === RESET_PASSWORD_PATH && authMode !== 'recovery') {
          updatePath(HOME_PATH, { replace: true });
        }
      }

      if (event === 'PASSWORD_RECOVERY') {
        setAuthMode('recovery');
        updatePath(RESET_PASSWORD_PATH, {
          replace: true,
          preserveSearch: true,
          preserveHash: true,
        });
      } else if (event === 'SIGNED_OUT') {
        setAuthMode('default');
        if (getCurrentPath() === RESET_PASSWORD_PATH) {
          updatePath(HOME_PATH, { replace: true });
        }
      }

      void initialize(getAuthReinitializeOptions(useAppStore.getState().isInitialized));
    });

    return () => {
      window.removeEventListener('popstate', handlePopState);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('pagehide', handlePageHide);
      }
      subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!user || !isInitialized || authMode === 'recovery' || typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const joinOrderId = params.get('joinOrder');
    if (joinOrderId) {
      setJoinError(null);
      void useAppStore.getState().joinOrder(joinOrderId, params.get('invite') || undefined).then(() => {
        const nextParams = new URLSearchParams(window.location.search);
        nextParams.delete('joinOrder');
        nextParams.delete('invite');
        const search = nextParams.toString() ? `?${nextParams.toString()}` : '';
        window.history.replaceState({}, document.title, `${window.location.pathname}${search}${window.location.hash}`);
        setCurrentTab('order');
      }).catch(() => {
        setJoinError('Could not join this order. Ask your friend for a fresh link to an open order.');
      });
    }
  }, [user?.id, isInitialized, authMode]);

  useEffect(() => {
    if (accessStatus === 'participant' && ((!hasSharedPlan && currentTab === 'order') || currentTab === 'people')) {
      setCurrentTab('my-stats');
    }
  }, [accessStatus, currentTab, hasSharedPlan]);

  useLayoutEffect(() => {
    const positions = tabScrollPositionsRef.current;
    const frame = window.requestAnimationFrame(() => window.scrollTo({ top: positions[currentTab], behavior: 'auto' }));
    return () => {
      window.cancelAnimationFrame(frame);
      positions[currentTab] = window.scrollY;
    };
  }, [currentTab]);

  useEffect(() => {
    if (!linkedPersonId || !user || memberRole === 'owner' || memberRole === 'admin') return;
    let stopped = false;
    let busy = false;
    let delay = 4000;
    let timer: number | undefined;
    function schedule() {
      if (!stopped && !document.hidden && hasSharedPlan && currentTab === 'order') {
        timer = window.setTimeout(refresh, delay);
      }
    }
    async function refresh() {
      if (busy || stopped || document.hidden) return;
      busy = true;
      let changed = false;
      try {
        changed = await refreshParticipantPlans();
        if (!stopped) setRefreshFailed(false);
      } catch {
        if (!stopped) setRefreshFailed(true);
      }
      busy = false;
      delay = changed ? 4000 : Math.min(30000, delay * 2);
      schedule();
    }
    function catchUp() {
      window.clearTimeout(timer);
      if (!document.hidden) void refresh();
    }
    schedule();
    document.addEventListener('visibilitychange', catchUp);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', catchUp);
    };
  }, [user, linkedPersonId, memberRole, currentTab, hasSharedPlan, refreshParticipantPlans]);

  const needsHistory = currentTab === 'history' || currentTab === 'my-stats';
  useEffect(() => {
    setArchiveError(false);
    if (!needsHistory || !user || isSyncing || archivesLoaded || !loadArchives) return;
    let active = true;
    void loadArchives().catch(() => { if (active) setArchiveError(true); });
    return () => { active = false; };
  }, [needsHistory, currentTab, user, isSyncing, archivesLoaded, loadArchives]);

  useEffect(() => {
    const titles = { order: 'Order', people: 'People', history: 'Past orders', 'my-stats': 'My Stats', settings: 'Settings' };
    const title = !isInitialized || accessStatus === 'checking' ? 'Loading'
      : authMode === 'recovery' || currentPath === RESET_PASSWORD_PATH ? 'Reset password'
      : !user ? authTitle : accessStatus === 'none' ? 'Pending access' : titles[currentTab];
    announce(title);
    document.title = title + ' · Fajr Brews Splits';
  }, [currentTab, user, authMode, authTitle, accessStatus, currentPath, isInitialized]);

  useEffect(() => {
    if (user && authMode !== 'recovery' && currentPath === RESET_PASSWORD_PATH) {
      updatePath(HOME_PATH, { replace: true });
    }
  }, [user, authMode, currentPath]);

  // Apply saved theme + mode on mount (also done in initialize, but ensures fast flash-of-wrong-theme prevention)
  useEffect(() => {
    try {
      const savedTheme = localStorage.getItem('fb_theme');
      if (savedTheme && ['emerald', 'yinmn'].includes(savedTheme)) {
        document.documentElement.setAttribute('data-theme', savedTheme);
      }

      const savedMode = (localStorage.getItem('fb_theme_mode') ?? 'light') as ThemeMode;
      const validMode = (['light', 'dark', 'auto'] as ThemeMode[]).includes(savedMode) ? savedMode : 'light';
      document.documentElement.setAttribute('data-mode', validMode);
    } catch {
      // Private browsing — ignore
    }
  }, []);

  const [initTimeout, setInitTimeout] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => {
      if (!isInitialized || accessStatus === 'checking') setInitTimeout(true);
    }, 8000);
    return () => clearTimeout(timer);
  }, [isInitialized, accessStatus]);

  // Loading splash: keep visible while initializing store or resolving auth session
  if (!isInitialized || accessStatus === 'checking') {
    return (
      <main id="main" tabIndex={-1} aria-label="Loading" style={{
        minHeight: '100vh',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'var(--color-bg)',
        gap: 'var(--space-4)',
        padding: 'var(--space-4)',
        textAlign: 'center',
      }}>
        <div style={{ display: 'flex', justifyContent: 'center' }}>
          <SplitsLockup size="large" />
        </div>
        <h1 className="sr-only">Loading workspace</h1>
        <div className="spinner" />
        {initTimeout && (
          <div style={{ marginTop: 'var(--space-3)', maxWidth: 320 }}>
            <p style={{ fontSize: '0.875rem', color: 'var(--color-text-muted)', marginBottom: 'var(--space-3)' }}>
              Connecting to workspace is taking longer than expected.
            </p>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                setInitTimeout(false);
                void initialize();
              }}
            >
              Retry Connection
            </button>
          </div>
        )}
      </main>
    );
  }

  if (authMode === 'recovery' || (!user && currentPath === RESET_PASSWORD_PATH)) {
    return (
      <main id="main" tabIndex={-1}><ResetPasswordPage
        onComplete={() => {
          setAuthMode('default');
          updatePath(HOME_PATH, { replace: true });
        }}
        onNavigateToSignIn={() => {
          setAuthMode('default');
          updatePath(HOME_PATH, { replace: true });
        }}
      /></main>
    );
  }

  // Not logged in
  if (!user) {
    return <main id="main" tabIndex={-1}><AuthPage onTitleChange={setAuthTitle} initialError={authError || undefined} /></main>;
  }

  // Logged in but not linked to any accessible records yet
  if (accessStatus === 'none') {
    return <main id="main" tabIndex={-1}>{joinError && <StatusBanner urgent className="alert alert-error">{joinError}</StatusBanner>}<PendingAccess /></main>;
  }

  const participantOnly = accessStatus === 'participant';

  // Main app
  return (
    <div className="app-shell">
      <Header
        currentTab={currentTab}
        onTabChange={tab => {
          if (tab === 'order') setListRequest(value => value + 1);
          setCurrentTab(tab);
        }}
        participantOnly={participantOnly}
        hasSharedPlan={hasSharedPlan}
      />
      {isSyncing && (
        <div
          aria-live="polite"
          style={{
            position: 'fixed',
            top: 72,
            right: 16,
            zIndex: 20,
            padding: '6px 10px',
            borderRadius: 'var(--radius-sm)',
            background: 'var(--color-surface-raised)',
            border: '1px solid var(--color-border)',
            color: 'var(--color-text-muted)',
            fontSize: '0.75rem',
            boxShadow: 'var(--shadow-sm)',
          }}
        >
          Syncing...
        </div>
      )}

      {!isSyncing && error && snapshotSavedAt && (
        <aside
          role="status"
          aria-live="polite"
          className="alert alert-warning"
          style={{
            position: 'fixed',
            top: 72,
            right: 16,
            zIndex: 20,
            padding: '6px 12px',
            borderRadius: 'var(--radius-sm)',
            fontSize: '0.75rem',
            display: 'flex',
            alignItems: 'center',
            gap: 'var(--space-2)',
            boxShadow: 'var(--shadow-sm)',
          }}
        >
          <span>Couldn't refresh. Showing data saved {formatSnapshotSavedAt(snapshotSavedAt)}.</span>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => {
              void initialize({ silent: true });
            }}
            style={{ padding: '2px 6px', fontSize: '0.75rem' }}
          >
            Retry
          </button>
        </aside>
      )}

      <main className="app-main" id="main" tabIndex={-1}>
        {joinError && <StatusBanner urgent className="alert alert-error">{joinError}</StatusBanner>}
        {hasSharedPlan && refreshFailed && <StatusBanner urgent className="alert alert-warning">Reconnecting. The coffee list may be out of date.</StatusBanner>}
        {hasSharedPlan && error && !snapshotSavedAt && <StatusBanner urgent className="alert alert-error">{error}</StatusBanner>}
        {linkResolution.status === 'auto-linked' && linkResolution.person && (
          <div className="page-container" style={{ paddingBottom: 0 }}>
            <div className="alert alert-success" role="status" style={{ marginBottom: 'var(--space-4)' }}>
              Your account is now linked to {linkResolution.person.name}. Orders you were already part of are now available.
              <button
                className="btn btn-ghost btn-sm"
                type="button"
                onClick={dismissLinkResolution}
                style={{ marginLeft: 'var(--space-3)', padding: 0 }}
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {(linkResolution.status === 'needs-confirmation' || linkResolution.status === 'ambiguous') && (
          <div className="page-container" style={{ paddingBottom: 0 }}>
            <div className="card card-padded alert-info" style={{ marginBottom: 'var(--space-4)' }}>
              <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 'var(--space-3)', flexWrap: 'wrap' }}>
                <div>
                  <h2 style={{ margin: 0, marginBottom: 'var(--space-1)', fontWeight: 700, color: 'var(--color-text-primary)' }}>
                    Confirm your participant profile
                  </h2>
                  <p style={{ margin: 0, fontSize: '0.875rem', color: 'var(--color-text-muted)' }}>
                    {linkResolution.status === 'needs-confirmation'
                      ? 'We found a possible match for your account in the workspace directory. Confirm to link your past orders and personal stats.'
                      : 'We found multiple possible matching directory profiles for your account. Please select which person profile belongs to you.'}
                  </p>
                </div>
                <button
                  className="btn btn-ghost btn-sm"
                  type="button"
                  onClick={() => {
                    setLinkError(null);
                    dismissLinkResolution();
                  }}
                >
                  Dismiss
                </button>
              </div>

              {linkError && (
                <div className="alert alert-error" role="alert" style={{ marginTop: 'var(--space-3)', marginBottom: 'var(--space-3)' }}>
                  {linkError}
                </div>
              )}

              <div style={{ display: 'flex', gap: 'var(--space-2)', flexWrap: 'wrap', marginTop: 'var(--space-3)' }}>
                {(linkResolution.candidates?.length > 0 ? linkResolution.candidates : (linkResolution.person ? [linkResolution.person] : [])).map((candidate) => (
                  <button
                    key={candidate.personId}
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={async () => {
                      setLinkError(null);
                      const err = await confirmPersonLink(candidate.personId);
                      if (err) {
                        setLinkError(err);
                      }
                    }}
                  >
                    Link as {candidate.name}
                    {candidate.email ? ` (${candidate.email})` : ''}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        <section className="app-page">
          {needsHistory && archivesLoaded === false && accessStatus === 'member' ? (
            archiveError ? <p role="alert">Could not load past orders. <button onClick={() => {
              setArchiveError(false);
              void loadArchives().catch(() => setArchiveError(true));
            }}>Retry</button></p> : <p role="status">Loading past orders…</p>
          ) : <>
            {currentTab === 'order' && (!participantOnly || hasSharedPlan) && <OrderPage listRequest={listRequest} onNavigateToHistory={() => setCurrentTab('history')} />}
            {currentTab === 'people' && !participantOnly && <PeoplePage />}
            {currentTab === 'my-stats' && <MyStatsPage />}
            {currentTab === 'history' && <HistoryPage participantOnly={participantOnly} />}
            {currentTab === 'settings' && <SettingsPage />}
          </>}
        </section>
      </main>
    </div>
  );
}
