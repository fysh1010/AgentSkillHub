"""Generate redistributable notices from locked Cargo sources and installed npm runtime packages.

Run npm ci, then:
  cargo metadata --manifest-path src-tauri/Cargo.toml --locked --format-version 1 > cargo-metadata.json
  python scripts/generate-license-notices.py --metadata cargo-metadata.json
No dependency code or build script is executed by this generator.
"""
import argparse
import hashlib
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def license_files(directory, explicit=None):
    files = []
    for entry in sorted(directory.iterdir()):
        if not re.match(r'(?i)^(licen[sc]e|copying|copyright|notice)', entry.name):
            continue
        if entry.is_file():
            files.append(entry)
        elif entry.is_dir() and not entry.is_symlink():
            files.extend(path for path in sorted(entry.rglob('*')) if path.is_file() and not path.is_symlink())
    if explicit:
        path = (directory / explicit).resolve()
        if not path.is_relative_to(directory.resolve()):
            raise ValueError('License file escapes package: ' + str(explicit))
        if path not in files:
            files.append(path)
    return files


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--metadata', required=True, type=Path)
    args = parser.parse_args()
    metadata = json.loads(args.metadata.read_text(encoding='utf-8-sig'))
    overrides = json.loads((ROOT / 'licenses/overrides.json').read_text(encoding='utf-8'))
    packages, texts, missing = [], {}, []

    def record(ecosystem, name, version, expression, directory, repository=None, explicit=None, archive=None):
        package_id = f'{ecosystem}:{name}@{version}'
        files = []
        candidates = [(file, file.relative_to(directory).as_posix(), None) for file in license_files(directory, explicit)]
        if not candidates:
            for entry in overrides.get(package_id, {}).get('files', []):
                file = (ROOT / entry['file']).resolve()
                if not file.is_relative_to(ROOT / 'licenses'):
                    raise ValueError('Override escapes licenses directory')
                raw = file.read_bytes().replace(b'\r\n', b'\n')
                if hashlib.sha256(raw).hexdigest() != entry['sha256']:
                    raise ValueError('Upstream notice hash mismatch: ' + entry['file'])
                candidates.append((file, entry['file'], entry['source']))
        for file, filename, source in candidates:
            text = file.read_text(encoding='utf-8-sig').replace('\r\n', '\n').rstrip() + '\n'
            digest = hashlib.sha256(text.encode()).hexdigest()
            texts[digest] = text
            files.append({'path': filename, 'sha256': digest, **({'source': source} if source else {})})
        if not files or not expression:
            missing.append(package_id)
        packages.append({'id': package_id, 'ecosystem': ecosystem, 'name': name, 'version': version,
                         'license_expression': expression, 'repository': repository, 'source_archive': archive, 'license_files': files})

    for package in sorted(metadata['packages'], key=lambda item: (item['name'], item['version'])):
        if package['id'] in metadata['workspace_members']:
            continue
        record('cargo', package['name'], package['version'], package.get('license'),
               Path(package['manifest_path']).parent, package.get('repository'), package.get('license_file'),
               f"https://static.crates.io/crates/{package['name']}/{package['name']}-{package['version']}.crate")

    lock = json.loads((ROOT / 'package-lock.json').read_text(encoding='utf-8'))
    for location, item in sorted(lock['packages'].items()):
        if not location or item.get('dev') or item.get('link'):
            continue
        directory = ROOT / location
        package = json.loads((directory / 'package.json').read_text(encoding='utf-8'))
        repository = package.get('repository')
        if isinstance(repository, dict):
            repository = repository.get('url')
        record('npm', package['name'], package['version'], package.get('license') or item.get('license'), directory, repository, archive=item.get('resolved'))

    record('sdk', 'Microsoft.Web.WebView2', '1.0.3650.58', 'BSD-3-Clause (SDK license; see bundled NOTICE for component terms)',
           ROOT / 'licenses/microsoft-webview2-sdk/1.0.3650.58', 'https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.3650.58',
           archive='https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/1.0.3650.58/microsoft.web.webview2.1.0.3650.58.nupkg')

    if missing:
        raise SystemExit('License text or expression missing; review before releasing: ' + ', '.join(missing))
    packages.sort(key=lambda item: item['id'])
    locks = {name: hashlib.sha256((ROOT / name).read_bytes().replace(b'\r\n', b'\n')).hexdigest() for name in ['package-lock.json', 'src-tauri/Cargo.lock']}
    inventory = {'schema_version': 1, 'scope': 'Cargo lockfile packages across targets, npm non-development packages and the Windows WebView2 loader SDK; a conservative superset, not a claim that every package is linked into every binary.',
                 'lock_sha256': locks, 'generator': 'scripts/generate-license-notices.py', 'packages': packages}
    output = ['AgentSkillHub - Third-party dependency licenses', '=' * 72,
              'Generated from locked package sources; see docs/DEPENDENCIES.json.',
              'This inventory includes Cargo target/build dependencies and npm non-dev packages.',
              'Not every listed dependency is distributed in every desktop package.',
              'License expressions describe upstream alternatives/conditions; they do not relicense AgentSkillHub.',
              'System WebViews, curl, Git and bsdtar remain separately supplied system components.', '']
    for package in packages:
        output.extend([package['id'], 'License: ' + package['license_expression'], 'Repository: ' + (package['repository'] or '(see package registry)'),
                       'Unmodified upstream source: ' + (package['source_archive'] or '(see package registry)'),
                       *[f"  {file['path']} -> text {file['sha256']}" for file in package['license_files']], ''])
    for digest, text in sorted(texts.items()):
        output.extend(['=' * 72, 'License / copyright / notice text: ' + digest, '=' * 72, text])
    license_text = '\n'.join(output)
    (ROOT / 'THIRD_PARTY_LICENSES.txt').write_text(license_text, encoding='utf-8')
    inventory['license_texts_sha256'] = hashlib.sha256(license_text.encode()).hexdigest()
    (ROOT / 'docs/DEPENDENCIES.json').write_text(json.dumps(inventory, indent=2, ensure_ascii=False) + '\n', encoding='utf-8')
    print(f'Generated {len(packages)} package records and {len(texts)} distinct license/notice texts')


if __name__ == '__main__':
    main()
