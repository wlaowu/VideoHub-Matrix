#!/usr/bin/env python3
"""ARCH-001, Linux isolated debug replay. Use python3 -Bu q09.py <repo> <debug-binary> <empty-scratch-dir>.
All sockets and workspaces are made by the historical audit_daemon fixture, never the live workspace.
Assertions describe the captured baseline, not the desired future behavior.
"""
import argparse
import hashlib
from contextlib import closing
from pathlib import Path
import sqlite3
import sys
import threading
import time

p = argparse.ArgumentParser(description=__doc__)
p.add_argument("repo", type=Path)
p.add_argument("binary", type=Path)
p.add_argument("scratch", type=Path)
p.add_argument("cases", nargs="*")
args = p.parse_args()
assert __debug__ and sys.dont_write_bytecode, "run python3 -Bu"
source = args.repo.resolve(strict=True) / "docs/08-测试与验收/阶段审计/PM-20261228-006/复验/03"
sys.path.insert(0, str(source))
import audit_daemon as lab
from audit_daemon import isolated, log, watch, DISCOVER, CATALOG, VERSION
lab.BASE = args.scratch.resolve(strict=True)
lab.BIN = args.binary.resolve(strict=True)
assert len(bytes(lab.BASE)) < 77 and not any(lab.BASE.iterdir()), "Use an empty, short temporary output directory"
assert lab.BIN.name == "videohub-matrix-daemon" and lab.BIN.parent.name == "debug"
DB = "collection.sqlite3"
SIM = "simulation.sqlite3"
SAMPLES = [CATALOG, DISCOVER]

def start_task(s):
    watch(lambda: (s.root/"session.json").is_file())
    ack = s.ipc({"type": "start", "id": "local", "total": 30})
    assert ack.get("Ok"), ack.keys()

def progress(s):
    return s.rows("SELECT json_extract(state,'$.completed') FROM tasks WHERE id='local'",SIM)[0][0]

def confirmed(s):
    return s.rows("SELECT count(*) FROM jobs WHERE page IS NOT NULL")[0][0]

def barrier(s, predicate, response=lambda path,body: False):
    # Hold just ONE loopback response until main thread confirms lock acquisition.
    waiting = threading.Event()
    proceed = threading.Event()
    def intercept(path,body):
        if not waiting.is_set() and predicate(path,body):
            waiting.set()
            assert proceed.wait(1.7), "lock barrier timeout"
        return response(path,body)
    s.intercept = intercept
    return waiting, proceed

def freeze(s, db, ms, proceed, reader=False):
    uri=(s.root/db).as_uri()+("?mode=ro" if reader else "?mode=rw")
    with closing(sqlite3.connect(uri,uri=True,timeout=.5)) as cx:
        journal=cx.execute("PRAGMA journal_mode").fetchone()[0]
        if reader:
            cx.execute("BEGIN")
            cx.execute("SELECT ready FROM assignments").fetchall()
        else:
            cx.execute("BEGIN IMMEDIATE")
        began=time.monotonic()
        proceed.set()
        at_exit=None
        while (remaining:=ms/1000-(time.monotonic()-began))>0:
            if at_exit is None and s.child.poll() is not None:
                at_exit=round((time.monotonic()-began)*1000)
            time.sleep(min(.005,remaining))
        code=s.child.poll()
        cx.rollback()
        return dict(held_ms=round((time.monotonic()-began)*1000),exit_ms=at_exit,exit=code,journal=journal)

def restart(s, requests):
    s.stop()
    beats=s.count("beat")
    s.start(requests)
    watch(lambda:s.count("beat")>=beats+2,label="restart and full work cycle")
    assert s.child.poll() is None

def sync(db,ms,reader=False):
    with isolated() as s:
        s.start(SAMPLES)
        watch(lambda:len(s.reports)==2 and confirmed(s)==2,label="completed before lock")
        start_task(s)
        wait,release=barrier(s,lambda path,body:path=="workstations/sync" and body.get("assignmentId"))
        assert wait.wait(3)
        before=progress(s)
        result=freeze(s,db,ms,release,reader)
        during=progress(s)
        # A daemon that is still running at unlock may already be in the logout path.
        time.sleep(.20)
        code=s.child.poll()
        result["exit_after_200ms"]=code
        result["logout_calls_before_restart"]=s.count("workstations/logout")
        if code is None:
            beats=s.count("beat")
            watch(lambda:progress(s)>during and s.count("beat")>beats,6,label="auto resume")
            assert s.child.poll() is None
        else:
            assert code==21
            time.sleep(.55)
            assert progress(s)==during
        # Identical external input to the restarted debug adapter must not issue new requests.
        restart(s,SAMPLES)
        watch(lambda:progress(s)>during,label="local task recovery")
        assert confirmed(s)==2 and len(s.dispatch)==len(s.authorizations)==len(s.reports)==2
        log("sync",db=db,mode="read" if reader else "immediate",target_ms=ms,**result,
            task_before=before,task_at_unlock=during,task_after_restart=progress(s),
            auto_resume=code is None,new_provider_calls=0,new_authorizations=0,
            completed_pages=confirmed(s))
        if not reader and ms>=350:
            assert code==(21 if db==DB else None)
        if ms<=40:
            assert code is None

