import type { Requests } from '../../../shared/protocol.ts';
import { GameError, type Handlers } from '../types.ts';

/** The art from the packs: a pass to download it, for anyone in the game (see worker/art.ts). */
export const artRequests = {
  'art:ticket': async (ctx) => {
    const { game, me, clientId } = ctx;
    // Only members of this game (players, the DM, the Main Screen): not someone just looking in.
    if (!me) throw new GameError('Not allowed.');
    if (!game.artOn) return { ticket: null } satisfies Requests['art:ticket']['result'];
    return { ticket: await game.newArtTicket(clientId) } satisfies Requests['art:ticket']['result'];
  },
} satisfies Handlers;
