import { ACCENTS, DARK_BGS, LIGHT_BGS, type Mode, type Palette } from '../lib/themes';
import { useAppearance } from '../store';
import { Icon } from '../ui';

function Swatch({ id, p, on, onPick }: { id: string; p: Palette; on: boolean; onPick: () => void }) {
  return (
    <button className={`swatch ${on ? 'on' : ''}`} role="radio" aria-checked={on} aria-label={`${p.name} background`} onClick={onPick} data-id={id}>
      <span className="swatch-prev" style={{ background: p.bg, borderColor: p.line }}>
        <span style={{ background: p.surface, borderColor: p.line }}><i style={{ background: p.ink }} /><i style={{ background: p.ink3, width: '60%' }} /></span>
      </span>
      <span className="swatch-name">{p.name}{on && <Icon name="check" style={{ width: 14, height: 14 }} />}</span>
    </button>
  );
}

export default function Appearance() {
  const { a, set } = useAppearance();
  const modes: [Mode, string, string][] = [['light', 'Light', 'sun'], ['dark', 'Dark', 'moon'], ['system', 'Match phone', 'palette']];
  return (
    <section className="panel" aria-labelledby="look-h">
      <h2 id="look-h">Appearance</h2>
      <div className="field"><span className="label">Mode</span>
        <div className="seg" role="radiogroup" aria-label="Mode">
          {modes.map(([m, label, icon]) => <button key={m} role="radio" aria-checked={a.mode === m} className={`seg-opt ${a.mode === m ? 'on' : ''}`} onClick={() => set({ mode: m })}><Icon name={icon} />{label}</button>)}
        </div>
      </div>
      <div className="field"><span className="label">Light backgrounds</span>
        <div className="swatches" role="radiogroup" aria-label="Light background">
          {Object.entries(LIGHT_BGS).map(([id, p]) => <Swatch key={id} id={id} p={p} on={a.lightBg === id} onPick={() => set({ lightBg: id, mode: a.mode === 'dark' ? 'light' : a.mode })} />)}
        </div></div>
      <div className="field"><span className="label">Dark backgrounds</span>
        <div className="swatches" role="radiogroup" aria-label="Dark background">
          {Object.entries(DARK_BGS).map(([id, p]) => <Swatch key={id} id={id} p={p} on={a.darkBg === id} onPick={() => set({ darkBg: id, mode: a.mode === 'light' ? 'dark' : a.mode })} />)}
        </div>
        <span className="subtle" style={{ fontSize: 13 }}>Black is pure black, which looks best on OLED screens.</span></div>
      <div className="field"><span className="label">Accent colour</span>
        <div className="accents" role="radiogroup" aria-label="Accent colour">
          {Object.entries(ACCENTS).map(([id, ac]) => (
            <button key={id} className={`accent ${a.accent === id ? 'on' : ''}`} role="radio" aria-checked={a.accent === id} aria-label={ac.name} onClick={() => set({ accent: id })} style={{ background: ac.light.brand, color: ac.light.onBrand }}>
              {a.accent === id && <Icon name="check" />}
            </button>
          ))}
        </div></div>
      <label className="switch"><input type="checkbox" checked={a.highContrast} onChange={(e) => set({ highContrast: e.target.checked })} /><span className="track" aria-hidden /><span><b>High contrast</b><span className="muted" style={{ display: 'block', fontSize: 14 }}>Stronger text and borders for easier reading.</span></span></label>
    </section>
  );
}
