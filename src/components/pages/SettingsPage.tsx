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

import '../../styles/preferences.css';

const THEMES: { id: Theme; name: string }[] = [
  { id: 'emerald', name: 'Emerald Ledger' },
  { id: 'yinmn', name: 'YInMn Ledger' },
];

const MODES: { id: ThemeMode; label: string; icon: IconName }[] = [
  { id: 'light', label: 'Light', icon: 'sun' },
  { id: 'dark',  label: 'Dark',  icon: 'moon' },
  { id: 'auto',  label: 'System', icon: 'monitor' },
];

type SettingsTab = 'general' | 'members' | 'backup' | 'people';

export function SettingsPage() {
  const {
    user, memberRole, accessStatus, isSyncing, snapshotSavedAt, settings, setTheme, setThemeMode, signOut,
    workspaceMembers, fetchWorkspaceMembers, addMemberByEmail, removeMember,
    loadArchives, exportJSON, importJSON, setLastExportDate,
  } = useAppStore(
    useShallow((s) => ({
      user: s.user,
      memberRole: s.memberRole,
      accessStatus: s.accessStatus,
      settings: s.settings,
      isSyncing: s.isSyncing,
      snapshotSavedAt: s.snapshotSavedAt,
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
  const [memberLoadFailed, setMemberLoadFailed] = useState(false);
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
    setMemberLoadFailed(false);
    try {
      await fetchWorkspaceMembers();
      setMembersLoaded(true);
    } catch {
      setMemberLoadFailed(true);
    }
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
    <div className="page-container preferences">
      <h1>Settings</h1>
      <nav className="settings-tab-bar" aria-label="Settings navigation">
        <button className="settings-tab-btn" aria-pressed={activeTab === 'general'} onClick={() => setActiveTab('general')}>
          General<span> Preferences</span>
        </button>
        <button className="settings-tab-btn" aria-pressed={activeTab === 'people'} onClick={() => setActiveTab('people')}>
          People<span> Directory</span>
        </button>
        {isAdmin && (
          <button className="settings-tab-btn" aria-pressed={activeTab === 'members'} onClick={() => setActiveTab('members')}>
            <span>Workspace </span>Members
          </button>
        )}
        <button className="settings-tab-btn" aria-pressed={activeTab === 'backup'} onClick={() => setActiveTab('backup')}>
          Backup<span> & Restore</span>
        </button>
      </nav>

      <div className="preference-content">
        {activeTab === 'people' && <PeoplePage embedded />}

        {activeTab === 'general' && (
          <>
            <section className="preference-row">
              <h2>Account</h2>
              <div className="settings-account-row">
                <div>
                  <strong>{user?.email}</strong>
                  <p className="preference-role">{roleLabel}</p>
                </div>
                <button className="btn btn-secondary btn-sm" onClick={signOut}>Sign out</button>
              </div>
            </section>
            <section className="preference-row">
              <h2 id="theme-setting">Theme</h2>
              <div className="preference-themes" role="radiogroup" aria-labelledby="theme-setting">
                {THEMES.map(theme => (
                  <label key={theme.id}>
                    <input type="radio" name="theme" value={theme.id} checked={settings.theme === theme.id}
                      onChange={() => setTheme(theme.id)} />
                    <span data-theme={theme.id}>{theme.name}</span>
                  </label>
                ))}
              </div>
            </section>
            <section className="preference-row">
              <h2 id="mode-setting">Appearance</h2>
              <div className="preference-modes" role="group" aria-labelledby="mode-setting">
                {MODES.map(mode => (
                  <button key={mode.id} aria-pressed={settings.themeMode === mode.id} onClick={() => setThemeMode(mode.id)}>
                    <Icon name={mode.icon} size={17} /> {mode.label}
                  </button>
                ))}
              </div>
            </section>
            <section className="preference-row">
              <h2>Sync</h2>
              <p role="status">{isSyncing ? 'Refreshing orders…' : snapshotSavedAt
                ? 'Showing a saved copy. Refresh to get the latest orders.' : 'Order changes sync automatically.'}</p>
            </section>
          </>
        )}

        {activeTab === 'members' && isAdmin && (
          <section className="preference-members">
            {memberLoadFailed ? (
              <StatusBanner urgent>Could not load members. <button className="btn btn-ghost" onClick={loadMembers}>Retry</button></StatusBanner>
            ) : !membersLoaded ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', padding: 'var(--space-4) 0' }}>
                <StatusBanner><span className="spinner" aria-hidden="true" /> Loading members…</StatusBanner>
              </div>
            ) : (
              <>
                {/* Invite */}
                <form className="settings-invite-form" onSubmit={e => { e.preventDefault(); void handleInvite(); }}>
                  <FormField hiddenLabel label="Invite by email" errorId={inviteError ? 'SettingsPage-error' : undefined}>
                    <input
                      className="input"
                      type="email"
                      placeholder="Invite by email…"
                      value={inviteEmail}
                      onChange={(e) => setInviteEmail(e.target.value)}
                    />
                  </FormField>
                  <FormField hiddenLabel label="Workspace role"><select
                    className="input"
                    value={inviteRole}
                    onChange={(e) => setInviteRole(e.target.value as 'admin' | 'member')}
                  >
                    <option value="member">Member</option>
                    <option value="admin">Admin</option>
                  </select></FormField>
                  <LoadingButton loading={inviting} className="btn btn-primary" type="submit" disabled={inviting}>
                    {'Invite'}
                  </LoadingButton>
                </form>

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
                                <p>{member.email}</p>
                              )}
                            </th>
                            <td>
                              <span className="preference-role">{member.role}</span>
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
          </section>
        )}

        {activeTab === 'backup' && (
          <section className="preference-backup">
            <h2>Data Backup & Restore</h2>
            {importStatus && (
              <StatusBanner urgent={importStatus.tone === 'error'} className={`alert ${importStatus.tone === 'success' ? 'alert-success' : 'alert-error'}`}>
                {importStatus.text}
              </StatusBanner>
            )}
            <div className="preference-row">
              <div>
                <h3>Save a copy</h3>
                <p>Includes orders, people, roasters and settings. Keep the file private.</p>
                {settings.lastExportDate && <p>Last export · {formatDateShort(settings.lastExportDate.split('T')[0])}</p>}
              </div>
              <button className="btn btn-primary" onClick={handleExport}>
                <Icon name="download" size={16} /> Export JSON Backup
              </button>
            </div>
            <div className="preference-row">
              <div><h3>Restore from a file</h3><p>Choose a Splits backup up to 5 MB.</p></div>
              <button className="btn btn-secondary" onClick={() => void handleImport()}>
                <Icon name="upload" size={16} /> Import JSON File
              </button>
            </div>
          </section>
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
    </div>
  );
}
