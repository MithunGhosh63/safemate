interface BatteryManager {
  level: number;
}

/** Phone battery in percent, where the browser tells us (Chrome on Android). Never waits long. */
export async function readBattery(): Promise<number | undefined> {
  const nav = navigator as Navigator & { getBattery?: () => Promise<BatteryManager> };
  if (!nav.getBattery) return undefined;
  try {
    const b = await Promise.race([nav.getBattery(), new Promise<null>((r) => setTimeout(() => r(null), 500))]);
    return b ? Math.round(b.level * 100) : undefined;
  } catch {
    return undefined;
  }
}
