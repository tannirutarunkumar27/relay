export const notifPermission = (): NotificationPermission | 'unsupported' => (typeof Notification === 'undefined' ? 'unsupported' : Notification.permission);

export async function enableNotifications() {
  if (typeof Notification === 'undefined') return 'unsupported' as const;
  return Notification.requestPermission();
}

/** System notification (via the service worker where available, so it also works on phones). */
export async function notify(title: string, body: string, url: string, tag: string) {
  if (notifPermission() !== 'granted') return;
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) { await reg.showNotification(title, { body, tag, data: { url }, icon: '/icon-192.png', requireInteraction: true } as NotificationOptions); return; }
  } catch { /* fall through */ }
  try { new Notification(title, { body, tag, icon: '/icon-192.png' }); } catch { /* ignore */ }
}

let ctx: AudioContext | undefined;
/** Three short beeps, generated in the browser (no audio file). Works after the first tap/click on the page. */
export function beep(times = 3) {
  try {
    ctx ??= new AudioContext();
    if (ctx.state === 'suspended') void ctx.resume();
    for (let i = 0; i < times; i++) {
      const o = ctx.createOscillator(); const g = ctx.createGain();
      o.type = 'sine'; o.frequency.value = 880; o.connect(g); g.connect(ctx.destination);
      const t = ctx.currentTime + i * 0.32;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.25, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
      o.start(t); o.stop(t + 0.25);
    }
  } catch { /* audio not available */ }
}
