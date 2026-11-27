// Utilidades compartidas de alertas en vivo (Sonido + Vibración + Notificaciones)
// para Meseros (/pedidos) y Cocina (/cocina).

export type AlertVariant = "kitchen" | "waiter" | "warning";
export type NotificationPermState = NotificationPermission | "unsupported";

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new AudioCtx();
  }
  return sharedAudioCtx;
}

// Desbloquea Web Audio en navegadores móviles tras el primer toque del usuario.
export async function unlockAudio(): Promise<void> {
  const ctx = getAudioContext();
  if (!ctx) return;
  if (ctx.state === "suspended") {
    try {
      await ctx.resume();
    } catch {
      /* noop */
    }
  }
}

export function registerAudioUnlockListener(): () => void {
  if (typeof window === "undefined") return () => {};
  const handler = () => {
    void unlockAudio();
  };
  window.addEventListener("pointerdown", handler, { passive: true });
  window.addEventListener("touchstart", handler, { passive: true });
  window.addEventListener("keydown", handler, { passive: true });
  return () => {
    window.removeEventListener("pointerdown", handler);
    window.removeEventListener("touchstart", handler);
    window.removeEventListener("keydown", handler);
  };
}

function playTone(
  ctx: AudioContext,
  freqStart: number,
  freqEnd: number,
  delaySec: number,
  durationSec: number,
  type: OscillatorType,
  peakGain: number
) {
  const start = ctx.currentTime + delaySec;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freqStart, start);
  if (freqEnd !== freqStart) {
    osc.frequency.exponentialRampToValueAtTime(freqEnd, start + durationSec * 0.7);
  }
  gain.gain.setValueAtTime(0.001, start);
  gain.gain.linearRampToValueAtTime(peakGain, start + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.001, start + durationSec);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(start);
  osc.stop(start + durationSec + 0.02);
}

export async function playAlertSound(variant: AlertVariant = "kitchen"): Promise<void> {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    if (ctx.state === "suspended") {
      await ctx.resume().catch(() => {});
    }
    if (variant === "kitchen") {
      // Campana doble brillante de cocina
      playTone(ctx, 987.77, 987.77, 0, 0.75, "sine", 0.45);
      playTone(ctx, 1318.51, 1318.51, 0.14, 1.0, "triangle", 0.38);
    } else if (variant === "waiter") {
      // Campanita ascendente alegre para mesero (plato listo)
      playTone(ctx, 880, 660, 0, 0.45, "sine", 0.55);
      playTone(ctx, 1108.73, 1108.73, 0.16, 0.55, "sine", 0.45);
      playTone(ctx, 1318.51, 1318.51, 0.32, 0.75, "triangle", 0.38);
    } else {
      // Tono breve de aviso (plato/entrada agotado)
      playTone(ctx, 659.25, 523.25, 0, 0.25, "triangle", 0.32);
      playTone(ctx, 523.25, 440, 0.22, 0.32, "triangle", 0.28);
    }
  } catch {
    /* noop */
  }
}

export function vibrateDevice(pattern: number | number[] = [250, 100, 250]): void {
  if (typeof navigator === "undefined" || typeof navigator.vibrate !== "function") return;
  try {
    navigator.vibrate(pattern);
  } catch {
    /* noop */
  }
}

export function getNotificationPermission(): NotificationPermState {
  if (typeof window === "undefined" || !("Notification" in window)) return "unsupported";
  return Notification.permission;
}

export async function requestNotificationPermission(): Promise<NotificationPermState> {
  if (typeof window === "undefined" || !("Notification" in window)) return "unsupported";
  try {
    const res = await Notification.requestPermission();
    return res;
  } catch {
    return Notification.permission;
  }
}

export async function sendAppNotification(options: {
  title: string;
  body: string;
  tag?: string;
  url?: string;
  vibrate?: number[];
}): Promise<void> {
  if (typeof window === "undefined" || !("Notification" in window)) return;
  if (Notification.permission !== "granted") return;

  const { title, body, tag, url = "/", vibrate } = options;

  try {
    if ("serviceWorker" in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && typeof reg.showNotification === "function") {
        await reg.showNotification(title, {
          body,
          icon: "/images/icon-192.png",
          badge: "/images/icon-192.png",
          tag,
          data: { url },
          ...(vibrate ? { vibrate } : {}),
        } as NotificationOptions);
        return;
      }
    }
    new Notification(title, {
      body,
      icon: "/images/icon-192.png",
      tag,
    });
  } catch {
    /* noop */
  }
}

export async function triggerStaffAlert(params: {
  soundEnabled: boolean;
  variant: AlertVariant;
  vibrationPattern: number[];
  title: string;
  body: string;
  tag?: string;
  url?: string;
}): Promise<void> {
  const { soundEnabled, variant, vibrationPattern, title, body, tag, url } = params;
  if (soundEnabled) {
    void playAlertSound(variant);
    vibrateDevice(vibrationPattern);
  }
  await sendAppNotification({
    title,
    body,
    tag,
    url,
    vibrate: soundEnabled ? vibrationPattern : undefined,
  });
}
