"""Offline archive audit limited to PM-20261228-006, 08-history. Run from repository root."""
from collections import Counter, defaultdict
from functools import lru_cache
from hashlib import sha256, file_digest
from io import BytesIO
from pathlib import Path
import json
import posixpath
import re
import subprocess
import tarfile
from xml.etree import ElementTree as ET
from zipfile import ZipFile

HERE = Path(__file__).resolve().parent
assert HERE == Path("artifacts/PM-20261228-006/08-history-recheck").resolve()
BASE = "635acacc77db3822f7b441eb33b15a326b452837"
DOC = "docs/"
TASK = DOC + "07-开发任务/"
VER = DOC + "08-测试与验收/"
DEC = DOC + "10-讨论与决策/"
HAND = DOC + "项目交接.md"
BOOK = DOC + "01-六阶段方案/VideoHub-阶段与源码验收对照.xlsx"
LED = TASK + "tasks.md"
PROG = TASK + "02-混合架构与进度总览.md"
PAR = TASK + "01-并行任务状态与依赖清单.md"
A4 = VER + "VER-20261226-collection-a4.md"
CAT = VER + "VER-20261227-creator-catalog.md"
PM = r"PM-\d{8}-\d{3}"
LINK = r"\[([^\]]+)\]\(([^)]+)\)"
def git(*a, raw=False):
    b = subprocess.check_output(["git", "--no-pager", "-c", "core.quotePath=false", *a])
    return b if raw else b.decode("utf-8")
@lru_cache(None)
def read(path, rev=BASE):
    assert "/模板/" not in path
    return git("show", rev + ":" + path)
def asjson(data):
    return json.dumps(data, ensure_ascii=False, indent=2) + "\n"
def check(condition, result):
    if not condition:
        raise AssertionError(result)
    checks.append(result)
def norm(s):
    return re.sub(LINK, r"\1", s).strip().replace("`","").replace("**","")
def local(path,target):
    url, mark, anchor = target.partition("#")
    return posixpath.normpath(posixpath.join(posixpath.dirname(path),url)) + mark + anchor
def links(path,line):
    return [local(path, dest) for _,dest in re.findall(LINK,line) if not dest.startswith(("http:","https:"))]
def refs(path, find):
    return [f"{path}:{i}" for i,s in enumerate(read(path).splitlines(),1) if find in s]
def exists(path):
    p=path.partition("#")[0]
    return p in paths or p in folders
def shorttask(key):return "PM-202612"+key
def table(path,heading):
    block=read(path).split(heading+"\n",1)[1].split("\n#",1)[0]
    return [[f.strip() for f in row.strip().strip("|").split("|")] for row in block.splitlines() if row.startswith("|")][2:]
def snapshot(path):
    return json.loads(re.search(r'<script id="snapshot" type="application/json">(.*?)</script>',read(path),re.S)[1])
def ledger(rev):
    return {part[1].strip():(i,norm(part[2]),norm(part[3]),links(LED,s))
            for i,s in enumerate(read(LED,rev).splitlines(),1) if s.startswith("| PM-") for part in [s.split("|")]}
def digest(k):return file_digest(Path(k).open("rb"),"sha256").hexdigest()

checks=[]
paths = set(git("ls-tree","-r","--name-only",BASE).splitlines())
folders={str(folder) for p in paths for folder in Path(p).parents}
commits = {}
for line in git("log","--reverse","--topo-order","--format=%H%x09%P%x09%aI%x09%s",BASE).splitlines():
    sha, parents, when, title = line.split("\t",3)
    short = sha[:7]
    assert short not in commits
    commits[short] = dict(sha=sha,parents=parents.split(),date=when,subject=title)
def full(abbr):
    if abbr is None:return None
    sha=commits[abbr[:7]]["sha"]
    assert sha.startswith(abbr)
    return sha
check(len(commits)==76 and git("rev-parse","v2.0.15^{}","v3.0.0-baseline^{}").splitlines()==[full("524d353"),full("f40c7de")],"76 个可达提交，2 个基线标签指向已记录提交。")
used = set()
def changes(a,b):
    return git("diff","--name-only","--no-renames",a,b).splitlines()
for rev,item in commits.items():
    if rev in {"524d353","f40c7de"}:
        item["note"]="基线汇入，未导出历史文件列表。"
        continue
    diff = changes(item["parents"][0],rev)
    item.update(total=len(diff),documents=sum(p.startswith("docs/") for p in diff),
                codeAndTests=[p for p in diff if p.startswith(("desktop/","server/","scripts/")) and p.endswith((".ts",".tsx",".mjs",".js",".jsx",".rs",".prisma",".css",".py",".html",".json")) and "/.env" not in p])
    if len(item["parents"])==2:
        item["mergeSecondParentMatchesAllChangedPaths"]=all(
            git("rev-parse",rev+":"+p).strip()==git("rev-parse",item["parents"][1]+":"+p).strip() for p in diff)
        assert item["mergeSecondParentMatchesAllChangedPaths"]
check(sum(len(c["parents"])==2 for c in commits.values())==10,"全部 10 个双亲集成点的改动均与相应任务提交逐路径核对。")
first={}
history=defaultdict(list)
previous={}
for r in git("log","--reverse","--first-parent","--format=%H",BASE,"--",LED).splitlines():
    now=ledger(r)
    assert not previous.keys()-now.keys()
    for key,(_,n,s,targets) in now.items():
        first.setdefault(key,r)
        if key not in previous or previous[key][1:]!=(n,s,targets):
            history[key].append(r)
    previous=now
current=ledger(BASE)
expected=[shorttask(f"{day}-{i:03}") for day,count in ((25,20),(26,29),(27,8),(28,5)) for i in range(1,count+1)]
check(list(current)==expected and set(first)==set(expected),"62 条 PM 逐项可追溯初次入账，未含本轮 006。")
portal = snapshot(DOC+"00-项目管理中心/index.html")
board = snapshot(TASK+"index.html")
check(all(board[g]==portal[g] for g in ("meta","phases","batches","cases","tasks")),"00 与 07 的元数据、阶段、批次、验收、任务一致。")
for key in ("lists","work","modules","decisions"):
    records={t["id"]:t for t in board[key]}
    assert len(records)==len(board[key])==len(portal[key])
    for item in portal[key]:
        r=records[item["id"]]
        assert all(r[k]==v for k,v in item.items() if k in r),(key,item["id"])
        if key=="lists":assert (item["checked"],item["total"])==(sum(x[0] for x in r["steps"]),len(r["steps"]))
