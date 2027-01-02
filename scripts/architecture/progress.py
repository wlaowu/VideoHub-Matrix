"""Refresh the two linked offline views and the Markdown decision index."""
import argparse
import json
import os
import re
from pathlib import Path
from xml.etree import ElementTree as ET
from zipfile import ZipFile

from decisions import board_links, decision_index, local_url, read_topics
from portal import portal_data
from review import audit_index

ROOT = Path(__file__).resolve().parents[2] / "docs"
TASKS = ROOT / "07-开发任务"
PAGE = TASKS / "index.html"
MAP = TASKS / "02-混合架构与进度总览.md"
BOOK = ROOT / "01-六阶段方案/VideoHub-阶段与源码验收对照.xlsx"
LINK = re.compile(r"\[([^\]]+)\]\(([^)]+)\)")


def require(condition, message):
    if not condition:
        raise SystemExit(message)


def plain(value):
    return LINK.sub(r"\1", value).replace("`", "").replace("**", "").strip()


def table(text, heading, keys, base=TASKS):
    section = text.split(heading + "\n", 1)[1].split("\n#", 1)[0]
    rows = re.findall(r"^\|(.+)\| *$", section, re.M)[2:]
    out = {}
    for line in rows:
        cells = [c.strip() for c in line.split("|")]
        require(len(cells) == len(keys.split()) and all(cells), f"{heading} 列异常 {line}")
        key = cells[0]
        require(key not in out, f"{heading} 重复 {key}")
        item = dict(zip(keys.split(), cells))
        for field in ("lists", "modules", "work"):
            if field in item:
                item[field] = item[field].split()
        if "source" in item:
            link = LINK.fullmatch(item["source"])
            require(link and (base / link[2].split("#")[0]).is_file(), f"缺依据 {line}")
            item["source"], item["url"] = link.groups()
            if base != TASKS:
                item["url"] = Path(os.path.relpath(base / item["url"], TASKS)).as_posix()
        out[key] = item
    require(out, f"缺表 {heading}")
    return out


def sheet_cases():
    with ZipFile(BOOK) as book:
        names = ET.fromstring(book.read("xl/workbook.xml")).findall(".//{*}sheet")
        require(names[3].get("name") == "113 项验收", "验收工作表已变更，请复核读取规则")
        strings = ["".join(s.itertext()) for s in ET.fromstring(book.read("xl/sharedStrings.xml"))]
        rows = ET.fromstring(book.read("xl/worksheets/sheet4.xml")).findall(".//{*}row")
        cases = {}
        for row in rows[2:]:
            cells = {}
            for cell in row.findall("{*}c"):
                v = cell.findtext("{*}v", "")
                cells[cell.get("r")[0]] = strings[int(v)] if cell.get("t") == "s" else v
            if not any(cells.values()):
                continue
            fields = [cells.get(col) for col in "ABCDEFGHI"]
            if row is rows[2]:
                require(fields == "编号 状态 场景 优先级 涉及阶段 对应环节 参考项目 操作 预期结果".split(),
                        "验收表列已变更，请复核")
                continue
            key = fields[0]
            require(all(fields) and key not in cases, f"验收表缺列或编号重复 {key}")
            item = dict(zip("id status name priority stages area ref action expected".split(), fields))
            item["stages"] = [s.zfill(2) for s in item["stages"].split("、")]
            cases[key] = item
    require(set(cases) == {f"T{i:02}" for i in range(1, 114)}, "验收编号范围变更，请复核")
    return cases


# The 284993a baseline had no item IDs. Freeze only its ordinal and flag, never
# the number or the status of current requirements.
BASELINE = {
    "01-01": (9, {3, 5, 7, 9}),
    "01-02": (15, {1, 2, 8}),
    "01-03": (12, {1, 2, 3, 4}),
    "01-04": (5, set()),
    "01-05": (11, set(range(1, 11))),
}
STATES = ("已完成", "部分完成", "待验证", "未开发")


