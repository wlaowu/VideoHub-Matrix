"""Derive the 00 and 07 audit links from the same immutable, explicitly published batch."""
from collections import Counter
from datetime import datetime
import hashlib
import json
from pathlib import Path
import re


def records(rows):
    index = {r["id"]: r for r in rows}
    if len(index) != len(rows):
        raise ValueError("重复的审计编号")
    return index


def check_graph(tables):
    for left, edge, right, back in [
        ("issues", "proposals", "decisions", "issues"),
        ("tests", "issues", "issues", "checks"),
        ("modules", "issues", "issues", "modules"),
        ("modules", "up", "modules", "from"),
        ("stages", "cases", "cases", "stages"),
    ]:
        forward = {(row["id"], key) for row in tables[left].values() for key in row[edge]}
        reverse = {(key, row["id"]) for row in tables[right].values() for key in row[back]}
        if forward != reverse:
            raise ValueError(f"{left}/{right} 反向关联不一致 {forward ^ reverse}")
    # Some modules cooperate in both directions. Only decision prerequisites form a DAG.
    todo = {k: set(d["needs"]) for k, d in tables["decisions"].items()}
    while todo:
        ready = {k for k, needs in todo.items() if not needs}
        if not ready:
            raise ValueError(f"决策前置条件存在循环 {sorted(todo)}")
        todo = {k: needs - ready for k, needs in todo.items() if k not in ready}


# Only these retired sources are archived. Never infer fallback paths for missing files.
_ARCHIVE_ID = "PM-20261228-006"
_ARCHIVE_COMMIT = "635acacc77db3822f7b441eb33b15a326b452837"
_RETIRED = {
    "server/apps/frontend/src/components/matrix/recovery/Finance.tsx":
        "43019efe6749565cd9868c3a16bb1174547a8b8f3ca52bfd099a45ceeb7928db",
    "server/apps/frontend/src/components/matrix/recovery/RecoveryConsole.tsx":
        "80c54044d6674371f4817e7a805b600de439c08a3c87678125744b89786e2134",
    "server/scripts/recovery-console/app/api/workstation/route.ts":
        "e1babe5ad63f38385caeb76fa29936565f70b3be7bcc5e8fe870e1944c98d488",
}


def check_evidence(path, tables, commit):
    root = path.resolve().parents[4]
    counts = {}
    retired = {}
    if path.parent.name == _ARCHIVE_ID:
        if commit != _ARCHIVE_COMMIT:
            raise ValueError("归档证据基线不符 " + _ARCHIVE_ID)
        folder = root / "docs/04-归档说明" / _ARCHIVE_ID / commit
        for name, expected in _RETIRED.items():
            file = folder / (Path(name).name + ".txt")
            if file.resolve() != file or not file.is_file():
                raise ValueError("无效归档原件 " + name)
            data = file.read_bytes()
            if hashlib.sha256(data).hexdigest() != expected:
                raise ValueError("归档原件摘要不符 " + name)
            retired[name] = file
            counts[file] = len(data.decode("utf-8").splitlines())
    for kind in ("issues", "modules", "stages", "tests", "diagrams"):
        for item in tables[kind].values():
            refs = ("evidence", "testRefs") if kind == "modules" else ("refs",)
            for key in refs:
                if not item[key]:
                    raise ValueError("缺少证据 " + item["id"])
                for ref in item[key]:
                    name, _, numbers = ref.partition(":")
                    file = retired.get(name, root / name)
                    if (not name.startswith(("docs/", "server/", "desktop/", "scripts/"))
                            or ".." in Path(name).parts or file.resolve() != file or not file.is_file()):
                        raise ValueError("无效证据路径 " + ref)
                    if not numbers:
                        continue
                    bounds = re.fullmatch(r"(\d+)(?:-(\d+))?", numbers)
                    if not bounds or not 0 < int(bounds[1]) <= int(bounds[2] or bounds[1]):
                        raise ValueError("无效证据行号 " + ref)
                    # Validate ranges only against frozen copies and audit attachments.
                    # Live source lines may have moved since the audit.
                    if file in counts or path.parent in file.parents:
                        if file not in counts:
                            counts[file] = len(file.read_text(encoding="utf-8").splitlines())
                        if int(bounds[2] or bounds[1]) > counts[file]:
                            raise ValueError("证据行号越界 " + ref)