check(True,"00 与 07 的 22 清单、18 强化细项、31 模块、20 决策共有字段一致。")
for t in board["tasks"]:
    key=t["id"]
    i,n,s,targets=current[key]
    assert (n,s,targets)==(t["name"],t["status"],[local(LED,u) for label,u in t["sources"]]),key
    assert all(exists(x) for x in targets)
check([t['id'] for t in board["tasks"]]==expected[::-1] and sum(bool(r[3]) for r in current.values())==59 and sum(len(r[3]) for r in current.values())==115,"59 条 PM 的 115 次直接本地引用均存在，另有 3 条无直接引用。")
records=sorted(p for p in paths if p.startswith((TASK,VER,DEC)) and p.endswith(".md") and "/模板/" not in p)+[HAND]
verfiles=[p for p in records if p.startswith(VER+"VER-")]
workfiles=[p for p in records if p.startswith(TASK+"worklog/WORK-")]
stagefiles=[p for p in records if p.endswith("/99-开发日志.md")]
briefs=[p for p in records if p.endswith("-任务书.md")]
reports=[p for p in records if p.endswith("-交付报告.md")]
decs=[p for p in records if re.match(DEC+r"\d{4}/\d{2}月/DEC-",p)]
lib={local(DOC+"00-项目管理中心/index.html",x["url"]) for x in portal["library"]}
check((len(verfiles),len(workfiles),len(stagefiles),len(briefs),len(reports),len(decs))==(22,15,7,6,4,20),"核对 22 份 VER、15 份 WORK、7 份阶段日志、6 份任务书、4 份交付报告、20 份 DEC。")
check(set(verfiles+stagefiles+workfiles+briefs+reports)<=lib,"工程验收、历史工作、阶段日志、任务书与交付报告均在管理中心文档库。")
md_sha=defaultdict(list)
for path in records:
    for i,line in enumerate(read(path).splitlines(),1):
        for x in re.findall(r"(?<![\da-zA-Z])([a-f0-9]{7,40})(?![\da-zA-Z])",line):
            if x.isnumeric():continue
            if x[:7] in commits:
                md_sha[full(x)].append(f"{path}:{i}")
            else:
                assert x[:7] in {"326cae9","3a26b22","41e0cdc","33ff850"} or re.fullmatch(r"\d+e0",x),(path,x)
for key in commits:
    commits[key]["documentCitations"]=sorted(set(md_sha.get(full(key),[])))
check(True,"复核 07、08、10 与项目交接正文的本仓提交引用，另区分四个上游版本和外部资料编号。")

def workbook(rev):
    with ZipFile(BytesIO(git("show",rev+":"+BOOK, raw=True))) as archive:
        sheets=ET.fromstring(archive.read("xl/workbook.xml")).findall(".//{*}sheet")
        target=next(n for n in sheets if n.get("name")=="113 项验收")
        rid=next(v for k,v in target.attrib.items() if k.endswith("}id"))
        mapping=ET.fromstring(archive.read("xl/_rels/workbook.xml.rels"))
        name=next(n.get("Target") for n in mapping if n.get("Id")==rid)
        name=name[1:] if name.startswith("/") else "xl/"+name
        strings=["".join(t.itertext()) for t in ET.fromstring(archive.read("xl/sharedStrings.xml"))]
        data=[]
        for row in ET.fromstring(archive.read(name)).findall(".//{*}row"):
            values={}
            for cell in row.findall("{*}c"):
                v=cell.findtext("{*}v","")
                values[re.sub("[0-9]","",cell.get("r"))]=strings[int(v)] if cell.get("t")=="s" else v
            if not re.fullmatch(r"T\d+",values.get("A","")):continue
            fields=[values[k] for k in "ABCDEFGHI"]
            obj=dict(zip("id status name priority stages area ref action expected".split(),fields))
            obj["stages"]=[k.zfill(2) for k in obj["stages"].split("、")]
            data.append(obj)
        return {d["id"]:d for d in data}
cases=workbook(BASE)
Tset={f"T{i:02}" for i in range(1,114)}
check(set(cases)==Tset and Counter(r["status"] for r in cases.values())=={"待执行":113} and Counter(r["priority"] for r in cases.values())=={"高":104,"中":9},"按 XLSX 实际工作表关系读取 T01–T113，104 高、9 中，113 全部待执行。")
case_history=[]
prior={}
for rev in git("log","--reverse","--first-parent","--format=%h",BASE,"--",BOOK).splitlines():
    actual=workbook(rev)
    assert set(actual)==Tset
    case_history.append(dict(sha=full(rev),states=Counter(x["status"] for x in actual.values()),
      initial=not prior, alteredCases=[k for k in actual if k in prior and actual[k]!=prior[k]]))
    prior=actual
check(len(case_history)==13 and prior==cases and all(x["states"]=={"待执行":113} for x in case_history),"工作簿 13 个版本各有 113 项待执行，保留各次字段有变化的编号。")
check({x["id"]:{k:v for k,v in x.items() if k!="list"} for x in board["cases"]}==cases,"原表 113 项九列与两页一致。")
owner={}
lists=[]
for rec in board["lists"]:
    key=rec["id"]
    path=TASK+rec["path"]
    log=posixpath.dirname(path)+"/99-开发日志.md"
    assert log in stagefiles and exists(path) and exists(local(PROG,rec["url"]))
    text=read(path)
    # Markers are checked independently of the dashboard's text folding.
    ticks=[(i,m[1].lower()=="x") for i,y in enumerate(text.splitlines(),1) if (m:=re.match(r"^\s*[-*] \[([xX ])\] ",y))]
    assert [val for i,val in ticks]==[x[0] for x in rec["steps"]]
    for id,title,stages in re.findall(r"^\| *(T\d+) *\|([^|]+)\|([^|]+)\|",text,re.M):
        assert id not in owner and cases[id]["name"]==title.strip() and cases[id]["stages"]==[z.strip().zfill(2) for z in stages.split("、")]
        owner[id]=key
    revisions=git("log","--format=%h",BASE,"--",path).splitlines()
    lists.append(dict(id=key,name=rec["name"],status=rec["status"],path=path,stageLog=log,created=full(revisions[-1]),latest=full(revisions[0]),
                      checkedLines=[i for i,val in ticks if val],total=len(ticks),caseIds=[k for k in owner if owner[k]==key],
                      evidence=local(PROG,rec["url"]),decisions=[d["id"] for d in portal["decisions"] if key in d["lists"]]))
