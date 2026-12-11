#!/usr/bin/env python3
"""Stage and audit a clean Chrome Web Store unpacked extension directory.

Copies only runtime extension assets from extension/ into dist/cws/extension/,
excluding developer-only or unused files (AGENTS.md, viewer.body.html, sync/,
dotfiles, and Python bytecode caches), then verifies every MV3 manifest,
service worker, content script, HTML asset, and stylesheet reference exists.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

EXCLUDED_DIRS = frozenset({'sync', '__pycache__'})
EXCLUDED_FILES = frozenset({'AGENTS.md', 'viewer.body.html', '.DS_Store'})
EXCLUDED_SUFFIXES = ('.pyc', '.pyo')

SCRIPT_SRC_RE = re.compile(r'<script\b[^>]*\bsrc=["\']([^"\']+)["\']', re.IGNORECASE)
LINK_STYLESHEET_RE = re.compile(
    r'<link\b(?=[^>]*\brel=["\']stylesheet["\'])[^>]*\bhref=["\']([^"\']+)["\']',
    re.IGNORECASE,
)
IMPORT_SCRIPTS_RE = re.compile(r'importScripts\(([^)]+)\)')
QUOTED_STR_RE = re.compile(r'["\']([^"\']+)["\']')


def is_excluded_dir(name: str) -> bool:
    return name in EXCLUDED_DIRS or name.startswith('.')


def is_excluded_file(name: str) -> bool:
    return (
        name in EXCLUDED_FILES
        or name.startswith('.')
        or name.endswith(EXCLUDED_SUFFIXES)
    )


def ensure_local_target(out_dir: Path, rel_path: str, label: str) -> None:
    if re.match(r'^(https?:|//)', rel_path, re.IGNORECASE):
        raise RuntimeError(f'Remote asset URL not allowed in {label}: {rel_path}')
    target = (out_dir / rel_path).resolve()
    try:
        target.relative_to(out_dir.resolve())
    except ValueError as exc:
        raise RuntimeError(f'Path escapes staged directory in {label}: {rel_path}') from exc
    if not target.is_file():
        raise RuntimeError(f'Missing staged asset for {label}: {rel_path}')


def stage_extension(root: Path, out_dir: Path, rebuild_viewer: bool = True) -> dict:
    ext_dir = root / 'extension'
    if not ext_dir.is_dir():
        raise RuntimeError(f'Extension directory not found: {ext_dir}')

    if rebuild_viewer:
        subprocess.run(
            [sys.executable, str(root / 'scripts' / 'build_viewer.py')],
            cwd=str(root),
            check=True,
        )

    if out_dir.exists():
        shutil.rmtree(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    file_count = 0
    total_bytes = 0

    for cur_root, dirs, files in os.walk(ext_dir):
        dirs[:] = sorted(d for d in dirs if not is_excluded_dir(d))
        rel_dir = Path(cur_root).relative_to(ext_dir)
        dest_dir = out_dir / rel_dir
        dest_dir.mkdir(parents=True, exist_ok=True)
        for fname in sorted(files):
            if is_excluded_file(fname):
                continue
            src_file = Path(cur_root) / fname
            dst_file = dest_dir / fname
            shutil.copy2(src_file, dst_file)
            file_count += 1
            total_bytes += dst_file.stat().st_size

    audit_staged_extension(out_dir)
    manifest = json.loads((out_dir / 'manifest.json').read_text(encoding='utf-8'))
    return {
        'out_dir': out_dir,
        'version': manifest['version'],
        'name': manifest['name'],
        'files': file_count,
        'bytes': total_bytes,
    }


def audit_staged_extension(out_dir: Path) -> None:
    for cur_root, dirs, files in os.walk(out_dir):
        for d in dirs:
            if is_excluded_dir(d):
                raise RuntimeError(f'Forbidden directory in staged output: {Path(cur_root) / d}')
        for fname in files:
            if is_excluded_file(fname):
                raise RuntimeError(f'Forbidden file in staged output: {Path(cur_root) / fname}')

    manifest_path = out_dir / 'manifest.json'
    if not manifest_path.is_file():
        raise RuntimeError('Missing manifest.json in staged output')
    manifest = json.loads(manifest_path.read_text(encoding='utf-8'))
    if manifest.get('manifest_version') != 3:
        raise RuntimeError(f'Expected MV3 manifest, got {manifest.get("manifest_version")}')
    version = manifest.get('version', '')
    if not re.match(r'^\d+\.\d+\.\d+$', version):
        raise RuntimeError(f'Invalid extension version: {version!r}')

    for group_name in ('icons', 'action.default_icon'):
        icon_map = (
            manifest.get('icons', {})
            if group_name == 'icons'
            else manifest.get('action', {}).get('default_icon', {})
        )
        for size_key, rel_path in icon_map.items():
            ensure_local_target(out_dir, rel_path, f'{group_name}[{size_key}]')

    sw_rel = manifest.get('background', {}).get('service_worker')
    if not sw_rel:
        raise RuntimeError('Missing background.service_worker in manifest.json')
    ensure_local_target(out_dir, sw_rel, 'background.service_worker')
    sw_src = (out_dir / sw_rel).read_text(encoding='utf-8')
    for m in IMPORT_SCRIPTS_RE.finditer(sw_src):
        for s in QUOTED_STR_RE.finditer(m.group(1)):
            ensure_local_target(out_dir, s.group(1), f'{sw_rel} importScripts')

    for idx, cs in enumerate(manifest.get('content_scripts', [])):
        for rel_path in cs.get('js', []):
            ensure_local_target(out_dir, rel_path, f'content_scripts[{idx}].js')
        for rel_path in cs.get('css', []):
            ensure_local_target(out_dir, rel_path, f'content_scripts[{idx}].css')

    side_panel_rel = manifest.get('side_panel', {}).get('default_path')
    if not side_panel_rel:
        raise RuntimeError('Missing side_panel.default_path in manifest.json')

    for html_rel in (side_panel_rel, 'viewer.html'):
        ensure_local_target(out_dir, html_rel, html_rel)
        html_text = (out_dir / html_rel).read_text(encoding='utf-8')
        for m in SCRIPT_SRC_RE.finditer(html_text):
            ensure_local_target(out_dir, m.group(1), f'{html_rel} <script>')
        for m in LINK_STYLESHEET_RE.finditer(html_text):
            ensure_local_target(out_dir, m.group(1), f'{html_rel} <link rel="stylesheet">')


def build_cws_zip(out_dir: Path, zip_path: Path) -> Path:
    zip_path.parent.mkdir(parents=True, exist_ok=True)
    if zip_path.exists():
        zip_path.unlink()
    staged_files = sorted(
        p for p in out_dir.rglob('*') if p.is_file()
    )
    with zipfile.ZipFile(zip_path, 'w', compression=zipfile.ZIP_DEFLATED) as zf:
        for file_path in staged_files:
            zf.write(file_path, arcname=file_path.relative_to(out_dir).as_posix())
    return zip_path


def main() -> int:
    root = Path(__file__).resolve().parent.parent
    parser = argparse.ArgumentParser(description='Stage clean unpacked Chrome Web Store extension assets.')
    parser.add_argument(
        '--out-dir',
        type=Path,
        default=root / 'dist' / 'cws' / 'extension',
        help='Output directory for unpacked CWS extension (default: dist/cws/extension)',
    )
    parser.add_argument(
        '--zip',
        action='store_true',
        help='Also build dist/cws/mailmap-cws-v<version>.zip for Chrome Web Store Developer Dashboard upload.',
    )
    parser.add_argument(
        '--no-build',
        action='store_true',
        help='Skip running scripts/build_viewer.py before staging.',
    )
    args = parser.parse_args()

    out_dir = args.out_dir if args.out_dir.is_absolute() else (root / args.out_dir)
    info = stage_extension(root, out_dir, rebuild_viewer=not args.no_build)
    rel_out = os.path.relpath(info['out_dir'], root)
    print(
        f'staged {rel_out} ({info["name"]} v{info["version"]}: '
        f'{info["files"]} files, {info["bytes"]} bytes)'
    )
    if args.zip:
        zip_path = root / 'dist' / 'cws' / f'mailmap-cws-v{info["version"]}.zip'
        build_cws_zip(info['out_dir'], zip_path)
        rel_zip = os.path.relpath(zip_path, root)
        print(f'zipped {rel_zip} ({zip_path.stat().st_size} bytes)')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
