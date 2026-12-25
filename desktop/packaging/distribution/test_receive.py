"""Run on the release host with its pinned minisign, entirely under a temporary root."""
import base64
import hashlib
import io
import json
from pathlib import Path
import subprocess
import tarfile
import tempfile
import types
import unittest
from unittest.mock import patch
import receive


class ReleaseTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix="publisher-release-test-")
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        for name in ("private", "releases", "updates/candidates", "updates/stable"):
            (self.root / name).mkdir(parents=True)
        self.addCleanup(patch.stopall)
        patch.object(receive, "ROOT", self.root).start()
        subprocess.run(["minisign", "-G", "-W", "-p", str(self.root / "key.pub"), "-s", str(self.root / "key")], check=True, capture_output=True)
        self.configuration = {"identifier": "publisher.test", "product": "publisher", "endpoint": "https://43.128.202.6/publisher/desktop/updates/stable/latest.json", "pubkey": base64.b64encode((self.root / "key.pub").read_bytes()).decode()}

    def package(self, version="0.1.1", content=b"MZ-test"):
        package = self.root / "test.exe"
        package.write_bytes(content)
        subprocess.run(["minisign", "-S", "-s", str(self.root / "key"), "-m", str(package), "-t", f"timestamp:1\tfile:test.exe\tversion:{version}"], check=True, capture_output=True)
        sha = hashlib.sha256(content).hexdigest()
        return {"version": version, "identifier": "publisher.test", "product": "publisher", "notes": "test", "pub_date": "2026-11-08T00:00:00Z", "schema_min": 0, "schema_max": 21, "platforms": {"windows-x86_64": {"size": len(content), "sha256": sha, "url": f"https://43.128.202.6/publisher/desktop/releases/{version}/{sha}/test.exe", "signature": base64.b64encode((self.root / "test.exe.minisig").read_bytes()).decode()}}}

    def upload(self, manifest, content=b"MZ-test", extra=None):
        stream = io.BytesIO()
        with tarfile.open(fileobj=stream, mode="w") as archive:
            entries = [("latest.json", json.dumps(manifest).encode()), ("test.exe", content)]
            if extra:
                entries.append((extra, b"outside"))
            for name, data in entries:
                member = tarfile.TarInfo(name)
                member.size = len(data)
                archive.addfile(member, io.BytesIO(data))
        stream.seek(0)
        with patch.object(receive.sys, "stdin", types.SimpleNamespace(buffer=stream)):
            return receive.candidate(manifest["version"], self.configuration)

    def test_valid_candidate_is_immutable_and_reused(self):
        manifest = self.package()
        first = self.upload(manifest)
        self.assertEqual(first, self.upload(manifest))
        changed = dict(manifest, notes="changed")
        with self.assertRaisesRegex(ValueError, "immutable"):
            self.upload(changed)

    def test_bad_bytes_and_archive_members_do_not_publish(self):
        manifest = self.package()
        with self.assertRaises(ValueError):
            self.upload(manifest, b"MZ-xxxx")
        with self.assertRaises(ValueError):
            self.upload(manifest, extra="../escape")
        self.assertEqual(list((self.root / "releases").rglob("*.exe")), [])

    def test_signature_cannot_be_relabelled_as_a_new_version(self):
        manifest = self.package()
        manifest["version"] = "0.1.2"
        artifact = manifest["platforms"]["windows-x86_64"]
        artifact["url"] = artifact["url"].replace("/0.1.1/", "/0.1.2/")
        with self.assertRaisesRegex(ValueError, "signed version"):
            self.upload(manifest)

    def test_stable_promotion_uses_compare_and_swap_and_prevents_downgrade(self):
        first = self.upload(self.package())
        receive.stable(["0.1.1", first["sha256"], first["manifestSha256"], "none"], self.configuration)
        second = self.upload(self.package("0.1.2"))
        with self.assertRaisesRegex(ValueError, "index changed"):
            receive.stable(["0.1.2", second["sha256"], second["manifestSha256"], "none"], self.configuration)
        receive.stable(["0.1.2", second["sha256"], second["manifestSha256"], first["manifestSha256"]], self.configuration)
        with self.assertRaisesRegex(ValueError, "increase"):
            receive.stable(["0.1.1", first["sha256"], first["manifestSha256"], second["manifestSha256"]], self.configuration)


if __name__ == "__main__":
    unittest.main()
