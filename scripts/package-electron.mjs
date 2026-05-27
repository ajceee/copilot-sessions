// Manually package the Electron app for Windows without electron-builder.
// Avoids the winCodeSign symlink-extraction issue on Windows w/o admin.
//
// Output:  dist-app/win-unpacked/
//   ├── Copilot Sessions.exe   (renamed electron.exe)
//   ├── *.dll, *.pak, locales/, resources/
//   └── resources/app/         (our source)
//
// Run with:  node scripts/package-electron.mjs

import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const electronDist = path.join(root, 'node_modules', 'electron', 'dist');
const out = path.join(root, 'dist-app', 'win-unpacked');
const appDir = path.join(out, 'resources', 'app');

const APP_NAME = 'Copilot Sessions';

const INCLUDE = [
  'electron',
  'lib',
  'public',
  'server.js',
  'package.json',
];

// Express + its full transitive closure for prod
const PROD_DEPS = await collectProdDeps(root);

async function collectProdDeps(pkgRoot) {
  const visited = new Set();
  async function walk(dir) {
    let pkg;
    try { pkg = JSON.parse(await fs.readFile(path.join(dir, 'package.json'), 'utf8')); }
    catch { return; }
    const deps = Object.keys(pkg.dependencies || {});
    for (const d of deps) {
      if (visited.has(d)) continue;
      visited.add(d);
      // Try nested first, then root node_modules
      const candidates = [
        path.join(dir, 'node_modules', d),
        path.join(pkgRoot, 'node_modules', d),
      ];
      for (const c of candidates) {
        try { await fs.access(c); await walk(c); break; } catch {}
      }
    }
  }
  // Start from our root package's prod deps
  await walk(pkgRoot);
  return [...visited];
}

async function copyDir(src, dst, filter = () => true) {
  await fs.mkdir(dst, { recursive: true });
  for (const entry of await fs.readdir(src, { withFileTypes: true })) {
    const sp = path.join(src, entry.name);
    const dp = path.join(dst, entry.name);
    if (!filter(sp, entry)) continue;
    if (entry.isSymbolicLink()) {
      try {
        const target = await fs.readlink(sp);
        await fs.symlink(target, dp);
      } catch {
        // Fall back to copying the resolved file
        try { await fs.copyFile(sp, dp); } catch {}
      }
    } else if (entry.isDirectory()) {
      await copyDir(sp, dp, filter);
    } else {
      await fs.copyFile(sp, dp);
    }
  }
}

async function rmrf(p) {
  await fs.rm(p, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
}

console.log('Cleaning', out);
await rmrf(path.join(root, 'dist-app'));

console.log('Copying Electron runtime');
await copyDir(electronDist, out);

// Rename electron.exe to our app name
const exeSrc = path.join(out, 'electron.exe');
const exeDst = path.join(out, `${APP_NAME}.exe`);
try {
  await fs.rename(exeSrc, exeDst);
} catch (e) {
  // If rename fails, copy then delete
  await fs.copyFile(exeSrc, exeDst);
  await fs.unlink(exeSrc);
}

// Drop default_app.asar that ships with electron (so our app loads instead)
await rmrf(path.join(out, 'resources', 'default_app.asar'));

console.log('Copying app sources');
await fs.mkdir(appDir, { recursive: true });
for (const item of INCLUDE) {
  const sp = path.join(root, item);
  const dp = path.join(appDir, item);
  const stat = await fs.stat(sp);
  if (stat.isDirectory()) await copyDir(sp, dp);
  else await fs.copyFile(sp, dp);
}

// Copy production node_modules
const nmDst = path.join(appDir, 'node_modules');
await fs.mkdir(nmDst, { recursive: true });
console.log(`Copying ${PROD_DEPS.length} production deps`);
for (const dep of PROD_DEPS) {
  const sp = path.join(root, 'node_modules', dep);
  const dp = path.join(nmDst, dep);
  try {
    await copyDir(sp, dp, (p, ent) => {
      // Trim cruft
      if (ent.isDirectory() && (ent.name === 'test' || ent.name === 'tests' || ent.name === '.github')) return false;
      if (ent.isFile() && /\.(md|markdown|map|ts)$/i.test(ent.name)) return false;
      return true;
    });
  } catch (e) {
    console.warn(`  skip ${dep}: ${e.message}`);
  }
}

console.log(`\nDone. App folder: ${out}`);
console.log(`Run:   "${exeDst}"`);