def phase_entries(item, body, items, path, cases):
    key = item["id"]
    entries = []
    for flag, raw in items:
        label = " ".join(raw.splitlines())
        match = re.fullmatch(
            r"\*\*(\d{2}-\d{2}\.\d{2}) · ([^·]+) · ([^*]+)\*\*\s+(.+?) · (T\d+(?:、T\d+)*) · (.+)", label)
        require(match, f"{key} 分项需要编号、状态、标题、验收条件、T 编号和依据：{label[:80]}")
        code, state, title, detail, tests, links = match.groups()
        require(code.startswith(key + ".") and not code.endswith(".00"), f"{key} 分项编号错误 {code}")
        require(state in STATES and (flag != " ") == (state == "已完成"), f"{code} 状态与勾选不一致")
        ids = tests.split("、")
        require(len(ids) == len(set(ids)) and all(t in cases for t in ids), f"{code} 验收引用无效")
        refs = []
        for name, url in LINK.findall(links):
            file, sep, anchor = url.partition("#")
            source = (path.parent / file).resolve()
            require(source.is_relative_to(ROOT.parent) and source.is_file(), f"{code} 依据不存在 {url}")
            rel = Path(os.path.relpath(source, TASKS)).as_posix()
            refs.append(dict(label=name, url=rel + sep + anchor))
        require(refs and not LINK.sub("", links).strip(" ·"), f"{code} 仅接受本仓依据链接")
        entries.append(dict(id=code, state=state, title=title, detail=plain(detail), tests=ids,
                            refs=refs, legacy=[]))
    counts = {state: sum(e["state"] == state for e in entries) for state in STATES}
    original = table(body, "## 原项对照", "id flag name links note")
    length, checked = BASELINE[key]
    require(list(original) == [f"{n:02}" for n in range(1, length + 1)], f"{key} 旧项缺失或错序")
    for number, old in original.items():
        old["checked"] = int(number) in checked
        require(old.pop("flag") == ("已勾" if old["checked"] else "未勾"), f"{key} 旧项 {number} 勾选变化")
        targets = old.pop("links")
        old["targets"] = [] if targets == "归档" else targets.split("、")
    item.update(track="联调" if key == "01-05" else "业务", entries=entries, counts=counts,
                original=list(original.values()))


def check_phase_one(lists, phase, cases):
    rows = [lists[key] for key in BASELINE]
    steps = [step for row in rows for step in row["entries"]]
    index = {step["id"]: step for step in steps}
    require(len(steps) == len(index), "第一阶段分项编号重复")
    for row in rows:
        for old in row["original"]:
            targets = old["targets"]
            require(len(targets) == len(set(targets)) and set(targets) <= index.keys(),
                    f"{row['id']} 旧项 {old['id']} 的去向无效")
            for key in targets:
                prefix = "" if key.startswith(row["id"] + ".") else row["id"] + "/"
                index[key]["legacy"].append(prefix + old["id"])
        used = {t for step in row["entries"] for t in step["tests"]}
        needed = {t for t, case in cases.items() if case["list"] == row["id"]}
        require(needed <= used, f"{row['id']} 未覆盖本清单正式用例 {needed - used}")
    related = [c for c in cases.values() if "01" in c["stages"]]
    missing = {c["id"] for c in related} - {t for step in steps for t in step["tests"]}
    require(not missing, f"第一阶段缺少关联验收依据 {missing}")
    phase["acceptance"] = dict(owned=sum(c["list"] in BASELINE for c in related),
                               related=len(related),
                               passed=sum(c["status"] in ("通过", "已通过") for c in related))
    for group, name in (("business", "业务"), ("joint", "联调")):
        phase[group] = {k: sum(r["counts"][k] for r in rows if r["track"] == name) for k in STATES}


