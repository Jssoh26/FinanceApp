'use client';

import { useState } from 'react';
import { useFinance } from '@/components/FinanceProvider';
import { SettingsHead } from '@/components/settings';
import { Alert, Field, Modal, Segmented, Toggle, useToast } from '@/components/ui';
import { Icon, PICKABLE_ICONS } from '@/components/Icon';
import { createCategory, deleteCategory, updateCategory } from '@/lib/data';
import type { Category, CategoryKind } from '@/lib/types';

const KINDS: { value: CategoryKind; label: string }[] = [
  { value: 'expense', label: 'Spending' },
  { value: 'income', label: 'Income' },
  { value: 'savings', label: 'Savings' },
  { value: 'debt_payment', label: 'Debt' },
];

const COLORS = ['#F4A940', '#EE8DB8', '#6FB7E9', '#9BD28A', '#B79CF2', '#F28B6B', '#5CC6B8', '#E5C84B', '#8FA3B8', '#D49A6A', '#7CC4F2', '#C7A2E8', '#A6D96A', '#F6B1A0', '#D9D9D9'];

type Editing = { mode: 'new'; parentId: string | null } | { mode: 'edit'; cat: Category };

export default function CategoriesPage() {
  const { data } = useFinance();
  const [kind, setKind] = useState<CategoryKind>('expense');
  const [showArchived, setShowArchived] = useState(false);
  const [editing, setEditing] = useState<Editing | null>(null);
  const all = data.categories.filter((c) => c.kind === kind);
  const tops = all.filter((c) => !c.parent_id && (showArchived || !c.archived)).sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name));
  const childrenOf = (id: string) => all.filter((c) => c.parent_id === id && (showArchived || !c.archived)).sort((a, b) => a.name.localeCompare(b.name));
  const archivedCount = all.filter((c) => c.archived).length;

  return (
    <div className="settings-page">
      <SettingsHead title="Categories" subtitle="Organise spending your way. Subcategories roll up into their parent in budgets and charts." />
      <div className="row between" style={{ marginBottom: 12, gap: 8 }}>
        <Segmented label="Category type" value={kind} onChange={setKind} options={KINDS} />
        <button type="button" onClick={() => setEditing({ mode: 'new', parentId: null })}>
          <Icon name="plus" size={18} /> New category
        </button>
      </div>
      {archivedCount > 0 && <Toggle checked={showArchived} onChange={setShowArchived} label={`Show archived (${archivedCount})`} />}
      {tops.length === 0 ? (
        <p className="muted">No categories of this type yet.</p>
      ) : (
        <ul className="cat-tree">
          {tops.map((c) => (
            <li key={c.id} className="card">
              <CatRow cat={c} onEdit={() => setEditing({ mode: 'edit', cat: c })} />
              <ul>
                {childrenOf(c.id).map((s) => (
                  <li key={s.id}>
                    <CatRow cat={s} sub onEdit={() => setEditing({ mode: 'edit', cat: s })} />
                  </li>
                ))}
              </ul>
              {!c.archived && (
                <button type="button" className="ghost small" onClick={() => setEditing({ mode: 'new', parentId: c.id })}>
                  <Icon name="plus" size={14} /> Add subcategory
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {editing && <CategoryEditor editing={editing} kind={kind} onClose={() => setEditing(null)} />}
    </div>
  );
}

function CatRow({ cat, sub, onEdit }: { cat: Category; sub?: boolean; onEdit: () => void }) {
  return (
    <div className={`cat-row ${sub ? 'sub' : ''}`}>
      <span className="cat-icon" style={{ background: cat.color, width: sub ? 28 : 36, height: sub ? 28 : 36 }} aria-hidden="true">
        <Icon name={cat.icon ?? 'circle-ellipsis'} size={sub ? 14 : 18} />
      </span>
      <span style={{ flex: 1, minWidth: 0 }} className="truncate">
        {cat.name} {cat.archived && <span className="badge">Archived</span>}
      </span>
      <button type="button" className="ghost small" onClick={onEdit} aria-label={`Edit ${cat.name}`}>
        <Icon name="pencil" size={16} /> <span className="hide-sm">Edit</span>
      </button>
    </div>
  );
}

function CategoryEditor({ editing, kind, onClose }: { editing: Editing; kind: CategoryKind; onClose: () => void }) {
  const { data, reload } = useFinance();
  const toast = useToast();
  const existing = editing.mode === 'edit' ? editing.cat : null;
  const parentDefault = editing.mode === 'new' ? editing.parentId : (existing?.parent_id ?? null);
  const parentCat = data.categories.find((c) => c.id === parentDefault);
  const [name, setName] = useState(existing?.name ?? '');
  const [color, setColor] = useState(existing?.color ?? parentCat?.color ?? COLORS[0]);
  const [icon, setIcon] = useState<string | null>(existing?.icon ?? parentCat?.icon ?? null);
  const [parentId, setParentId] = useState<string | null>(parentDefault);
  const [archived, setArchived] = useState(existing?.archived ?? false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const hasChildren = !!existing && data.categories.some((c) => c.parent_id === existing.id);
  const parents = data.categories.filter((c) => c.kind === (existing?.kind ?? kind) && !c.parent_id && !c.archived && c.id !== existing?.id);

  async function save() {
    setError(null);
    const n = name.trim();
    if (!n || n.length > 40) return setError('Give it a name of up to 40 characters.');
    setBusy(true);
    try {
      if (existing) await updateCategory(existing.id, { name: n, color, icon, parent_id: parentId, archived });
      else {
        const siblings = data.categories.filter((c) => c.parent_id === parentId);
        await createCategory({ name: n, color, icon, parent_id: parentId, kind, sort_order: Math.max(0, ...siblings.map((c) => c.sort_order)) + 1 });
      }
      await reload();
      toast(existing ? 'Category updated.' : 'Category added.', 'ok');
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save the category.');
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!existing) return;
    setBusy(true);
    setError(null);
    try {
      await deleteCategory(existing.id);
      await reload();
      toast('Category deleted.', 'ok');
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not delete the category.');
      setConfirmDelete(false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={existing ? `Edit ${existing.name}` : parentDefault ? `New subcategory of ${parentCat?.name ?? ''}` : 'New category'}
      footer={
        <>
          {existing && !existing.system_key && !hasChildren && (
            <button type="button" className="ghost danger" disabled={busy} onClick={() => (confirmDelete ? void remove() : setConfirmDelete(true))} style={{ marginRight: 'auto' }}>
              {confirmDelete ? 'Really delete?' : 'Delete'}
            </button>
          )}
          <button type="button" className="secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="button" disabled={busy} onClick={() => void save()}>
            {busy ? 'Saving…' : 'Save'}
          </button>
        </>
      }
    >
      <div className="stack">
        {error && <Alert kind="error">{error}</Alert>}
        <Field label="Name" htmlFor="ce-name">
          <input id="ce-name" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} autoFocus />
        </Field>
        {!hasChildren && (
          <Field label="Inside" htmlFor="ce-parent" hint="A subcategory rolls up into its parent.">
            <select id="ce-parent" value={parentId ?? ''} onChange={(e) => setParentId(e.target.value || null)}>
              <option value="">Nothing — top-level category</option>
              {parents.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </Field>
        )}
        <div className="field">
          <span className="field-label">Colour</span>
          <div className="swatch-grid" role="radiogroup" aria-label="Colour">
            {COLORS.map((c) => (
              <button key={c} type="button" role="radio" aria-checked={color.toLowerCase() === c.toLowerCase()} aria-label={c} className="swatch-btn" style={{ background: c }} onClick={() => setColor(c)} />
            ))}
          </div>
        </div>
        <div className="field">
          <span className="field-label">Icon</span>
          <div className="icon-grid" role="radiogroup" aria-label="Icon">
            {PICKABLE_ICONS.map((i) => (
              <button key={i} type="button" role="radio" aria-checked={icon === i} aria-label={i.replace(/-/g, ' ')} className="icon-choice" onClick={() => setIcon(i)}>
                <Icon name={i} size={18} />
              </button>
            ))}
          </div>
        </div>
        {existing && <Toggle checked={archived} onChange={setArchived} label="Archived" hint="Archived categories are hidden from pickers but keep their history." />}
        {existing?.system_key && <p className="xs muted">Built-in categories can be renamed and archived, but not deleted.</p>}
        {hasChildren && <p className="xs muted">This category has subcategories, so it stays top-level and can&apos;t be deleted.</p>}
      </div>
    </Modal>
  );
}
