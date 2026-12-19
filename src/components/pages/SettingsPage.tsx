import { LoadingButton } from '../ui/LoadingButton';
import { StatusBanner } from '../ui/StatusBanner';
import { FormField } from '../ui/FormField';
import { useEffect, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useAppStore } from '../../store/appStore';
import type { Theme, ThemeMode, WorkspaceMember } from '../../types';
import { formatDateShort, todayISO } from '../../lib/formatters';
import { MAX_IMPORT_FILE_BYTES } from '../../lib/importValidation';
import { ConfirmModal } from '../ui/ConfirmModal';
import { PeoplePage } from './PeoplePage';
import { Icon, type IconName } from '../ui/Icon';

const THEMES: { id: Theme; name: string; description: string }[] = [
  { id: 'emerald', name: 'Emerald Ledger', description: 'Classic · Deep emerald · Editorial serif headings' },
  { id: 'yinmn', name: 'YInMn Ledger', description: 'Modern · YInMn blue · Clean grotesk type' },
];

const MODES: { id: ThemeMode; label: string; icon: IconName }[] = [
  { id: 'light', label: 'Light', icon: 'sun' },
  { id: 'dark',  label: 'Dark',  icon: 'moon' },
  { id: 'auto',  label: 'System', icon: 'monitor' },
];

type SettingsTab = 'general' | 'members' | 'backup' | 'people';