check(owner=={c["id"]:c["list"] for c in board["cases"]} and set(owner)==Tset,"逐项对照 T 编号、场景与涉及阶段，每项只有一个主清单。")
check((sum(len(r["checkedLines"]) for r in lists),sum(r["total"] for r in lists),sum(r["total"] for r in lists if r["id"].startswith("01-")))==(21,119,52),"22 份清单共 119 个开发分项，21 项勾选集中在第一阶段 52 项中。")
listset={d["id"] for d in lists}
modset={m["id"] for m in board["modules"]}
wset={r["id"] for r in board["work"]}
assert len(listset)==22 and len(modset)==31 and len(wset)==18
for m in board["modules"]:
    assert exists(local(PROG,m["url"])) and set(m["lists"])<=listset
batches=[]
for b in board["batches"]:
    batch={**b,"entries":[]}
    for w in board["work"]:
        if not w["id"].startswith(b["id"]+"."):continue
        assert set(w["lists"])<=listset and set(w["modules"])<=modset
        ids=re.findall(PM,w["goal"])
        e=[local(PROG,u) for label,u in w.get("evidence",[])]
        assert all(exists(p) for p in e)
        if w["status"]=="已完成":
            assert ids==["PM-20261228-002"] and e==[VER+"VER-20261228-postiz-boundaries.md"]
        batch["entries"].append(dict(id=w["id"],name=w["name"],status=w["status"],tasks=ids,source=e,modules=w["modules"],lists=w["lists"]))
    batches.append(batch)
check([len(b["entries"]) for b in batches]==[8,5,3,2] and Counter(w["status"] for w in board["work"])=={"已完成":2,"待复核":6,"未启动":10},"4 批共 18 项，1.01/1.02 的两项完成记录均指向 PM-20261228-002，未发现未挂证据的完成项。")
decisions=[]
for d in portal["decisions"]:
    path=local(DOC+"00-项目管理中心/index.html",d["url"])
    assert path in decs
    body=read(path)
    assert body.startswith("# "+d["id"]+" · "+d["name"]+"\n")
    metadata=dict(table(path,body.splitlines()[0]))
    assert metadata["状态"]==d["status"] and metadata["后继"]==d.get("next","—")
    for field,k in (("阶段","phases"),("清单","lists"),("模块","modules"),("强化","work"),("验收","cases")):
        assert metadata[field].replace("—","").split()==d[k]
        assert set(d[k])<={t["id"] for t in board[k]}
    events=table(path,"## 变更记录")
    assert [dict(zip(("day","task","status","note"),row)) for row in events]==d["events"]
    assert all(row[1] in current for row in events) and events[-1][2]==d["status"]
    assert all(row[0].replace("-","")==row[1][3:11] for row in events)
    evidence=links(path,body)
    assert evidence==[local(DOC+"00-项目管理中心/index.html",u) for label,u in d["sources"]]
    assert all(exists(file) for file in evidence)
    decisions.append(dict(id=d["id"],name=d["name"],status=d["status"],successor=d.get("next"),path=path,
        events=[dict(day=day,pm=k,state=status) for day,k,status,note in events],source=evidence,
        caseIds=d["cases"],lists=d["lists"],strengthening=d["work"],
        caseOwnerNotExplicit={c:owner[c] for c in d["cases"] if owner[c] not in d["lists"]}))
linked={x["pm"] for d in decisions for x in d["events"]}
check(Counter(d["status"] for d in decisions)=={"已确认":18,"已取代":1,"待确认":1} and len(linked)==33 and sum(len(d["events"]) for d in decisions)==54,
      "20 项决策原稿的 54 条事件与管理中心逐行一致，涉及 33 个不同 PM。")
check([(d["id"],d["successor"]) for d in decisions if d["successor"]]==[("DEC-017","DEC-005")] and [d["id"] for d in decisions if d["status"]=="待确认"]==["DEC-006"],"现行取代关系为 DEC-017 到 DEC-005，DEC-006 仍待确认。")

# Explicit local mapping of PM records to anchor commits. For the original baseline
# no individual changesets are invented. Roles describe the evidence in the tree.
anchors={}
comments={}
sources={}
baselines=defaultdict(list)
def assign(key, sequence, comment="", source=()):
    k=shorttask(key)
    anchors[k]=[]
    for spec in sequence.split():
        role,rev=spec.split("/")
        anchors[k].append(dict(role=role,sha=full(rev)))
        used.add(rev)
    comments[k]=comment
    sources[k]=list(source)
def base(key,rev,document,kind):
    # A recorded reference is required. A first-parent SHA by itself is insufficient.
    r=refs(document,rev)
    assert r,(key,rev,document)
    baselines[shorttask(key)].append(dict(role=kind,sha=full(rev),citedAt=r))

