import { DurableObject } from 'cloudflare:workers';
import { CLOSE_NO_ROOM, CLOSE_REPLACED, type ClientMessage, type RoomState } from '../../shared/protocol.ts';
import { Game, send } from './game.ts';
import { attemptRequests } from './handlers/attempts.ts';
import { artRequests } from './handlers/art.ts';
import { attacksRequests } from './handlers/attacks.ts';
import { charactersRequests } from './handlers/characters.ts';
import { combatRequests } from './handlers/combat.ts';
import { doorsRequests } from './handlers/doors.ts';
import { mapRequests } from './handlers/map.ts';
import { restRequests } from './handlers/rest.ts';
import { savesRequests } from './handlers/saves.ts';
import { sessionRequests } from './handlers/session.ts';
import { storyRequests } from './handlers/story.ts';
import { tableRequests } from './handlers/table.ts';
import { togetherRequests } from './handlers/together.ts';
import { worldRequests } from './handlers/world.ts';
import { forPlayers } from './players.ts';
import { GameError, type AllHandlers, type Attachment, type Ctx } from './types.ts';
import { UNDOABLE, undoSnapshot } from './undo.ts';
import { withDefaults } from './world.ts';

/** Every request a device can make, and the function that handles it. */
const HANDLERS: AllHandlers = {
  ...sessionRequests,
  ...tableRequests,
  ...mapRequests,
  ...doorsRequests,
  ...combatRequests,
  ...attacksRequests,
  ...charactersRequests,
  ...restRequests,
  ...worldRequests,
  ...storyRequests,
  ...savesRequests,
  ...artRequests,
  ...attemptRequests,
  ...togetherRequests,
};

// The build this server is (vite.config.ts), the same as its screens.
declare const __APP_VERSION__: string;

/** What has to wait while someone decides on a Reaction. */
const HELD = new Set<ClientMessage['type']>(['combat:next', 'combat:together', 'combat:attack', 'combat:save', 'combat:act', 'combat:cast', 'combat:casting', 'spell:effect', 'spell:missile', 'combat:heal', 'combat:concentrate', 'combat:use', 'combat:second-wind', 'spell:weapon', 'spell:summon', 'spell:revive', 'item:use', 'area:add', 'token:move', 'dm:undo']);

/**
 * One game. Every device in the game holds a WebSocket to the same GameRoom,
 * which keeps the game's state and saves it in its own storage, so a game
 * survives restarts and can be resumed later.
 */
export class GameRoom extends DurableObject<Env> {
  private game = new Game(this.ctx, this.env);

  // ---------- called by the Worker ----------

  /** Creates the game. Returns false if this code is already used. */
  async init(code: string, tableId: string): Promise<boolean> {
    if (await this.game.load()) return false;
    await this.game.create(
      withDefaults({
        code,
        tableId,
        createdAt: Date.now(),
        members: {
          [tableId]: { id: tableId, role: 'table', name: 'Main Screen', seat: null, color: '' },
        },
      }),
    );
    return true;
  }

  /** Whether this game exists (used to stop people guessing codes). */
  async exists(): Promise<boolean> {
    return !!(await this.game.load());
  }

  async getState(): Promise<RoomState | null> {
    const room = await this.game.load();
    return room ? forPlayers(this.game.state(room), room, this.game.partySight(room)) : null;
  }

  /** A handout's picture, for /api/rooms/:code/images/:id. */
  async image(id: string): Promise<string | null> {
    const room = await this.game.load();
    if (!room?.campaign || !room.handouts?.some((h) => h.image === id)) return null;
    return this.game.campaignStub(room.campaign.key).getImage(id);
  }

  /** Whether a pass for the art files is good (for /api/art/<file>, see worker/art.ts). */
  async artAllowed(ticket: string): Promise<boolean> {
    return this.game.artTicketOk(ticket);
  }

  /** Someone typed a player's code on their other device: who they are there from now on (see carry.ts). */
  async carry(code: string): Promise<{ clientId: string; name: string } | null> {
    if (!(await this.game.load())) return null;
    const member = await this.game.takeCarry(code);
    return member && { clientId: member.id, name: member.name };
  }