export function SettingsPage() {
  const {
    user, memberRole, accessStatus, settings, setTheme, setThemeMode, signOut,
    workspaceMembers, fetchWorkspaceMembers, addMemberByEmail, removeMember,
    loadArchives, exportJSON, importJSON, setLastExportDate,
  } = useAppStore(
    useShallow((s) => ({
      user: s.user,
      memberRole: s.memberRole,
      accessStatus: s.accessStatus,
      settings: s.settings,
      setTheme: s.setTheme,
      setThemeMode: s.setThemeMode,
      signOut: s.signOut,
      workspaceMembers: s.workspaceMembers,
      fetchWorkspaceMembers: s.fetchWorkspaceMembers,
      addMemberByEmail: s.addMemberByEmail,
      removeMember: s.removeMember,
      loadArchives: s.loadArchives, exportJSON: s.exportJSON,
      importJSON: s.importJSON,
      setLastExportDate: s.setLastExportDate,
    }))
  );

  const [activeTab, setActiveTab] = useState<SettingsTab>('general');
  const [membersLoaded, setMembersLoaded] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'admin' | 'member'>('member');
  const [inviteError, setInviteError] = useState('');
  const [inviteSuccess, setInviteSuccess] = useState('');
  const [inviting, setInviting] = useState(false);
  const [removeError, setRemoveError] = useState('');
  const [removeTarget, setRemoveTarget] = useState<WorkspaceMember | null>(null);
  const [removing, setRemoving] = useState(false);
  const [importStatus, setImportStatus] = useState<{ text: string; tone: 'success' | 'error' } | null>(null);

  const isAdmin = memberRole === 'owner' || memberRole === 'admin';
  const roleLabel = accessStatus === 'participant' ? 'participant' : memberRole ?? 'member';

  async function loadMembers() {
    await fetchWorkspaceMembers();
    setMembersLoaded(true);
  }

  useEffect(() => {
    if (activeTab === 'members' && !membersLoaded && isAdmin) {
      void loadMembers();
    }
  }, [activeTab, membersLoaded, isAdmin]);

  async function handleInvite() {
    if (!inviteEmail.trim()) return setInviteError('Email is required.');
    setInviteError('');
    setInviteSuccess('');
    setInviting(true);
    try {
      const err = await addMemberByEmail(inviteEmail.trim(), inviteRole);
      if (err) {
        setInviteError(err);
      } else {
        setInviteSuccess(`${inviteEmail} added to workspace.`);
        setInviteEmail('');
      }
    } finally {
      setInviting(false);
    }
  }

  async function confirmRemoveMember() {
    if (!removeTarget) return;
    setRemoving(true);
    setRemoveError('');
    try {
      await removeMember(removeTarget.userId);
      setRemoveTarget(null);
    } catch (e) {
      setRemoveError(String(e));
    } finally {
      setRemoving(false);
    }
  }


  async function handleExport() {
    try {
      if (loadArchives) await loadArchives();
    } catch (error) {
      setImportStatus({ text: String(error), tone: 'error' });
      return;
    }
    const json = exportJSON();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `fajr-brews-backup-${todayISO()}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
    setLastExportDate(new Date().toISOString());
  }

  async function handleImport() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.onchange = async (event) => {
      const file = (event.target as HTMLInputElement).files?.[0];
      if (!file) return;
      if (file.size > MAX_IMPORT_FILE_BYTES) {
        setImportStatus({ text: 'File is too large. Choose a backup file under 5 MB.', tone: 'error' });
        setTimeout(() => setImportStatus(null), 5000);
        return;
      }
      try {
        const text = await file.text();
        const result = await importJSON(text);
        setImportStatus({
          text: result?.summary ?? 'Import completed successfully.',
          tone: result && result.skippedCount > 0 && result.importedCount === 0 ? 'error' : 'success',
        });
        setTimeout(() => setImportStatus(null), 5000);
      } catch (err) {
        setImportStatus({
          text: err instanceof Error ? err.message : 'Failed to import — the JSON file format was invalid.',
          tone: 'error',
        });
        setTimeout(() => setImportStatus(null), 5000);
      }
    };
    input.click();
  }

  return (
    <div className="page-container">
      <div style={{ marginBottom: 'var(--space-5)' }}>
        <h1 style={{ marginBottom: 4 }}>Settings</h1>
        <p style={{ fontSize: '0.875rem', color: 'var(--color-text-muted)' }}>
          Personal preferences, people directory, and workspace management.
        </p>
      </div>

      {/* Sub-tab navigation */}
      <nav className="settings-tab-bar" aria-label="Settings navigation">
        <button
          type="button"
          className={`settings-tab-btn ${activeTab === 'general' ? 'is-active' : ''}`}
          onClick={() => setActiveTab('general')}
          aria-pressed={activeTab === 'general'}
        >
          General Preferences
        </button>
        {isAdmin && (
          <button
            type="button"
            className={`settings-tab-btn ${activeTab === 'members' ? 'is-active' : ''}`}
            onClick={() => setActiveTab('members')}
            aria-pressed={activeTab === 'members'}
          >
            Workspace Members
          </button>
        )}
        <button
          type="button"
          className={`settings-tab-btn ${activeTab === 'backup' ? 'is-active' : ''}`}
          onClick={() => setActiveTab('backup')}
          aria-pressed={activeTab === 'backup'}
        >
          Backup & Restore
        </button>
        <button
          type="button"
          className={`settings-tab-btn ${activeTab === 'people' ? 'is-active' : ''}`}
          onClick={() => setActiveTab('people')}
          aria-pressed={activeTab === 'people'}
        >
          People Directory
        </button>
      </nav>

      {activeTab === 'people' && (
        <PeoplePage embedded={true} />
      )}

      {activeTab === 'general' && (
        <>
          {/* Account */}
          <Section title="Account">
            <div className="settings-account-row">
              <div>
                <div style={{ fontWeight: 600, color: 'var(--color-text-primary)' }}>{user?.email}</div>
                <div style={{ fontSize: '0.8125rem', color: 'var(--color-text-muted)', marginTop: 2, textTransform: 'capitalize' }}>
                  Workspace role: {roleLabel}
                </div>
              </div>
              <button className="btn btn-secondary btn-sm" onClick={signOut}>Sign out</button>
            </div>
          </Section>

          {/* Theme */}
          <Section title="Theme">
            <div className="settings-theme-group">
              {THEMES.map((theme) => (
                <label
                  key={theme.id}
                  className={`settings-theme-option ${settings.theme === theme.id ? 'is-selected' : ''}`}
                >
                  <input
                    type="radio"
                    name="theme"
                    value={theme.id}
                    checked={settings.theme === theme.id}
                    onChange={() => setTheme(theme.id)}
                    className="sr-only"
                  />
                  <ThemeSwatch themeId={theme.id} />
                  <div style={{ flex: 1 }}>
                    <div style={{ fontWeight: 600, color: 'var(--color-text-primary)' }}>{theme.name}</div>
                    <div style={{ fontSize: '0.8125rem', color: 'var(--color-text-muted)' }}>{theme.description}</div>
                  </div>
                  {settings.theme === theme.id && (
                    <Icon name="check" size={16} style={{ color: 'var(--color-accent)' }} />
                  )}
                </label>
              ))}
            </div>

            {/* Mode */}
            <div className="settings-mode-group">
              {MODES.map((mode) => (
                <button
                  key={mode.id}
                  aria-pressed={settings.themeMode === mode.id}
                  className={`btn btn-sm ${settings.themeMode === mode.id ? 'btn-primary' : 'btn-secondary'}`}
                  style={{ flex: 1, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 'var(--space-2)' }}
                  onClick={() => setThemeMode(mode.id)}
                >
                  <Icon name={mode.icon} size={14} /> {mode.label} {settings.themeMode === mode.id && <Icon name="check" />}
                </button>
              ))}
            </div>
          </Section>

          {/* Sync Status */}
          <Section title="Sync Status">
            <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)' }}>
              <div className="realtime-dot" />
              <span style={{ fontSize: '0.875rem', color: 'var(--color-text-secondary)' }}>
                Realtime sync active — changes appear instantly for all workspace members.
              </span>
            </div>
          </Section>
        </>
      )}

      {activeTab === 'members' && isAdmin && (
        <Section title="Workspace Members">
          {!membersLoaded ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', padding: 'var(--space-4) 0' }}>
              <StatusBanner><span className="spinner" aria-hidden="true" /> Loading members…</StatusBanner>
              <span style={{ fontSize: '0.875rem', color: 'var(--color-text-muted)' }}>Loading members…</span>
            </div>
          ) : (
            <>
              {/* Invite */}
              <div className="settings-invite-form">
                <FormField hiddenLabel label="Invite by email" errorId={inviteError ? 'SettingsPage-error' : undefined}>
                  <input
                    className="input"
                    type="email"
                    placeholder="Invite by email…"
                    value={inviteEmail}
                    onChange={(e) => setInviteEmail(e.target.value)}
                    style={{ flex: 1, minWidth: 200 }}
                  />
                </FormField>
                <FormField hiddenLabel label="Workspace role"><select
                  className="input"
                  value={inviteRole}
                  onChange={(e) => setInviteRole(e.target.value as 'admin' | 'member')}
                  style={{ width: 'auto' }}
                >
                  <option value="member">Member</option>
                  <option value="admin">Admin</option>
                </select></FormField>
                <LoadingButton loading={inviting} className="btn btn-primary" onClick={handleInvite} disabled={inviting}>
                  {'Invite'}
                </LoadingButton>
              </div>

              {inviteError && <StatusBanner urgent className="alert alert-error" style={{ marginBottom: 'var(--space-3)' }} id="SettingsPage-error">{inviteError}</StatusBanner>}
              {inviteSuccess && <StatusBanner className="alert alert-success" style={{ marginBottom: 'var(--space-3)' }}>{inviteSuccess}</StatusBanner>}
              {removeError && <StatusBanner urgent className="alert alert-error" style={{ marginBottom: 'var(--space-3)' }}>{removeError}</StatusBanner>}

              {/* Members list */}
              {workspaceMembers.length === 0 ? (
                <p style={{ fontSize: '0.875rem', color: 'var(--color-text-muted)' }}>No members found.</p>
              ) : (
                <div className="data-table-container">
                  <table className="data-table">
                    <caption className="sr-only">Workspace members and permissions</caption>
                    <thead>
                      <tr>
                        <th scope="col">Member</th>
                        <th scope="col">Role</th>
                        <th scope="col">Joined</th>
                        <th scope="col" style={{ textAlign: 'right' }}>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {workspaceMembers.map((member) => (
                        <tr key={member.id}>
                          <th scope="row">
                            <div style={{ fontWeight: 600 }}>{member.fullName || member.email || member.userId}</div>
                            {member.fullName && member.email && (
                              <div style={{ fontSize: '0.75rem', color: 'var(--color-text-muted)' }}>{member.email}</div>
                            )}
                          </th>
                          <td>
                            <span className={`wizard-badge ${member.role === 'owner' ? 'wizard-badge-accent' : member.role === 'admin' ? 'wizard-badge-info' : 'wizard-badge-muted'}`} style={{ textTransform: 'capitalize' }}>
                              {member.role}
                            </span>
                          </td>
                          <td style={{ color: 'var(--color-text-secondary)', whiteSpace: 'nowrap' }}>
                            {formatDateShort(member.createdAt.split('T')[0])}
                          </td>
                          <td style={{ textAlign: 'right' }}>
                            {member.userId !== user?.id && (
                              <button
                                className="btn btn-ghost btn-sm"
                                style={{ color: 'var(--color-unpaid)' }}
                                onClick={() => setRemoveTarget(member)}
                              >
                                Remove
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </Section>
      )}

      {activeTab === 'backup' && (
        <Section title="Data Backup & Restore">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
            <p style={{ fontSize: '0.875rem', color: 'var(--color-text-secondary)', margin: 0 }}>
              Export a complete copy of your workspace (orders, coffees, who gets what, participants, roasters) as JSON, or restore from a previously exported backup file.
            </p>

            {settings.lastExportDate && (
              <StatusBanner className="alert alert-info" style={{ fontSize: '0.8125rem' }}>
                Last backup exported: {formatDateShort(settings.lastExportDate.split('T')[0])}
              </StatusBanner>
            )}

            {importStatus && (
              <StatusBanner urgent={importStatus.tone === 'error'} className={`alert ${importStatus.tone === 'success' ? 'alert-success' : 'alert-error'}`}>
                {importStatus.text}
              </StatusBanner>
            )}

            <div style={{ display: 'flex', gap: 'var(--space-3)', flexWrap: 'wrap' }}>
              <button className="btn btn-primary" onClick={handleExport}>
                <Icon name="download" size={16} />
                Export JSON Backup
              </button>

              <button className="btn btn-secondary" onClick={() => void handleImport()}>
                <Icon name="upload" size={16} />
                Import JSON File
              </button>
            </div>
          </div>
        </Section>
      )}

      {/* Remove Member Confirm Modal */}
      {removeTarget && (
        <ConfirmModal
          isOpen={true}
          title={`Remove "${removeTarget.email || removeTarget.fullName || 'Member'}"?`}
          description="Are you sure you want to remove this member from the workspace? They will lose access to all orders and data."
          confirmText="Remove Member"
          cancelText="Cancel"
          variant="danger"
          isLoading={removing}
          onConfirm={confirmRemoveMember}
          onCancel={() => setRemoveTarget(null)}
        />
      )}
    </div>
  );
}

// ─── Section wrapper ──────────────────────────────────────────

function Section({ title, children, action }: { title: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="card card-padded" style={{ marginBottom: 'var(--space-4)' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 'var(--space-4)' }}>
        <h2 className="section-label" style={{ marginBottom: 0 }}>{title}</h2>
        {action}
      </div>
      {children}
    </div>
  );
}

// ─── Theme swatch ─────────────────────────────────────────────

function ThemeSwatch({ themeId }: { themeId: Theme }) {
  const palettes: Record<Theme, { bg: string; accent: string }> = {
    emerald: { bg: '#F4F7F2', accent: '#1B5E40' },
    yinmn:   { bg: '#EEF0F7', accent: '#2E4DAA' },
  };
  const p = palettes[themeId];
  return (
    <div style={{
      width: 36, height: 24, borderRadius: 5, overflow: 'hidden',
      border: '1px solid var(--color-border)', flexShrink: 0,
      background: p.bg, position: 'relative',
    }}>
      <div style={{
        position: 'absolute', right: 0, top: 0, bottom: 0,
        width: '35%', background: p.accent,
      }} />
    </div>
  );
}
