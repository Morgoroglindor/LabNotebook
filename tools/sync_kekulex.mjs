// Copies Kekulex's web drawing app (Kekulex_project/mobile/www, RDKit.js included) into frontend/public/kekulex and
// appends the notebook bridge (tools/kekulex_bridge.js) to its app.js. Run after changing Kekulex's web code:
//     node tools/sync_kekulex.mjs            (KEKULEX_DIR moves the source folder)
// Kekulex itself is not changed. The copy is committed, so the server build does not need the Kekulex folder.
import { appendFileSync, cpSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(dirname(fileURLToPath(import.meta.url)));
const kekulex = process.env.KEKULEX_DIR || join(dirname(here), 'Kekulex_project');
const www = join(kekulex, 'mobile', 'www');
const out = join(here, 'frontend', 'public', 'kekulex');

if (!existsSync(join(www, 'app.js'))) { console.error(`No Kekulex web app at ${www}`); process.exit(1); }
if (!existsSync(join(www, 'rdkit', 'RDKit_minimal.wasm'))) {
  console.error('Kekulex has no www/rdkit yet: run "npm install" and "npm run prepare-web" in Kekulex_project/mobile');
  process.exit(1);
}
rmSync(out, { recursive: true, force: true });
cpSync(www, out, { recursive: true });
appendFileSync(join(out, 'app.js'), readFileSync(join(here, 'tools', 'kekulex_bridge.js'), 'utf8'));

let commit = '?', version = '?';
try { commit = execSync(`git -C "${kekulex}" log -1 --format="%h %s"`, { encoding: 'utf8' }).trim(); } catch { /* not a repository */ }
try { version = /__version__\s*=\s*['"]([^'"]+)/.exec(readFileSync(join(kekulex, 'version.py'), 'utf8'))[1]; } catch { /* none */ }
writeFileSync(join(out, 'ORIGIN.txt'),
  `Copied by tools/sync_kekulex.mjs from Kekulex_project/mobile/www\nversion ${version}\ncommit ${commit}\n` +
  'Do not edit: change Kekulex (or tools/kekulex_bridge.js), then run the sync again.\n');
console.log(`Kekulex ${version} copied to frontend/public/kekulex`);
