"""Package the same rights and dependency notices distributed by the desktop bundles."""
import json
import sys
import zipfile
from pathlib import Path

root = Path(__file__).resolve().parent.parent
version = json.loads((root / 'package.json').read_text())['version']
output = root / 'release/artifacts' / f'AgentSkillHub-v{version}-licenses.zip'
files = json.loads((root / 'license-files.json').read_text())
output.parent.mkdir(parents=True, exist_ok=True)
with zipfile.ZipFile(output, 'x', zipfile.ZIP_DEFLATED) as archive:
    for name, source in sorted(files.items()):
        archive.write(root / source, 'licenses/' + name)
with zipfile.ZipFile(output) as archive:
    if archive.testzip() is not None or set(archive.namelist()) != {'licenses/' + name for name in files}:
        raise SystemExit('License archive verification failed')
print(output.name)
