"""Read-only probes against the frozen source and existing synthetic fixtures."""
import base64
import hashlib
import io
import json
import os
import platform
import sys
import unicodedata
from pathlib import Path

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[2]
origin = Path(os.environ.get("VIDEOBUDDY_ORIGIN_ARCHIVE_DIR") or (root.parents[1] / "video-publisher-desktop-origin")).resolve()
sys.path[:0] = [str(origin / "desktop"), str(origin / "local-ai-service")]

from PIL import Image, features
from publisher import providers
from publisher.platform_account import epoch
from publisher.youtube import YouTube


def evaluate(function, value):
    try:
        return function(value)
    except ValueError:
        return None


def read_fixture(name):
    return json.loads((root / "contracts" / "fixtures" / name).read_text(encoding="utf-8"))


differences = []
checks = 0
for group, function in [("source_url", providers.source_url),
                        ("channel_scan_url", providers.channel_scan_url),
                        ("video_id", YouTube.video_id)]:
    for case in read_fixture("publisher-compatibility.json")[group]:
        actual = evaluate(function, case["input"])
        checks += 1
        if actual != case["output"]:
            differences.append({"group": group, "input": case["input"],
                                "expected": case["output"], "actual": actual})
for case in read_fixture("platform-epoch.json"):
    actual = evaluate(epoch, case["input"])
    checks += 1
    if actual != case["output"]:
        differences.append({"group": "epoch", "input": case["input"],
                            "expected": case["output"], "actual": actual})

images = read_fixture("image-compatibility.json")
for group in ["decoded", "comments"]:
    for case in images[group]:
        image = Image.open(io.BytesIO(base64.b64decode(case["input_base64"]))).convert("RGB")
        if group == "comments":
            image.thumbnail((1536, 1536))
        output = io.BytesIO()
        image.save(output, "JPEG", quality=88)
        actual = hashlib.sha256(output.getvalue()).hexdigest()
        checks += 1
        if actual != case["jpeg_sha256"]:
            differences.append({"group": "image", "input": case["name"],
                                "expected": case["jpeg_sha256"], "actual": actual})

# Persist the changed scalars, so cross-version differences remain reviewable.
folding, digits = {}, {}
fold_hash, digit_hash = hashlib.sha256(), hashlib.sha256()
for point in range(0x110000):
    if 0xD800 <= point <= 0xDFFF:
        continue
    char = chr(point)
    folded = char.casefold()
    fold_hash.update(folded.encode("utf-8"))
    if folded != char:
        folding[str(point)] = folded
    digit = unicodedata.decimal(char, None)
    code = digit if digit is not None else 10 if char.isdigit() else 255
    digit_hash.update(bytes([code]))
    if code != 255:
        digits[str(point)] = code

print(json.dumps({
    "python": sys.version, "executable": sys.executable,
    "implementation": platform.python_implementation(),
    "unicode": unicodedata.unidata_version, "pillow": Image.__version__,
    "libjpeg_turbo": features.version("libjpeg_turbo"),
    "fixture_checks": checks, "fixture_differences": differences,
    "fold_sha256": fold_hash.hexdigest(), "digit_sha256": digit_hash.hexdigest(),
    "folding": folding, "digits": digits,
}, ensure_ascii=True, indent=2))
