import { useState } from 'react';
import { ApiError } from '../api';
import { useCategories } from '../store';
import { CatChip, Icon, useToast } from './index';

/** Pick a category, or type a new name and create it on the spot. Value is a category id ('' = none yet). */
export default function CategoryPicker({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const { categories, create } = useCategories();
  const toast = useToast();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  const make = async () => {
    const n = name.trim();
    if (!n || busy) return;
    const existing = categories.find((c) => c.name.toLowerCase() === n.toLowerCase());
    if (existing) { onChange(existing.id); setAdding(false); setName(''); return; }
    setBusy(true);
    try { const c = await create(n); onChange(c.id); setAdding(false); setName(''); }
    catch (e) { toast((e as ApiError).message, 'error'); }
    finally { setBusy(false); }
  };

  return (
    <div className="catpick" role="radiogroup" aria-label="Category">
      {categories.map((c) => (
        <button type="button" key={c.id} role="radio" aria-checked={value === c.id} className={`catpick-opt ${value === c.id ? 'on' : ''}`} onClick={() => onChange(c.id)}>
          <CatChip name={c.name} color={c.color} emoji={c.emoji} />{value === c.id && <Icon name="check" style={{ width: 16, height: 16 }} />}
        </button>
      ))}
      {adding ? (
        <div className="catpick-new">
          <input className="input" autoFocus maxLength={30} value={name} placeholder="New category name" aria-label="New category name"
            onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void make(); } if (e.key === 'Escape') { e.stopPropagation(); setAdding(false); } }} />
          <button type="button" className="btn btn-primary" disabled={!name.trim() || busy} onClick={() => void make()}>Add</button>
        </div>
      ) : (
        <button type="button" className="chip dashed" onClick={() => setAdding(true)}><Icon name="plus" style={{ width: 14, height: 14 }} />New category</button>
      )}
    </div>
  );
}