oldlog=TASK+"worklog/WORK-20261225-skeleton.md"
assign("25-001","导入/524d353","本地标签 v2.0.15，后续历史不沿用旧通道或数据。",[oldlog])
pre={
 "25-002":"工作记录列出旧版导入为基线，早期清理已记录。",
 "25-003":"有第一轮清理后及第二轮进行中的快照索引，未形成单独提交，旧业务验证未全部完成。",
 "25-004":"骨架与旧功能参考区隔离，交付见骨架记录。",
 "25-005":"早期调研仅在本机保管，仓内索引列字节数及摘要。",
 "25-006":"Postiz 研究原件，后续实际接入见 009。",
 "25-007":"Spacedrive 作为恢复设计参考。",
 "25-008":"Cap、Trigger.dev 两份研究原件，均为参考。",
 "25-009":"Postiz 接入，来源记录与当时工程验收分开。",
 "25-010":"迁移记录与 44 包归档清单，本机总压缩包的摘要和条目数已核对。",
 "25-011":"迁移验证集中记在项目交接，未单列 VER。",
 "25-012":"后台基础与模拟任务工程记录，Windows 与后续 Linux 复核分别记载。",
 "25-013":"未提交描述的是当次审计工作树，随后纳入 f40c7de。",
 "25-014":"当时确认沿用 Temporal 且不引入 n8n。部署、Pi 与边缘传输仅有技术说明。",
 "25-015":"两端组件与界面验证，ReelFarm 当时待核。",
 "25-016":"37 页为该轮技术演示历史值，当前版本 38 页。",
 "25-017":"20 页通用演示，与技术图册分开。",
 "25-018":"桌面运行身份 0.2A，未推进正式数据迁移。",
 "25-019":"工程检查及两端协作规则，不代表上线。",
 "25-020":"Server 骨架 S1、S2，旧任务与真实依赖另验。",
 "26-001":"Server S3，身份与权限仅有隔离库和浏览器范围，设备数量旧口径由 015 调整。",
 "26-002":"工程规范第 1 批。",
 "26-003":"工程规范第 2 批。",
 "26-004":"工程规范第 3 至 5 批，T04、T05 仅工程示范。",
 "26-005":"隔离工程开发前复核，保留真实接入缺口。",
}
for key,note in pre.items():
    extra={"25-003":[oldlog],"25-005":[VER+"evidence/catalog.json"],"25-011":[HAND]}.get(key,[])
    assign(key,"基线汇入/f40c7de",note,extra)
    for p in workfiles+verfiles:
        if shorttask(key) in read(p).splitlines()[0] and "524d353" in read(p):
            base(key,"524d353",p,"追溯旧版导入，不能据此还原当时的未提交现场" if key=="25-004" else "当时工作树 HEAD，未提交改动另见原件")
assign("26-006","三代基线/f40c7de 后续登记/840a549 权限边界/e51e706","本地标签 v3.0.0-baseline。远端状态未联网重查。")
base("26-006","524d353",HAND,"保留的导入基线")
assign("26-007","计划/840a549","初始 21 份分阶段清单，A4 第 22 份后由 022 补入。")
assign("26-008","规则与检查/2164bd3")
assign("26-009","历史开关/d15938d 后续恢复/e51e706","仓库设置只按当期记录，未访问 GitHub。")
assign("26-010","分工与角色检查/e51e706","首批尚未派工为任务当时状态，后续见 016、017。")
assign("26-011","方案/54279f8","PowerTokens 唯一模型入口，待实施。")
assign("26-012","方案/a9bffba","工作站直连，待实施。")
assign("26-013","曾确认/f848178 被取代/d6d579c","首轮确认原文可在 f848178 的 AI 阶段日志与交接复核。DEC-017 当时状态有误。")
assign("26-014","后继方案/d6d579c","24 小时工作站模型令牌，保留逐笔核验。")
assign("26-015","业务及协议/f11e30e 开工前复验/3c2e12a","内部使用边界替代旧商业激活口径。")
stage1=next(p for p in stagefiles if p.startswith(TASK+"01-"))
stage0=next(p for p in stagefiles if p.startswith(TASK+"00-"))
base("26-015","d6d579c",stage1,"变更前旧规则")
assign("26-016","任务提交/f46c9e6 总控登记/1815c16 合并/d0ef7b4 集成复验/5b4aedb","A2 只读查询及写入重验。")
assign("26-017","任务提交/dc5d081 总控登记/1815c16 合并/4334c8c 集成复验/5b4aedb","A3 重连及原分配核对。")
for key in ("26-016","26-017"):base(key,"3c2e12a",PAR,"A2、A3 共同派工基线")
assign("26-018","方案/62d50cd","工作站自主发现与直连。")
assign("26-019","图稿归档/f3273a0 多钥能力/8e83d3c","台账、交接与图索引有迹可查，第一阶段日志从 018 跳至 020。")
assign("26-020","共用采集密钥/a874de0","首版使用规则，后续模拟见 A4，真实供应商待验。")
assign("26-021","底座审计/cf418f3","A4 未联调为当时状态，后续见 029。")
base("26-021","a874de0",VER+"VER-20261226-collection-reuse.md","底座复用审计对照基线")
assign("26-022","规划/3011693","增加 A4 清单与两份任务书草案。协议与派工后续见 023、024。")
assign("26-023","初稿/3011693 定版/0937ec8 派工/ffdb065 共同契约/a252a3a 开发/103392e 修正/339d630 初次集成/a4c9007 报告格式/1beef09 合并/dd64a04 同号修正/1f526a8 合并/7370ed4 复验/7e60659","v1 为历史记录，续办 v2、v3、v4 分见次日 006、007、008。",[A4,CAT])
assign("26-024","初稿/3011693 定版/0937ec8 派工/ffdb065 共同契约/a252a3a 开发/c140326 修正/d98e7df 合并/a867ed9 复验/7e60659","v1 为历史记录，续办 v2、v3、v4 分见次日 006、007、008。",[A4,CAT])
for key in ("26-023","26-024"):
    base(key,"0937ec8",PAR,"v1 派工")
    base(key,"a252a3a",A4,"快进后的共同契约")
assign("26-025","规则与编号/8acb09a 规划排版/2d6bcce","全局会话递增，三个入口仍须分别验收。")
assign("26-026","费用方案/49d898b","异常重发规则由 027 调整。")
assign("26-027","恢复方案/a46417a","限制参数由 028 明确。")
assign("26-028","额度与许可/36e7b7c","双端分项通过，后续在 A4 中复验，真实费用待验。",[A4])
assign("26-029","隔离联调及台账/7e60659 Windows测试修复/f256ec8","A4 先有 10 组 31 例，次日增加协同恢复到 37 例。联调记录跨午夜入库，编号仍沿用原任务。")
base("26-029","a252a3a",A4,"共同契约")
base("26-029","7370ed4",A4,"A4 同号恢复修正后的集成基线")
for key in ("27-001","27-002"):
    assign(key,"草案/7e60659","仅 v0.1，未派工。7370ed4 只作工程参考，无派工基线及交付。")
