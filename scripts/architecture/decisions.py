"""Read the topic files, retain their dated evidence and check board relationships."""
from datetime import date
from pathlib import Path
import os
import re

STATES = ("讨论中", "待确认", "已确认", "已取代", "已废弃")
RELATIONS = {"阶段": "phases", "清单": "lists", "模块": "modules", "强化": "work", "验收": "cases"}
SECTIONS = ("结论", "问题与现状", "方案与取舍", "落地与复核", "依据与图示", "变更记录")


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def rows(lines, labels, source):
    entries = [line.strip() for line in lines if line.strip()]
    require(all(line.startswith("|") and line.endswith("|") for line in entries),
            f"{source} 表格格式异常，检查每行首尾的竖线")
    fields = [tuple(part.strip() for part in line[1:-1].split("|")) for line in entries]
    require(len(fields) >= 3 and fields[0] == tuple(labels.split()) and
            all(re.fullmatch(r":?-{3,}:?", cell) for cell in fields[1]) and
            all(len(row) == len(fields[0]) and all(row) for row in fields), f"{source} 表格格式异常")
    return fields[2:]


def local_url(path, target, docs, base_dir=None):
    filename, mark, anchor = target.partition("#")
    destination = (path.parent / filename).resolve()
    require(not re.search(r"[:?\\\s]", target) and not Path(filename).is_absolute() and
            destination.is_file() and
            any(destination.is_relative_to(base) for base in
                (docs, docs.parent / "desktop", docs.parent / "server", docs.parent / "scripts")),
            f"{path.name} 无效的本地依据 {target}")
    return Path(os.path.relpath(destination, base_dir or docs / "00-项目管理中心")).as_posix() + mark + anchor


def topic(path, docs, known):
    text = path.read_text(encoding="utf-8")
    require(text.strip(), f"{path} 缺少决策内容")
    title = re.fullmatch(r"# (DEC-\d{3,}) · ([^|#]+)", text.splitlines()[0])
    require(title and path.stem == "-".join(title.groups()), f"{path} 编号、标题与文件名不符")
    key, name = title.groups()
    number = int(key[4:])
    require(number > 0 and key == f"DEC-{number:03d}", f"{path} 编号格式异常，从 DEC-001 依次编号")
    chunks = re.split(r"^## (.+)$", text, flags=re.M)
    require(tuple(chunks[1::2]) == SECTIONS, f"{key} 缺少约定章节或顺序有误")
    body = {section: content.strip() for section, content in zip(chunks[1::2], chunks[2::2])}
    require(all(body.values()), f"{key} 存在空章节")
    metadata = rows(chunks[0].splitlines()[1:], "属性 内容", key)
    require([k for k, _ in metadata] == ["状态", *RELATIONS, "后继"], f"{key} 属性不完整或重复")
    meta = dict(metadata)
    item = dict(id=key, name=name, status=meta["状态"], url=local_url(path, path.name, docs),
                summary=body["结论"], reason=body["问题与现状"], verify=body["落地与复核"])
    for label, group in RELATIONS.items():
        values = [] if meta[label] == "—" else meta[label].split()
        require(len(set(values)) == len(values) and set(values) <= known[group],
                f"{key} {label} 重复或编号无效 {values}")
        item[group] = values
    require({ref[:2] for ref in item["lists"]} <= set(item["phases"]),
            f"{key} 清单缺少所属阶段")
    item["options"] = []
    for line in body["方案与取舍"].splitlines():
        require(line.startswith("- ") and line[2:].strip(), f"{key} 备选方案需逐条列出")
        item["options"].append(line[2:])
    item["sources"] = []
    for line in body["依据与图示"].splitlines():
        match = re.fullmatch(r"- \[([^\]]+)\]\(([^)]+)\)", line)
        require(match, f"{key} 依据需为本地链接 {line}")
        item["sources"].append([match[1], local_url(path, match[2], docs)])
    drawings = {Path(url).with_suffix("").as_posix() for _, url in item["sources"] if url.endswith(".drawio")}
    previews = {Path(url).with_suffix("").as_posix() for _, url in item["sources"] if url.endswith(".svg")}
    require(drawings == previews, f"{key} 方案图缺少源图或预览")
    item["events"] = []
    for day, pm, status, note in rows(body["变更记录"].splitlines(), "日期 任务 状态 说明", key):
        require(date.fromisoformat(day).isoformat() == day and status in STATES and pm in known["tasks"],
                f"{key} 日期、状态或 PM 无效 {day} {status} {pm}")
        require(not item["events"] or day >= item["events"][-1]["day"], f"{key} 记录应按日期追加")
        item["events"].append(dict(day=day, task=pm, status=status, note=note))
    first, last = item["events"][0], item["events"][-1]
    require(path.parent.name == first["day"][5:7] + "月" and path.parent.parent.name == first["day"][:4],
            f"{key} 目录应取首次记录年月")
    require(last["status"] == item["status"], f"{key} 状态与最后一次记录不符")
    item["date"] = last["day"]
    item["tasks"] = list(dict.fromkeys(event["task"] for event in item["events"]))
    if meta["后继"] != "—":
        item["next"] = meta["后继"]
    require(("next" in item) == (item["status"] == "已取代"), f"{key} 后继与状态冲突")
    return item


def read_topics(docs, data):
    known = {group: {row["id"] for row in data[group]} for group in [*RELATIONS.values(), "tasks"]}
    folder = docs / "10-讨论与决策"
    paths = sorted(folder.glob("*/*/*.md"))
    require(paths and set(paths) == set(folder.rglob("DEC-*.md")), "决策目录结构异常")
    items = [topic(path, docs, known) for path in paths]
    index = {item["id"]: item for item in items}
    require(len(items) == len(index), "DEC 编号重复")
    for row in items:
        visited = set()
        while row.get("next"):
            key = row["id"]
            require(key not in visited and row["next"] in index, f"{key} 后继不存在或循环")
            visited.add(key)
            row = index[row["next"]]
        if visited:
            require(row["status"] in ("已确认", "已废弃"), f"{row['id']} 后继尚未确认")
    return sorted(items, key=lambda item: int(item["id"][4:]))


def decision_index(items):
    lines = ["| 编号 | 主题原稿 | 当前状态 | 最近记录 |", "| --- | --- | --- | --- |"]
    for item in items:
        key = item["id"]
        source = item["url"].removeprefix("../10-讨论与决策/")
        lines.append(f"| [{key}](../00-项目管理中心/index.html#decision/{key}) | "
                     f"[{item['name']}]({source}) | {item['status']} | {item['date']} |")
    return "\n".join(lines)


def board_links(items):
    fields = ("id", "name", "status", "tasks", *RELATIONS.values())
    return [{key: item[key] for key in fields} for item in items]