  /** WebSocket connections arrive here. */
  async fetch(request: Request): Promise<Response> {
    const clientId = new URL(request.url).searchParams.get('clientId') ?? '';
    const { 0: client, 1: server } = new WebSocketPair();
    if (!clientId || clientId.length > 100 || !(await this.game.load())) {
      // Not kept by the game (there is none): a plain accept, so the device really gets
      // this close (a hibernating socket closed this early was never told, and waited forever).
      server.accept();
      server.close(CLOSE_NO_ROOM, 'No game found with this code.');
      return new Response(null, { status: 101, webSocket: client });
    }
    // Hibernation API: the game can sleep between messages without dropping connections.
    this.ctx.acceptWebSocket(server, [clientId]);
    server.serializeAttachment({ clientId } satisfies Attachment);
    // First of all: which version runs here, so an older page notices (client/src/update.ts).
    send(server, { type: 'version', version: __APP_VERSION__ });
    // The same device opened the game again (e.g. a second tab): the old one stops.
    for (const old of this.ctx.getWebSockets(clientId)) {
      if (old !== server) old.close(CLOSE_REPLACED, 'Opened on another tab or device.');
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  // ---------- WebSocket events ----------

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    let msg: ClientMessage;
    try {
      msg = JSON.parse(typeof raw === 'string' ? raw : new TextDecoder().decode(raw));
    } catch {
      return;
    }
    if (typeof msg?.id !== 'number') return;
    const { clientId } = ws.deserializeAttachment() as Attachment;
    // Waiting for someone's real dice or Reaction can take a while: say so, or the asker gives up.
    const busy = setInterval(() => send(ws, { type: 'busy', id: msg.id }), 4000);
    try {
      // The DM's changes can be undone: remember what they changed.
      const room = await this.game.load();
      const before = room && room.members[clientId]?.role === 'dm' && UNDOABLE.has(msg.type) ? undoSnapshot(room, msg) : null;
      const data = await this.handle(ws, clientId, msg);
      if (before && this.game.room) await this.game.recordUndo(this.game.room, before);
      send(ws, { type: 'reply', id: msg.id, ok: true, data });
    } catch (err) {
      if (!(err instanceof GameError)) console.error(err);
      const error = err instanceof GameError ? err.message : 'Something went wrong on the server.';
      send(ws, { type: 'reply', id: msg.id, ok: false, error });
    } finally {
      clearInterval(busy);
    }
  }

  async webSocketClose(ws: WebSocket) {
    const room = await this.game.load();
    this.game.checkAsks(ws);
    const { clientId } = ws.deserializeAttachment() as Attachment;
    if (room) this.game.showAim(room, { id: clientId }, null);
    if (room) this.game.broadcast(room, ws);
  }

  async webSocketError(ws: WebSocket) {
    await this.webSocketClose(ws);
  }

  async alarm() {
    if (this.ctx.getWebSockets().length > 0) {
      await this.game.scheduleCleanup();
      return;
    }
    await this.ctx.storage.deleteAll();
    this.game.room = null;
  }

  /** Checks who is asking and hands the request to its handler (see handlers/). */
  private async handle(ws: WebSocket, clientId: string, msg: ClientMessage): Promise<unknown> {
    const room = await this.game.load();
    if (!room) throw new GameError('This game no longer exists.');
    if (!Object.hasOwn(HANDLERS, msg.type)) throw new GameError('Unknown request.');
    // The fight stands still while someone decides on a Reaction (answering it, or going on, is never held up).
    if (HELD.has(msg.type) && room.combat && this.game.held()) throw new GameError('Wait a moment: someone is deciding on a Reaction. (The DM can go on without it.)');
    const ctx: Ctx = { game: this.game, room, me: room.members[clientId], clientId, ws };
    return (HANDLERS[msg.type] as (ctx: Ctx, msg: ClientMessage) => Promise<unknown>)(ctx, msg);
  }
}