def check_runs(doc):
    """Archived dates describe actual runs, including the day a long run ended."""
    parse = datetime.fromisoformat
    start = parse(doc["meta"]["start"])
    end = parse(doc["meta"]["end"]) if doc["meta"].get("end") else None
    if start.tzinfo is None or (end and (end.tzinfo is None or end < start)):
        raise ValueError("无效的审计起止时间")
    names = set()
    for trial in doc["tests"]:
        days = set()
        for run in trial["records"]:
            begin, finish = parse(run["start"]), parse(run["end"])
            if (not begin.tzinfo or not finish.tzinfo or begin < start or finish < begin
                    or (end and finish > end)):
                raise ValueError("测试时段与批次不符 " + trial["id"])
            if not run["name"] or run["name"] in names or type(run["code"]) is not int:
                raise ValueError("缺少执行结果或复用执行记录 " + trial["id"])
            if trial["kind"] == "通过" and run["code"] != 0:
                raise ValueError("执行失败不能登记为通过 " + trial["id"])
            names.add(run["name"])
            days.update(t.astimezone(start.tzinfo).date().isoformat() for t in (begin, finish))
        if not days or sorted(days) != trial["days"]:
            raise ValueError("验证日期与执行记录不符 " + trial["id"])


def read_batch(path):
    # Parse as data only. Never import executable code or publish untracked evidence folders.
    text = path.read_text(encoding="utf-8")
    match = re.fullmatch(r"globalThis\.VHAudit = (\{.*\});\s*", text, re.S)
    if not match:
        raise ValueError(f"审计数据格式错误 {path}")
    doc = json.loads(match[1])
    if doc["meta"]["id"] != path.parent.name:
        raise ValueError("审计批次与目录不一致")
    tables = {key: records(doc[key]) for key in
              ("modules", "issues", "decisions", "tests", "cases", "lists", "stages", "diagrams")}
    keys = {"checks": "tests", "from": "modules", "up": "modules", "proposals": "decisions"}
    for name, rows in tables.items():
        for item in rows.values():
            for key, ids in item.items():
                target = keys.get(key, key)
                if name == "decisions" and key == "decisions":
                    if not all(re.fullmatch("DEC-[0-9]{3}", ref) for ref in ids):
                        raise ValueError("既有决策编号错误 " + item["id"])
                    continue
                if target in tables and isinstance(ids, list):
                    missing = set(ids) - tables[target].keys()
                    if missing:
                        raise ValueError(f"{name} {item['id']} 的 {key} 缺少 {missing}")
    check_runs(doc)
    for case in doc["cases"]:
        if case["list"] not in tables["lists"]:
            raise ValueError("验收关联清单不存在 " + case["id"])
    if len(set(doc["top"])) != len(doc["top"]) or not set(doc["top"]) <= tables["issues"].keys():
        raise ValueError("重点问题缺失或重复")
    for issue in doc["issues"]:
        if (not re.fullmatch(re.escape(issue["category"]) + r"-\d{3}", issue["id"])
                or issue["priority"] not in {"P0", "P1", "P2", "P3"}):
            raise ValueError("问题编号或等级无效 " + issue["id"])
        if issue["priority"] in ("P0", "P1") and not all(issue.get("cross", {}).get(key)
                                                             for key in ("why", "limit")):
            raise ValueError("高优先级问题缺少交叉证据或适用边界 " + issue["id"])
        if issue["evidenceKind"] == "运行复现" and not issue["checks"]:
            raise ValueError("缺少复现实验 " + issue["id"])
        required = ("title modules category priority proof now expect cause impact refs verify "
                    "fix alt cost risk needs accept status history proposals").split()
        if any(not issue.get(col) for col in required):
            raise ValueError("问题记录不完整 " + issue["id"])
        for key in issue["proposals"]:
            if issue["id"] not in tables["decisions"][key]["issues"]:
                raise ValueError("议题没有反向关联 " + key)
    for decision in doc["decisions"]:
        issue_levels = [tables["issues"][k]["priority"] for k in decision["issues"]]
        required = "name area now problem why reason skip tasks accept status day".split()
        if (not issue_levels or min(issue_levels) != decision["level"] or
                any(not decision.get(k) for k in required) or
                any(not option.get(k) for option in decision["options"]
                    for k in ("label", "gain", "loss", "cost"))):
            raise ValueError("决策记录不完整或优先级不符 " + decision["id"])
        if not set(decision["needs"]) <= tables["decisions"].keys():
            raise ValueError("议题依赖错误 " + decision["id"])
        if len(decision["options"]) != 2 or decision["recommend"] not in ("A", "B"):
            raise ValueError("缺少可比较的选项 " + decision["id"])
    for col, key in [("priority", "byPriority"), ("proof", "byProof"),
                     ("evidenceKind", "byEvidence"), ("category", "byArea")]:
        if Counter(i[col] for i in doc["issues"]) != doc["summary"][key]:
            raise ValueError("汇总与问题不符 " + key)
    for key in ("modules", "stages"):
        if {t for item in doc[key] for t in item["cases"]} != set(tables["cases"]):
            raise ValueError("正式验收映射不完整 " + key)
    check_graph(tables)
    check_evidence(path, tables, doc["meta"]["commit"])
    return doc


