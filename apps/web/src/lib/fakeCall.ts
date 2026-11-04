import { useSyncExternalStore } from "react";

/**
 * Fake call: a ringing "incoming call" after a short delay, so she has a reason to walk away
 * from someone. Everything happens on the phone; nothing is sent anywhere.
 */
export type FakeCallPhase = "idle" | "waiting" | "ringing" | "talking";
interface State {
  phase: FakeCallPhase;
  name: string;
  /** when the call was answered (for the call timer) */
  answeredAt: number;
  /** what the caller "says" when she answers, if the phone has a voice for the language */
  line: { text: string; lang: string } | null;
}

let state: State = { phase: "idle", name: "", answeredAt: 0, line: null };
const listeners = new Set<() => void>();
const set = (s: Partial<State>) => {
  state = { ...state, ...s };
  listeners.forEach((l) => l());
};

let timer: ReturnType<typeof setTimeout> | null = null;
let ringTimer: ReturnType<typeof setInterval> | null = null;
let audio: AudioContext | null = null;
let wakeLock: { release: () => Promise<void> } | null = null;

const NAME_KEY = "sm_fake_caller";
export function savedCallerName(): string | null {
  try {
    return localStorage.getItem(NAME_KEY);
  } catch {
    return null;
  }
}

/** One ring: a short rising three-note phrase, twice. */
function ringOnce() {
  if (!audio) return;
  const t0 = audio.currentTime + 0.02;
  const notes: [number, number, number][] = [
    [659.25, 0, 0.14],
    [783.99, 0.17, 0.14],
    [987.77, 0.34, 0.24],
    [659.25, 0.8, 0.14],
    [783.99, 0.97, 0.14],
    [987.77, 1.14, 0.24],
  ];
  for (const [freq, at, len] of notes) {
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.type = "sine";
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0, t0 + at);
    gain.gain.linearRampToValueAtTime(0.35, t0 + at + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, t0 + at + len);
    osc.connect(gain).connect(audio.destination);
    osc.start(t0 + at);
    osc.stop(t0 + at + len + 0.05);
  }
  navigator.vibrate?.([700, 300, 700]);
}

function stopRinging() {
  if (ringTimer) clearInterval(ringTimer);
  ringTimer = null;
  navigator.vibrate?.(0);
}

async function keepScreenOn(on: boolean) {
  if (!on) {
    void wakeLock?.release().catch(() => {});
    wakeLock = null;
    return;
  }
  const nav = navigator as Navigator & { wakeLock?: { request: (t: "screen") => Promise<{ release: () => Promise<void> }> } };
  try {
    wakeLock = (await nav.wakeLock?.request("screen")) ?? null;
  } catch {
    /* not supported: the call may not show if the screen turns off */
  }
}

/** Must be called from a tap: browsers only allow sound that a tap started. */
export function startFakeCall(name: string, delaySec: number, line: State["line"]) {
  endFakeCall();
  try {
    localStorage.setItem(NAME_KEY, name);
  } catch {
    /* fine */
  }
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    audio ??= Ctx ? new Ctx() : null;
    void audio?.resume();
  } catch {
    audio = null;
  }
  void keepScreenOn(true);
  set({ phase: "waiting", name, line });
  timer = setTimeout(() => {
    set({ phase: "ringing" });
    ringOnce();
    ringTimer = setInterval(ringOnce, 2600);
  }, delaySec * 1000);
}

export function answerFakeCall() {
  stopRinging();
  set({ phase: "talking", answeredAt: Date.now() });
  const line = state.line;
  if (!line || !("speechSynthesis" in window)) return;
  // Only speak if the phone has a voice for this language; a wrong-language voice gives it away.
  const voice = speechSynthesis.getVoices().find((v) => v.lang.toLowerCase().startsWith(line.lang));
  if (!voice) return;
  setTimeout(() => {
    if (state.phase !== "talking") return;
    const u = new SpeechSynthesisUtterance(line.text);
    u.voice = voice;
    u.lang = voice.lang;
    u.rate = 0.95;
    speechSynthesis.speak(u);
  }, 1500);
}

export function endFakeCall() {
  if (timer) clearTimeout(timer);
  timer = null;
  stopRinging();
  if ("speechSynthesis" in window) speechSynthesis.cancel();
  void keepScreenOn(false);
  if (state.phase !== "idle") set({ phase: "idle" });
}

export function useFakeCall(): State {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
}