def snapshot():
    text = MAP.read_text(encoding="utf-8")
    phases = table(text, "## 六阶段", "id name status now next")
    lists = table(text, "## 清单进度", "id name status now next source")
    modules = table(text, "## 模块与功能", "id name role now lists")
    folder = ROOT / "05-技术架构/01-总体架构"
    boundaries = (folder / "项目目录与模块边界.md").read_text(encoding="utf-8")
    audited = table(boundaries, "## 模块复用与写入权", "id mode reuse writer source", folder)
    require(audited.keys() == modules.keys(), f"模块写入权映射不一致 {audited.keys() ^ modules.keys()}")
    for key, module in modules.items():
        module.update(audited[key])
    batches = table(text, "## 四批强化", "id name status need goal")
    goals = table(text, "### 五项目标", "id name check work")
    work = table(text, "### 强化明细", "id name status now goal modules lists")
    history = table(text, "## 已有交付与证据", "id now gap source")
    cases = sheet_cases()
    require(set(phases) == {f"{n:02}" for n in range(7)}, "阶段编号错误")
    require(set(batches) == {"1", "2", "3", "4"}, "强化批次错误")
    require({key for goal in goals.values() for key in goal["work"]} == work.keys(),
            "架构目标与强化细项未全部对应")
    for row in [*modules.values(), *work.values()]:
        require(set(row["lists"]) <= lists.keys(), f"清单引用错误 {row['id']}")
    for row in work.values():
        require(row["id"].split(".")[0] in batches and set(row["modules"]) <= modules.keys(),
                f"批次或模块引用错误 {row['id']}")
    for relation, rows, targets in (("lists", modules, lists), ("lists", work, lists),
                                     ("modules", work, modules)):
        missing = set(targets) - {key for row in rows.values() for key in row[relation]}
        require(not missing, f"未关联 {missing}")
    seen = set()
    for path in sorted(TASKS.glob("[0-9][0-9]-*/*清单.md")):
        stage = path.parent.name[:2]
        key = stage + "-" + path.name[:2]
        require(stage in phases and key in lists and key not in seen, f"未映射或重复 {path}")
        seen.add(key)
        item = lists[key]
        item["path"] = path.relative_to(TASKS).as_posix()
        log = path.parent / "99-开发日志.md"
        require(log.exists(), f"缺日志 {path.parent}")
        phases[stage]["log"] = log.relative_to(TASKS).as_posix()
        body = path.read_text(encoding="utf-8")
        meta = re.search(r"\*\*建议批次\*\*\s*(.*?)\s*\*\*前置条件\*\*\s*(.+)", body)
        if meta:
            item["batch"], item["need"] = map(plain, meta.groups())
        else:
            require(key == "01-05", f"缺批次与前置条件 {key}")
            item.update(batch="A · A4", need="A2、A3 完成，双端契约与故障样例一致。")
        items = re.findall(r"^[ \t]*[-*] \[([ xX])\] (.+(?:\n {2,}(?![-*] ).+)*)", body, re.M)
        require(items, f"清单无开发分项 {key}")
        item["steps"] = [[flag != " ", plain(" ".join(label.splitlines()))] for flag, label in items]
        if stage == "01":
            require(key in BASELINE, f"请登记新增清单 {key}")
            phase_entries(item, body, items, path, cases)
        for cid, title, related in re.findall(r"^\| *(T\d+) *\|([^|]+)\|([^|]+)\|", body, re.M):
            case = cases.get(cid)
            require(case and "list" not in case, f"用例不存在或重复 {cid}")
            require(case["name"] == title.strip() and
                    case["stages"] == [s.strip().zfill(2) for s in related.split("、")] and
                    set(case["stages"]) <= phases.keys(), f"用例与原表不符 {cid}")
            case["list"] = key
    require(seen == lists.keys(), f"缺清单 {lists.keys() - seen}")
    require(all("list" in row for row in cases.values()), "存在未归属用例")
    check_phase_one(lists, phases["01"], cases)
    ledger = (TASKS / "tasks.md").read_text(encoding="utf-8")
    tasks = []
    # Both daily PM numbers and phase tickets (including e.g. 01-03.19)
    # are linked verbatim from the offline task board.
    ticket = r"PM-\d{8}-(?:\d{3}|\d{2}-\d{2}(?:\.\d{2})?)"
    for key, title, state in re.findall(rf"^\| ({ticket}) *\|([^|]+)\|([^|]+)\|", ledger, re.M):
        refs = []
        for label, url in LINK.findall(title + " " + state):
            if re.match(r"^https?://", url):
                continue  # The offline view only opens local project references.
            refs.append((label, local_url(TASKS / "tasks.md", url, ROOT, TASKS)))
        tasks.append(dict(id=key, name=plain(title), status=plain(state), sources=refs))
    require(len({p["id"] for p in tasks}) == ledger.count("| PM-"), "台账编号重复或格式异常")
    registered = {task["id"] for task in tasks}
    for row in work.values():
        refs = LINK.findall(row["goal"])
        for title, url in refs:
            path = (TASKS / url.split("#")[0]).resolve()
            require(path.is_relative_to(ROOT) and path.is_file(), f"无效证据 {row['id']} {title}")
        if row["status"] == "已完成":
            ids = set(re.findall(r"PM-\d{8}-\d{3}", row["goal"]))
            require(refs and ids and ids <= registered, f"缺少已登记的任务或验收依据 {row['id']}")
        if refs:
            row["goal"] = plain(row["goal"])
            row["evidence"] = refs
    for key, batch in batches.items():
        members = [r for r in work.values() if r["id"].startswith(key + ".")]
        require(members, f"强化批次 {key} 无细项")
        if batch["status"] == "已完成":
            require(all(r["status"] == "已完成" for r in members), f"强化批次 {key} 仍有未完成项")
    data = dict(phases=phases, lists=lists, modules=modules, batches=batches, work=work,
                goals=goals, history=history, cases=cases)
    data = {key: list(rows.values()) for key, rows in data.items()}
    data["tasks"] = tasks[::-1]
    data["meta"] = [dict(date=re.search(r"核对日期\*\* ([\d-]+)", text)[1],
                         base=re.search(r"业务基线\*\* `([a-f0-9]+)`", text)[1],
                         headline=re.search(r"进展标题\*\*\s*(.+)", text)[1],
                         now=plain(re.search(r"现在能操作\*\*\s*(.+)", text)[1]),
                         next=plain(re.search(r"下一步\*\*\s*(.+)", text)[1]))]
    return data


