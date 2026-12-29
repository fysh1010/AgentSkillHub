import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const tauri = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8'));
const cargo = readFileSync('src-tauri/Cargo.toml', 'utf8').match(/^version = "([^"]+)"/m)?.[1];
if (pkg.version !== tauri.version || pkg.version !== cargo) throw new Error('Package, Tauri and Cargo versions must match');
if (process.env.GITHUB_REF_TYPE === 'tag' && process.env.GITHUB_REF_NAME !== `v${pkg.version}`) throw new Error('Release tag must match package version');
execFileSync(process.execPath, [path.resolve('node_modules/vue-tsc/bin/vue-tsc.js'), '--noEmit'], { stdio: 'inherit' });
execFileSync(process.execPath, ['scripts/check-repository.mjs'], { stdio: 'inherit' });
for (const name of ['mcp-command', 'mcp-market-installation', 'skill-categories', 'market-categories', 'agent-status', 'markdown', 'translation-queue', 'overlay-stack', 'assignment-plan', 'selectors', 'route', 'setup-checklist', 'deploy-mode']) {
  execFileSync(process.execPath, ['--experimental-strip-types', `scripts/test-${name}.mjs`], { stdio: 'inherit' });
}
