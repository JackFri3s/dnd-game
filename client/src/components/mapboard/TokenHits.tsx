// The see-through layer's creatures, and the marks that say (to taps and tests) what is drawn on the map.

import { coverText } from '../../../../shared/cover.ts';
import type { Point } from '../../../../shared/geometry.ts';
import type { Area, RoomState, Token } from '../../../../shared/protocol.ts';
import type { Step } from '../../../../shared/grid.ts';
import type { Stance } from '../../../../shared/stand.ts';
import type { OverlaySpec } from '../../board/overlay.ts';
import { unseenText, type useSight } from '../FogLayer.tsx';
import { StrikeNumbers } from '../Strikes.tsx';
import { U, box } from './helpers.ts';
import type { AreaPreview, Props, TokenInfo } from './types.ts';

/** The map itself, its grid and fog, the highlights and the spell areas. */
export function GroundMarks({
  state,
  camera,
  place,
  gridOn,
  fog,
  sight,
  highlight,
  local,
  localHighlight,
  posOf,
  areaShapes,
  preview,
  aimed,
}: Pick<Props, 'state' | 'camera' | 'fog' | 'localHighlight'> & {
  place: RoomState['place'];
  gridOn: boolean;
  sight: ReturnType<typeof useSight>;
  highlight: object | null;
  local: object | null;
  posOf: (t: Token) => Step;
  areaShapes: { area: Area; label: Point }[];
  preview: object | null;
  aimed: AreaPreview | null;
}) {
  return (
    <>
      <div className="map-area" style={box(0, 0, state.board.w, state.board.h)} data-testid="board" data-squares={state.board.w} data-place={place?.kind} data-biome={place?.context?.biome ?? 'woodland'} data-underground={place?.context?.underground} />
      {gridOn && camera.scale >= 10 && <div className="map-area" style={box(0, 0, Math.floor(state.board.w), Math.floor(state.board.h))} data-testid="grid" data-squares={Math.floor(state.board.w)} />}
      {fog && sight && place && <div className="map-mark" style={box(0, 0, state.board.w, state.board.h)} data-testid="fog" />}
      {[highlight, local].map((h, i) => {
        const t = h && state.tokens.find((x) => x.id === (i ? localHighlight : state.highlight)?.tokenId);
        return h && t ? <div key={i} className="map-mark" style={box(posOf(t).x - 0.5, posOf(t).y - 0.5, 1, 1)} data-testid={i ? 'local-highlight' : 'highlight'} /> : null;
      })}
      {areaShapes.map(({ area, label: at }) => (
        <div key={area.id} className="map-mark" style={box(at.x - 0.5, at.y, 1, 0.5)} data-testid={`area-${area.label}`}>
          {Date.now() - area.at < 4000 && <i data-testid="spell-effect" />}
        </div>
      ))}
      {preview && aimed && <div className="map-mark" style={box(aimed.origin.x - 0.5, aimed.origin.y - 0.5, 1, 1)} data-testid="area-preview" data-target={`${aimed.target.x},${aimed.target.y}`} />}
    </>
  );
}

type Taken = 'state' | 'chosen' | 'selectedTokenId' | 'canDrag' | 'currentTokenId' | 'coverMarks' | 'targets' | 'strikes' | 'bubbles';

