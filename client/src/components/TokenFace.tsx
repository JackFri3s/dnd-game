import type { RoomState, Token } from '../../../shared/protocol.ts';
import { useArt } from '../art.ts';
import { tokenSprite } from './ArtSprites.tsx';

/** A creature's picture as on the map, small, for lists; without the art its letters on its colour. */
export function TokenFace({ token, state, size }: { token: Token; state: Pick<RoomState, 'characters'>; size: number }) {
  const art = useArt();
  const n = tokenSprite(art, token, state);
  const sp = n !== null && art ? art.index.sprites[n] : null;
  if (!sp || !art) {
    return (
      <span className="token-face" style={{ width: size, height: size, background: token.color, fontSize: Math.round(size * 0.38) }} aria-hidden="true">
        {token.label || token.name.trim().charAt(0).toUpperCase()}
      </span>
    );
  }
  // One picture out of its sheet, as big as fits.
  const f = size / Math.max(sp.w, sp.h);
  const sheet = { w: art.sizes[sp.a].w / art.k, h: art.sizes[sp.a].h / art.k };
  return (
    <span className="token-face pic" style={{ width: size, height: size }} aria-hidden="true">
      <i style={{ width: sp.w * f, height: sp.h * f, backgroundImage: `url(${art.urls[sp.a]})`, backgroundSize: `${sheet.w * f}px ${sheet.h * f}px`, backgroundPosition: `${-sp.x * f}px ${-sp.y * f}px` }} />
    </span>
  );
}
