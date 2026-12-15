// The map's colours for the layers drawn with PixiJS (tokens, ranges, fog…), read from the
// stylesheet: a chain of classes ("g.token.player.selected>circle.token-ring") is built on a
// hidden SVG inside the map, so themes and looks apply, and its computed style is read back.

export interface Rgba {
  color: number;
  alpha: number;
}

export interface Look {
  fill: Rgba | null;
  stroke: Rgba | null;
  width: number;
  opacity: number;
  dash: number[] | null;
  family: string;
  weight: string;
  size: number;
  /** The colour as CSS (for canvas drawing). */
  fillCss: string | null;
  strokeCss: string | null;
}

/** "rgb(…)", "rgba(…)" or "#rrggbb" as a number and an opacity (null for none). */
export function parseColour(c: string | null | undefined): Rgba | null {
  if (!c || c === 'none' || c === 'transparent' || c.startsWith('url')) return null;
  const hex = /^#([0-9a-f]{6})$/i.exec(c.trim());
  if (hex) return { color: parseInt(hex[1], 16), alpha: 1 };
  const m = /rgba?\(([^)]+)\)/.exec(c);
  if (!m) return null;
  const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
  if (p.length < 3 || p.some((v) => !Number.isFinite(v))) return null;
  const a = p[3] ?? 1;
  if (a <= 0) return null;
  return { color: (Math.round(p[0]) << 16) | (Math.round(p[1]) << 8) | Math.round(p[2]), alpha: a };
}

const NS = 'http://www.w3.org/2000/svg';

export class CssProbe {
  private svg: SVGSVGElement;
  private texSvg: SVGSVGElement;
  private cache = new Map<string, Look>();
  private div: HTMLDivElement;

  constructor(host: HTMLElement) {
    const make = (tex: boolean) => {
      const svg = document.createElementNS(NS, 'svg');
      svg.setAttribute('width', '0');
      svg.setAttribute('height', '0');
      svg.setAttribute('aria-hidden', 'true');
      svg.style.position = 'absolute';
      svg.style.display = 'none';
      if (tex) {
        const g = document.createElementNS(NS, 'g');
        g.setAttribute('class', 'place tex');
        svg.appendChild(g);
      }
      host.appendChild(svg);
      return svg;
    };
    this.svg = make(false);
    this.texSvg = make(true);
    this.div = document.createElement('div');
    this.div.style.display = 'none';
    host.appendChild(this.div);
  }

  forget() {
    this.cache.clear();
  }

  /** A CSS colour or `var(--name)` as a colour. */
  colour(c: string): Rgba | null {
    this.div.style.color = '';
    this.div.style.color = c;
    return parseColour(getComputedStyle(this.div).color);
  }

  /** The look of the last element of a chain like "g.token.selected>circle.token-ring" (`tex`: on a textured map). */
  get(chain: string, tex = false): Look {
    const key = `${tex ? 'T' : ''}${chain}`;
    let look = this.cache.get(key);
    if (look) return look;
    const root = tex ? this.texSvg : this.svg;
    let parent: Element = root;
    const made: Element[] = [];
    for (const part of chain.split('>')) {
      const [tag, ...classes] = part.trim().split('.');
      const el = document.createElementNS(NS, tag || 'g');
      if (classes.length) el.setAttribute('class', classes.join(' '));
      parent.appendChild(el);
      made.push(el);
      parent = el;
    }
    const c = getComputedStyle(parent);
    const dash = c.strokeDasharray && c.strokeDasharray !== 'none' ? c.strokeDasharray.split(/[\s,]+/).map(parseFloat).filter((v) => Number.isFinite(v)) : null;
    look = {
      fill: withOpacity(parseColour(c.fill), Number(c.fillOpacity)),
      stroke: withOpacity(parseColour(c.stroke), Number(c.strokeOpacity)),
      width: parseFloat(c.strokeWidth) || 0,
      opacity: Number(c.opacity) || (c.opacity === '0' ? 0 : 1),
      dash: dash && dash.some((v) => v > 0) ? dash : null,
      family: c.fontFamily || 'Inter, system-ui, sans-serif',
      weight: c.fontWeight || '400',
      size: parseFloat(c.fontSize) || 16,
      fillCss: parseColour(c.fill) ? c.fill : null,
      strokeCss: parseColour(c.stroke) ? c.stroke : null,
    };
    made[0].remove();
    this.cache.set(key, look);
    return look;
  }

  destroy() {
    this.svg.remove();
    this.texSvg.remove();
    this.div.remove();
  }
}

function withOpacity(c: Rgba | null, o: number): Rgba | null {
  if (!c) return null;
  const a = c.alpha * (Number.isFinite(o) ? o : 1);
  return a > 0 ? { color: c.color, alpha: a } : null;
}
