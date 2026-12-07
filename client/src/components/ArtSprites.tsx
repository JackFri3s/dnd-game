import { memo } from 'react';
import { SIZE_SQUARES, monsterKey, npcKey, playerKey } from '../../../shared/art.ts';
import type { RoomState, Token } from '../../../shared/protocol.ts';
import { spriteFor, spriteId, type LoadedArt } from '../art.ts';

/**
 * Every picture of the art, defined once (an SVG symbol each) for the map to use. Kept in an
 * invisible SVG: symbols are only drawn where a `<use>` points at them.
 */
export const ArtDefs = memo(function ArtDefs({ art }: { art: LoadedArt }) {
  const { k } = art;
  return (
    <svg width={0} height={0} style={{ position: 'absolute' }} aria-hidden="true">
      <defs>
        {art.index.sprites.map((s, i) =>
          s.w ? (
            <symbol key={i} id={spriteId(i)} viewBox={`${s.x * k} ${s.y * k} ${s.w * k} ${s.h * k}`} preserveAspectRatio="none">
              <image href={art.urls[s.a]} width={art.sizes[s.a].w} height={art.sizes[s.a].h} />
            </symbol>
          ) : null,
        )}
      </defs>
    </svg>
  );
});

/** A picture filling a box (map units, in the current drawing frame). */
export function Sprite({ n, x, y, w, h, rotate }: { n: number; x: number; y: number; w: number; h: number; rotate?: string }) {
  return <use href={`#${spriteId(n)}`} x={x} y={y} width={w} height={h} transform={rotate} />;
}

/** The things a token's picture can come from, best first (see shared/art.ts keys). */
export function tokenKeys(token: Token, state: Pick<RoomState, 'characters'>): string[] {
  if (token.kind === 'monster') return token.stats?.monster ? [monsterKey(token.stats.monster)] : [];
  if (token.kind === 'npc') return token.stats?.monster ? [monsterKey(token.stats.monster)] : [npcKey(token.look ?? 'villager'), npcKey('villager')];
  const ch = token.characterId ? state.characters.find((c) => c.id === token.characterId) : undefined;
  if (!ch) return [playerKey('human', '*')];
  return [playerKey(ch.speciesIndex, ch.classIndex), playerKey('*', ch.classIndex), playerKey(ch.speciesIndex, '*'), playerKey('human', '*')];
}

/** How many squares across a creature is drawn (Large: 2…), from its size. */
export function tokenSquares(token: Token): number {
  const size = token.stats?.size?.split(' ')[0];
  const word = size ? size[0].toUpperCase() + size.slice(1).toLowerCase() : 'Medium';
  return SIZE_SQUARES[word] ?? 1;
}

/**
 * A creature's picture, centred on its token and drawn at its size (a Large creature covers 2 × 2
 * squares). Weapons and wings reaching far out are cut at a circle, so neighbours stay visible.
 */
export function TokenPicture({ art, n, squares }: { art: LoadedArt; n: number; squares: number }) {
  const s = art.index.sprites[n];
  // Units per sprite pixel: the creature's squares over the picture's own squares.
  const k = squares / s.fw / s.u;
  return (
    <g className="token-pic" clipPath={`url(#token-clip-${Math.min(4, squares)})`}>
      <Sprite n={n} x={-s.cx * k} y={-s.cy * k} w={s.w * k} h={s.h * k} />
    </g>
  );
}

/** The circles token pictures are cut to, one per creature size (see TokenPicture). */
export function TokenClips() {
  return (
    <defs>
      {[1, 2, 3, 4].map((sq) => (
        <clipPath key={sq} id={`token-clip-${sq}`}>
          <circle r={0.62 * sq} />
        </clipPath>
      ))}
    </defs>
  );
}

/** The picture for a token, if the art has one. */
export function tokenSprite(art: LoadedArt | null, token: Token, state: Pick<RoomState, 'characters'>): number | null {
  if (!art) return null;
  return spriteFor(art, tokenKeys(token, state), 0, token.id);
}
