#!/usr/bin/env python3
"""基线行为取证。仅执行本地调试版后台，临时库与回环模拟服务随用例释放。
参数为编译好的 videohub-matrix-daemon 路径。退出码 0 表示基线行为复现，不能据此判断业务已通过。
"""
import argparse
from contextlib import contextmanager
import http.server
import json
from pathlib import Path
import socket
import sqlite3
import struct
import subprocess
import tempfile
import threading
import time
import uuid

VERSION = {"version": 1}
USER = {"platform": "douyin", "creatorUid": "000123456789012345678"}
OWNER = {**USER, "assignmentId": "as-01"}
COMMON = {**VERSION, "batchId": "ba-01", "policyVersion": "pv-01", "position": {"cursor": "0"}}
DISCOVER = {**COMMON, "scope": "discovery", "endpoint": "mock.discovery.page", "requestId": "other", "params": {"platform": "douyin", "query": "合成测试"}}
CREATOR = {**COMMON, "scope": "assigned", "endpoint": "mock.creator.page", "requestId": "old", "params": USER, "assignmentId": OWNER["assignmentId"]}
CATALOG = {**CREATOR, "endpoint": "mock.catalog.page", "params": {**USER, "secUserId": "sample"}}
PROFILE = {**COMMON, "scope": "discovery", "endpoint": "mock.creator.profile", "requestId": "preview", "params": {"platform":"douyin", "secUserId":"sample"}}

def watch(test, seconds=4, label="predicate"):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        if test():
            return
        time.sleep(.025)
    raise AssertionError(f"timeout waiting for {label}")

def log(case, **values):
    print(json.dumps({"case": case, **values}, separators=(",", ":"), ensure_ascii=False), flush=True)

class Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        data = self.rfile.read(int(self.headers.get("content-length", "0")))
        self.reply(json.loads(data) if data else {})

    def do_GET(self):
        self.reply({})

    def reply(self, data):
        lab = self.server.lab
        try:
            path = self.path.removeprefix("/api/account/v1/")
            if self.server.provider != (path == "/mock/page"):
                raise AssertionError("unexpected route")
            result = lab.handle(path, data)
            if result is None:
                self.close_connection = True
                return
            status, body, *headers = result
            if isinstance(body, bytes):
                payload = body
            else:
                payload = json.dumps(body, separators=(",", ":"), ensure_ascii=False).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(payload)))
            self.send_header("Connection", "close")
            if headers:
                for k, v in headers[0].items():
                    self.send_header(k, v)
            self.end_headers()
            self.wfile.write(payload)
        except (ConnectionResetError, BrokenPipeError):
            pass
        except Exception as err:
            lab.errors.append(type(err).__name__)
            self.send_error(500)

