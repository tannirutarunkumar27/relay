import { useAppearance } from '../store';
import { Icon } from './index';

/** Sun/moon button for the top bar of every page, so the theme can be changed on a phone. */
export default function ThemeButton() {
  const { resolved, toggle } = useAppearance();
  return <button className="icon-btn theme-btn" onClick={toggle} aria-label={resolved === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}><Icon name={resolved === 'dark' ? 'sun' : 'moon'} /></button>;
}