def embed(page, data):
    # One row per line keeps the generated diff local to the changed checklist or case.
    groups = []
    for key, rows in data.items():
        body = ",\n".join(json.dumps(row, ensure_ascii=False) for row in rows)
        groups.append(f'"{key}": [\n{body}\n]')
    payload = "{\n" + ",\n".join(groups).replace("<", r"\u003c") + "\n}"
    before = page.read_text(encoding="utf-8")
    after, count = re.subn(r'(<script id="snapshot" type="application/json">).*?(</script>)',
                           lambda m: m[1] + "\n" + payload + "\n" + m[2], before, flags=re.S)
    require(count == 1, "缺少唯一的离线数据区")
    return after


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    data = snapshot()
    items = read_topics(ROOT, data)
    data["decisions"] = board_links(items)
    home = ROOT / "00-项目管理中心/index.html"
    index = ROOT / "10-讨论与决策/README.md"
    directory, count = re.subn(r"(<!-- decision-index:start -->).*?(<!-- decision-index:end -->)",
                               lambda m: m[1] + "\n" + decision_index(items) + "\n" + m[2],
                               index.read_text(encoding="utf-8"), flags=re.S)
    require(count == 1, "缺少唯一的决策目录生成区")
    pages = {index: directory, PAGE: embed(PAGE, data), home: embed(home, portal_data(ROOT, data, items))}
    path, output = audit_index(ROOT, data, items)
    pages[path] = output
    for path, output in pages.items():
        if not path.exists() or path.read_text(encoding="utf-8") != output:
            require(not args.check, f"{path.name} 数据已过期，请运行 npm run docs:build")
            path.write_text(output, encoding="utf-8")
    steps = [tick for row in data["lists"] for tick, _ in row["steps"]]
    print(" · ".join(f"{k} {len(v)}" for k, v in data.items() if k != "meta"),
          f"· 勾选 {sum(steps)}/{len(steps)}")


if __name__ == "__main__":
    main()
