import { idOfOld, isPublicId } from '../devices.ts';

// Games, campaigns, save points and backup files from before device keys name people by an older
// kind of id. They are brought up to date whenever they are read, so everyone keeps what is theirs.

/** Where a person is named. */
const FIELDS = new Set(['ownerId', 'byId', 'placedBy']);
/** Not people: a roll by the DM's side or a trap. */
const NOBODY = new Set(['', 'dm', 'trap']);
/** The big parts of a map: nobody is named there (`parked`, the tokens that stayed behind, is read). */
const SKIP = new Set(['features', 'walls', 'entrances', 'npcs', 'explored']);

type Tree = Record<string, unknown>;

function visit(v: unknown, see: (o: Tree) => void) {
  if (!v || typeof v !== 'object') return;
  if (!Array.isArray(v)) see(v as Tree);
  for (const [k, x] of Object.entries(v)) if (!SKIP.has(k)) visit(x, see);
}

/** Updates the ids in `data` itself. Whether there were any to update. */
export async function updateIds(data: unknown): Promise<boolean> {
  const old = new Set<string>();
  visit(data, (o) => {
    for (const k of FIELDS) if (typeof o[k] === 'string' && !NOBODY.has(o[k]) && !isPublicId(o[k])) old.add(o[k]);
  });
  if (!old.size) return false;
  const now = new Map(await Promise.all([...old].map(async (id) => [id, await idOfOld(id)] as const)));
  visit(data, (o) => {
    for (const k of FIELDS) if (now.has(o[k] as string)) o[k] = now.get(o[k] as string);
  });
  return true;
}

interface People {
  tableId: string;
  members: Record<string, { id: string }>;
  keptOut?: { id: string }[];
  playing?: { by: string } | null;
}

/** The same for a whole game, with the people in it (and those the DM keeps out). */
export async function updateRoomIds(room: People): Promise<boolean> {
  const changed = await updateIds(room);
  const now = async (id: string) => (isPublicId(id) ? id : idOfOld(id));
  for (const p of [...Object.values(room.members), ...(room.keptOut ?? [])]) p.id = await now(p.id);
  room.members = Object.fromEntries(Object.values(room.members).map((m) => [m.id, m]));
  room.tableId = await now(room.tableId);
  if (room.playing) room.playing.by = await now(room.playing.by);
  return changed;
}
