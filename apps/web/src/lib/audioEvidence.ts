import { useEffect, useState } from "react";

/**
 * Sound recording during an alert (she turns it on in Settings). The phone records clips of
 * about 30 seconds and uploads each one as soon as it ends, so a lost or broken phone loses at
 * most the last 30 seconds. Uploads that fail (no internet) are retried after the next clip.
 */
// The browser test sets a shorter clip so it doesn't wait 30 s.
const clipMs = () => (globalThis as { __safemateClipMs?: number }).__safemateClipMs ?? 30_000;
const MAX_CLIPS = 60; // 30 minutes, the server's limit too

export type AudioState = "off" | "starting" | "recording" | "denied" | "unsupported" | "done";

export function recordingMime(): string | null {
  if (typeof MediaRecorder === "undefined") return null;
  for (const m of ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/mp4"]) {
    if (MediaRecorder.isTypeSupported?.(m)) return m;
  }
  return null;
}

/** Ask for the microphone once, ahead of an emergency (from Settings). */
export async function askForMicrophone(): Promise<boolean> {
  try {
    const s = await navigator.mediaDevices.getUserMedia({ audio: true });
    s.getTracks().forEach((t) => t.stop());
    return true;
  } catch {
    return false;
  }
}

export function useAudioEvidence(alertId: string | null, enabled: boolean): { state: AudioState; sent: number } {
  const [state, setState] = useState<AudioState>("off");
  const [sent, setSent] = useState(0);

  useEffect(() => {
    if (!alertId || !enabled) {
      setState("off");
      return;
    }
    const mime = recordingMime();
    if (!mime || !navigator.mediaDevices?.getUserMedia) {
      setState("unsupported");
      return;
    }
    const type = mime.split(";")[0]!;
    let stopped = false;
    let stream: MediaStream | null = null;
    let rec: MediaRecorder | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let seq = 0;
    let sending = false;
    const queue: { seq: number; ms: number; blob: Blob }[] = [];

    const stop = () => {
      stopped = true;
      clearTimeout(timer);
      if (rec?.state === "recording") rec.stop();
      stream?.getTracks().forEach((t) => t.stop());
    };

    const send = async () => {
      if (sending) return;
      sending = true;
      try {
        while (queue.length) {
          const c = queue[0]!;
          const res = await fetch(`/api/alerts/${alertId}/audio?seq=${c.seq}&ms=${c.ms}`, {
            method: "POST",
            credentials: "same-origin",
            headers: { "X-SafeMate": "1", "Content-Type": type },
            body: c.blob,
          }).catch(() => null);
          if (!res) return; // no internet: try again after the next clip
          if (res.ok) {
            queue.shift();
            setSent((n) => n + 1);
          } else if (res.status === 403 || res.status === 404 || res.status === 409) {
            queue.length = 0; // turned off, alert ended, or the limit is reached
            stop();
            setState("done");
            return;
          } else return; // server trouble: keep the clip and try later
        }
      } finally {
        sending = false;
      }
    };

    const recordOne = () => {
      if (stopped || !stream) return;
      if (seq >= MAX_CLIPS) {
        stop();
        setState("done");
        return;
      }
      const chunks: Blob[] = [];
      const started = Date.now();
      const mySeq = seq++;
      rec = new MediaRecorder(stream, { mimeType: mime, audioBitsPerSecond: 24_000 });
      rec.ondataavailable = (e) => {
        if (e.data.size) chunks.push(e.data);
      };
      rec.onstop = () => {
        const blob = new Blob(chunks, { type });
        if (blob.size) {
          queue.push({ seq: mySeq, ms: Math.min(65_000, Math.max(200, Date.now() - started)), blob });
          void send();
        }
        recordOne();
      };
      rec.start();
      timer = setTimeout(() => {
        if (rec?.state === "recording") rec.stop();
      }, clipMs());
    };

    setState("starting");
    navigator.mediaDevices
      .getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: true } })
      .then((s) => {
        if (stopped) {
          s.getTracks().forEach((t) => t.stop());
          return;
        }
        stream = s;
        setState("recording");
        recordOne();
      })
      .catch(() => setState("denied"));

    return stop;
  }, [alertId, enabled]);

  return { state, sent };
}
