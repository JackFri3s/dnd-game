// /speedtest (not linked from anywhere): how fast this device draws a big map, today's SVG map
// against a PixiJS (WebGL) one drawn plainly and one drawn from tiles, to decide whether the
// map should move to PixiJS. No game, no
// sign-in, no connection: the town is made here from the generator. Only the drawn map is
// used (never the art packs). `?quick=1` makes each round about 2 s (for the browser tests).

import { useEffect, useRef, useState } from 'react';
import { MapBoard, type Camera } from '../components/MapBoard.tsx';
import type { RoomState } from '../../../shared/protocol.ts';
import { heapMb, painted, runPath } from '../speedtest/path.ts';
import { MAP_NAME, VERDICT_TEXT, frameStats, resultCells, resultsText, shortAgent, verdict, type DeviceInfo, type RoundResult } from '../speedtest/stats.ts';
import { marketMiddle, speedTestPlace, speedTestState } from '../speedtest/town.ts';
import { useWakeLock } from '../wakeLock.ts';

/** PixiJS's two maps, or why there are none: no WebGL here, or the download failed. */
type PixiMaker = typeof import('../speedtest/pixiMap.ts').makePixiMap;
type PixiLoad = { plain: PixiMaker; tiled: PixiMaker } | 'no-webgl' | 'failed';

type Stage =
  | { kind: 'intro' }
  | { kind: 'preparing' }
  | { kind: 'svg'; state: RoomState }
  | { kind: 'pixi'; state: RoomState }
  | { kind: 'tiles'; state: RoomState }
  | { kind: 'results'; rounds: RoundResult[] };

const quick = new URLSearchParams(location.search).get('quick') === '1';
const START_SCALE = 40; // pixels a square, as a phone's map starts

/** A fresh copy of the town for each round (the map's drawing is cached per town). */
const freshState = () => speedTestState(speedTestPlace());
const startCamera = (state: RoomState): Camera => ({ ...marketMiddle(state.place!), scale: START_SCALE });

export function SpeedTestPage() {
  const [stage, setStage] = useState<Stage>({ kind: 'intro' });
  const results = useRef<RoundResult[]>([]);
  const pixi = useRef<Promise<PixiLoad> | null>(null);
  const running = stage.kind === 'preparing' || stage.kind === 'svg' || stage.kind === 'pixi' || stage.kind === 'tiles';
  useWakeLock(running);

  async function start() {
    setStage({ kind: 'preparing' });
    // Let "Getting ready" show before the town is made (that takes a moment on a phone).
    await painted();
    // PixiJS is downloaded now, so the download isn't counted in its round.
    pixi.current = hasWebGL()
      ? Promise.all([import('../speedtest/pixiMap.ts'), import('../speedtest/pixiTiles.ts')]).then(
          ([a, b]): PixiLoad => ({ plain: a.makePixiMap, tiled: b.makeTiledMap }),
          () => 'failed' as const,
        )
      : Promise.resolve('no-webgl' as const);
    await pixi.current;
    setStage({ kind: 'svg', state: freshState() });
  }

  return (
    <main className={running && stage.kind !== 'preparing' ? 'speedtest running' : 'page speedtest'} data-testid="speedtest">
      {stage.kind === 'intro' && (
        <section className="card stack-sm">
          <h1>Map speed test</h1>
          <p>Tests how fast this device draws the map. Takes about a minute and a half; keep the screen on.</p>
          <p className="hint">Please don't touch the screen while it runs.</p>
          <button className="button primary speedtest-start" onClick={() => void start()} data-testid="speedtest-start">
            Start
          </button>
        </section>
      )}
      {stage.kind === 'preparing' && <p className="hint center">Getting ready…</p>}
      {stage.kind === 'svg' && (
        <SvgRound
          state={stage.state}
          onDone={(r) => {
            results.current = [r];
            setStage({ kind: 'pixi', state: freshState() });
          }}
        />
      )}
      {stage.kind === 'pixi' && (
        <PixiRound
          key="pixi"
          map="pixi"
          badge="2 of 3: PixiJS map"
          state={stage.state}
          load={pixi.current ?? Promise.resolve('no-webgl')}
          onDone={(r) => {
            results.current = [results.current[0], r];
            setStage({ kind: 'tiles', state: freshState() });
          }}
        />
      )}
      {stage.kind === 'tiles' && (
        <PixiRound
          key="tiles"
          map="tiles"
          badge="3 of 3: PixiJS, tiled"
          state={stage.state}
          load={pixi.current ?? Promise.resolve('no-webgl')}
          onDone={(r) => setStage({ kind: 'results', rounds: [...results.current, r] })}
        />
      )}
      {stage.kind === 'results' && <Results rounds={stage.rounds} />}
    </main>
  );
}

