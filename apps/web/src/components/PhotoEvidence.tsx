import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { useI18n } from "../lib/i18n";
import { shrinkPhoto, uploadPhoto } from "../lib/photo";
import { keys } from "../lib/queries";
import { CameraIcon } from "./Icons";

/**
 * Alert screen: one button opens the camera. Each photo goes to the server as soon as it is
 * taken (so a taken phone loses nothing) and her people see it on their page.
 */
export function PhotoEvidence({ alertId, count }: { alertId: string; count: number }) {
  const { s, f } = useI18n();
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [sending, setSending] = useState(0);
  const [failed, setFailed] = useState(false);

  const send = async (files: FileList | null) => {
    if (!files?.length) return;
    setFailed(false);
    for (const file of Array.from(files)) {
      setSending((n) => n + 1);
      try {
        await uploadPhoto(alertId, await shrinkPhoto(file));
      } catch {
        setFailed(true);
      } finally {
        setSending((n) => n - 1);
      }
    }
    void qc.invalidateQueries({ queryKey: keys.active });
    if (input.current) input.current.value = "";
  };

  return (
    <div className="mb-4 flex items-center gap-3">
      <button
        type="button"
        onClick={() => input.current?.click()}
        className="surface flex h-14 flex-1 items-center justify-center gap-2 text-[17px] font-semibold active:scale-[0.98]"
      >
        <CameraIcon size={20} />
        {s.photos.take}
      </button>
      <p className="w-[9.5rem] text-[14px] leading-snug text-ink-2" aria-live="polite">
        {sending
          ? s.photos.sending
          : failed
            ? s.photos.failed
            : count
              ? f(count === 1 ? s.photos.sentOne : s.photos.sent, { n: count })
              : s.photos.hint}
      </p>
      <input
        ref={input}
        type="file"
        accept="image/*"
        capture="environment"
        multiple
        hidden
        onChange={(e) => void send(e.target.files)}
        aria-label={s.photos.take}
      />
    </div>
  );
}
