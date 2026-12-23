"""Create Relay's macOS app archives directly from official Electron ZIPs.

Run python tools/build_mac.py [arm64|x64] after fetching the matching runtimes.
Packaging ZIP to ZIP preserves Unix modes and framework symlinks on Windows.
Build on macOS to additionally sign the app for local development.
"""

import argparse
import hashlib
import json
import plistlib
import shutil
import stat
import struct
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / ".cache"
DIST = ROOT / "dist"
APP = ROOT / "app"
ELECTRON = "45.8.2"
TARGETS = {"arm64": "Apple-Silicon", "x64": "Intel"}
BUNDLE_ID = "com.relay.speedtest"
CONTENTS = "Relay.app/Contents/"
RESOURCES = CONTENTS + "Resources/"


def runtime(arch):
    source = CACHE / f"electron-v{ELECTRON}-darwin-{arch}.zip"
    checksums = (CACHE / "SHASUMS256.txt").read_text(encoding="utf-8-sig")
    digest = hashlib.sha256()
    with source.open("rb") as file:
        for block in iter(lambda: file.read(1024 * 1024), b""):
            digest.update(block)
    for line in checksums.splitlines():
        if line.split() in ([digest.hexdigest(), source.name], [digest.hexdigest(), "*" + source.name]):
            return source
    raise ValueError(f"SHA-256 mismatch or no checksum for {source.name}")


def updated_plist(raw, version):
    info = plistlib.loads(raw)
    # Electron's helper plists infer their executable names from the bundle.
    name = (info.get("CFBundleExecutable") or info["CFBundleName"]).replace("Electron", "Relay", 1)
    suffix = name.removeprefix("Relay").replace(" ", "").replace("(", ".").replace(")", "")
    identifier = BUNDLE_ID if not suffix else BUNDLE_ID + "." + suffix.lower()
    info.update(CFBundleName=name, CFBundleDisplayName=name,
                CFBundleIdentifier=identifier, CFBundleExecutable=name,
                CFBundleShortVersionString=version, CFBundleVersion=version)
    if name == "Relay":
        info.update(CFBundleIconFile="Relay.icns", LSApplicationCategoryType="public.app-category.utilities")
        # No stock ASAR or capture APIs are part of Relay. Use the OS defaults for HTTPS.
        for key in ("ElectronAsarIntegrity", "NSAppTransportSecurity", "NSAudioCaptureUsageDescription",
                    "NSBluetoothAlwaysUsageDescription", "NSBluetoothPeripheralUsageDescription",
                    "NSCameraUsageDescription", "NSMicrophoneUsageDescription"):
            info.pop(key, None)
    return plistlib.dumps(info)


def entry(name, mode):
    record = ZipInfo(name, time.localtime()[:6])
    record.create_system = 3  # Unix
    record.external_attr = (mode << 16) | (0x10 if stat.S_ISDIR(mode) else 0)
    record.compress_type = ZIP_DEFLATED if stat.S_ISREG(mode) else ZIP_STORED
    return record


def stage(source, destination, version):
    """Do not extract macOS symlinks onto the build host's filesystem."""
    with ZipFile(source) as old, ZipFile(destination, "w") as out:
        for item in old.infolist():
            name = item.filename
            if name.startswith("Electron.app/"):
                name = name.replace("Electron.app/", "Relay.app/", 1)
                name = name.replace("Electron Helper", "Relay Helper")
                if name == CONTENTS + "MacOS/Electron":
                    name = CONTENTS + "MacOS/Relay"
            elif name in ("LICENSE", "LICENSES.chromium.html", "version"):
                name = RESOURCES + name
            else:
                continue
            if name in (RESOURCES + "default_app.asar", RESOURCES + "electron.icns"):
                continue
            record = entry(name, item.external_attr >> 16)
            if name.endswith(".app/Contents/Info.plist"):
                out.writestr(record, updated_plist(old.read(item), version))
            else:
                with old.open(item) as src, out.open(record, "w") as dst:
                    shutil.copyfileobj(src, dst, 1024 * 1024)

        out.writestr(entry(RESOURCES + "Relay.icns", 0o100644), (ROOT / "assets/Relay.icns").read_bytes())
        for path in sorted(APP.rglob("*")):
            rel = path.relative_to(APP)
            if path.is_file() and not any(p.startswith(".") or p == "node_modules" for p in rel.parts):
                out.writestr(entry(RESOURCES + "app/" + rel.as_posix(), 0o100644), path.read_bytes())


def sign_on_mac(archive, work):
    subprocess.run(["ditto", "-x", "-k", archive, work], check=True)
    app = work / "Relay.app"
    subprocess.run(["/bin/sh", ROOT / "tools/mac_sign.sh", app], check=True)
    signed = work / "signed.zip"
    subprocess.run(["ditto", "-c", "-k", "--norsrc", "--keepParent", app, signed], check=True)
    signed.replace(archive)


def verify(archive, arch):
    with ZipFile(archive) as z:
        bad = z.testzip()
        if bad:
            raise ValueError(f"CRC check failed for {bad}")
        for path in z.namelist():
            if path.endswith(".app/Contents/Info.plist"):
                info = plistlib.loads(z.read(path))
                executable = path.removesuffix("Info.plist") + "MacOS/" + info["CFBundleExecutable"]
                if not (z.getinfo(executable).external_attr >> 16) & 0o111:
                    raise ValueError(f"Missing execute permission on {executable}")
                with z.open(executable) as binary:
                    magic, cpu = struct.unpack("<II", binary.read(8))
                if magic != 0xFEEDFACF or cpu != {"arm64": 0x100000C, "x64": 0x1000007}[arch]:
                    raise ValueError(f"Unexpected Mach-O for {arch} in {path}")
        framework = CONTENTS + "Frameworks/Electron Framework.framework/"
        if not stat.S_ISLNK(z.getinfo(framework + "Versions/Current").external_attr >> 16):
            raise ValueError("Electron framework link was lost")
        for name in ("Info.plist", "MacOS/Relay", "Resources/Relay.icns", "Resources/app/package.json"):
            z.getinfo(CONTENTS + name)
        package = json.loads(z.read(RESOURCES + "app/package.json"))
        z.getinfo(RESOURCES + "app/" + package["main"])


def build(arch):
    source = runtime(arch)
    destination = DIST / f"Relay-macOS-{TARGETS[arch]}.zip"
    version = json.loads((APP / "package.json").read_text(encoding="utf-8"))["version"]
    with tempfile.TemporaryDirectory(prefix="mac-", dir=CACHE) as tmp:
        work = Path(tmp)
        archive = work / destination.name
        stage(source, archive, version)
        if sys.platform == "darwin":
            sign_on_mac(archive, work)
        verify(archive, arch)
        DIST.mkdir(exist_ok=True)
        archive.replace(destination)
    print(f"Verified {destination.name}", flush=True)


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("arch", nargs="?", choices=TARGETS)
    choice = cli.parse_args().arch
    for target in ([choice] if choice else TARGETS):
        build(target)
