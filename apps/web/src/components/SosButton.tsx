import { useHold } from "./Hold";

const STITCHES = 30;
const SIZE = 260;
const R = 112;

/**
 * The SOS control. Holding it for 3 seconds sews a kantha-style running stitch around the button,
 * one stitch at a time; the alert is sent when the circle closes.
 */
export function SosButton({
  onTrigger,
  busy,
  label,
  sublabel,
  ariaLabel,
  onDark = false,
}: {
  onDark?: boolean;
  onTrigger: () => void;
  busy?: boolean;
  label: string;
  sublabel: string;
  ariaLabel: string;
}) {
  const { progress, handlers, holding } = useHold(3000, onTrigger, busy);
  const filled = Math.floor(progress * STITCHES + 0.0001);
  const c = SIZE / 2;

  return (
    <button
      type="button"
      aria-label={ariaLabel}
      disabled={busy}
      {...handlers}
      className="relative grid touch-none select-none place-items-center rounded-full outline-offset-4"
      style={{ width: SIZE, height: SIZE, WebkitUserSelect: "none" }}
    >
      {/* The stitch ring shows only while she holds: it is the countdown, not decoration. */}
      <svg
        width={SIZE}
        height={SIZE}
        viewBox={`0 0 ${SIZE} ${SIZE}`}
        className={`absolute inset-0 transition-opacity duration-150 ${holding || progress > 0 ? "opacity-100" : "opacity-0"}`}
        aria-hidden="true"
      >
        {Array.from({ length: STITCHES }, (_, i) => {
          // each stitch is a short arc; gaps between stitches like a running stitch
          const a0 = (i / STITCHES) * Math.PI * 2 - Math.PI / 2;
          const a1 = a0 + ((Math.PI * 2) / STITCHES) * 0.58;
          const x0 = c + R * Math.cos(a0);
          const y0 = c + R * Math.sin(a0);
          const x1 = c + R * Math.cos(a1);
          const y1 = c + R * Math.sin(a1);
          const on = i < filled;
          return (
            <path
              key={i}
              d={`M ${x0} ${y0} A ${R} ${R} 0 0 1 ${x1} ${y1}`}
              stroke={on ? (onDark ? "#ff6b74" : "var(--color-thread)") : "rgb(255 255 255 / 0.28)"}
              strokeWidth={on ? 7 : 5}
              strokeLinecap="round"
              fill="none"
            />
          );
        })}
      </svg>
      {busy ? (
        <span aria-hidden="true" className="pulse-ring absolute rounded-full bg-thread/30" style={{ width: 196, height: 196 }} />
      ) : (
        <span aria-hidden="true" className="sos-glow absolute rounded-full bg-thread blur-2xl" style={{ width: 180, height: 180 }} />
      )}
      <span
        className={`relative grid place-items-center rounded-full text-white transition-transform duration-150 ${holding ? "scale-[0.96]" : ""}`}
        style={{
          width: 188,
          height: 188,
          background: holding
            ? "radial-gradient(circle at 38% 30%, #d84452 0%, #a8202f 62%, #85161f 100%)"
            : "radial-gradient(circle at 38% 30%, #ec5866 0%, #cc2b3b 58%, #a01f2d 100%)",
          // A white rim keeps the red apart from a light or a coloured background.
          boxShadow: `${onDark ? "" : "0 0 0 6px #fff, "}inset 0 2px 1px rgb(255 255 255 / 0.28), inset 0 -10px 18px rgb(80 8 14 / 0.28), 0 22px 44px -14px rgb(176 42 55 / 0.85)`,
        }}
      >
        <span className="flex flex-col items-center leading-tight">
          <span className="text-[46px] font-bold tracking-[0.04em] [text-shadow:0_2px_8px_rgb(80_8_14/0.35)]">{label}</span>
          <span className="mt-1 max-w-[140px] text-center text-[14px] font-medium opacity-90">{sublabel}</span>
        </span>
      </span>
    </button>
  );
}