class Lab:
    def __init__(self, root):
        self.root = root
        self.child = None
        self.peers = []
        self.errors = []
        self.trace = []
        self.dispatch = []
        self.reports = []
        self.authorizations = []
        self.queries = []
        self.holds = []
        self.transferred = False
        self.intercept = lambda path, body: False
        self.sess = 0
        for is_provider in (False, True):
            server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
            server.lab, server.provider = self, is_provider
            self.peers.append(server)
            threading.Thread(target=server.serve_forever, args=(.025,), daemon=True).start()

    def start(self, requests, **extra):
        assert self.child is None
        self.sess += 1
        config = {"matrix": "127.0.0.1:%d" % self.peers[0].server_port,
                  "provider": "127.0.0.1:%d" % self.peers[1].server_port,
                  "organizationId": "isolated", "identityRef": "sim-only",
                  "keyVersion":"k1", "mockKey":str(uuid.uuid4()),
                  "recoverySync": True, "assignments": [OWNER], "requests":requests, **extra}
        self.child = subprocess.Popen(
            [BIN, "--lab", self.root],
            env={"VIDEOHUB_COLLECTION_LAB":json.dumps(config), "TMPDIR":str(self.root.parent)},
            stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )

    def stop(self):
        if self.child is not None:
            if self.child.poll() is None:
                self.child.terminate()
            self.child.wait(timeout=5)
            self.child = None

    def close(self):
        self.stop()
        for server in self.peers:
            server.shutdown()
            server.server_close()
        assert not self.errors, self.errors

    def rows(self, sql, db="collection.sqlite3"):
        with sqlite3.connect((self.root / db).as_uri()+"?mode=ro", uri=True) as conn:
            return conn.execute(sql).fetchall()

    def count(self, event):
        return self.trace.count(event)

    def handle(self, path, body):
        if path == "workstations/sync":
            self.trace.append("check" if body.get("assignmentId") else "beat" if body.get("recovery") else "current")
        else:
            self.trace.append(path)
        if path == "collection/authorize":
            self.authorizations.append(body.get("requestId", "?"))
        if path == "/mock/page":
            self.dispatch.append(body["endpoint"])
        if path == "collection/receipts":
            self.reports.append(body)
        if path.startswith("collection/requests/"):
            self.queries.append(path.split("/")[-1])
        custom = self.intercept(path, body)
        if custom is not False:
            return custom
        binding = {**VERSION, "workstationId":"station-a", "sessionId":f"ephemeral-{self.sess}"}
        if path == "workstations/register":
            return 200, binding
        if path == "workstations/sync":
            if body.get("assignmentId"):
                if self.transferred and body["assignmentId"] == OWNER["assignmentId"]:
                    return 409, {**VERSION, "code":"ASSIGNMENT_CHANGED"}
                return 200, {**binding, "assignment":{**OWNER, "assignmentId":body["assignmentId"]}}
            if body.get("recovery"):
                return 200, {**binding, "recovery":{**VERSION,"keyVersion":"k1","holds": self.holds}}
            return 200, binding
        if path == "workstations/logout":
            return 200, {**VERSION, "result":"LOGGED_OUT"}
        if path == "collection/authorize":
            rid = body["requestId"]
            return 201, {**VERSION, "decision":"GRANTED", "requestId":rid, "orderId":"o-"+rid,
                         "executionId":"e-"+rid, "keyVersion":"k1", "reservedUsdMicros":"2000"}
        if path == "/mock/page":
            endpoint = body["endpoint"]
            if endpoint == CATALOG["endpoint"]:
                items = [{"workId":"0001", "title":"隔离样例", "episode":1, "durationMs":4000, "publishedAt":"2026-01-01T00:00:00.000Z", "mixId":None}]
            elif endpoint == PROFILE["endpoint"]:
                items = [{**USER, "source":"IMPORT", "secUserId":"sample", "displayName":"隔离测试"}]
            elif endpoint == CREATOR["endpoint"]:
                items = [{"workId":"0001"}]
            else:
                items = [{"platform":"douyin","creatorUid":"00002","source":"SEARCH"}]
            return 200, {"providerRequestId":"mock-ref", "items":items, "nextPosition":None, "hasMore":False}
        if path == "collection/receipts":
            ids = {k:body[k] for k in ("orderId","executionId","receiptId")}
            if self.transferred and body["requestId"] == "old":
                return 200, {**VERSION, **ids, "result":"EVIDENCE_ONLY"}
            if body.get("outcome") != "PAGE":
                return 200, {**VERSION, **ids, "result":"ACK","billing":"REVIEW"}
            return 200, {**VERSION, **ids, "result":"ACK", "billing":"ESTIMATED",
                         "estimatedUsdMicros":"2000", "nextPosition":body["nextPosition"]}
        if path.startswith(("collection/receipts/", "collection/requests/")):
            return 404, {**VERSION, "code":"NOT_FOUND"}
        raise AssertionError("unexpected route")

    def ipc(self, command):
        session = json.loads((self.root / "session.json").read_text())
        packet = json.dumps({"version":2, "token":session["token"], "command":command}).encode()
        with socket.socket(socket.AF_UNIX) as conn:
            conn.settimeout(3)
            conn.connect(str(self.root / "ipc.sock"))
            conn.sendall(struct.pack(">I",len(packet))+packet)
            n = struct.unpack(">I", conn.recv(4, socket.MSG_WAITALL))[0]
            answer = json.loads(conn.recv(n, socket.MSG_WAITALL))
            conn.sendall(b"\x01")
            return answer

@contextmanager
def isolated():
    with tempfile.TemporaryDirectory(prefix="qa-", dir=BASE) as directory:
        station = Lab(Path(directory)/"w")
        try:
            yield station
        finally:
            station.close()

def scope_gate():
    for scope in ("mock.creator.page","mock.creator.profile","mock.catalog.page","account"):
        with isolated() as s:
            s.holds = [{"scope":scope,"reason":"403","until":None}]
            s.start([DISCOVER])
            watch(lambda: s.count("beat") >= 2, label="two heartbeat attempts")
            observed = [len(s.authorizations), len(s.dispatch), s.count("check") > 0]
            assert observed == ({"mock.creator.page":[1,1,True], "account":[0,0,True]}.get(scope,[0,0,False]))
            s.holds = []
            watch(lambda: s.count("beat") >= 3 and s.rows("SELECT page IS NOT NULL FROM jobs")==[(1,)], label="restriction lifted")
            assert len(s.dispatch) == 1
            log("scope", scope=scope, during={"authorizations":observed[0], "sends":observed[1], "checked_assignments":observed[2]}, after_release=len(s.dispatch))

