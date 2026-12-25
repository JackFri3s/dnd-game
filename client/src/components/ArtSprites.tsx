import { memo } from 'react';
import type { CoatRef } from '../board/coat.ts';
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
export function Sprite({ n, x, y, w, h, rotate, opacity, coat }: { n: number; x: number; y: number; w: number; h: number; rotate?: string; opacity?: number; coat?: CoatRef }) {
  return <use data-coat={coat} href={`#${spriteId(n)}`} x={x} y={y} width={w} height={h} transform={rotate} opacity={opacity} />;
}

/** The things a token's picture can come from, best first (see shared/art.ts keys). */
function tokenKeys(token: Token, state: Pick<RoomState, 'characters'>): string[] {
  if (token.kind === 'monster') return token.stats?.monster ? [monsterKey(token.stats.monster)] : [];
  // (a person with a job looks like it even with ordinary people's numbers; a summoned creature looks like itself)
  if (token.kind === 'npc') return token.stats?.monster && !token.look ? [monsterKey(token.stats.monster)] : [npcKey(token.look ?? 'villager'), npcKey('villager')];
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

/** The picture for a token, if the art has one. */
export function tokenSprite(art: LoadedArt | null, token: Token, state: Pick<RoomState, 'characters'>): number | null {
  if (!art) return null;
  return spriteFor(art, tokenKeys(token, state), 0, token.id);
}