assign("27-003","协同恢复及热加载/eada30d","A4-11，原始本机 commit 文件所在目录使用了旧号 PM-20261226-030，按提交归回本条。")
base("27-003","f256ec8",A4,"复验基线")
assign("27-004","原生热加载与调试管理台/0322746")
base("27-004","eada30d",A4,"复验基线")
assign("27-005","导航及离线字体/ec2e16f","VER 有两端字体核对，DEC-014 未关联该条。")
base("27-005","0322746",A4,"复验基线")
assign("27-006","v2派工/b8c26f7 总控代理/6bbf255 服务端/53124f1 服务端合并/5faffc9 桌面/46e9387 桌面合并/d21c5c7 复验/69df5de","023、024 续办 v2。69df5de 的 Windows Actions 失败记录见随后 007，不能由隔离通过推断线上通过。",reports[-2:])
base("27-006","b8c26f7",PAR,"v2 共同派工基线")
assign("27-007","v3分工/d98dc59 服务端直接集成/63c5368 桌面直接集成/d4670db 总控复验/410a562","v3 按差异直接集成，两端各四个实现文件及一份报告，没有任务分支合并提交。",reports[-2:])
base("27-007","69df5de",A4,"v3 共同基线")
assign("27-008","范围/abd0e14 v4共用样例/1fc51f6 总控登记/ced167f 服务端首交/62e0805 桌面首交/9f202f6 服务端整改/8f489e8 桌面整改/39e2b2c 服务端合并/808d0ce 桌面合并/c4de824 共用代理联调/403b66c Tauri复验记录/47c6a06","主页导入方式二的隔离演示，七项整改复验，真实供应商与整项业务未验。",reports[-2:])
for rev,how in [("410a562","初始范围"),("1fc51f6","v4 共同派工"),("ced167f","总控组合复核"),("403b66c","Tauri 实机调试复核")]:
    base("27-008",rev,stage1,how)
assign("28-001","进度与架构/0214082","四批强化与 31 项逻辑职责，不产生新派工。")
base("28-001","47c6a06",stage0,"业务基线")
assign("28-002","审计与工程脚本/a781a6c","仅完成 1.01 审计和 1.02 规范及回滚验证，两处直写仍待改。")
base("28-002","0214082",VER+"VER-20261228-postiz-boundaries.md","业务对照基线")
assign("28-003","收尾条件/044d4d2","旧图与索引已更新，待八项完成后依据实测补图。")
assign("28-004","配对讨论/04b44e4","方案 C 待确认，没有业务开发交付。")
assign("28-005","中心与归档/d37f7b1 格式复核/20b5d6c 测试与历史导航/635acac","四批文档整理。最终 CI 为本机已归档回执，不将未提交的 006 混入。")
base("28-005","04b44e4",VER+"VER-20261228-documentation.md","目录整理对照基线")
check(set(anchors)==set(current) and used==set(commits),"逐 PM 标出 76 个已核实的入库及关联提交，覆盖全部可达历史。")

def sectionrefs(key):
    out=[]
    for p in stagefiles:
        for i,s in enumerate(read(p).splitlines(),1):
            if not s.startswith("## "):continue
            identifiers=re.findall(PM,s)
            if identifiers: identifiers+= [identifiers[0][:-3]+short for short in re.findall("、([0-9]{3})",s)]
            if key in identifiers:out.append(f"{p}:{i}")
    return out
items=[]
for k in expected:
    idx,n,s,targets=current[k]
    ownwork=[p for p in workfiles if k in read(p).splitlines()[0]]
    manual=[p for p in reports+briefs if k in p]
    ownver=[p for p in verfiles if k in read(p).splitlines()[0] or k in read(p).splitlines()[2]]
    if k.startswith("PM-20261227-") and 3<=int(k[-3:])<=7: ownver=[A4]
    if k in [shorttask("26-023"),shorttask("26-024")]:ownver=[A4,CAT]
    if k==shorttask("26-028"):ownver=[A4]
    if k==shorttask("25-012"):ownver=[p for p in ownver if "workspace" not in p]
    if k==shorttask("26-029"):ownver=[A4]
    stage=sectionrefs(k)
    links_dec=[d["id"] for d in decisions if any(e["pm"]==k for e in d["events"])]
    base_note=None
    if not baselines[k]:
        if k==shorttask("25-001"):base_note="导入为根提交，没有父基线。"
        elif k in (shorttask("27-001"),shorttask("27-002")):base_note="两份任务书均为预留草案，未指定派工基线。"
        elif k[9:] in pre:base_note="该 PM 的专属记录未定位单独开发基线，首批统一入库。"
        else:base_note="未定位单列派工基线，提交父节点只供版本比对。"
    h=refs(HAND,k)
    if k==shorttask("26-017"):h+=refs(HAND,shorttask("26-016")+" 和 017")
    items.append(dict(pm=k,title=n,recordedStatus=s,ledgerLine=idx,firstLedgerCommit=first[k],ledgerRevisions=history[k],
                      recordedBases=baselines[k],basisLimit=base_note,gitTrace=anchors[k],workingNotes=comments[k] or None,
                      originalLinks=targets,worklog=ownwork,stageHeaders=stage,taskFiles=manual,verification=ownver,
                      handoverLines=h,decisionRecords=links_dec,additionalEvidence=sources[k],
                      localPmFolderPresent=Path("artifacts",k).is_dir()))
check({p for row in items for p in row["verification"]}==set(verfiles) and {p for row in items for p in row["worklog"]}==set(workfiles),"所有 22 份 VER 和 15 份 WORK 均能归入既有 PM。")
check(all(exists(path) for row in items for path in row["additionalEvidence"]),"附列出处均在基线仓内。")
for cid in ("63c5368","d4670db"):
    assert len(commits[cid]["parents"])==1 and commits[cid]["total"]==5 and len(commits[cid]["codeAndTests"])==4
    assert len([p for p in changes(commits[cid]["parents"][0],cid) if p.endswith("交付报告.md")])==1
