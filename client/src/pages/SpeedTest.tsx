// /speedtest (not linked from anywhere): how fast this device draws a big map (the Large Town),
// with the game's own map component (PixiJS, drawn from tiles). No game, no sign-in, no
// connection: the town is made here from the generator. Only the drawn map is used (never the
// art packs, except on a test computer with `?art=local`, at `?level=low|medium|high|ultra`).
// `?quick=1` makes the round about 2 s (for the browser tests).

import { useEffect, useRef, useState } from 'react';
import { MapBoard } from '../components/MapBoard.tsx';
import type { Camera } from '../components/mapboard/types.ts';
import type { MapEngine } from '../board/engine.ts';
import type { RoomState } from '../../../shared/protocol.ts';
import { heapMb, painted, runPath } from '../speedtest/path.ts';
import { VERDICT_TEXT, frameStats, resultCells, resultsText, shortAgent, verdict, type DeviceInfo, type RoundResult } from '../speedtest/stats.ts';
import { marketMiddle, speedTestPlace, speedTestState } from '../speedtest/town.ts';
import { useWakeLock } from '../wakeLock.ts';
import { startArt } from '../art.ts';
import { ART_LEVELS, type ArtLevel } from '../../../shared/art.ts';

type Stage = { kind: 'intro' } | { kind: 'preparing' } | { kind: 'map'; state: RoomState } | { kind: 'results'; round: RoundResult };

const quick = new URLSearchParams(location.search).get('quick') === '1';
const START_SCALE = 40; // pixels a square, as a phone's map starts

const startCamera = (state: RoomState): Camera => ({ ...marketMiddle(state.place!), scale: START_SCALE });
const notRun = (note: string): RoundResult => ({ supported: false, note, firstDrawMs: 0, fps: 0, p95Ms: 0, worstMs: 0, freezeMs: 0, heapMb: null });

export function SpeedTestPage() {
  const [stage, setStage] = useState<Stage>({ kind: 'intro' });
  const running = stage.kind === 'preparing' || stage.kind === 'map';
  useWakeLock(running);

  async function start() {
    setStage({ kind: 'preparing' });
    // Let "Getting ready" show before the town is made (that takes a moment on a phone).
    await painted();
    if (!hasWebGL()) return setStage({ kind: 'results', round: notRun("Not supported on this device: it needs WebGL, which is missing or switched off") });
    // The map's drawing code is downloaded now, so the download isn't counted.
    try {
      await import('../board/engine.ts');
    } catch {
      return setStage({ kind: 'results', round: notRun('Could not load the map: check the connection and run again') });
    }
    // (a test computer's own copy of the art: how fast the textured map is at a graphics level)
    const params = new URLSearchParams(location.search);
    const level = params.get('level') as ArtLevel | null;
    if (params.get('art') === 'local' && level && level in ART_LEVELS) await startArt(async () => ({ ticket: null }), 'speedtest', level);
    setStage({ kind: 'map', state: speedTestState(speedTestPlace()) });
  }

  return (
    <main className={stage.kind === 'map' ? 'speedtest running' : 'page speedtest'} data-testid="speedtest">
      {stage.kind === 'intro' && (
        <section className="card stack-sm">
          <h1>Map speed test</h1>
          <p>Tests how fast this device draws the map. Takes about half a minute; keep the screen on.</p>
          <p className="hint">Please don't touch the screen while it runs.</p>
          <button className="button primary speedtest-start" onClick={() => void start()} data-testid="speedtest-start">
            Start
          </button>
        </section>
      )}
      {stage.kind === 'preparing' && <p className="hint center">Getting ready…</p>}
      {stage.kind === 'map' && <MapRound state={stage.state} onDone={(round) => setStage({ kind: 'results', round })} />}
      {stage.kind === 'results' && <Results round={stage.round} />}
    </main>
  );
}

/** The round: the game's map component, moved by the same finger gestures on every device. */
function MapRound({ state, onDone }: { state: RoomState; onDone: (r: RoundResult) => void }) {
  const [camera, setCamera] = useState<Camera>(() => startCamera(state));
  const box = useRef<HTMLDivElement>(null);
  const engine = useRef<MapEngine | null>(null);
  const t0 = useRef(performance.now());
  useEffect(() => {
    let stopped = false;
    void (async () => {
      // On screen once the map's first picture is there and the browser has painted it.
      const failed = () => box.current?.querySelector('[data-testid="map-failed"], [data-testid="map-no-webgl"]');
      while (!stopped && !engine.current?.tiles.shown && !failed()) await painted();
      if (stopped) return;
      if (failed()) return onDone(notRun(failed()!.textContent ?? 'Could not run'));
      await painted();
      const firstDrawMs = performance.now() - t0.current;
      const run = await runPath(box.current!.querySelector('.map-board')!, quick, () => stopped);
      if (stopped) return;
      const e = engine.current;
      const s = e?.tiles.stats;
      const tiles = s && e ? `${s.made} made (${s.made ? Math.round(s.paintMs / s.made) : 0} ms each), up to ${s.mostKept} kept, ${e.tiles.megabytes()} MB${e.tiles.inWorker ? '' : ', painted on the page'}` : undefined;
      onDone({ supported: true, firstDrawMs, ...frameStats(run.gaps), freezeMs: Math.max(0, ...run.freezes), heapMb: heapMb(), resolution: e?.resolution, tiles });
    })();
    return () => {
      stopped = true;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="speedtest-stage" ref={box}>
      <MapBoard
        state={state}
        camera={camera}
        onCameraChange={setCamera}
        canDrag={() => false}
        onMoveToken={() => Promise.resolve()}
        onEngine={(e) => {
          engine.current = e;
        }}
      />
      <p className="speedtest-badge">Measuring…</p>
    </div>
  );
}

/** The results card: the numbers, the device, and how the map felt. */
function Results({ round: r }: { round: RoundResult }) {
  const [device] = useState(deviceInfo);
  const [copied, setCopied] = useState(false);
  const said = verdict(r);
  const text = resultsText(r, device, quick);
  const c = resultCells(r);
  return (
    <section className="card stack-sm speedtest-results" data-testid="speedtest-results">
      <h1>Map speed test</h1>
      <p className="speedtest-verdict" data-testid="speedtest-verdict">
        {VERDICT_TEXT[said]}
      </p>
      {quick && <p className="hint">Quick run: the numbers are only a rough guide.</p>}
      <div className="speedtest-row" data-testid="speedtest-row">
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
