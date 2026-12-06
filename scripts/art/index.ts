// Lists every picture in the Forgotten Adventures packs: its category, name, size in squares
// and pixel size. Only names and numbers are written (to art-build/, never committed).
//
//   node --experimental-strip-types scripts/art/index.ts <folder with the unpacked packs>
//
// The folder is searched (a few levels deep) for FA_Assets_Webp (mapmaking) and FA_Tokens_Webp.

import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, imageSize, type PackFile } from './pack.ts';

export const BUILD_DIR = resolve(import.meta.dirname, '../../art-build');
export const PACK_INDEX = join(BUILD_DIR, 'pack-index.json');

export interface PackIndex {
  made: string;
  roots: { core: string | null; tokens: string | null };
  files: PackFile[];
}

/** Finds a folder by name, at most `depth` levels below `dir`. */
function findDir(dir: string, name: string, depth: number): string | null {
  if (!existsSync(dir)) return null;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (!e.isDirectory()) continue;
    if (e.name === name) return join(dir, e.name);
  }
  if (depth <= 0) return null;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (!e.isDirectory()) continue;
    const found = findDir(join(dir, e.name), name, depth - 1);
    if (found) return found;
  }
  return null;
}

/** Every image file under `root`, in a stable order. */
function walk(root: string): string[] {
  const out: string[] = [];
  const visit = (dir: string) => {
    const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const e of entries) {
      const p = join(dir, e.name);
      if (e.isDirectory()) visit(p);
      else if (/\.(webp|png|jpe?g)$/i.test(e.name)) out.push(p);
    }
  };
  visit(root);
  return out;
}

export function indexPacks(folder: string): PackIndex {
  const roots = { core: findDir(folder, 'FA_Assets_Webp', 3), tokens: findDir(folder, 'FA_Tokens_Webp', 3) };
  const files: PackFile[] = [];
  for (const pack of ['core', 'tokens'] as const) {
    const root = roots[pack];
    if (!root) continue;
    for (const file of walk(root)) {
      const path = relative(root, file).split(sep).join('/');
      files.push(describe(pack, path, imageSize(file)));
    }
  }
  return { made: new Date().toISOString(), roots, files };
}

// Run from the command line (not when imported by the other scripts or tests).
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const folder = process.argv[2];
  if (!folder || !statSync(folder, { throwIfNoEntry: false })?.isDirectory()) {
    console.error('Usage: node --experimental-strip-types scripts/art/index.ts <folder with the unpacked packs>');
    process.exit(1);
  }
  const index = indexPacks(resolve(folder));
  if (!index.roots.core && !index.roots.tokens) {
    console.error('No FA_Assets_Webp or FA_Tokens_Webp folder found there.');
    process.exit(1);
  }
  mkdirSync(BUILD_DIR, { recursive: true });
  writeFileSync(PACK_INDEX, JSON.stringify(index));
  const count = (p: string) => index.files.filter((f) => f.pack === p).length;
  console.log(`Indexed ${count('core')} mapmaking pictures and ${count('tokens')} tokens → ${relative(process.cwd(), PACK_INDEX)}`);
}
