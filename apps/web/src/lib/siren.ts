import { useSyncExternalStore } from "react";
import { vibrate } from "./vibrate";

/**
 * Siren: a loud, rising-and-falling alarm made in the browser (no sound files, works offline),
 * with the screen flashing, to draw people's attention and scare someone off.
 */
let on = false;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

let audio: AudioContext | null = null;
let nodes: AudioNode[] = [];
let buzz: ReturnType<typeof setInterval> | null = null;
let wakeLock: { release: () => Promise<void> } | null = null;

/** Must be called from a tap: browsers only allow sound that a tap started. */
export function startSiren() {
  if (on) return;
  on = true;
  notify();
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    audio ??= Ctx ? new Ctx() : null;
  } catch {
    audio = null;
  }
  if (audio) {
    audio.onstatechange = notify;
    void audio.resume();
    const master = audio.createGain();
    master.gain.value = 0.9;
    // A compressor keeps it as loud as possible without crackling.
    const comp = audio.createDynamicsCompressor();
    master.connect(comp).connect(audio.destination);
    // Two square-wave voices sweeping 650–1450 Hz, twice a second: a classic "yelp".
    const lfo = audio.createOscillator();
    lfo.type = "triangle";
    lfo.frequency.value = 2;
    const depth = audio.createGain();
    depth.gain.value = 400;
    lfo.connect(depth);
    const voices = [0, 7].map((detune) => {
      const osc = audio!.createOscillator();
      osc.type = "square";
      osc.frequency.value = 1050;
      osc.detune.value = detune;
      depth.connect(osc.frequency);
      const g = audio!.createGain();
      g.gain.value = 0.5;
      osc.connect(g).connect(master);
      osc.start();
      return [osc, g] as const;
    });
    lfo.start();
    nodes = [lfo, depth, master, comp, ...voices.flat()];
  }
  vibrate([400, 200]);
  buzz = setInterval(() => vibrate([400, 200]), 600);
  const nav = navigator as Navigator & { wakeLock?: { request: (t: "screen") => Promise<{ release: () => Promise<void> }> } };
  nav.wakeLock
    ?.request("screen")
    .then((l) => {
      if (on) wakeLock = l;
      else void l.release();
    })
    .catch(() => {});
}

export function stopSiren() {
  if (!on) return;
  on = false;
  notify();
  for (const n of nodes) {
    try {
      if (n instanceof OscillatorNode) n.stop();
      n.disconnect();
    } catch {
      /* already stopped */
    }
  }
  nodes = [];
  if (buzz) clearInterval(buzz);
  buzz = null;
  vibrate(0);
  void wakeLock?.release().catch(() => {});
  wakeLock = null;
}

export function useSiren(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => on,
  );
}

/**
 * Opened from the home-screen shortcut, the page has had no tap yet, so the browser may keep
 * the sound off until one. True while that is the case: the siren screen then asks for a tap.
 */
export function useSirenMuted(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => on && !!audio && audio.state !== "running",
  );
}

/** A tap anywhere on the siren screen lets the sound start. */
export function resumeSiren() {
  void audio?.resume();
}
