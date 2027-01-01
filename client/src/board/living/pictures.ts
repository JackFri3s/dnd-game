// The small pictures of the living place. Those of our own are painted here (a leaf, a bird, a
// drop); a hen or the smoke is cut out of the art the map already has.

import { ImageSource, Texture } from 'pixi.js';
import type { Cut } from './ground.ts';

type Paint = (g: CanvasRenderingContext2D) => void;

/** A leaf, pale, to be tinted: the dark half away from the light. */
const leaf: Paint = (g) => {
  g.beginPath();
  g.moveTo(2, 12);
  g.quadraticCurveTo(14, -1, 34, 11);
  g.quadraticCurveTo(16, 25, 2, 12);
  g.fillStyle = '#e8e8e8';
  g.fill();
  g.beginPath();
  g.moveTo(2, 12);
  g.quadraticCurveTo(18, 12, 34, 11);
  g.quadraticCurveTo(16, 25, 2, 12);
  g.fillStyle = '#a4a4a4';
  g.fill();
  g.lineWidth = 1.2;
  g.strokeStyle = 'rgba(40,40,40,0.8)';
  g.beginPath();
  g.moveTo(0, 12.5);
  g.lineTo(30, 11);
  g.stroke();
};

/** A bird's back from above, beak up (28 × 60). */
const back = (g: CanvasRenderingContext2D) => {
  // (tail, body, head, beak)
  g.fillStyle = '#4b4f55';
  g.beginPath();
  g.moveTo(11, 38);
  g.lineTo(8, 58);
  g.lineTo(20, 58);
  g.lineTo(17, 38);
  g.fill();
  g.strokeStyle = 'rgba(20,20,24,0.6)';
  g.lineWidth = 1;
  for (const x of [11.5, 14, 16.5]) {
    g.beginPath();
    g.moveTo(14, 40);
    g.lineTo(x + (x - 14) * 0.6, 58);
    g.stroke();
  }
  const round = g.createRadialGradient(11, 22, 1, 14, 27, 16);
  round.addColorStop(0, '#a3a8ad');
  round.addColorStop(0.6, '#777c83');
  round.addColorStop(1, '#4a4e55');
  g.fillStyle = round;
  g.beginPath();
  g.ellipse(14, 27, 7.5, 15, 0, 0, 7);
  g.fill();
  g.fillStyle = '#c9a154';
  g.beginPath();
  g.moveTo(12.5, 6);
  g.lineTo(14, 1);
  g.lineTo(15.5, 6);
  g.fill();
  const head = g.createRadialGradient(12.5, 8.5, 0.5, 14, 10, 6);
  head.addColorStop(0, '#8f979f');
  head.addColorStop(1, '#3f474f');
  g.fillStyle = head;
  g.beginPath();
  g.ellipse(14, 10, 4.6, 5.6, 0, 0, 7);
  g.fill();
};

const PICTURES: Record<string, [w: number, h: number, paint: Paint]> = {
  leaf: [36, 24, leaf],
  bird: [28, 60, back],
  // At rest: the wings folded along its back.
  perched: [28, 60, (g) => {
    back(g);
    for (const s of [-1, 1]) {
      g.save();
      g.translate(14, 0);
      g.scale(s, 1);
      g.fillStyle = s < 0 ? '#8b9097' : '#666b72';
      g.beginPath();
      g.moveTo(2, 16);
      g.quadraticCurveTo(11, 19, 8.5, 34);
      g.lineTo(3, 49);
      g.quadraticCurveTo(0, 34, 2, 16);
      g.fill();
      g.strokeStyle = '#2f3338';
      g.lineWidth = 1.6;
      for (const [y, w] of [[33, 7.6], [38, 6]]) {
        g.beginPath();
        g.moveTo(1.6, y - 2);
        g.lineTo(w, y);
        g.stroke();
      }
      g.restore();
    }
  }],
  // The right wing, its joint at the left edge.
  wing: [48, 34, (g) => {
    const w = g.createLinearGradient(0, 4, 0, 32);
    w.addColorStop(0, '#9aa0a7');
    w.addColorStop(0.45, '#737981');
    w.addColorStop(1, '#3c4147');
    g.fillStyle = w;
    g.beginPath();
    g.moveTo(0, 8);
    g.quadraticCurveTo(18, -1, 30, 4);
    g.quadraticCurveTo(42, 8, 47, 20);
    g.lineTo(39, 20);
    g.lineTo(38, 25);
    g.lineTo(31, 23);
    g.lineTo(29, 28);
    g.lineTo(22, 25);
    g.quadraticCurveTo(10, 30, 0, 24);
    g.fill();
    g.strokeStyle = 'rgba(25,28,32,0.55)';
    g.lineWidth = 1.1;
    for (const [x, y] of [[43, 19], [36, 23], [28, 26], [20, 24], [11, 26]]) {
      g.beginPath();
      g.moveTo(x * 0.62, 9);
      g.lineTo(x, y);
      g.stroke();
    }
  }],
  drop: [6, 64, (g) => {
    const w = g.createLinearGradient(0, 0, 0, 64);
    w.addColorStop(0, 'rgba(225,234,245,0)');
    w.addColorStop(0.85, 'rgba(225,234,245,0.85)');
    w.addColorStop(1, 'rgba(240,246,255,0)');
    g.fillStyle = w;
    g.fillRect(2, 0, 2, 64);
  }],
};

const own = new Map<string, Texture>();
export function picture(name: keyof typeof PICTURES | string): Texture {
  const have = own.get(name);
  if (have) return have;
  const [w, h, paint] = PICTURES[name];
  const c = document.createElement('canvas');
  [c.width, c.height] = [w, h];
  paint(c.getContext('2d')!);
  const made = new Texture({ source: new ImageSource({ resource: c, scaleMode: 'linear', autoGenerateMipmaps: true }) });
  own.set(name, made);
  return made;
}

const cut = new Map<string, Promise<Texture>>();
/**
 * A picture cut out of the art's sheets (unpacked beside the page). Each is cut once and kept:
 * cutting unpacks a whole sheet, and a map that changes (villagers moving on) needs them at once.
 */
export function cutOut(c: Cut): Promise<Texture> {
  const [x, y, w, h] = [Math.floor(c.sx), Math.floor(c.sy), Math.ceil(c.sw), Math.ceil(c.sh)];
  const key = `${c.url} ${x} ${y} ${w} ${h}`;
  let made = cut.get(key);
  if (!made) {
    made = (async () => {
      const blob = await (await fetch(c.url)).blob();
      const image = await createImageBitmap(blob, x, y, w, h);
      return new Texture({ source: new ImageSource({ resource: image, scaleMode: 'linear', autoGenerateMipmaps: true }) });
    })();
    cut.set(key, made);
    made.catch(() => cut.delete(key));
  }
  return made;
}