check(True,"v3 双端各 4 个实现文件和 1 份报告，均为单父集成。")
diffs={rev:changes("1fc51f6",rev) for rev in ("62e0805","9f202f6","8f489e8","39e2b2c")}
check([len(paths) for paths in diffs.values()]==[19,16,21,17] and not (set(diffs["8f489e8"]) & set(diffs["39e2b2c"])) and
      all(not git("diff","--name-only",r,"c4de824","--",*diffs[r]) for r in ("8f489e8","39e2b2c")),
      "v4 首交 19、16 份，整改后 21、17 份，路径互斥。c4de824 的两组路径逐字节与交付一致。")
check(not git("diff","--name-only","47c6a06",BASE,"--","desktop/apps","desktop/crates","server/apps","server/libraries"),
      "12 月 28 日归档前后两端应用、Rust crates 和服务端共享库无差异。")
source_hashes=[]
for line in read(DOC+"01-六阶段方案/文件校验.sha256").splitlines():
    h,rel=line.split("  ",1)
    file=DOC+"01-六阶段方案/"+rel
    assert sha256(git("show",BASE+":"+file,raw=True)).hexdigest()==h
    source_hashes.append(file)
check(bool(source_hashes),f"01 方案的 {len(source_hashes)} 份文件按当前清单核验摘要。")
arch=DOC+"05-技术架构/"
old=set(git("ls-tree","-r","--name-only","04b44e4","--",arch).splitlines())
new={p for p in paths if p.startswith(arch)}
migrations=[]
for o in sorted(old-new):
    match=[f for f in new-old if Path(f).name==Path(o).name]
    assert len(match)==1
    f=match[0]
    same=git("rev-parse","04b44e4:"+o).strip()==git("rev-parse",BASE+":"+f).strip()
    migrations.append(dict(original=o,current=f,byteIdentical=same))
check(len(migrations)==25 and len(new-old)==27,"05 架构原 25 个旧文件均有一一对应位置，另增两份 PowerTokens 图稿。")
drawings=sorted(p for p in new if "/已确认方案/" in p and p.endswith(".drawio"))
drawing_records=[]
for p in drawings:
    src=ET.fromstring(read(p))
    svg=p.removesuffix(".drawio")+".svg"
    assert svg in paths
    preview=ET.fromstring(read(svg))
    assert preview.tag.endswith("svg")
    edgecount=sum(z.get("edge")=="1" for z in src.iter())
    vertexcount=sum(z.get("vertex")=="1" for z in src.iter())
    assert edgecount>0 and vertexcount>0
    drawing_records.append(dict(source=p,preview=svg,vertices=vertexcount,edges=edgecount,
        decisions=[d["id"] for d in decisions if p in d["source"] and svg in d["source"]]))
check(len(drawings)==6 and all(r["decisions"] for r in drawing_records),"六对源图和预览可解析，有可编辑节点、连线及 DEC 关联。")
verindex=[]
for path in verfiles:
    body=read(path)
    localfolders=sorted(set(re.findall(r"artifacts/PM-\d{8}-\d{3}(?:/[A-Za-z0-9_.-]+)*/?",body)))
    assert all(Path(p).exists() for p in localfolders)
    revisions=git("log","--first-parent","--format=%H",BASE,"--",path).splitlines()
    hits=sorted(set(re.findall(PM,body)))
    verindex.append(dict(path=path,first=revisions[-1],last=revisions[0],mainPm=[row["pm"] for row in items if path in row["verification"]],
                         mentionedPm=hits,mentionedLocalFolders=localfolders,linkedDirectly=[row["pm"] for row in items if any(dst.partition("#")[0]==path for dst in row["originalLinks"])]))
check(True,"逐份检查 VER 中明列的本机证据目录存在性，未将单纯目录存在计为测试通过。")
catalog=json.loads(read(VER+"evidence/catalog.json"))["entries"]
for filename,entry in catalog.items():
    assert filename.startswith(("artifacts/PM-20261225-004/reference/desktop/crates/app-core/src/publisher/","artifacts/PM-20261225-005/VideoHub-Matrix-GitHub-Research.md"))
    assert not Path(filename).is_symlink()
    assert Path(filename).stat().st_size==entry["bytes"] and digest(filename)==entry["sha256"]
postiz=read(DOC+"02-专题研究/Postiz-Architecture.html")
mentions=re.findall(r'href="([^"]*artifacts/PM-[^"]+)"',postiz)
check(len(catalog)==9 and len(mentions)==14 and {s[s.index("artifacts/"):].split("#")[0] for s in mentions}==set(catalog),
      "专题 14 处本机引用命中索引全部 9 件原件，字节数和摘要均匹配。")
local_counts={}
for file,count in [("PM-20261225-003/before.tar",1350),("PM-20261225-004/sources.tar",1319)]:
    with tarfile.open("artifacts/"+file) as archive:
        actual=sum(m.isfile() for m in archive.getmembers())
        assert actual==count
        local_counts[file]=actual
zipname=Path("artifacts/PM-20261225-010/VideoHub-Matrix-20261223-original.zip")
with ZipFile(zipname) as archive:
    entries=[i for i in archive.infolist() if not i.is_dir()]
    local_counts["04_archive_originalFiles"]=len(entries)
    local_counts["04_archive_zipFiles"]=sum(i.filename.lower().endswith(".zip") for i in entries)
    assert local_counts["04_archive_originalFiles"]==121 and local_counts["04_archive_zipFiles"]==44
    assert digest(zipname) in zipname.with_name("archive.sha256").read_text()
check(True,"仅计数早期两份 tar 的普通文件及 010 总包目录。1,350、1,319、121 件含 44 包，010 总包摘要相符。")

def aggregate(rel):
    lines=Path("artifacts",rel).read_text(errors="replace").splitlines()
    rows=[json.loads(y) for y in lines if y.startswith('{"name":"A4-') and y.endswith("}")]
    assert rows and len({r["name"] for r in rows})==len(rows) and all(t["pass"] is True for t in rows)
    return dict(source=rel,passed=len(rows),packets=sum(t["packets"] for t in rows),counts=Counter(r["name"][:5] for r in rows))
