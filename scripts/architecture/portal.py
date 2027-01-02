"""Generate a portable, offline search index. Only publish headings and project references."""
from html import unescape
import json
from pathlib import Path
import re
import subprocess


def library(docs, decisions):
    """Use tracked documents only. Private files beside the repository never become search hits."""
    # Heading entries point to the generated reader so the fragment always matches the build.
    technical = docs / "05-技术架构"
    reader = (technical / "技术手册.html").read_text(encoding="utf-8")
    records = []

    def add(path, title, topic, terms="", anchor=""):
        relative = path.relative_to(docs)
        records.append(dict(url="../" + relative.as_posix() + anchor, name=title,
                            section=relative.parts[0] if len(relative.parts) > 1 else "项目文档",
                            topic=topic, terms=terms))

    for key, label in re.findall(r'<article id="([^"]+)" data-label="([^"]+)">', reader):
        add(technical / "技术手册.html", label, "手册", anchor="#" + key)
    for key, label in re.findall(r'<h[23] id="([^"]+)">(.+?)</h[23]>', reader):
        add(technical / "技术手册.html", unescape(re.sub("<[^>]+>", "", label)), "章节", anchor="#" + key)
    for folder, source, brief in ((technical, "07-架构图", False), (docs / "03-架构演示", "源图", True)):
        pages = json.loads((folder / source / "讲解.json").read_text(encoding="utf-8"))
        for number, page in enumerate(pages, 1):
            key = f"#p{number:02}" if brief else "#map-" + page["id"]
            add(folder / "index.html", page["title"], "架构演示" if brief else "技术图册",
                page["stage"] + " " + page["lead"], key)

    tracked = subprocess.check_output(["git", "-C", str(docs), "ls-files", "-z", "--", "."])
    paths = set(tracked.decode("utf-8").strip("\0").split("\0"))
    for item in decisions:
        if item["url"].removeprefix("../") not in paths:
            raise ValueError(f"{item['id']} 尚未纳入 Git 跟踪，请先核对公开范围")
    for relative in sorted(paths):
        path = docs / relative
        if path.suffix.lower() not in (".html", ".md", ".pptx", ".pdf", ".svg", ".drawio", ".xlsx"):
            continue
        if relative.startswith("08-测试与验收/阶段审计/") or relative == "00-项目管理中心/阅读.html":
            continue  # Batches are indexed by review.py. The reader uses the existing references.
        if relative.startswith("10-讨论与决策/20") or relative == "00-项目管理中心/index.html":
            continue  # Decision pages are indexed from their full source below.
        if path.is_symlink() or not path.is_file() or not path.resolve().is_relative_to(docs):
            raise ValueError(f"索引文件无效 {relative}")
        if relative.startswith("03-架构演示/") and len(path.relative_to(docs).parts) > 2:
            continue  # Historical slide collections have their own archive navigation.
        title, terms = path.stem, ""
        if path.suffix == ".md":
            # Do not extract raw evidence, code, private attachments or template drafts.
            if "模板" not in path.parts:
                text = path.read_text(encoding="utf-8-sig")
                headings = re.findall(r"^#{1,2} (.+)", text, re.M)
                if headings:
                    title, terms = headings[0], " ".join(headings[1:])
            if title == "README":
                title = path.parent.name
        elif path.name == "index.html":
            title = "文档导航" if path.parent == docs else path.parent.name[3:]
        kind = path.suffix[1:].upper()
        if relative.startswith("08-测试与验收/VER-"):
            kind = "工程验证"
        add(path, title, kind, terms)
    return records


def portal_data(docs, data, decisions):
    # Keep the 07 dashboard authoritative for full steps, evidence and operational status.
    compact = {
        "lists": ("id", "name", "status", "now", "next"),
        "modules": ("id", "name", "role", "now"),
        "work": ("id", "name", "status", "goal", "now"),
    }
    result = {key: data[key] for key in ("meta", "phases", "batches", "cases", "tasks")}
    for key, keep in compact.items():
        result[key] = [{k: row[k] for k in keep} for row in data[key]]
    for item, source in zip(result["lists"], data["lists"]):
        item.update(checked=sum(flag for flag, _ in source["steps"]), total=len(source["steps"]))
        if "track" in source:
            item.update(track=source["track"], counts=source["counts"])
    result.update(decisions=decisions, library=library(docs, decisions))
    return result
