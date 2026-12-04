import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const version = JSON.parse(await readFile('package.json', 'utf8')).version;
const output = path.resolve('release/artifacts');
await mkdir(output, { recursive: true });
async function walk(dir) {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  return (await Promise.all(entries.map(entry => entry.isDirectory() ? walk(path.join(dir, entry.name)) : [path.join(dir, entry.name)]))).flat();
}
if (process.argv[2] === '--checksums') {
  const names = (await readdir(output)).filter(name => name !== 'SHA256SUMS.txt').sort();
  for (const label of ['windows-x64-portable', 'windows-x64-setup', 'macos-arm64', 'macos-x64', 'linux-x64', 'licenses']) {
    if (!names.some(name => name.includes(label))) throw new Error(`Missing release platform: ${label}`);
  }
  const checksums = [];
  for (const name of names) checksums.push(`${createHash('sha256').update(await readFile(path.join(output, name))).digest('hex')}  ${name}`);
  await writeFile(path.join(output, 'SHA256SUMS.txt'), checksums.join('\n') + '\n');
  console.log(checksums.join('\n'));
} else {
  const [target, label] = process.argv.slice(2);
  if (!target || !label) throw new Error('Usage: collect-release.mjs <target> <platform-label>');
  const releaseRoot = path.join('src-tauri/target', target, 'release');
  const bundles = await walk(path.join(releaseRoot, 'bundle'));
  let installerFiles = [];
  if (label.startsWith('windows')) {
    const installers = bundles.filter(file => file.endsWith('.exe'));
    if (installers.length !== 1) throw new Error(`Expected one NSIS installer, found ${installers.length}`);
    await mkdir('_tmp', {recursive:true});
    const extraction = await mkdtemp(path.resolve('_tmp/installer-notices-'));
    const sevenZip = path.join(process.env.ProgramFiles || 'C:/Program Files', '7-Zip', '7z.exe');
    execFileSync(existsSync(sevenZip) ? sevenZip : '7z', ['x', path.resolve(installers[0]), `-o${extraction}`, '-y'], {stdio:'inherit'});
    installerFiles = await walk(extraction);
  } else if (label.startsWith('linux')) {
    await mkdir('_tmp', {recursive:true});
    const extraction = await mkdtemp(path.resolve('_tmp/linux-notices-'));
    for (const extension of ['.deb', '.AppImage']) {
      const matches = bundles.filter(file => file.endsWith(extension));
      if (matches.length !== 1) throw new Error(`Expected one ${extension} package, found ${matches.length}`);
      const directory = path.join(extraction, extension.slice(1));
      await mkdir(directory);
      if (extension === '.deb') execFileSync('dpkg-deb', ['--extract', path.resolve(matches[0]), directory], {stdio:'inherit'});
      else execFileSync(path.resolve(matches[0]), ['--appimage-extract'], {cwd:directory, maxBuffer:16 * 1024 * 1024});
      const files = await walk(directory);
      if (!files.some(file => file.endsWith(path.join('licenses', 'DEPENDENCIES.json')))) throw new Error(`${extension} package omits license resources`);
      installerFiles.push(...files);
    }
  }
  const noticeFiles = JSON.parse(await readFile('license-files.json', 'utf8'));
  const installedFiles = [
    ...await walk(path.join(releaseRoot, 'licenses')),
    ...await walk(path.join(releaseRoot, 'bundle')),
    ...installerFiles,
  ];
  const noticeDirectories = [...new Set(installedFiles.filter(file => file.endsWith(path.join('licenses', 'DEPENDENCIES.json'))).map(file => path.dirname(file)))];
  if (!noticeDirectories.length) throw new Error('Built desktop application has no licenses directory');
  for (const directory of noticeDirectories) {
    for (const [name, source] of Object.entries(noticeFiles)) {
      const actual = await readFile(path.join(directory, name));
      const expected = await readFile(source);
      if (!actual.equals(expected)) throw new Error(`Bundled license differs from source: ${directory}/${name}`);
    }
    console.log(`Verified ${Object.keys(noticeFiles).length} rights files in ${directory}`);
  }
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
