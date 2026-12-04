import { createHash } from 'node:crypto';
import { copyFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const version = JSON.parse(await readFile('package.json', 'utf8')).version;
const output = path.resolve('release/artifacts');
await mkdir(output, { recursive: true });
async function walk(dir) {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  return (await Promise.all(entries.map(entry => entry.isDirectory() ? walk(path.join(dir, entry.name)) : [path.join(dir, entry.name)]))).flat();
}
if (process.argv[2] === '--checksums') {
  const names = (await readdir(output)).filter(name => !name.endsWith('.txt')).sort();
  for (const label of ['windows-x64-portable', 'windows-x64-setup', 'macos-arm64', 'macos-x64', 'linux-x64']) {
    if (!names.some(name => name.includes(label))) throw new Error(`Missing release platform: ${label}`);
  }
  const checksums = [];
  for (const name of names) checksums.push(`${createHash('sha256').update(await readFile(path.join(output, name))).digest('hex')}  ${name}`);
  await writeFile(path.join(output, 'SHA256SUMS.txt'), checksums.join('\n') + '\n');
  console.log(checksums.join('\n'));
} else {
  const [target, label] = process.argv.slice(2);
  if (!target || !label) throw new Error('Usage: collect-release.mjs <target> <platform-label>');
  const bundles = await walk(path.join('src-tauri/target', target, 'release/bundle'));
  const extensions = label.startsWith('windows') ? ['.exe'] : label.startsWith('macos') ? ['.dmg'] : ['.deb', '.AppImage'];
  for (const extension of extensions) {
    const matches = bundles.filter(file => file.endsWith(extension));
    if (matches.length !== 1) throw new Error(`Expected one ${extension} package, found ${matches.length}`);
    const suffix = label.startsWith('windows') ? `${label}-setup` : label;
    await copyFile(matches[0], path.join(output, `AgentSkillHub-v${version}-${suffix}${extension}`));
  }
  if (label.startsWith('windows')) await copyFile(`release/AgentSkillHub-v${version}-portable.zip`, path.join(output, `AgentSkillHub-v${version}-windows-x64-portable.zip`));
  console.log(await readdir(output));
}
