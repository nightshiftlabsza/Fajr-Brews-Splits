import { Icon } from '../ui/Icon';
import { StatusBanner } from '../ui/StatusBanner';
import { FormField } from '../ui/FormField';
import { Modal } from '../ui/Modal';
import { useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useAppStore } from '../../store/appStore';
import type { Person } from '../../types';
import { PersonEditor, type PersonFormValues } from '../people/PersonEditor';
import { ConfirmModal } from '../ui/ConfirmModal';

const emptyForm: PersonFormValues = { name: '', phone: '', email: '', note: '' };

interface PeoplePageProps {
  embedded?: boolean;
}

function getPersonInitials(name: string): string {
  if (!name) return '?';
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }
  return name.slice(0, 1).toUpperCase();
}

export function PeoplePage({ embedded = false }: PeoplePageProps = {}) {
  const { people, addPerson, updatePerson, deletePerson, orders, linkedPersonId } = useAppStore(
    useShallow((s) => ({
      people: s.people,
      addPerson: s.addPerson,
      updatePerson: s.updatePerson,
      deletePerson: s.deletePerson,
      orders: s.orders,
      linkedPersonId: s.linkedPersonId,
    }))
  );
  const [editingId, setEditingId] = useState<string | 'new' | null>(null);
  const [form, setForm] = useState<PersonFormValues>(emptyForm);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<Person | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [search, setSearch] = useState('');

  const filtered = people.filter((p) =>
    p.name.toLowerCase().includes(search.toLowerCase()) ||
    (p.phone && p.phone.includes(search)) ||
    (p.email && p.email.toLowerCase().includes(search.toLowerCase()))
  );

  function openNew() {
    setForm({ ...emptyForm });
    setError('');
    setEditingId('new');
  }

  function openEdit(person: Person) {
    setForm({ name: person.name, phone: person.phone || '', email: person.email || '', note: person.note || '' });
    setError('');
    setEditingId(person.id);
  }

  async function handleSave(nextForm: PersonFormValues) {
    setForm(nextForm);
    if (!nextForm.name.trim()) return setError('Name is required.');
    setError('');
    setSaving(true);
    try {
      if (editingId === 'new') {
        await addPerson({
          name: nextForm.name.trim(),
          phone: nextForm.phone || undefined,
          email: nextForm.email || undefined,
          note: nextForm.note || undefined,
        });
      } else if (editingId) {
        await updatePerson(editingId, {
          name: nextForm.name.trim(),
          phone: nextForm.phone || undefined,
          email: nextForm.email || undefined,
          note: nextForm.note || undefined,
        });
      }
      setEditingId(null);
    } catch (e) {
      setError(String(e));
    } finally {
      setSaving(false);
    }
  }

  function getActiveOrderBlockReason(person: Person): string | null {
    if (!orders || orders.length === 0) return null;

    const payerOrder = orders.find(
      (o) => !o.isArchived && o.status !== 'archived' && o.payerId === person.id,
    );
    if (payerOrder) {
      return `Cannot remove "${person.name}" because they are the designated payer for active order "${payerOrder.name}". Please reassign the payer before removing this person.`;
    }

    const participantOrder = orders.find(
      (o) =>
        !o.isArchived &&
        o.status !== 'archived' &&
        ((o.lots ?? []).some((l) => (l.shares ?? []).some((s) => s.personId === person.id)) ||
          (o.lots ?? []).some((l) =>
            l.bagAllocations?.some(
              (b) =>
                b.participants?.some((p) => p.personId === person.id),
            ),
          ) ||
          (o.lots ?? []).some((l) => l.bags?.some((b) => b.buyers?.some((buyer) => buyer.personId === person.id)))),
    );
    if (participantOrder) {
      return `Cannot remove "${person.name}" because they have assigned coffee bags in active order "${participantOrder.name}". Please remove or reassign their bags before removing this person.`;
    }

    return null;
  }

  function handleDeleteClick(person: Person) {
    setDeleteError('');
    const blockReason = getActiveOrderBlockReason(person);
    if (blockReason) {
      setDeleteError(blockReason);
      return;
    }
    setDeleteTarget(person);
  }

  async function confirmDeletePerson() {
    if (!deleteTarget) return;
    const blockReason = getActiveOrderBlockReason(deleteTarget);
    if (blockReason) {
      setDeleteError(blockReason);
      setDeleteTarget(null);
      return;
    }
    setDeleting(true);
    setDeleteError('');
    try {
      await deletePerson(deleteTarget.id);
      if (editingId === deleteTarget.id) setEditingId(null);
      setDeleteTarget(null);
    } catch (e) {
      setDeleteError(String(e));
    } finally {
      setDeleting(false);
    }
  }

  const content = (
    <>
      {!embedded && (
        <div style={{ marginBottom: 'var(--space-6)' }}>
          <h1 style={{ marginBottom: 4 }}>People</h1>
          <p style={{ fontSize: '0.875rem', color: 'var(--color-text-muted)' }}>
            Shared Fajr Brews directory — visible to all workspace members.
          </p>
        </div>
      )}

      {/* Search + add */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-3)', marginBottom: 'var(--space-5)' }}>
        <FormField hiddenLabel label="Search people by name, phone, or email">
          <input
          className="input"
          type="search"
          placeholder={embedded ? "Search people" : "Search by name, phone, or email…"}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={{ flex: '1 1 12rem' }}
        />
        </FormField>
        <button className="btn btn-primary" onClick={openNew}>
          <Icon name="plus" size={16} />
          Add person
        </button>
      </div>

      {deleteError && (
        <StatusBanner urgent className="alert alert-error" style={{ marginBottom: 'var(--space-3)' }}>{deleteError}</StatusBanner>
      )}

      {/* People list */}
      {filtered.length === 0 && (
        <div className="empty-state">
          <div className="empty-state-icon" aria-hidden="true">👥</div>
          <h2>{search ? 'No results' : 'No people yet'}</h2>
          <p>{search ? `No match for "${search}"` : 'Add the Fajr Brews group members.'}</p>
        </div>
      )}

      <div className="people-list">
        {filtered.map((person) => {
          const contact = [person.phone, person.email].filter(Boolean).join(' · ') || 'No contact details';
          return (
            <div key={person.id} className="people-list-row">
              <div className="person-avatar" aria-hidden="true">
                {getPersonInitials(person.name)}
              </div>
              <div className="people-list-main">
                <div className="people-list-name">
                  <span className="people-list-name-text" title={person.name}>{person.name}</span>
                  {linkedPersonId === person.id && (
                    <span className="wizard-badge wizard-badge-info people-list-badge">You</span>
                  )}
                </div>
                <div className="people-list-meta" title={contact}>{contact}</div>
                {person.note && (
                  <div className="people-list-note" title={person.note}>{person.note}</div>
                )}
              </div>
              <div className="people-list-actions">
                <button className="btn btn-ghost btn-sm" onClick={() => openEdit(person)}>Edit</button>
                <button
                  className="btn btn-ghost btn-sm"
                  style={{ color: 'var(--color-unpaid)' }}
                  onClick={() => handleDeleteClick(person)}
                >
                  Remove
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Modal Editor */}
      {editingId !== null && (
        <Modal labelledBy="person-editor-modal-title" onClose={() => { if (!saving) setEditingId(null); }}>
            <div id="person-editor-modal-title" className="section-label" style={{ marginBottom: 'var(--space-4)' }}>
              {editingId === 'new' ? 'New person' : `Edit — ${form.name || 'Person'}`}
            </div>
            <PersonEditor autoFocus={false}
              initialValues={form}
              error={error}
              saving={saving}
              submitLabel="Save"
              onSave={handleSave}
              onCancel={() => setEditingId(null)}
            />
        </Modal>
      )}

      {deleteTarget && (
        <ConfirmModal
          isOpen={true}
          title={`Remove "${deleteTarget.name}"?`}
          description="Are you sure you want to remove this person from the directory?"
          confirmText="Remove Person"
          cancelText="Cancel"
          variant="danger"
          isLoading={deleting}
          onConfirm={confirmDeletePerson}
          onCancel={() => setDeleteTarget(null)}
        />
      )}
    </>
  );

  if (embedded) {
    return <div>{content}</div>;
  }

  return (
    <div className="page-container">
      {content}
    </div>
  );
}