remedy="PM-20261227-008/remedy/"
a4=[aggregate(p) for p in ("PM-20261226-029/a4-final","PM-20261226-030/full2",remedy+"upgrade-a4.log",remedy+"final-a4.log")]
check([(r["passed"],r["packets"]) for r in a4]==[(31,90),(37,100),(37,100),(37,100)],"逐条重计 A4 归档日志，初轮 31 场景 90 次模拟收包，增补后 37 场景 100 次模拟收包。")
safe_metrics=[]
for name,total in [("full-eight.log",8),("merged-matrix.log",8),("upgrade-stale.log",8),("full-matrix.log",8),
                   ("pg-catalog.log",25),("pg-edge.log",21),("testserver.log",100),("checked-desktop.log",100)]:
    counts=Counter()
    for category,value in re.findall(r"^(?:#|ℹ) (tests|pass|fail|skipped|cancelled) (\d+)",Path("artifacts",remedy,name).read_text(errors="replace"),re.M):
        counts[category]+=int(value)
    assert counts["pass"]==counts["tests"]==total and all(counts[k]==0 for k in ("fail","skipped","cancelled")),(name,counts)
    safe_metrics.append(dict(source=remedy+name,metric=counts))
for name,totals in [("rust-clean.log",[130,50]),("winall.log",[142])]:
    text=Path("artifacts",remedy,name).read_text(errors="replace")
    blocks=text.split("Finished `release`") if name=="rust-clean.log" else [text]
    result=[]
    for part in blocks:
        counts=re.findall(r"test result: (?:ok|FAILED)\. (\d+) passed; (\d+) failed; (\d+) ignored",part)
        assert all(int(b)==int(c)==0 for a,b,c in counts)
        result.append(sum(int(a) for a,b,c in counts))
    assert result==totals
    safe_metrics.append(dict(source=remedy+name,passedByBuild=result))
check(True,"27 日 008 聚合记录核对通过，8 组目录、25 目录库、21 边界、两端各 100，Rust Linux 130/50、Windows 142。")
alias="PM-20261226-030"
assert "[develop eada30d]" in Path("artifacts",alias,"commit").read_text(errors="replace")
assert shorttask("27-003") in read(A4,"eada30d")
actionsfile=Path("artifacts/PM-20261228-005/checks/635acac/actions.json")
raw_actions=json.loads(actionsfile.read_text())
actions=[{k:item[k] for k in ("headSha","databaseId","workflowName","event","status","conclusion")} for item in raw_actions]
assert {r["databaseId"] for r in actions}=={52309972314,52309972330}
assert all([r["headSha"],r["event"],r["status"],r["conclusion"]]==[BASE,"pull_request","completed","success"] for r in actions)
check(True,"005 存档中两条 Actions 的 headSha 都等于本审计基线，均为 pull_request 且成功。")
ci_hints=[]
for filename in ["PM-20261226-029/ci","PM-20261226-029/ci2",alias+"/ci","PM-20261227-004/ci","PM-20261227-005/ci","PM-20261227-006/ci"]:
    body=Path("artifacts",filename).read_text(errors="replace")
    summaries=sorted(set(re.findall(r"(\d{11})\W+(Desktop QA|Postiz workspace)\W+completed\W+(failure|success)",body)))
    ci_hints.append(dict(source=filename,finalStatuses=[dict(runId=n,workflow=w,conclusion=c) for n,w,c in summaries],headShaProvided=bool(re.search("[0-9a-f]{40}",body))))
check(all(len(row["finalStatuses"])==2 and not row["headShaProvided"] for row in ci_hints),"12 条较早的 CI 返回片段可核对编号与结论，片段本身没有 headSha，单独列作线索。")
check("用户确认[一次性任务授权]" in read(TASK+"03-AI智能创作/99-开发日志.md","f848178") and
      "已确认[一次性任务授权方案 C]" in read(HAND,"f848178") and "用户确认采用[工作站授权]" in read(TASK+"03-AI智能创作/99-开发日志.md","d6d579c") and
      decisions[16]["events"][0]["state"]=="讨论中","已复现 DEC-017 初次确认的历史状态不一致，现行取代关系仍正确。")
# Reconcile the original source citations that are not exposed as dashboard columns.
reqdir=DOC+"01-六阶段方案/依据/"
files_by_title={f"阶段{k}":"VideoHub-Phase"+str(n) for n,k in enumerate("一二三四五六",1)}
files_by_title.update({"TikHub":"VideoHub-TikHub-Douyin-APIs","Postiz":"Postiz-Architecture","Spacedrive":"Spacedrive-Architecture","Cap":"VideoHub-Cap-20261225","Trigger.dev":"VideoHub-Trigger-20261225"})
def reference(raw):
    title,index=raw.split(" L")
    p=reqdir+files_by_title[title]+".md"
    row=read(p).splitlines()[int(index)-1]
    assert row.strip()
    return p+":"+index,row
def book_cell_matrix(ix):
    with ZipFile(BytesIO(git("show",BASE+":"+BOOK,raw=True))) as z:
        strings=["".join(t.itertext()) for t in ET.fromstring(z.read("xl/sharedStrings.xml"))]
        xml=ET.fromstring(z.read("xl/worksheets/sheet"+str(ix)+".xml"))
        return {c.get("r"):strings[int(c.findtext("{*}v"))] if c.get("t")=="s" else c.findtext("{*}v","") for c in xml.findall(".//{*}c")}
casesources={}
rules=defaultdict(list)
refRows=[]
crosswalk=[]
for ix in (1,2,3,4):
    content=book_cell_matrix(ix)
    for row in range(4,[0,28,38,53,117][ix]):
        n=str(row)
        if ix==1:
            p,t=reference(content["G"+n])
            assert content["H"+n] in read(p.split(":")[0])
            crosswalk.append(dict(row=row,phase=content["A"+n],project=content["C"+n],reference=p,revision=content["H"+n]))
        if ix==2:
            for part in content["E"+n].split("、"):
                ranges=[int(a.removeprefix("T")) for a in part.split("–")]
                for number in range(ranges[0],ranges[-1]+1):
                    rules[f"T{number:02}"].append(n)
        if ix==3:
            p,t=reference(content["D"+n])
            code=content["E"+n]
            assert code in t,(p,code)
            refRows.append(dict(row=row,project=content["A"+n],reference=p,source=code))
        if ix==4:
            p,t=reference(content["J"+n])
            key=content["A"+n]
            assert t.startswith("#") and key not in casesources
            casesources[key]=dict(requirement=p,ruleRows=rules[key],list=owner[key])
