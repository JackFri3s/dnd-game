// The numbers of the speed test (/speedtest): frame times turned into what people feel
// (smoothness, stutters, the pause after letting go), and the results as text to share.

/** What one round measured, for one way of drawing the map. */
export interface RoundResult {
  /** 'svg': today's map; 'pixi': the PixiJS (WebGL) map. */
  map: 'svg' | 'pixi';
  /** False when this device can't run it (no WebGL): the numbers are then left out. */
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
  /** The longest frame just after a gesture ended (when today's map draws itself again). */
  freezeMs: number;
  /** JavaScript memory in use at the end, in MB (only some browsers tell). */
  heapMb: number | null;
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

/** Which map felt smoother, or about the same. */
export type Verdict = 'pixi' | 'svg' | 'same' | 'only-svg';

/**
 * Compares smoothness while moving, the slow frames and the pause after a gesture. Each counts
 * one point for the map that is clearly better (a 10% / 20% difference and a few ms, so that
 * the small wobble between two runs of the same map doesn't decide).
 */
export function verdict(svg: RoundResult, pixi: RoundResult): Verdict {
  if (!pixi.supported) return 'only-svg';
  let points = 0; // > 0: PixiJS better
  if (pixi.fps > svg.fps * 1.1 + 1) points++;
  else if (svg.fps > pixi.fps * 1.1 + 1) points--;
  const lower = (a: number, b: number) => a < b * 0.8 - 4;
  if (lower(pixi.p95Ms, svg.p95Ms)) points++;
  else if (lower(svg.p95Ms, pixi.p95Ms)) points--;
  if (lower(pixi.freezeMs, svg.freezeMs)) points++;
  else if (lower(svg.freezeMs, pixi.freezeMs)) points--;
  return points > 0 ? 'pixi' : points < 0 ? 'svg' : 'same';
}

export const VERDICT_TEXT: Record<Verdict, string> = {
  pixi: 'PixiJS was smoother',
  svg: "Today's map was smoother",
  same: 'About the same',
  'only-svg': "PixiJS doesn't work on this device",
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
export function resultCells(r: RoundResult): { ready: string; fps: string; p95: string; worst: string; freeze: string; memory: string } | null {
  if (!r.supported) return null;
  return {
    ready: secs(r.firstDrawMs),
    fps: String(Math.round(r.fps)),
    p95: ms(r.p95Ms),
    worst: ms(r.worstMs),
    freeze: ms(r.freezeMs),
    memory: r.heapMb === null ? '–' : `${Math.round(r.heapMb)} MB`,
  };
}

export const MAP_NAME: Record<RoundResult['map'], string> = { svg: "Today's map", pixi: 'PixiJS map' };

/** The results as plain text, for "Copy results". */
export function resultsText(rounds: RoundResult[], device: DeviceInfo, said: Verdict, quick = false): string {
  const lines = [`Map speed test${quick ? ' (quick run)' : ''}: ${VERDICT_TEXT[said]}`];
  for (const r of rounds) {
    const c = resultCells(r);
    lines.push(
      c
        ? `${MAP_NAME[r.map]}: ready ${c.ready}, ${c.fps} fps moving, 95% of frames under ${c.p95}, worst ${c.worst}, pause after a gesture ${c.freeze}, memory ${c.memory}`
        : `${MAP_NAME[r.map]}: ${r.note ?? 'Not supported on this device'}`,
    );
  }
  lines.push(
    `Screen ${device.screen} at ${device.dpr}x, memory ${device.memoryGb === null ? '?' : `${device.memoryGb} GB`}, ${device.cores ?? '?'} cores`,
    device.agent,
    `Graphics: ${device.gpu}`,
  );
  return lines.join('\n');
}
