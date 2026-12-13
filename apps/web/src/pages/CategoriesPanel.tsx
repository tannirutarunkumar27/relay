import { useState } from 'react';
import { api, ApiError, CATEGORY_COLORS, type Category } from '../api';
import { useCategories, useTickets } from '../store';
import { Button, CatChip, Icon, Sheet, useToast } from '../ui';

const EMOJI = ['🚆', '🏛️', '💳', '🎓', '💼', '🙂', '🏷️', '✈️', '🏠', '❤️', '📄', '🎉', '🛒', '🩺', '📱', '⭐'];

function Editor({ cat, others, onClose, onDone }: { cat: Category | null; others: Category[]; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [name, setName] = useState(cat?.name ?? '');
  const [color, setColor] = useState(cat?.color ?? 'indigo');
  const [emoji, setEmoji] = useState(cat?.emoji ?? '');
  const [moveTo, setMoveTo] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>) => { setBusy(true); try { await fn(); onDone(); onClose(); } catch (e) { toast((e as ApiError).message, 'error'); } finally { setBusy(false); } };
  const save = () => run(() => cat
    ? api(`/categories/${cat.id}`, { method: 'PATCH', body: { name: name.trim(), color, emoji: emoji || undefined } })
    : api('/categories', { method: 'POST', body: { name: name.trim(), color, ...(emoji ? { emoji } : {}) } }));
  const count = cat?.ticket_count ?? 0;
  return (
    <Sheet title={cat ? 'Edit category' : 'New category'} onClose={onClose} footer={<>
      {cat && !cat.is_protected && <Button danger onClick={() => setConfirmDelete(true)} disabled={busy}><Icon name="trash" />Delete</Button>}
      <div className="grow" /><Button variant="primary" disabled={!name.trim() || busy} onClick={save}>Save</Button></>}>
      <div className="form">
        <div className="field"><label htmlFor="cn">Name</label><input id="cn" className="input" maxLength={30} value={name} onChange={(e) => setName(e.target.value)} autoFocus /></div>
        <div className="field"><span className="label">Colour</span>
          <div className="accents" role="radiogroup" aria-label="Colour">
            {CATEGORY_COLORS.map((c) => <button key={c} role="radio" aria-checked={color === c} aria-label={c} data-cat={c} className={`accent ${color === c ? 'on' : ''}`} style={{ background: 'var(--cat)', color: '#fff' }} onClick={() => setColor(c)}>{color === c && <Icon name="check" />}</button>)}
          </div></div>
        <div className="field"><span className="label">Icon</span>
          <div className="emojis" role="radiogroup" aria-label="Icon">
            <button role="radio" aria-checked={!emoji} className={`emoji ${!emoji ? 'on' : ''}`} onClick={() => setEmoji('')}>None</button>
            {EMOJI.map((e) => <button key={e} role="radio" aria-checked={emoji === e} aria-label={e} className={`emoji ${emoji === e ? 'on' : ''}`} onClick={() => setEmoji(e)}>{e}</button>)}
          </div></div>
        <div className="field"><span className="label">Preview</span><div><CatChip name={name.trim() || 'Category'} color={color} emoji={emoji} /></div></div>
        {confirmDelete && cat && (
          <div className="conflict" role="alert" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
            {count > 0 ? <>
              <span>{count} ticket{count === 1 ? '' : 's'} use this category. Move {count === 1 ? 'it' : 'them'} to:</span>
              <select className="select" value={moveTo} onChange={(e) => setMoveTo(e.target.value)} aria-label="Move tickets to">
                <option value="">Choose a category</option>{others.filter((o) => o.id !== cat.id).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
              </select></> : <span>Delete “{cat.name}”?</span>}
            <div className="row"><Button small onClick={() => setConfirmDelete(false)}>Cancel</Button>
              <Button small variant="primary" disabled={busy || (count > 0 && !moveTo)} onClick={() => run(() => api(`/categories/${cat.id}${moveTo ? `?moveTo=${moveTo}` : ''}`, { method: 'DELETE' }))}>Delete category</Button></div>
          </div>
        )}
      </div>
    </Sheet>
  );
}

export default function CategoriesPanel() {
  const { categories, reload } = useCategories();
  const { reload: reloadTickets } = useTickets();
  const toast = useToast();
  const [editing, setEditing] = useState<Category | 'new' | null>(null);
  const move = async (c: Category, dir: -1 | 1) => {
    const i = categories.findIndex((x) => x.id === c.id);
    const other = categories[i + dir];
    if (!other) return;
    try {
      await Promise.all([api(`/categories/${c.id}`, { method: 'PATCH', body: { position: i + dir } }), api(`/categories/${other.id}`, { method: 'PATCH', body: { position: i } })]);
      await reload();
    } catch (e) { toast((e as Error).message, 'error'); }
  };
  const done = () => { void reload(); void reloadTickets(true); };
  return (
    <section className="panel" aria-labelledby="cat-h">
      <div className="row"><h2 id="cat-h" className="grow">Categories</h2><Button small onClick={() => setEditing('new')}><Icon name="plus" />Add</Button></div>
      <div className="subtle" style={{ fontSize: 14 }}>Make your own groups. “Other” is always kept as the fallback.</div>
      <div>
        {categories.map((c, i) => (
          <div className="urow" key={c.id}>
            <button className="catrow" onClick={() => setEditing(c)} aria-label={`Edit ${c.name}`}>
              <CatChip name={c.name} color={c.color} emoji={c.emoji} /><span className="subtle">{c.ticket_count ?? 0} ticket{c.ticket_count === 1 ? '' : 's'}</span>
            </button>
            <div className="row" style={{ gap: 0 }}>
              <button className="icon-btn" aria-label={`Move ${c.name} up`} disabled={i === 0} onClick={() => move(c, -1)}><Icon name="up" /></button>
              <button className="icon-btn" aria-label={`Move ${c.name} down`} disabled={i === categories.length - 1} onClick={() => move(c, 1)}><Icon name="down" /></button>
              {!c.is_protected && <button className="icon-btn" aria-label={`Archive ${c.name}`} title="Hide from pickers" onClick={async () => { try { await api(`/categories/${c.id}`, { method: 'PATCH', body: { archived: true } }); done(); toast(`${c.name} archived`); } catch (e) { toast((e as Error).message, 'error'); } }}><Icon name="x" /></button>}
            </div>
          </div>
        ))}
      </div>
      {editing && <Editor cat={editing === 'new' ? null : editing} others={categories} onClose={() => setEditing(null)} onDone={done} />}
    </section>
  );
}
