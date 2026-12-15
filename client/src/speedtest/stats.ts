// The numbers of the speed test (/speedtest): frame times turned into what people feel
// (smoothness, stutters, the pause after letting go), and the results as text to share.

/** What the round measured. */
export interface RoundResult {
  /** False when this device can't draw the map (no WebGL): the numbers are then left out. */
  supported: boolean;
  /** Why it didn't run, in plain words. */
  note?: string;
  /** From the start until the map was on screen. */
  firstDrawMs: number;
  /** Frames a second while the map was moving. */
  fps: number;
  /** 95 frames in 100 were at least this quick. */
  p95Ms: number;
  /** The slowest frame while moving. */
  worstMs: number;
  /** The longest frame just after a gesture ended. */
  freezeMs: number;
  /** JavaScript memory in use at the end, in MB (only some browsers tell). */
  heapMb: number | null;
  /** The pixel ratio the map drew at (capped below the screen's). */
  resolution?: number;
  /** The map's tiles: how many were made and kept, and their memory. */
  tiles?: string;
}

/** The value below which `share` (0..1) of the sorted numbers fall (nearest rank). */
export function percentile(sorted: number[], share: number): number {
  if (!sorted.length) return 0;
  const rank = Math.ceil(share * sorted.length) - 1;
  return sorted[Math.min(sorted.length - 1, Math.max(0, rank))];
}

/** Smoothness from the times between frames (ms) while moving. */
export function frameStats(gaps: number[]): { fps: number; p95Ms: number; worstMs: number } {
  const sorted = gaps.filter((g) => g > 0).sort((a, b) => a - b);
  const total = sorted.reduce((a, g) => a + g, 0);
  return {
    fps: total ? (sorted.length / total) * 1000 : 0,
    p95Ms: percentile(sorted, 0.95),
    worstMs: sorted.length ? sorted[sorted.length - 1] : 0,
  };
}

/** How the map felt on this device. */
export type Verdict = 'smooth' | 'fine' | 'slow' | 'unsupported';

/** Smooth: near 60 frames a second with few slow frames; fine: usable with some stutter. */
export function verdict(r: RoundResult): Verdict {
  if (!r.supported) return 'unsupported';
  if (r.fps >= 45 && r.p95Ms <= 34) return 'smooth';
  if (r.fps >= 25 && r.p95Ms <= 70) return 'fine';
  return 'slow';
}

export const VERDICT_TEXT: Record<Verdict, string> = {
  smooth: 'Smooth: the map runs well on this device',
  fine: 'Fine: the map works, with a little stutter',
  slow: 'Slow: the map stutters on this device',
  unsupported: "This device can't draw the map",
};

/** A short name for the browser and system, from the user agent ("Chrome 131, Android 14, Pixel 6a"). */
export function shortAgent(ua: string): string {
  const browser =
    match(ua, /SamsungBrowser\/(\d+)/, 'Samsung Internet') ??
    match(ua, /Edg[A-Z]?\/(\d+)/, 'Edge') ??
    match(ua, /OPR\/(\d+)/, 'Opera') ??
    match(ua, /(?:Firefox|FxiOS)\/(\d+)/, 'Firefox') ??
    match(ua, /(?:Chrome|CriOS)\/(\d+)/, 'Chrome') ??
    match(ua, /Version\/(\d+(?:\.\d+)?).*Safari/, 'Safari') ??
    'Browser';
  const android = /Android ([\d.]+)(?:; ([^;)]+))?/.exec(ua);
  const ios = /(iPhone|iPad|iPod).*? OS (\d+(?:_\d+)?)/.exec(ua);
  let system = '';
  if (android) {
    // (newer Chrome hides the model as "K")
    const model = android[2] && android[2].trim() !== 'K' && !/Build|wv/.test(android[2]) ? `, ${android[2].trim()}` : '';
    system = `Android ${android[1]}${model}`;
  } else if (ios) system = `${ios[1]} iOS ${ios[2].replace('_', '.')}`;
  else if (/Mac OS X/.test(ua)) system = 'Mac';
  else if (/Windows/.test(ua)) system = 'Windows';
  else if (/CrOS/.test(ua)) system = 'ChromeOS';
  else if (/Linux/.test(ua)) system = 'Linux';
  return system ? `${browser}, ${system}` : browser;
}

function match(ua: string, re: RegExp, name: string): string | undefined {
  const m = re.exec(ua);
  return m ? `${name} ${m[1]}` : undefined;
}

/** Facts about the device, shown with the results (they explain the numbers). */
export interface DeviceInfo {
  screen: string;
  dpr: number;
  memoryGb: number | null;
  cores: number | null;
  agent: string;
  gpu: string;
}

const ms = (v: number) => `${Math.round(v)} ms`;
const secs = (v: number) => `${(v / 1000).toFixed(1)} s`;

/** One row of the results card (also used for the copied text). */
export function resultCells(
  r: RoundResult,
): { ready: string; fps: string; p95: string; worst: string; freeze: string; memory: string; drawnAt?: string; tiles?: string } | null {
  if (!r.supported) return null;
  return {
    ready: secs(r.firstDrawMs),
    fps: String(Math.round(r.fps)),
    p95: ms(r.p95Ms),
    worst: ms(r.worstMs),
    freeze: ms(r.freezeMs),
    memory: r.heapMb === null ? '–' : `${Math.round(r.heapMb)} MB`,
    ...(r.resolution ? { drawnAt: `${Math.round(r.resolution * 100) / 100}x` } : {}),
    ...(r.tiles ? { tiles: r.tiles } : {}),
  };
}

/** The results as plain text, for "Copy results". */
export function resultsText(r: RoundResult, device: DeviceInfo, quick = false): string {
  const lines = [`Map speed test${quick ? ' (quick run)' : ''}: ${VERDICT_TEXT[verdict(r)]}`];
  const c = resultCells(r);
  lines.push(
    c
      ? `Ready ${c.ready}, ${c.fps} fps moving, 95% of frames under ${c.p95}, worst ${c.worst}, pause after a gesture ${c.freeze}, memory ${c.memory}${c.drawnAt ? `, drawn at ${c.drawnAt}` : ''}${c.tiles ? `, tiles: ${c.tiles}` : ''}`
      : (r.note ?? 'Not supported on this device'),
  );
  lines.push(
    `Screen ${device.screen} at ${device.dpr}x, memory ${device.memoryGb === null ? '?' : `${device.memoryGb} GB`}, ${device.cores ?? '?'} cores`,
    device.agent,
    `Graphics: ${device.gpu}`,
  );
  return lines.join('\n');
}
