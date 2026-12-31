"""Package Relay for 64-bit Windows using Python and the official Electron ZIP."""

import argparse
import ctypes
import hashlib
import json
import shutil
import struct
import subprocess
import sys
import tempfile
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / ".cache"
DIST = ROOT / "dist"
APP = ROOT / "app"
ICON = ROOT / "assets/Relay.ico"
ELECTRON = "45.8.2"
ARCHIVE = "Relay-Windows-x64.zip"


def runtime():
    source = CACHE / f"electron-v{ELECTRON}-win32-x64.zip"
    checksums = (CACHE / "SHASUMS256.txt").read_text(encoding="utf-8-sig")
    digest = hashlib.sha256()
    with source.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    for line in checksums.splitlines():
        if line.split() in ([digest.hexdigest(), source.name], [digest.hexdigest(), "*" + source.name]):
            return source
    raise ValueError(f"SHA-256 mismatch or no checksum for {source.name}")


def version_info(version):
    """Build the executable's UTF-16 VS_VERSIONINFO tree."""
    def wide(text):
        return (text + "\0").encode("utf-16le")

    def aligned(data):
        return data + b"\0" * (-len(data) % 4)

    def node(key, value=b"", *children, binary=False):
        payload = value if binary else wide(value) if value else b""
        length = len(payload) if binary else len(payload) // 2
        data = aligned(struct.pack("<HHH", 0, length, int(not binary)) + wide(key)) + payload
        for child in children:
            data = aligned(data) + child
        return struct.pack("<H", len(data)) + data[2:]

    major, minor, patch = map(int, version.split("."))
    high, low = major << 16 | minor, patch << 16
    fixed = struct.pack("<13I", 0xFEEF04BD, 0x10000, high, low, high, low,
                        0x3F, 0, 0x40004, 1, 0, 0, 0)
    strings = node("040904b0", "",
                   node("FileDescription", "Relay"), node("FileVersion", version),
                   node("InternalName", "Relay.exe"), node("OriginalFilename", "Relay.exe"),
                   node("ProductName", "Relay"), node("ProductVersion", version),
                   node("Comments", f"Internet speed test powered by Electron {ELECTRON}"))
    translation = node("Translation", struct.pack("<HH", 1033, 1200), binary=True)
    return node("VS_VERSION_INFO", fixed, node("StringFileInfo", "", strings),
                node("VarFileInfo", "", translation), binary=True)


def resources(icon, version):
    # Electron 45.8.2 uses group icon 1 and version resource 1, both en-US.
    reserved, kind, count = struct.unpack_from("<HHH", icon)
    if reserved or kind != 1 or not count:
        raise ValueError("Expected a Windows ICO file")
    group = bytearray(icon[:6])
    for i in range(count):
        offset = 6 + 16 * i
        size, start = struct.unpack_from("<II", icon, offset + 8)
        if not size or start + size > len(icon):
            raise ValueError("Incomplete ICO image")
        group.extend(icon[offset:offset + 12] + struct.pack("<H", i + 1))
        yield 3, i + 1, icon[start:start + size]  # RT_ICON
    yield 14, 1, bytes(group)  # RT_GROUP_ICON
    yield 16, 1, version_info(version)  # RT_VERSION


def brand(exe, version):
    """Change icon and version together, retaining the runtime manifest."""
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    begin = kernel.BeginUpdateResourceW
    begin.argtypes = [ctypes.c_wchar_p, ctypes.c_int]
    begin.restype = ctypes.c_void_p
    update = kernel.UpdateResourceW
    update.argtypes = [ctypes.c_void_p] * 3 + [ctypes.c_ushort, ctypes.c_char_p, ctypes.c_uint]
    end = kernel.EndUpdateResourceW
    end.argtypes = [ctypes.c_void_p, ctypes.c_int]
    handle = begin(str(exe), False)
    if not handle:
        raise ctypes.WinError(ctypes.get_last_error())
    try:
        for kind, key, data in resources(ICON.read_bytes(), version):
            if not update(handle, kind, key, 1033, data, len(data)):
                raise ctypes.WinError(ctypes.get_last_error())
    except BaseException:
        end(handle, True)
        raise
    if not end(handle, False):
        raise ctypes.WinError(ctypes.get_last_error())


def stage(folder):
    subprocess.run(["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "updates/release.ps1", "Build"], cwd=ROOT, check=True)
    package = json.loads((APP / "package.json").read_text(encoding="utf-8"))
    if not (APP / package["main"]).is_file():
        raise FileNotFoundError(package["main"])
    with ZipFile(runtime()) as source:
        for member in source.infolist():
            if member.filename != "resources/default_app.asar":
                source.extract(member, folder)
    exe = folder / "Relay.exe"
    (folder / "electron.exe").rename(exe)
    brand(exe, package["version"])
    shutil.copy2(ROOT / "updates/Relay.Update.exe", folder)
    shutil.copytree(APP, folder / "resources/app", ignore=shutil.ignore_patterns(".*", "node_modules"))


def build(make_zip):
    if sys.platform != "win32":
        raise SystemExit("Run this build on Windows to embed the application icon and version.")
    with tempfile.TemporaryDirectory(prefix="win-", dir=CACHE) as tmp:
        folder = Path(tmp) / "Relay"
        stage(folder)
        archive = Path(tmp) / ARCHIVE
        if make_zip:
            with ZipFile(archive, "w", ZIP_DEFLATED, compresslevel=4) as out:
                for path in sorted(folder.rglob("*")):
                    if path.is_file():
                        out.write(path, path.relative_to(tmp))
            with ZipFile(archive) as check:
                check.getinfo("Relay/Relay.exe")
                check.getinfo("Relay/resources/app/package.json")
                bad = check.testzip()
                if bad:
                    raise ValueError(f"CRC check failed for {bad}")

        # Publish only the staged files. Extra local files stay out of the ZIP.
        dest = DIST / "Relay"
        dest.mkdir(parents=True, exist_ok=True)
        try:
            (folder / "Relay.exe").replace(dest / "Relay.exe")
        except PermissionError as err:
            raise SystemExit("Close any running copy of Relay before rebuilding.") from err
        for path in folder.rglob("*"):
            if path.is_file():
                target = dest / path.relative_to(folder)
                target.parent.mkdir(parents=True, exist_ok=True)
                path.replace(target)
        print(f"Built {dest / 'Relay.exe'}", flush=True)
        if make_zip:
            archive.replace(DIST / ARCHIVE)
            print(f"Verified {ARCHIVE}", flush=True)


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--no-zip", action="store_true", help="Build just the runnable Relay folder.")
    build(not cli.parse_args().no_zip)
