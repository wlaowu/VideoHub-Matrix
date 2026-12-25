#!/usr/bin/python3
"""Restricted SSH receiver for immutable Publisher candidates and explicit stable promotion."""
import base64
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import shlex
import shutil
import subprocess
import sys
import tarfile
import tempfile
from urllib.parse import urlparse

ROOT = Path("/var/www/videobuddy-acme/publisher/desktop")
CONFIG = Path("/etc/publisher-desktop-release.json")
MAX_BYTES = 768 * 1024 * 1024


def require(condition, message):
    if not condition:
        raise ValueError(message)


def version(value):
    require(re.fullmatch(r"(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)", value), "invalid stable version")
    return tuple(map(int, value.split(".")))


def sha(path):
    hasher = hashlib.sha256()
    with path.open("rb") as source:
        for block in iter(lambda: source.read(1024 * 1024), b""):
            hasher.update(block)
    return hasher.hexdigest()


def atomic(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as target:
        try:
            target.write(data)
            target.flush()
            os.fsync(target.fileno())
            os.chmod(target.name, 0o644)
            os.replace(target.name, path)
        finally:
            Path(target.name).unlink(missing_ok=True)


def validate(manifest, configuration, expected_version):
    require(manifest["product"] == configuration["product"] and manifest["identifier"] == configuration["identifier"], "product mismatch")
    require(manifest["version"] == expected_version, "candidate version mismatch")
    version(expected_version)
    artifact = manifest["platforms"]["windows-x86_64"]
    require(type(artifact["size"]) is int and 0 < artifact["size"] <= MAX_BYTES, "invalid package size")
    require(re.fullmatch(r"[a-f0-9]{64}", artifact["sha256"]), "invalid package hash")
    url = urlparse(artifact["url"])
    source = urlparse(configuration["endpoint"])
    require(url.scheme == "https" and url.netloc == source.netloc and not url.query and not url.fragment, "download origin mismatch")
    name = url.path.split("/")[-1]
    require(re.fullmatch(r"[A-Za-z0-9_.-]+\.exe", name) and url.path == f"/publisher/desktop/releases/{expected_version}/{artifact['sha256']}/{name}", "invalid artifact path")
    require(type(manifest["schema_min"]) is int and type(manifest["schema_max"]) is int and 0 <= manifest["schema_min"] <= manifest["schema_max"], "invalid schema range")
    return artifact, name


def verify(package, manifest, configuration, directory):
    artifact, _ = validate(manifest, configuration, manifest["version"])
    require(package.stat().st_size == artifact["size"] and sha(package) == artifact["sha256"], "package changed")
    key = base64.b64decode(configuration["pubkey"], validate=True).decode().splitlines()[-1]
    signature = base64.b64decode(artifact["signature"], validate=True).decode()
    lines = signature.splitlines()
    require(len(lines) == 4 and lines[2].startswith("trusted comment: "), "invalid signature")
    fields = lines[2].removeprefix("trusted comment: ").split("\t")
    require(f"version:{manifest['version']}" in fields, "signed version mismatch")
    file = directory / "signature.minisig"
    file.write_text(signature + "\n", encoding="utf-8")
    result = subprocess.run(["/usr/bin/minisign", "-Vm", str(package), "-x", str(file), "-P", key], capture_output=True)
    require(result.returncode == 0, "signature verification failed")


def candidate(expected_version, configuration):
    with tempfile.TemporaryDirectory(prefix="receive-", dir=ROOT / "private") as temporary:
        directory = Path(temporary)
        with tarfile.open(fileobj=sys.stdin.buffer, mode="r|") as stream:
            first = stream.next()
            require(first and first.isfile() and first.name == "latest.json" and 0 < first.size <= 131072, "manifest must be first")
            manifest_bytes = stream.extractfile(first).read(131073)
            manifest = json.loads(manifest_bytes)
            artifact, name = validate(manifest, configuration, expected_version)
            member = stream.next()
            require(member and member.isfile() and member.name == name and member.size == artifact["size"], "package member mismatch")
            package = directory / name
            with package.open("xb") as output:
                shutil.copyfileobj(stream.extractfile(member), output, 1024 * 1024)
            require(stream.next() is None, "unexpected archive member")
        verify(package, manifest, configuration, directory)
        destination = ROOT / "releases" / expected_version / artifact["sha256"]
        destination.parent.mkdir(exist_ok=True)
        if destination.exists():
            require((destination / "latest.json").read_bytes() == manifest_bytes and sha(destination / name) == artifact["sha256"], "immutable candidate already exists")
        else:
            stage = directory / "committed"
            stage.mkdir()
            shutil.move(package, stage / name)
            (stage / "latest.json").write_bytes(manifest_bytes)
            os.chmod(stage / name, 0o644)
            os.chmod(stage / "latest.json", 0o644)
            os.chmod(stage, 0o755)
            os.rename(stage, destination)
        atomic(ROOT / "updates" / "candidates" / expected_version / f"{artifact['sha256']}.json", manifest_bytes)
        return {"stage": "candidate", "version": expected_version, "sha256": artifact["sha256"], "manifestSha256": sha(destination / "latest.json")}


def stable(arguments, configuration):
    require(len(arguments) == 4, "stable requires version, artifact hash, candidate hash and expected previous index hash")
    target, artifact_hash, expected, previous = arguments
    version(target)
    require(re.fullmatch(r"[a-f0-9]{64}", artifact_hash), "invalid artifact hash")
    source = ROOT / "releases" / target / artifact_hash / "latest.json"
    require(sha(source) == expected, "candidate metadata changed")
    manifest = json.loads(source.read_bytes())
    artifact, name = validate(manifest, configuration, target)
    with tempfile.TemporaryDirectory(dir=ROOT / "private") as directory:
        verify(source.parent / name, manifest, configuration, Path(directory))
    index = ROOT / "updates" / "stable" / "latest.json"
    actual = sha(index) if index.exists() else "none"
    if actual == expected:
        return {"stage": "stable", "version": target, "manifestSha256": expected, "reused": True}
    require(actual == previous, "stable index changed, review the new baseline")
    if index.exists():
        require(version(target) > version(json.loads(index.read_bytes())["version"]), "stable version must increase")
    atomic(index, source.read_bytes())
    return {"stage": "stable", "version": target, "sha256": artifact["sha256"], "manifestSha256": expected}


def main():
    arguments = shlex.split(os.environ.get("SSH_ORIGINAL_COMMAND", ""))
    require(arguments and arguments[0] in ("candidate", "stable", "withdraw"), "unsupported release operation")
    configuration = json.loads(CONFIG.read_bytes())
    for name in ("releases", "private", "receipts", "updates/stable", "updates/candidates"):
        (ROOT / name).mkdir(parents=True, exist_ok=True)
    with (ROOT / "private" / "publish.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if arguments[0] == "candidate":
            require(len(arguments) == 2, "candidate requires one version")
            result = candidate(arguments[1], configuration)
        elif arguments[0] == "stable":
            result = stable(arguments[1:], configuration)
        else:
            require(len(arguments) == 2, "withdraw requires the expected stable index hash")
            index = ROOT / "updates/stable/latest.json"
            require(index.exists() and sha(index) == arguments[1], "stable index changed")
            index.unlink()
            result = {"stage": "withdrawn", "manifestSha256": arguments[1]}
        encoded = json.dumps(result, ensure_ascii=False).encode()
        atomic(ROOT / "receipts" / f"{os.urandom(16).hex()}.json", encoded)
        print(encoded.decode())


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, KeyError, TypeError, tarfile.TarError) as error:
        print(f"Publisher release rejected: {error}", file=sys.stderr)
        sys.exit(1)
