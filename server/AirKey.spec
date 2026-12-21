# -*- mode: python ; coding: utf-8 -*-
import os
import sys

spec_dir = os.path.dirname(os.path.abspath(SPEC))
repo_root = os.path.dirname(spec_dir)

extra_binaries = []
abi3t_dll = os.path.join(sys.base_prefix, 'abi3t-compat', 'python3t.dll')
if os.path.exists(abi3t_dll):
    extra_binaries.append((abi3t_dll, '.'))

a = Analysis(
    [os.path.join(spec_dir, 'run_desktop.py')],
    pathex=[repo_root],
    binaries=extra_binaries,
    datas=[(os.path.join(spec_dir, 'assets'), 'server/assets')],
    hiddenimports=['pynput.keyboard._win32', 'pynput.mouse._win32', 'websockets.asyncio.server', 'PIL._tkinter_finder'],
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=[],
    noarchive=False,
    optimize=0,
)
pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    a.binaries,
    a.datas,
    [],
    name='AirKey',
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=True,
    upx_exclude=[],
    runtime_tmpdir=None,
    console=False,
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
    uac_admin=True,
    icon=[os.path.join(spec_dir, 'assets', 'airkey.ico')],
)