def obsolete_receipt():
    for status in (200, 500, 402, 403):
        with isolated() as s:
            def inject(path, body):
                if path == "/mock/page" and body["endpoint"] == CATALOG["endpoint"]:
                    s.transferred = True
                    if status != 200:
                        return status, {}
                return False
            s.intercept = inject
            s.start([CATALOG, DISCOVER])
            watch(lambda:s.count("beat") >= 2, label="transfer then heartbeat")
            assert s.reports[0]["requestId"] == "old"
            assert s.rows("SELECT evidence,page IS NOT NULL FROM jobs WHERE id='old'")==[(1,0)]
            before = len(s.dispatch)
            s.stop()
            s.start([])
            watch(lambda:s.count("beat") >= 4, label="restart heartbeat")
            evidence = s.rows("SELECT j.evidence,e.reported,e.fault FROM jobs j JOIN executions e ON e.job=j.id WHERE j.id='old'")[0]
            other = s.rows("SELECT started,page IS NOT NULL FROM jobs WHERE id='other'")[0]
            assert evidence == (1,0,str(status) if status != 200 else None)
            assert other == ((0,0) if status in (402,403) else (1,1))
            assert len(s.dispatch) == before
            assert s.dispatch.count(CATALOG["endpoint"]) == 1
            log("obsolete", status=status, server_holds=0, old_evidence=evidence[0], old_reported=evidence[1], other_started=other[0], other_done=other[1], provider_sends_before_restart=before, provider_sends_after_restart=len(s.dispatch))

def scoped_forbidden():
    for status,code in ((409,"IDENTITY_CONFLICT"),(403,"CREATOR_BLOCKED"),(403,"STATION_DENIED"),(401,"UNAUTHORIZED")):
        with isolated() as s:
            def inject(path, body):
                if path == "collection/authorize" and body["requestId"]=="old":
                    return status,{**VERSION,"code":code}
                return False
            s.intercept = inject
            s.start([CATALOG,DISCOVER])
            watch(lambda:s.authorizations == ["old"] or "old" in s.authorizations)
            time.sleep(2.2)
            live = s.child.poll() is None
            assert live and s.dispatch == ([DISCOVER["endpoint"]] if status==409 else [])
            assert (s.count("beat") > 1) == (status==409)
            log("denied", code=code, heartbeat_attempts=s.count("beat"), background_alive=live, other_done=s.rows("SELECT page IS NOT NULL FROM jobs WHERE id='other'")[0][0])
    with isolated() as s:
        def reject_profile(path, body):
            if (path=="collection/receipts" and body["requestId"]=="preview"):
                return 403, {**VERSION,"code":"CREATOR_BLOCKED"}
            return False
        s.intercept = reject_profile
        s.start([PROFILE,DISCOVER])
        watch(lambda:len(s.reports)==1)
        time.sleep(1.25)
        assert s.count("beat")==1
        s.stop()
        s.start([])
        watch(lambda:len(s.reports)==2)
        time.sleep(1.25)
        assert s.count("beat")==2 and s.reports[0]==s.reports[1] and len(s.dispatch)==1
        log("blocked_profile_receipt", restarts=1, before_and_after_heartbeats=s.count("beat"), reports=len(s.reports), provider_sends=len(s.dispatch), other_started=s.rows("SELECT started FROM jobs WHERE id='other'")[0][0])

def lock_scope():
    for db in ("simulation.sqlite3", "collection.sqlite3"):
        with isolated() as s:
            s.start([])
            watch(lambda:s.count("check") > 0 and (s.root/"session.json").is_file())
            response = s.ipc({"type":"start","id":"local","total":30})
            assert response.get("Ok"), response.keys()
            with sqlite3.connect(s.root/db) as lock:
                lock.execute("BEGIN IMMEDIATE")
                time.sleep(2.2)
                code = s.child.poll()
                lock.rollback()
            before = s.rows("SELECT json_extract(state,'$.completed') FROM tasks","simulation.sqlite3")[0][0]
            if db == "collection.sqlite3":
                assert code == 21
                s.stop()
                s.start([])
                watch(lambda:s.count("workstations/register")>=2)
            else:
                assert code is None
            watch(lambda:s.rows("SELECT json_extract(state,'$.completed') FROM tasks","simulation.sqlite3")[0][0] > before, 5, label="local tasks recovered")
            log("lock", db=db, exit_while_locked=code, local_resumed_without_restart=code is None, original_task_recovers=True)

def baseline():
    with isolated() as s:
        s.start([CATALOG,DISCOVER])
        watch(lambda:len(s.reports)==2 and s.rows("SELECT count(*) FROM jobs WHERE page IS NOT NULL")==[(2,)])
        assert s.dispatch == [CATALOG["endpoint"], DISCOVER["endpoint"]]
        s.stop()
        s.start([])
        watch(lambda:s.count("beat")>=2 and s.count("check")>=4)
        assert len(s.dispatch)==2 and s.rows("SELECT reported FROM executions")==[(1,),(1,)]
        log("baseline", sends=2, receipts=2, restart_added_sends=0)

TESTS={"baseline":baseline,"scope":scope_gate,"obsolete":obsolete_receipt,"forbidden":scoped_forbidden,"lock":lock_scope}

if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("daemon",type=Path)
    p.add_argument("cases",nargs="*")
    args=p.parse_args()
    BIN=args.daemon.resolve(strict=True)
    BASE=Path(__file__).resolve().parent
    for name in args.cases or TESTS:
        TESTS[name]()

