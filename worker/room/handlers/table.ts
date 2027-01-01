import { cleanHouse, cleanPlaying, cleanSound, num, requireRole } from '../clean.ts';
import { dailyLife } from '../places.ts';
import { DAY_NIGHT_MINUTES, passTime } from '../time.ts';
import { GameError } from '../types.ts';
import type { Handlers } from '../types.ts';

/** The Main Screen: calibration, camera, curtain; and the table's settings. */
export const tableRequests = {
  'table:calibrate': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm', 'table');
    const t = room.table;
    if (msg.pxPerMm !== undefined) t.pxPerMm = num(msg.pxPerMm, 0.5, 40);
    if (msg.hexMm !== undefined) t.hexMm = num(msg.hexMm, 10, 80);
    if (msg.calibrating !== undefined) t.calibrating = !!msg.calibrating;
    if (msg.done) {
      t.calibrating = false;
      t.calibrated = true;
    }
    return game.commit(room);
  },

  'table:viewport': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'table');
    room.table.viewport = { w: num(msg.w, 100, 20000), h: num(msg.h, 100, 20000) };
    // null: the Main Screen left the map (lobby, calibration), so the DM's frame stops showing an old view.
    if (msg.shown === null) room.table.shown = null;
    else if (msg.shown) room.table.shown = { x: num(msg.shown.x, -1e5, 1e5), y: num(msg.shown.y, -1e5, 1e5), scale: num(msg.shown.scale, 1, 1000) };
    // Only the game's own record changes (not the campaign): no campaign save needed.
    await game.save();
    game.broadcast(room);
    return null;
  },

  'sound:playing': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'table');
    const files = cleanPlaying(msg.playing);
    const next = files && { by: me!.id, files };
    if (JSON.stringify(next) === JSON.stringify(room.playing ?? null)) return null;
    room.playing = next;
    await game.save();
    // Only the DM's device can play along: the phones needn't hear of it.
    game.broadcast(room, undefined, 'dm');
    return null;
  },

  'view:set': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm', 'table');
    room.view = { x: num(msg.x, 0, room.board.w), y: num(msg.y, 0, room.board.h) };
    if (me!.role === 'dm') {
      room.table.camera = { ...room.table.camera, mode: 'directed', scale: msg.scale !== undefined ? num(msg.scale, 4, 300) : (room.table.camera?.scale ?? 40) };
    }
    return game.commit(room);
  },

  'view:mode': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    // The follow zoom stays with follow mode, so pulling back doesn't mean leaving it.
    const zoom = msg.zoom !== undefined ? num(msg.zoom, 0.25, 4) : room.table.camera?.zoom;
    room.table.camera = { mode: msg.mode === 'directed' ? 'directed' : 'auto', scale: room.table.camera?.scale ?? 40, ...(zoom !== undefined && { zoom }) };
    return game.commit(room);
  },

  'table:curtain': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    room.table.curtain = !!msg.on || undefined;
    return game.commit(room);
  },

  'table:flat': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    room.table.flat = !!msg.on || undefined;
    return game.commit(room);
  },

  'game:prep': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    room.table.prep = !!msg.on || undefined;
    return game.commit(room);
  },

  'campaign:settings': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    const s = msg.settings ?? {};
    const before = room.settings.time;
    room.settings = {
      ...room.settings,
      ...(typeof s.miniatures === 'boolean' ? { miniatures: s.miniatures } : {}),
      ...(typeof s.rollingDice === 'boolean' ? { rollingDice: s.rollingDice } : {}),
      ...(typeof s.fog === 'boolean' ? { fog: s.fog } : {}),
      ...(s.fogLook === 'land' || s.fogLook === 'open' ? { fogLook: s.fogLook } : {}),
      ...(typeof s.grid === 'boolean' ? { grid: s.grid } : {}),
      ...(s.time === 'day' || s.time === 'night' ? { time: s.time } : {}),
      ...(s.daylight === 'morning' || s.daylight === 'midday' || s.daylight === 'evening' ? { daylight: s.daylight } : {}),
      ...((['clear', 'rain', 'fog', 'snow'] as const).find((w) => w === s.weather) ? { weather: s.weather } : {}),
      ...(s.house && typeof s.house === 'object' ? { house: cleanHouse({ ...room.settings.house, ...s.house }) } : {}),
      ...(s.voices === 'dm' || s.voices === 'auto' ? { voices: s.voices } : {}),
      ...(s.sound && typeof s.sound === 'object' ? { sound: cleanSound({ ...room.settings.sound, ...s.sound }) } : {}),
    };
    if (s.time === 'day' || s.time === 'night' || s.daylight) dailyLife(game, room);
    // Day turning to night (or back): hours go by, and spells with a duration run out.
    if ((s.time === 'day' || s.time === 'night') && s.time !== before) passTime(game, room, DAY_NIGHT_MINUTES);
    return game.commit(room);
  },

  'time:pass': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    // Rounds count in a fight; letting minutes go by is for between fights.
    if (room.combat) throw new GameError('End the fight before letting time pass.');
    passTime(game, room, Math.round(num(msg.minutes, 1, 7 * 24 * 60)));
    return game.commit(room);
  },
} satisfies Handlers;
