import type { Requests } from '../../../shared/protocol.ts';
import { requireRole } from '../clean.ts';
import { hasCondition, hpOf } from '../rules.ts';
import { GameError, type Handlers } from '../types.ts';
import { attacksRequests } from './attacks.ts';
import { mapRequests } from './map.ts';

// Monsters of one kind take their turn together: each moves and attacks as the DM's list says.
// It is one request, so one undo takes it all back.

const MOST = 20;

export const togetherRequests = {
  'combat:together': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    const combat = room.combat;
    if (!combat?.together) throw new GameError('It is not the turn of a group.');
    const rows = (Array.isArray(msg.rows) ? msg.rows : []).slice(0, MOST);
    if (!rows.length || rows.some((r) => !combat.together!.includes(r?.attackerId) || !room.tokens[r.targetId] || !Array.isArray(r.attacks))) throw new GameError('Choose who attacks whom.');
    const hp = (id: string) => (room.tokens[id] && hpOf(room, room.tokens[id])?.current) ?? null;
    const targets = [...new Set(rows.map((r) => r.targetId))].map((id) => ({ id, before: hp(id), after: null as number | null }));
    const results: Requests['combat:together']['result']['rows'] = [];
    game.together = { id: crypto.randomUUID(), ids: combat.together };
    try {
      for (const r of rows) {
        const result: (typeof results)[number] = { attackerId: r.attackerId, targetId: r.targetId, hits: [] };
        results.push(result);
        try {
          if (r.moveTo) await mapRequests['token:move'](ctx, { id: msg.id, type: 'token:move', tokenId: r.attackerId, x: r.moveTo.x, y: r.moveTo.y });
          for (const a of r.attacks.slice(0, 6)) {
            const attacker = room.tokens[r.attackerId];
            // (an Opportunity Attack on the way may have brought it down, or the DM ended the fight)
            if (room.combat !== combat || !attacker || (hp(attacker.id) ?? 1) <= 0 || hasCondition(attacker, 'unconscious', 'dead')) {
              result.note = 'goes down on the way';
              break;
            }
            // Nobody hits someone who is already on the ground by accident: the DM can still do it by hand.
            if ((hp(r.targetId) ?? 1) <= 0) {
              result.note = 'stops: already down';
              break;
            }
            const { roll } = await attacksRequests['combat:attack'](ctx, {
              id: msg.id, type: 'combat:attack', attackerId: r.attackerId, targetId: r.targetId,
              label: a.label, toHit: a.toHit, damage: a.damage, damageBonus: a.damageBonus, damageType: a.damageType, melee: !!a.melee, ...(a.extra ? { extra: a.extra } : {}),
            });
            const o = roll.outcomes?.[0];
            result.hits.push({ total: roll.total, result: o?.result ?? 'miss', damage: o?.damage ?? 0 });
          }
        } catch (e) {
          // One that can't (a wall in the way) doesn't stop the others.
          if (!(e instanceof GameError)) throw e;
          result.note = e.message;
        }
      }
    } finally {
      game.together = null;
    }
    for (const t of targets) t.after = hp(t.id);
    await game.commit(room);
    return { rows: results, targets } satisfies Requests['combat:together']['result'];
  },
} satisfies Handlers;
