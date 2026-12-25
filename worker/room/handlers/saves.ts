import type { CampaignSummary, Requests, World } from '../../../shared/protocol.ts';
import { cleanKey, cleanTitle, requireCampaign, requireMainDm, requireRole } from '../clean.ts';
import { updateIds } from '../ids.ts';
import { seatParty } from '../tokens.ts';
import { GameError, type Handlers } from '../types.ts';
import { applyWorld, emptyWorld, parseExport, worldOf } from '../world.ts';

/** Campaigns: opening, save points, backups, export and import. */
export const savesRequests = {
  'campaign:list': async (ctx) => {
    const { game, room, me, deviceId } = ctx;
    requireRole(me, 'dm');
    const keys = await game.dmIndex(deviceId).list();
    const summaries = await Promise.all(keys.map((k) => game.campaignStub(k).summary()));
    const campaigns = summaries.filter((c): c is CampaignSummary => !!c).sort((a, b) => b.updatedAt - a.updatedAt);
    return { campaigns, current: room.campaign?.key ?? null } satisfies Requests['campaign:list']['result'];
  },

  'campaign:create': async (ctx, msg) => {
    const { game, room, me, deviceId } = ctx;
    requireRole(me, 'dm');
    requireMainDm(me!);
    const name = cleanTitle(msg.name) || 'New campaign';
    const campaign = await game.createCampaign(name, emptyWorld());
    await game.dmIndex(deviceId).add(campaign.key);
    await game.loadCampaign(room, campaign.key);
    return { campaign } satisfies Requests['campaign:create']['result'];
  },

  'campaign:load': async (ctx, msg) => {
    const { game, room, me, deviceId } = ctx;
    requireRole(me, 'dm');
    requireMainDm(me!);
    await game.loadCampaign(room, cleanKey(msg.key));
    await game.dmIndex(deviceId).add(cleanKey(msg.key));
    return null;
  },

  'campaign:add': async (ctx, msg) => {
    const { game, me, deviceId } = ctx;
    requireRole(me, 'dm');
    const key = cleanKey(msg.key);
    const campaign = await game.campaignStub(key).summary();
    if (!campaign) throw new GameError('No campaign found with that key.');
    await game.dmIndex(deviceId).add(key);
    return { campaign } satisfies Requests['campaign:add']['result'];
  },

  'campaign:forget': async (ctx, msg) => {
    const { game, me, deviceId } = ctx;
    requireRole(me, 'dm');
    await game.dmIndex(deviceId).remove(cleanKey(msg.key));
    return null;
  },

  'campaign:rename': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    const campaign = requireCampaign(room);
    campaign.name = cleanTitle(msg.name) || campaign.name;
    await game.campaignStub(campaign.key).rename(campaign.name);
    return game.commit(room);
  },

  'campaign:snapshots': async (ctx) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    const snapshots = await game.campaignStub(requireCampaign(room).key).listSnapshots();
    return { snapshots } satisfies Requests['campaign:snapshots']['result'];
  },

  'campaign:snapshot': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    const name = cleanTitle(msg.name) || `Save point ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`;
    const snapshot = await game.campaignStub(requireCampaign(room).key).snapshot(name, worldOf(room), false);
    return { snapshot } satisfies Requests['campaign:snapshot']['result'];
  },

  'campaign:restore': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    requireMainDm(me!);
    const stub = game.campaignStub(requireCampaign(room).key);
    const world = await stub.getSnapshot(String(msg.snapshotId));
    if (!world) throw new GameError('Save point not found.');
    await updateIds(world);
    // Keep a safety copy of the current situation first, so a restore can be undone.
    await stub.snapshot('Before restoring a save point', worldOf(room), true);
    const oldIds = Object.keys(room.places);
    const dropped = applyWorld(room, world);
    game.replacedWorld(room, [...oldIds, ...dropped]);
    if (room.phase === 'playing') {
      seatParty(room);
    }
    return game.commit(room);
  },

  'campaign:delete-snapshot': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    await game.campaignStub(requireCampaign(room).key).deleteSnapshot(String(msg.snapshotId));
    return null;
  },

  'campaign:export': async (ctx) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    const data = await game.campaignStub(requireCampaign(room).key).exportAll();
    if (!data) throw new GameError('Campaign not found.');
    // (a file leaves the server: nothing older than device keys in it)
    await updateIds(data);
    return { data, name: data.name } satisfies Requests['campaign:export']['result'];
  },

  'campaign:backups': async (ctx) => {
    const { game, room, me } = ctx;
    requireRole(me, 'dm');
    const backups = await game.backups(requireCampaign(room).key).list();
    return { backups } satisfies Requests['campaign:backups']['result'];
  },

  'campaign:restore-backup': async (ctx, msg) => {
    const { game, room, me, deviceId } = ctx;
    requireRole(me, 'dm');
    requireMainDm(me!);
    const current = requireCampaign(room);
    const json = await game.backups(current.key).get(String(msg.backupId));
    if (!json) throw new GameError('Backup not found.');
    // A backup comes back as a copy, so nothing is overwritten.
    const data = parseExport(JSON.parse(json));
    const date = new Date(Number(JSON.parse(json).exportedAt) || Date.now()).toISOString().slice(0, 10);
    const campaign = await game.createCampaign(`${data.name} (backup ${date})`, data.world);
    const stub = game.campaignStub(campaign.key);
    for (const snap of data.snapshots.slice().reverse()) await stub.snapshot(snap.info.name, snap.world as World, snap.info.auto, snap.info.at);
    await game.dmIndex(deviceId).add(campaign.key);
    await game.loadCampaign(room, campaign.key);
    return { campaign } satisfies Requests['campaign:restore-backup']['result'];
  },

  'campaign:import': async (ctx, msg) => {
    const { game, room, me, deviceId } = ctx;
    requireRole(me, 'dm');
    requireMainDm(me!);
    const data = parseExport(msg.data);
    const campaign = await game.createCampaign(data.name, data.world);
    const stub = game.campaignStub(campaign.key);
    for (const snap of data.snapshots.slice().reverse()) {
      await stub.snapshot(snap.info.name, snap.world as World, snap.info.auto, snap.info.at);
    }
    await game.dmIndex(deviceId).add(campaign.key);
    await game.loadCampaign(room, campaign.key);
    return { campaign } satisfies Requests['campaign:import']['result'];
  },
} satisfies Handlers;
