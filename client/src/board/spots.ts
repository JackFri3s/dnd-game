import { ImageSource, Texture } from 'pixi.js';

/** Soft round spots (a token's shadow on the ground, the warm glow of the one whose turn it is), made once. */
const spots = new Map<string, Texture>();
export function spot(name: string, stops: [number, string][]): Texture {
  let t = spots.get(name);
  if (t) return t;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  for (const [at, colour] of stops) grad.addColorStop(at, colour);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  t = new Texture({ source: new ImageSource({ resource: c, scaleMode: 'linear' }) });
  spots.set(name, t);
  return t;
}

export const contactShadow = () =>
  spot('shadow', [
    [0, 'rgba(15,12,8,0.55)'],
    [0.6, 'rgba(15,12,8,0.3)'],
    [1, 'rgba(15,12,8,0)'],
  ]);