def inflight(provider):
    with isolated() as s:
        def respond(path,body):
            if path=="collection/requests/old":
                return 200,{**VERSION,"orderId":"o-old","decision":"WAIT"}
            if not provider and path.startswith("collection/receipts/"):
                r=s.reports[0]
                return 200,{**VERSION,**{key:r[key] for key in ("orderId","executionId","receiptId")},
                            "result":"ACK","billing":"REVIEW"}
            if not provider and path=="/mock/page":
                return 429,{},{"Retry-After":"10"}
            return False
        point="/mock/page" if provider else "collection/receipts"
        wait,release=barrier(s,lambda path,body:path==point,respond)
        s.start([CATALOG])
        assert wait.wait(3)
        start_task(s)
        result=freeze(s,DB,350,release)
        assert result["exit"] is None
        watch(lambda:progress(s)>0)
        sql="SELECT sent,receipt IS NOT NULL,reported FROM executions"
        pre=s.rows(sql)
        assert pre==[(1,int(not provider),0)],pre
        if not provider:
            watch(lambda:s.rows(sql)==[(1,1,1)],4,label="ack lookup after state refresh")
            assert sum(r.startswith("collection/receipts/") for r in s.trace)==1 and s.sess==1
        for _ in range(2):
            restart(s,[CATALOG])
        after=s.rows(sql)
        assert after==[(1,int(not provider),int(not provider))],after
        assert len(s.dispatch)==len(s.authorizations)==1 and len(s.reports)==int(not provider)
        assert confirmed(s)==0
        log("save_provider_result" if provider else "record_429_ack",**result,task_after=progress(s),
            sent_receipt_reported_before=pre,sent_receipt_reported_after=after,
            restarts=2,original_lookups=len(s.queries),ack_lookups=sum(r.startswith("collection/receipts/") for r in s.trace),
            provider_sends=len(s.dispatch),receipt_posts=len(s.reports),completed_pages=confirmed(s))

def invalid_store(kind):
    with isolated() as s:
        s.start([CATALOG])
        watch(lambda:len(s.reports)==1 and confirmed(s)==1)
        s.stop()
        f=s.root/DB
        if kind=="version":
            with closing(sqlite3.connect(f)) as db:
                db.execute("PRAGMA user_version=99")
        else:
            assert kind=="invalid" and f.parent==s.root
            f.write_bytes(b"isolated test only; this is not a sqlite database"*30)
        before=hashlib.sha256(f.read_bytes()).digest()
        trace=len(s.trace)
        s.start([])
        code=s.child.wait(timeout=4)
        assert code==21 and before==hashlib.sha256(f.read_bytes()).digest()
        assert len(s.trace)==trace
        log("open_invalid",kind=kind,exit=code,unchanged=True,new_http=0)

def startup():
    with isolated() as s:
        s.start([CATALOG])
        watch(lambda:len(s.reports)==1 and confirmed(s)==1)
        s.stop()
        trace=len(s.trace)
        with closing(sqlite3.connect(s.root/DB)) as db:
            db.execute("BEGIN IMMEDIATE")
            s.start([])
            code=s.child.wait(timeout=3)
            db.rollback()
        assert code==21 and len(s.trace)==trace
        restart(s,[CATALOG])
        assert confirmed(s)==1 and len(s.dispatch)==1
        log("open_busy",exit=code,restored_after_restart=True,completed_pages=1,new_provider_calls=0)

tests = {
    "original": lambda:(lab.lock_scope(),lab.baseline()),
    "sync": lambda:[sync(DB,ms) for ms in [40,145,350,2200]],
    "control": lambda:[sync(SIM,ms) for ms in [40,350,2200]],
    "reader": lambda:sync(DB,2200,True),
    "inflight": lambda:[inflight(p) for p in [True,False]],
    "margin": lambda:[sync(DB,ms,read) for ms,read in [(245,False),(145,True),(245,True)]],
    "open": lambda:(startup(), invalid_store("version"), invalid_store("invalid")),
}
for name in args.cases or tests:
    tests[name]()