/** Round 1: today's map, with the same map component as the game. */
function SvgRound({ state, onDone }: { state: RoomState; onDone: (r: RoundResult) => void }) {
  const [camera, setCamera] = useState<Camera>(() => startCamera(state));
  const box = useRef<HTMLDivElement>(null);
  const t0 = useRef(performance.now());
  useEffect(() => {
    let stopped = false;
    void (async () => {
      // On screen once the map has its size and is drawn, and the browser has painted it.
      const board = () => box.current?.querySelector('.map-board');
      while (!stopped && !(board() && box.current!.querySelector('.map-layer svg')?.getAttribute('width') !== '0' && box.current!.querySelector('.place'))) await painted();
      await painted();
      const firstDrawMs = performance.now() - t0.current;
      if (stopped) return;
      const run = await runPath(board()!, quick, () => stopped);
      if (stopped) return;
      onDone({ map: 'svg', supported: true, firstDrawMs, ...frameStats(run.gaps), freezeMs: Math.max(0, ...run.freezes), heapMb: heapMb() });
    })();
    return () => {
      stopped = true;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="speedtest-stage" ref={box}>
      <MapBoard state={state} camera={camera} onCameraChange={setCamera} canDrag={() => false} onMoveToken={() => Promise.resolve()} />
      <p className="speedtest-badge">1 of 3: today's map</p>
    </div>
  );
}

/** Rounds 2 and 3: a PixiJS map, plain or tiled ("Not supported" where there is no WebGL). */
function PixiRound({ map: kind, badge, state, load, onDone }: { map: 'pixi' | 'tiles'; badge: string; state: RoomState; load: Promise<PixiLoad>; onDone: (r: RoundResult) => void }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let stopped = false;
    let destroy: (() => void) | undefined;
    const failed = (note: string): RoundResult => ({ map: kind, supported: false, note, firstDrawMs: 0, fps: 0, p95Ms: 0, worstMs: 0, freezeMs: 0, heapMb: null });
    void (async () => {
      const mod = await load;
      if (stopped) return;
      if (mod === 'no-webgl') return onDone(failed('Not supported on this device'));
      if (mod === 'failed') return onDone(failed('Could not load PixiJS: check the connection and run again'));
      const t0 = performance.now();
      try {
        const make = kind === 'tiles' ? mod.tiled : mod.plain;
        const map = await make(host.current!, state.place!, state.tokens, startCamera(state));
        destroy = map.destroy;
        // (left before it was ready: React's development double start)
        if (stopped) return map.destroy();
        await painted();
        const firstDrawMs = performance.now() - t0;
        if (stopped) return;
        const run = await runPath(map.canvas, quick, () => stopped);
        if (stopped) return;
        const heap = heapMb();
        onDone({ map: kind, supported: true, firstDrawMs, ...frameStats(run.gaps), freezeMs: Math.max(0, ...run.freezes), heapMb: heap, resolution: map.resolution, tiles: map.info?.() });
      } catch (e) {
        console.warn('PixiJS round failed', e);
        // Without a working WebGL it is "not supported"; anything else is said, to be fixed.
        const why = String((e as Error)?.message ?? e).slice(0, 80);
        if (!stopped) onDone(failed(/webgl|context/i.test(why) ? 'Not supported on this device' : `Could not run (${why})`));
      }
    })();
    return () => {
      stopped = true;
      destroy?.();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="speedtest-stage" ref={host}>
      <p className="speedtest-badge">{badge}</p>
    </div>
  );
}

/** The results card: one row per map, the device, and which was smoothest. */
function Results({ rounds }: { rounds: RoundResult[] }) {
  const [device] = useState(deviceInfo);
  const [copied, setCopied] = useState(false);
  const [svg, ...others] = rounds;
  const said = verdict(svg, ...others);
  const text = resultsText(rounds, device, said, quick);
  return (
    <section className="card stack-sm speedtest-results" data-testid="speedtest-results">
      <h1>Map speed test</h1>
      <p className="speedtest-verdict" data-testid="speedtest-verdict">
        {VERDICT_TEXT[said]}
      </p>
      {quick && <p className="hint">Quick run: the numbers are only a rough guide.</p>}
      {/* One row per map, its numbers in a small grid (a wide table doesn't fit a phone's screenshot). */}
      <div className="speedtest-rows">
        {rounds.map((r) => {
          const c = resultCells(r);
          return (
            <div key={r.map} className="speedtest-row" data-testid={`speedtest-row-${r.map}`}>
              <h3>{MAP_NAME[r.map]}</h3>
              {c ? (
                <dl className="speedtest-numbers">
                  <Stat label="Ready in" value={c.ready} />
                  <Stat label="Frames a second" value={c.fps} />
                  <Stat label="Slow frames (95%)" value={c.p95} />
                  <Stat label="Worst frame" value={c.worst} />
                  <Stat label="Pause after a gesture" value={c.freeze} />
                  <Stat label="Memory" value={c.memory} />
                  {c.drawnAt && <Stat label="Drawn at pixel ratio" value={c.drawnAt} />}
                  {c.tiles && <Stat label="Map tiles" value={c.tiles} />}
                </dl>
              ) : (
                <p>{r.note ?? 'Not supported on this device'}</p>
              )}
            </div>
          );
        })}
      </div>
      <p className="hint">More frames a second is smoother (60 is perfect); smaller times are better.</p>
      <dl className="speedtest-device">
        <dt>Screen</dt>
        <dd>{`${device.screen}, pixel ratio ${device.dpr}`}</dd>
        <dt>Memory</dt>
        <dd>{device.memoryGb === null ? 'Not known' : `${device.memoryGb} GB`}</dd>
        <dt>Processor cores</dt>
        <dd>{device.cores ?? 'Not known'}</dd>
        <dt>Browser</dt>
        <dd translate="no">{device.agent}</dd>
        <dt>Graphics</dt>
        <dd translate="no">{device.gpu}</dd>
      </dl>
      <div className="row">
        <button
          className="button primary"
          data-testid="speedtest-copy"
          onClick={() =>
            void copyText(text).then((ok) => {
              setCopied(ok);
              setTimeout(() => setCopied(false), 2000);
            })
          }
        >
          {copied ? 'Copied' : 'Copy results'}
        </button>
        <button className="button" onClick={() => location.reload()}>
          Run again
        </button>
      </div>
    </section>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

/** Whether this browser can draw with WebGL at all. */
function hasWebGL(): boolean {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') ?? c.getContext('webgl'));
  } catch {
    return false;
  }
}

/** The facts shown with the results; the graphics chip's name where the browser tells it. */
function deviceInfo(): DeviceInfo {
  const nav = navigator as Navigator & { deviceMemory?: number };
  let gpu = 'No WebGL';
  try {
    const gl = (document.createElement('canvas').getContext('webgl2') ?? document.createElement('canvas').getContext('webgl')) as WebGLRenderingContext | null;
    if (gl) {
      const debug = gl.getExtension('WEBGL_debug_renderer_info');
      gpu = String(debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  } catch {
    // leave it as "No WebGL"
  }
  return {
    screen: `${screen.width} × ${screen.height}`,
    dpr: Math.round((window.devicePixelRatio || 1) * 100) / 100,
    memoryGb: nav.deviceMemory ?? null,
    cores: nav.hardwareConcurrency || null,
    agent: shortAgent(navigator.userAgent),
    gpu,
  };
}

/** Copies to the clipboard (with the old way for pages the browser doesn't trust with it). */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  }
}