check(set(casesources)==set(rules)==Tset and all(r["ruleRows"] for r in casesources.values()),"核实 113 项验收 J 列引用的原稿行均为有效章节，34 条业务规则覆盖全部编号。")
check(len(crosswalk)==24 and len(refRows)==49,"24 项六阶段对照指向有效研究原稿，49 项源码定位的路径和行号均在对应文档行出现。")
archivechecks={}
for rel,total in [("PM-20261225-012/close-2230",264),("PM-20261225-012/verify-2314",266),("PM-20261225-018",267)]:
    p=Path("artifacts",rel,"desktop-source.tar.gz")
    with tarfile.open(p) as archive:actual=sum(m.isfile() for m in archive.getmembers())
    assert actual==total and digest(p) in p.with_suffix(".gz.sha256").read_text()
    archivechecks[rel]=actual
check(True,"三份桌面源码快照文件计数为 264、266、267，对照各自归档 SHA-256 一致。")
for rev,total in [("f40c7de",37),("f11e30e",38),(BASE,38)]:
    filename=arch+("08-技术演示/" if rev==BASE else "")+"VideoHub-Matrix-技术架构.pptx"
    with ZipFile(BytesIO(git("show",rev+":"+filename,raw=True))) as z:
        count=sum(bool(re.fullmatch(r"ppt/slides/slide\d+\.xml",name)) for name in z.namelist())
        assert count==total
check(True,"核实技术图册 37 页至 38 页的历史变更，保留对应时期证据。")
namedfiles={}
for dest in verindex:
    body=read(dest["path"])
    key=re.search(PM,body[:240]).group(0)
    root=Path("artifacts")/key
    names=sorted(set(re.findall(r"(?<![/\w])([a-zA-Z0-9_*.-]+\.(?:log|png|tar\.gz))\b",body)))
    if not names:continue
    assert root.is_dir()
    matched=[f for f in names if any(root.glob(f)) or any(root.glob("*/"+f))]
    assert matched==names,(key,names,matched)
    namedfiles[key]=matched
check(True,"按 VER 中出现的日志、PNG 和桌面快照文件名或通配符，在同 PM 目录及一级子目录复核存在性。")
stat={
 "base":BASE,"localFilenamePatterns":sum(len(names) for names in namedfiles.values()), "pmCount":len(items),"pmDayCounts":Counter(r["pm"][3:11] for r in items),
 "pmWithDirectLinks":sum(bool(r["originalLinks"]) for r in items),"totalLinks":sum(len(r["originalLinks"]) for r in items),
 "uniqueTargets":len({t for r in items for t in r["originalLinks"]}), "pmWithExplicitBasis":sum(bool(i["recordedBases"]) for i in items),
 "pmWithStageHeaders":sum(bool(i["stageHeaders"]) for i in items),"pmWithDecisions":len(linked),"pmWithoutDirectLinks":[i["pm"] for i in items if not i["originalLinks"]],
 "pmWithoutStageHeadersAfterStart":[i["pm"] for i in items[26:] if not i["stageHeaders"]],
 "pmNoDedicatedGitCommit":[k for k in expected if k[9:] in pre], "pmInFirstLedger":sum(first[k]==full("f40c7de") for k in first),
 "gitCommits":len(commits),"mergeCount":sum(len(c["parents"])==2 for c in commits.values()),"documentedCommitCount":len(md_sha),
 "taskVers":len(verfiles),"verWithDirectLocalDirs":sum(bool(r["mentionedLocalFolders"]) for r in verindex),
 "verWithNoDirectTaskLink":[r["path"] for r in verindex if not r["linkedDirectly"]],
 "pmWithoutDecisionLink":[k for k in expected if k not in linked],"caseIdsWithDecisions":len({c for d in decisions for c in d['caseIds']}),
 "libraryEntries":len(portal["library"]),"decisions":len(decisions),"events":sum(len(d["events"]) for d in decisions),
 "moduleCount":len(board["modules"]),"caseCount":len(cases),"caseStatus":Counter(x["status"] for x in cases.values()),
 "checklists":len(lists),"checked":sum(len(t["checkedLines"]) for t in lists),"steps":sum(t["total"] for t in lists),
 "batches":len(batches),"strengthening":Counter(w["status"] for w in board["work"]),"evidenceFiles":len(catalog),"evidenceLinks":len(mentions),
 "unchangedMigrated":sum(row["byteIdentical"] for row in migrations),"checkCount":len(checks)}
payloads={
 "history-index.json":dict(base=BASE,scope="截至 635acac 的 62 份 PM，排除本轮 006 与未提交改动。",
     interpretation=["recordedBases 只列在指定记录中明确找到的基线，空数组不表示 Git 无历史。",
      "firstLedgerCommit 是首个列出此编号的主线提交，未必等于开工、派工、单独交付或验收。",
      "gitTrace 逐条标明实际关联的归档、变更、提交、合并或复验，不用归档提交冒充端内交付。",
      "ledgerRevisions 忽略排版空白，保留证据链接调整。stageHeaders 仅计带 PM 的日志标题，合并标题已拆分。",
      "workingNotes 是本次审计意见，recordedStatus 保留提交时台账文字。localPmFolderPresent 只表示同名目录存在。"],
     summary=stat,items=items,commits=commits),
 "evidence-index.json":dict(base=BASE,checklists=lists,batches=batches,modules=board["modules"],decisions=decisions,verification=verindex,
    caseHistory=case_history,caseSourceReferences=casesources,upstreamCitations=refRows,researchIndex=crosswalk,drawings=drawing_records,movedFiles=migrations,localArchiveCounts=local_counts,
    desktopArchiveCounts=archivechecks,matchedLocalNames=namedfiles,a4Metrics=a4,creatorMetrics=safe_metrics,actionsForBaseline=actions,otherActionsWithoutSha=ci_hints),
 "validation.json":dict(summary=stat,checks=checks)
}
for filename,payload in payloads.items():
    dest=HERE/filename
    with dest.open("x",encoding="utf-8") as out: out.write(asjson(payload))
    assert json.loads(dest.read_text())==payload
print(asjson({k:v for k,v in stat.items() if not isinstance(v,list) or len(v)<8}))
