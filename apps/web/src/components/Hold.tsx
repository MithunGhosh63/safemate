import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

/**
 * Press-and-hold logic shared by the SOS ring and the "I'm safe" bar.
 * Works with touch, mouse and keyboard (hold Space or Enter).
 */
export function useHold(durationMs: number, onComplete: () => void, disabled = false) {
  const [progress, setProgress] = useState(0);
  const frame = useRef<number | null>(null);
  const start = useRef(0);
  const done = useRef(false);
  const cb = useRef(onComplete);
  cb.current = onComplete;

  const stop = useCallback(() => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
    if (!done.current) setProgress(0);
  }, []);

  const begin = useCallback(() => {
    if (disabled || frame.current !== null) return;
    done.current = false;
    start.current = performance.now();
    let lastTick = -1;
    const step = (now: number) => {
      const p = Math.min(1, (now - start.current) / durationMs);
      setProgress(p);
      // A short buzz each second so it can be felt without looking.
      const tick = Math.floor(p * (durationMs / 1000));
      if (tick !== lastTick) {
        lastTick = tick;
        navigator.vibrate?.(30);
      }
      if (p >= 1) {
        frame.current = null;
        done.current = true;
        navigator.vibrate?.([80, 60, 160]);
        cb.current();
        return;
      }
      frame.current = requestAnimationFrame(step);
    };
    frame.current = requestAnimationFrame(step);
  }, [disabled, durationMs]);

  const reset = useCallback(() => {
    done.current = false;
    setProgress(0);
  }, []);

  useEffect(() => () => stop(), [stop]);

  const handlers = {
    onPointerDown: (e: React.PointerEvent) => {
      (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
      begin();
    },
    onPointerUp: stop,
    onPointerCancel: stop,
    onPointerLeave: stop,
    onKeyDown: (e: React.KeyboardEvent) => {
      if ((e.key === " " || e.key === "Enter") && !e.repeat) {
        e.preventDefault();
        begin();
      }
    },
    onKeyUp: (e: React.KeyboardEvent) => {
      if (e.key === " " || e.key === "Enter") stop();
    },
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
  };

  return { progress, handlers, reset, holding: progress > 0 && progress < 1 };
}

/** Horizontal hold-to-confirm bar: the fill shows how long is left. */
export function HoldBar({
  label,
  onComplete,
  tone = "leaf",
  durationMs = 1500,
  disabled,
}: {
  label: string;
  onComplete: () => void;
  tone?: "leaf" | "quiet";
  durationMs?: number;
  disabled?: boolean;
}) {
  const { progress, handlers } = useHold(durationMs, onComplete, disabled);
  const base = tone === "leaf" ? "bg-leaf text-white" : "bg-card text-ink border border-line";
  const fill = tone === "leaf" ? "bg-white/25" : "bg-ink/10";
  return (
    <button
      type="button"
      disabled={disabled}
      {...handlers}
      className={`relative h-14 w-full touch-none select-none overflow-hidden rounded-[var(--radius-soft)] text-lg font-semibold ${base} disabled:opacity-50`}
    >
      <span aria-hidden="true" className={`absolute inset-y-0 left-0 ${fill}`} style={{ width: `${progress * 100}%` }} />
      <span className="relative">{label}</span>
    </button>
  );
}

export function HoldHint({ children }: { children: ReactNode }) {
  return <p className="text-center text-[15px] text-muted">{children}</p>;
}
