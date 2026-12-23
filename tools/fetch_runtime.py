"""Cache verified Electron runtimes for Relay. Defaults to the current platform."""

import argparse
import hashlib
import platform
import sys
import tempfile
from http.client import HTTPException
from pathlib import Path
from urllib.request import urlopen

CACHE = Path(__file__).resolve().parents[1] / ".cache"
ELECTRON = "45.8.2"
BASE = f"https://github.com/electron/electron/releases/download/v{ELECTRON}"
# Pin the official release checksums here, independent of the local build cache.
SHA256 = {
    "win32-x64": "995589212d0daceb6e37e828dcc565765c343aba9bf2b7acbc4f912c8b1be3b3",
    "darwin-arm64": "4b70082b29acbb746d1a0d4f20290ca7f988f2c07a29a2082b2b3b88bac79b1e",
    "darwin-x64": "5f24b6b10fdc4c40ca1ff4927cc4f7f29a3743f63230a4970d10c282f5b8ab2f",
}


def host_target():
    machine = platform.machine().lower()
    arch = {"amd64": "x64", "x86_64": "x64", "aarch64": "arm64"}.get(machine, machine)
    target = f"{sys.platform}-{arch}"
    if target not in SHA256:
        raise ValueError(f"No runtime for {target}. Specify a supported target or 'all'.")
    return target


def filename(target):
    return f"electron-v{ELECTRON}-{target}.zip"


def ensure_checksums(work):
    """Keep a complete release manifest when present, and repair missing pins."""
    manifest = CACHE / "SHASUMS256.txt"
    try:
        lines = manifest.read_text(encoding="utf-8-sig").splitlines()
    except (FileNotFoundError, UnicodeDecodeError):
        lines = []
    expected = {filename(target): digest for target, digest in SHA256.items()}
    found = []
    other = []
    for line in lines:
        parts = line.split()
        name = parts[1].removeprefix("*") if len(parts) == 2 else None
        if name in expected:
            found.append((name, parts[0]))
        else:
            other.append(line)
    if sorted(found) != sorted(expected.items()):
        other.extend(f"{digest} *{name}" for name, digest in expected.items())
        staged = work / manifest.name
        staged.write_text("\n".join(other) + "\n", encoding="utf-8")
        staged.replace(manifest)


def verified(path, target):
    if not path.is_file():
        return False
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest() == SHA256[target]


def fetch(target, work):
    archive = CACHE / filename(target)
    if verified(archive, target):
        print(f"Verified cached {archive.name}", flush=True)
        return
    print(f"Downloading {archive.name}", flush=True)
    staged = work / archive.name
    with urlopen(f"{BASE}/{archive.name}", timeout=60) as response, staged.open("xb") as out:
        for block in iter(lambda: response.read(1024 * 1024), b""):
            out.write(block)
            if out.tell() > 200 * 1024 * 1024:
                raise ValueError(f"Unexpected download size for {archive.name}")
    if not verified(staged, target):
        raise ValueError(f"SHA-256 mismatch for {archive.name}. Download discarded.")
    staged.replace(archive)
    print(f"Verified {archive.name}", flush=True)


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("target", nargs="?", choices=["all", *SHA256])
    choice = cli.parse_args().target
    try:
        targets = list(SHA256) if choice == "all" else [choice or host_target()]
        CACHE.mkdir(exist_ok=True)
        # Each invocation stages on the same filesystem, so replacement is atomic.
        with tempfile.TemporaryDirectory(prefix="fetch-", dir=CACHE) as tmp:
            work = Path(tmp)
            ensure_checksums(work)
            for target in targets:
                fetch(target, work)
    except (OSError, HTTPException, ValueError) as error:
        cli.exit(1, f"Runtime fetch failed. {error}\n")


if __name__ == "__main__":
    main()
