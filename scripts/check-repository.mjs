import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const read = name => readFileSync(path.join(root, name), 'utf8');
const hash = content => createHash('sha256').update(content).digest('hex');
for (const name of ['README.md', 'README.en.md', 'LICENSE', 'CONTRIBUTING.md', 'CODE_OF_CONDUCT.md', 'SECURITY.md', 'SUPPORT.md', 'CHANGELOG.md', 'COPYRIGHT.md', 'THIRD_PARTY_NOTICES.md', 'THIRD_PARTY_LICENSES.txt', '.github/PULL_REQUEST_TEMPLATE.md', '.github/CODEOWNERS', '.github/dependabot.yml', '.github/ISSUE_TEMPLATE/bug.yml', '.github/ISSUE_TEMPLATE/feature.yml', '.github/ISSUE_TEMPLATE/compatibility.yml', '.github/ISSUE_TEMPLATE/rights.yml', '.github/workflows/ci.yml', '.github/workflows/release.yml']) {
  assert(existsSync(name) && read(name).trim(), `Missing repository document: ${name}`);
}

function markdownFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(directory, entry.name);
    return entry.isDirectory() ? markdownFiles(file) : file.endsWith('.md') ? [file] : [];
  });
}
const docs = [...readdirSync(root).filter(name => name.endsWith('.md')).map(name => path.join(root, name)), ...['docs', '.github', 'public/agent-icons'].flatMap(markdownFiles)];
for (const file of docs) {
  for (const match of readFileSync(file, 'utf8').matchAll(/!?\[[^\]]*\]\(([^)]+)\)/g)) {
    const href = match[1].split(/\s+"/)[0].replace(/^<|>$/g, '');
    if (/^(https?:|mailto:|#)/i.test(href)) continue;
    const target = path.resolve(path.dirname(file), decodeURIComponent(href.split(/[?#]/)[0]));
    assert(target.startsWith(root + path.sep) && existsSync(target), `Broken local link in ${path.relative(root, file)}: ${href}`);
  }
}

const sources = JSON.parse(read('docs/ASSET_SOURCES.json'));
const actualAssets = readdirSync('public/agent-icons').filter(name => /\.(svg|png)$/.test(name)).map(name => `public/agent-icons/${name}`).sort();
assert.deepEqual(sources.assets.map(asset => asset.file).sort(), actualAssets, 'Every shipped Agent image needs a provenance record');
for (const asset of sources.assets) {
  const content = asset.file.endsWith('.svg') ? Buffer.from(read(asset.file).replace(/\r\n/g, '\n')) : readFileSync(asset.file);
  assert.equal(hash(content), asset.sha256, `Asset hash changed: ${asset.file}`);
  if (/^https:\/\/github\.com\/[^/]+\/[^/]+\/blob\/[a-f0-9]{40}\//.test(asset.source)) {
    const blob = createHash('sha1').update(`blob ${content.length}\0`).update(content).digest('hex');
    assert.equal(blob, asset.upstream_blob_sha1, `Asset differs from recorded upstream blob: ${asset.file}`);
  } else {
    assert(/^https:\/\//.test(asset.source), `Asset needs a verifiable source URL: ${asset.file}`);
    assert(asset.derived_from || asset.license_file === 'public/agent-icons/BRAND-NOTICES.md', `Modified or official brand asset needs derivation or brand notice: ${asset.file}`);
  }
  assert(asset.license && existsSync(asset.license_file), `Asset license missing: ${asset.file}`);
}
for (const name of sources.excluded_unverified_assets) assert(!existsSync(`public/agent-icons/${name}`), `Unverified asset was reintroduced: ${name}`);

const inventory = JSON.parse(read('docs/DEPENDENCIES.json'));
for (const [file, expected] of Object.entries(inventory.lock_sha256)) assert.equal(hash(read(file).replace(/\r\n/g, '\n')), expected, `Regenerate license notices after changing ${file}`);
const texts = read('THIRD_PARTY_LICENSES.txt');
assert.equal(hash(texts.replace(/\r\n/g, '\n')), inventory.license_texts_sha256, 'Dependency license texts changed; regenerate notices from locked sources');
for (const dependency of inventory.packages) {
  assert(dependency.license_expression && dependency.license_files.length && dependency.source_archive, `Incomplete dependency notice: ${dependency.id}`);
  for (const file of dependency.license_files) assert(texts.includes(`License / copyright / notice text: ${file.sha256}`), `Dependency license text missing: ${dependency.id}`);
}
const cargoPackages = [...read('src-tauri/Cargo.lock').matchAll(/\[\[package\]\]\s+name = "([^"]+)"\s+version = "([^"]+)"/g)].filter(match => match[1] !== 'agentskillhub').map(match => `cargo:${match[1]}@${match[2]}`).sort();
assert.deepEqual(inventory.packages.filter(item => item.ecosystem === 'cargo').map(item => item.id).sort(), cargoPackages, 'Cargo license inventory must cover the lockfile');
const npmPackages = Object.entries(JSON.parse(read('package-lock.json')).packages).filter(([location, item]) => location && !item.dev && !item.link).map(([location, item]) => `npm:${item.name || location.split('node_modules/').at(-1)}@${item.version}`).sort();
assert.deepEqual(inventory.packages.filter(item => item.ecosystem === 'npm').map(item => item.id).sort(), npmPackages, 'npm runtime license inventory must cover the lockfile');

const files = JSON.parse(read('license-files.json'));
const resources = JSON.parse(read('src-tauri/tauri.conf.json')).bundle.resources;
for (const [destination, source] of Object.entries(files)) {
  assert(existsSync(source), `Missing distributed notice: ${source}`);
  assert.equal(resources[`../${source}`], `licenses/${destination}`, `Installer omits notice: ${source}`);
}
console.log(`Repository check: ${docs.length} Markdown files, ${actualAssets.length} attributed icons, ${inventory.packages.length} dependency notices, ${Object.keys(files).length} bundled rights files`);
