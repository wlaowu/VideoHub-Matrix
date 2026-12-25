"""Freeze an original SQLite checkpoint after an unknown image result; synthetic only."""
import base64
import hashlib
import json
import os
import sys
import tempfile
import uuid
from pathlib import Path
from unittest.mock import patch

sys.dont_write_bytecode = True
assert sys.version_info[:2] == (3, 12)
root = Path(__file__).resolve().parents[2]
origin = Path(os.environ.get("VIDEOBUDDY_ORIGIN_ARCHIVE_DIR") or (root.parents[1] / "video-publisher-desktop-origin")).resolve()
sys.path[:0] = [str(origin / "desktop"), str(origin / "local-ai-service")]
from publisher import providers
from publisher.store import Store

base = "https://synthetic-images.example.test/v1"
owner = {"origin": "https://platform.example.test", "product_id": "publisher", "account_id": "pending-cover"}
images = json.loads((root / "contracts/fixtures/image-compatibility.json").read_text(encoding="utf-8"))
examples = [images["decoded"][0], images["comments"][-1]]
cases = []
temporary = root / "artifacts/origin-tests/pending-cover-fixtures"
temporary.mkdir(parents=True, exist_ok=True)


class UnknownResult(Exception):
    pass


for number, example in enumerate(examples):
    with tempfile.TemporaryDirectory(dir=temporary) as folder:
        folder = Path(folder)
        reference = folder / "reference.image"
        raw = base64.b64decode(example["input_base64"])
        reference.write_bytes(raw)
        store = Store(folder / "workspace", owner=owner)
        store.save_settings({"text_provider": "api", "ai_base_url": base,
                             "image_model": "poster-v1", "text_model": "writer-v1",
                             "output_dir": str(folder / "output")})
        job = store.add(id=f"{number + 1:032x}", created=1, state="running", stage="cover",
                        action="cover", reference_path=str(reference),
                        cover_prompt="合成封面：保留人物特征与中文标题，背景使用山村和旧书。")
        captured = {}

        class Session:
            def post(self, url, **kwargs):
                captured.update(url=url, payload=kwargs["data"],
                                request_key=kwargs["headers"]["Idempotency-Key"],
                                jpeg_sha256=hashlib.sha256(kwargs["files"]["image"][1]).hexdigest())
                raise UnknownResult("synthetic indeterminate response")

        with patch.object(providers, "ai_api", return_value=(Session(), base, {"Authorization": "Bearer synthetic"})), \
             patch.object(providers.uuid, "uuid4", return_value=uuid.UUID(int=100 + number)):
            try:
                providers.generate_cover(store, job)
            except UnknownResult:
                pass
            else:
                raise AssertionError("Expected pending result")
        pending = store.get(job["id"])["ai_requests"]["cover"]
        assert pending["state"] == "pending"
        store.db.close()
        sqlite = (folder / "workspace/workspace.sqlite3").read_bytes()
        reopened = Store(folder / "workspace", owner=owner)
        assert reopened.get(job["id"])["state"] == "paused"
        assert reopened.get(job["id"])["ai_requests"]["cover"] == pending
        reopened.db.close()
        cases.append({"name": example["name"], "owner": owner, "job_id": job["id"],
                      "base_url": base, "pending": pending, "request": captured,
                      "reference_base64": example["input_base64"],
                      "sqlite_base64": base64.b64encode(sqlite).decode(),
                      "sqlite_sha256": hashlib.sha256(sqlite).hexdigest()})

target = root / "contracts/fixtures/pending-cover-python312.json"
target.write_text(json.dumps({"python": sys.version, "cases": cases}, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
print(f"Original SQLite pending/reopen fixtures: {len(cases)}")