def resolved_topics(topics, pages, decisions):
    """Use explicit decisions, leaving the audit and the issue status untouched."""
    targets = {
        "../" + p["href"] + "#decisions/" + d["id"]: (d["batch"], d["id"])
        for p in pages for d in decisions if p["id"] == d["batch"]
    }
    resolutions = {}
    for topic in topics:
        for label, url in topic["sources"]:
            if not label.startswith("已裁决"):
                continue
            if url not in targets or topic["status"] != "已确认":
                raise ValueError(f"{topic['id']} 没有对应的已确认议题 {url}")
            batch, qid = targets[url]
            key = batch + "/" + qid
            if label != "已裁决 " + qid or key in resolutions:
                raise ValueError(f"{key} 议题编号不符或重复裁决")
            resolutions[key] = topic["id"]
    return resolutions


def audit_index(docs, data, topics):
    # New batches must be explicitly listed after checking their public scope.
    names = ["PM-20261228-006"]
    pages, issues, decisions, traces = [], [], [], {}
    experiments, roles, diagrams = [], [], []
    for name in names:
        folder = docs / "08-测试与验收" / "阶段审计" / name
        report = read_batch(folder / "记录.js")
        for field, source in (("work", "work"), ("decisions", "decisions")):
            valid = {r["id"] for r in data[source]}
            for row in report["decisions"]:
                if not set(row[field]) <= valid:
                    raise ValueError("未关联到原始总表 " + row["id"] + "/" + field)

        def pick(row, fields):
            return {k: row[k] for k in fields.split()}

        pages.append({**pick(report["meta"], "id commit version client releases start end summary headline firstLabel gate"),
                      "href": (folder / "index.html").relative_to(docs).as_posix(),
                      "modules": len(report["modules"]), "tests": len(report["tests"]),
                      "proof": report["summary"]["byEvidence"]})
        experiments.extend(dict(batch=name, **pick(row, "id name kind issues days"))
                           for row in report["tests"])
        roles.extend(dict(batch=name, **pick(row, "id name tag checks issues"))
                     for row in report["modules"])
        diagrams.extend(dict(batch=name, **pick(row, "id title issues"))
                        for row in report["diagrams"])
        issues.extend(dict(batch=name, **pick(row, "id title modules category priority status "
                                            "evidenceKind cases lists work proposals checks"))
                      for row in report["issues"])
        decisions.extend(dict(batch=name, **pick(row, "id name status area issues level decisions modules"))
                         for row in report["decisions"])
        # Preserve the difference between an import, a known base and an actual delivery.
        for record in report["history"]:
            traces[record["pm"]] = pick(record, "firstLedgerCommit gitTrace basisLimit "
                                       "workingNotes verification decisionRecords recordedBases "
                                       "worklog stageHeaders taskFiles")
            traces[record["pm"]]["baseline"] = report["meta"]["commit"]
    result = dict(batches=pages, issues=issues, decisions=decisions, traces=traces,
                  resolutions=resolved_topics(topics, pages, decisions),
                  trials=experiments, roles=roles, diagrams=diagrams,
                  progress=dict(**data["meta"][0], phase=data["phases"][0],
                                total=sum(len(x["steps"]) for x in data["lists"]),
                                marked=sum(done for x in data["lists"] for done, _ in x["steps"]),
                                pending=sum(t["status"] == "待执行" for t in data["cases"]),
                                cases=len(data["cases"])))
    payload = json.dumps(result, ensure_ascii=False, indent=2).replace("<", r"\u003c")
    return docs / "00-项目管理中心/共用/overview.js", "globalThis.VHIndex = " + payload + ";\n"
