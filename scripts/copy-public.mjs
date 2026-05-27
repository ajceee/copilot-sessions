// Copies public/ -> dist/public/ so pkg can snapshot it next to the bundle
import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = path.join(root, 'public');
const dst = path.join(root, 'dist', 'public');

await fs.rm(dst, { recursive: true, force: true });
await fs.mkdir(dst, { recursive: true });

async function copyDir(s, d) {
  await fs.mkdir(d, { recursive: true });
  for (const entry of await fs.readdir(s, { withFileTypes: true })) {
    const sp = path.join(s, entry.name);
    const dp = path.join(d, entry.name);
    if (entry.isDirectory()) await copyDir(sp, dp);
    else await fs.copyFile(sp, dp);
  }
}
await copyDir(src, dst);
console.log('Copied public/ -> dist/public/');