export function TokenHits({
  state,
  spec,
  field,
  reacher,
  stanceOf,
  chosen,
  tokenInfo,
  selectedTokenId,
  canDrag,
  currentTokenId,
  onTokenPointerDown,
  onTokenPointerMove,
  onTokenPointerUp,
  onTokenPointerCancel,
  lit,
  coverMarks,
  targets,
  strikes,
  bubbles,
}: Pick<Props, Taken> & {
  spec: OverlaySpec;
  field: { squares: Set<string> } | null;
  reacher: Token | undefined;
  stanceOf: (t: Token) => Stance;
  tokenInfo: TokenInfo[];
  onTokenPointerDown: (e: React.PointerEvent, token: Token) => void;
  onTokenPointerMove: (e: React.PointerEvent, token: Token) => void;
  onTokenPointerUp: (e: React.PointerEvent, token: Token) => void;
  onTokenPointerCancel: () => void;
  lit: Props['inArea'];
}) {
  return (
    <>
      {spec.path && <div className="map-mark" style={box(spec.path.at.x - 0.5, spec.path.at.y - 0.5, 1, 1)} data-testid="move-path" />}
      {spec.distance && (
        <div className="map-mark" style={box(spec.distance.x - 0.5, spec.distance.y, 1, 0.5)} data-testid="move-distance">
          {spec.distance.lines.join(' · ')}
        </div>
      )}
      {field && <div className="map-mark" style={box(stanceOf(reacher!).x - 0.5, stanceOf(reacher!).y - 0.5, 1, 1)} data-testid="move-light" data-squares={field.squares.size} />}
      {chosen && 'at' in chosen && <div className="map-mark" style={box(chosen.at.x - 0.5, chosen.at.y - 0.5, 1, 1)} data-testid="chosen-spot" />}
      {tokenInfo.map(({ token, dragging, at, rotation, spells, out, conditionText, bloodied, why, pic, span }) => (
        <div
          key={token.id}
          className={`token ${token.kind} ${token.hidden ? 'hidden-token' : ''} ${selectedTokenId === token.id ? 'selected' : ''} ${dragging ? 'dragging' : ''} ${canDrag(token) ? 'draggable' : ''} ${currentTokenId === token.id ? 'current' : ''} ${out === 'out' ? 'down' : ''} ${out === 'dying' ? 'dying' : ''} ${out === 'stable' ? 'stable' : ''} ${chosen && 'tokenIds' in chosen && chosen.tokenIds.includes(token.id) ? 'chosen' : ''}`}
          style={box(at.x - span / 2, at.y - span / 2, span, span)}
          onPointerDown={(e) => onTokenPointerDown(e, token)}
          onPointerMove={(e) => onTokenPointerMove(e, token)}
          onPointerUp={(e) => onTokenPointerUp(e, token)}
          onPointerCancel={onTokenPointerCancel}
          data-testid={`token-${token.name}`}
          data-face={Math.round(at.a)}
          aria-label={token.name}
        >
          <i className="token-ring" />
          {pic !== null ? (
            <>
              <i className="token-pic" />
              <i className="token-ring-top" />
              <span className="token-tag">
                <span className="token-label" data-rotation={rotation}>
                  {token.label}
                </span>
              </span>
            </>
          ) : (
            <span className="token-label" data-rotation={rotation}>
              {token.label}
            </span>
          )}
          {out === 'dying' && <i className="dying-ring" data-testid={`dying-${token.name}`} />}
          {lit?.some((x) => x.id === token.id) && <i data-testid={`in-area-${token.name}`} />}
          {conditionText && <span className="condition-label">{conditionText}</span>}
          {bloodied && <span className="condition-label" data-testid={`bloodied-${token.name}`}>Bloodied</span>}
          {spells.length > 0 && (
            <span className="spell-mark" data-testid={`spells-${token.name}`} title={spells.map((x) => x.spell).join(', ')} />
          )}
          {coverMarks?.[token.id] ? <span className={`cover-mark cover-${coverMarks[token.id]}`} data-testid={`cover-${token.name}`} title={coverText(coverMarks[token.id])} /> : null}
          {targets?.[token.id] && <i data-testid={`target-${token.name}`} data-reach={targets[token.id]} />}
          {at.up ? <span className="wall-mark" data-testid={`on-wall-${token.name}`} title="Up on the wall" /> : null}
          {why && <span className="unseen-mark" data-testid={`unseen-${token.name}`} data-why={why} title={unseenText(why)} />}
        </div>
      ))}
      {spec.aims.map((a) => <div key={a.id} className="map-mark" style={box(a.to.x - 0.5, a.to.y - 0.5, 1, 1)} data-testid="aim-line" />)}
      {strikes && <StrikeNumbers strikes={strikes} tokens={state.tokens} at={stanceOf} unit={U} />}
      {bubbles &&
        Object.keys(bubbles).map((id) => {
          const t = state.tokens.find((x) => x.id === id);
          return t ? <div key={id} className="map-mark" style={box(t.x - 0.5, t.y - 1.2, 1, 0.6)} data-testid={`bubble-${t.name}`} /> : null;
        })}
    </>
  );
}
