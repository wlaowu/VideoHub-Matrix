#!/usr/bin/env python3
"""仅在自建回环环境复现分页、任务登记、补发与换机时序。参见 audit_daemon.py。"""
import argparse
from pathlib import Path
import time
import audit_daemon as lab
from audit_daemon import isolated, log, watch, DISCOVER, CREATOR, CATALOG, USER, VERSION, OWNER

def v5(n):
    return {"page":str(n), "offset":str((n-1)*10), "search_id":"" if n==1 else "sid", "backtrace":"" if n==1 else "bt"}

def empty_page():
    for name, source, nxt in [
        ("app", CREATOR, {"cursor":"9"}),
        ("search", DISCOVER, {"cursor":"9"}),
        ("v5", {**DISCOVER,"position":v5(1)}, v5(2)),
        ("catalog", CATALOG, {"cursor":"9"}),
    ]:
        with isolated() as s:
            def empty(path,body):
                if path=="/mock/page" and len(s.dispatch)==1:
                    return 200, {"items":[], "hasMore":True, "nextPosition":nxt, "providerRequestId":"mock-ref"}
                return False
            s.intercept=empty
            s.start([source,{**source,"requestId":"next","position":nxt}])
            watch(lambda:s.count("beat")>=2)
            first,second=s.rows("SELECT started,page IS NOT NULL FROM jobs ORDER BY rowid")
            assert len(s.dispatch)==(1 if name=="catalog" else 2)
            assert first[1]==second[0]==(0 if name=="catalog" else 1)
            log("empty",source=name, first=s.reports[0]["outcome"], confirmed=first[1], next_sent=second[0], sends=len(s.dispatch))

def out_of_order():
    for reverse in (False,True):
        with isolated() as s:
            requests=[{**DISCOVER,"requestId":"page"+str(i),"position":v5(i)} for i in (1,2,3)]
            def replay(path,body):
                if path=="collection/authorize":
                    index=int(body["position"]["page"])
                    return 200,{**VERSION,"orderId":"original"+str(index),"decision":"REUSE","billing":"ESTIMATED",
                                "items":[{**USER,"source":"SEARCH"}],"hasMore":index<3,"nextPosition":v5(index+1) if index<3 else None}
                return False
            s.intercept=replay
            s.start([requests[1],requests[0],requests[2]] if reverse else requests)
            watch(lambda:s.count("beat")>=2)
            for cycle in (2,3):
                s.stop()
                s.start([])
                watch(lambda:s.count("beat")>=cycle*2)
            done = s.rows("SELECT id,started,page IS NOT NULL FROM jobs ORDER BY id")
            assert s.authorizations==(["page1","page2"] if reverse else ["page1","page2","page3"])
            assert not s.dispatch
            log("row_order", enqueue="213" if reverse else "123", restarts=2, auth_order=s.authorizations, confirmed_count=sum(row[2] for row in done), page3_started=done[2][1], provider_sends=0)

def assignment_returned():
    for previously_queued in (False,True):
        with isolated() as s:
            s.transferred=True
            s.start([CATALOG] if previously_queued else [])
            watch(lambda:s.count("beat")>=2)
            assert not s.authorizations and not s.dispatch
            s.stop()
            new={**CATALOG,"requestId":"new","assignmentId":"as-02"}
            claim={**VERSION,**USER,"batchId":"ba-01","source":"IMPORT"}
            def reclaim(path,body):
                if path=="creators/lookup":
                    return 200,{**VERSION,"creators":[{**USER,"state":"OWNED_HERE","workstationId":"station-a"}]}
                if path=="creators/claim":
                    return 200,{**VERSION,"result":"OWNED_HERE","assignment":{**USER,"assignmentId":"as-02"}}
                return False
            s.intercept=reclaim
            s.start([new],claim=claim)
            watch(lambda:s.count("beat")>=5)
            assignments=s.rows("SELECT id,ready FROM assignments ORDER BY id")
            assert assignments==[("as-01",0),("as-02",1)]
            jobs=s.rows("SELECT id,started,page IS NOT NULL FROM jobs ORDER BY id")
            assert jobs==([("old",0,0)] if previously_queued else [("new",1,1)])
            assert s.authorizations==([] if previously_queued else ["new"])
            log("assigned_again", old_queued=previously_queued, old_ever_authorized=False, new_assignment_ready=assignments[1][1], new_request_stored=jobs[0][0]=="new", new_authorizations=len(s.authorizations), sends=len(s.dispatch))

def batch_rejected():
    for bad_first in (True,False):
        with isolated() as s:
            invalid={**DISCOVER,"requestId":"bad","params":{"platform":"douyin","query":"\t"}}
            s.start([invalid,CATALOG] if bad_first else [CATALOG,invalid])
            assert s.child.wait(timeout=4)==21
            assert not s.authorizations and not s.dispatch and not s.trace
            kept=s.rows("SELECT COUNT(*) FROM jobs")[0][0]
            s.stop()
            s.start([])
            watch(lambda:s.count("beat")>=2)
            assert kept==len(s.dispatch)==(0 if bad_first else 1)
            log("rejected_config",bad_first=bad_first,first_exit=21,initial_sends=0,kept_jobs=kept,sends_after_restart_without_input=len(s.dispatch))

def recovery_readback():
    for refuse in (False,True):
        with isolated() as s:
            recovered=[False]
            def route(path,body):
                if path=="/mock/page" and len(s.dispatch)==1:
                    time.sleep(2.25)
                    return None
                if path=="collection/requests/old":
                    if recovered[0]:
                        return 200,{**VERSION,"orderId":"o-old","decision":"REUSE","billing":"ESTIMATED",
                                    "items":[{"workId":"0001"}],"hasMore":False,"nextPosition":None}
                    return 200,{**VERSION,"orderId":"o-old","decision":"RECOVERY_ELIGIBLE"}
                if path=="collection/authorize" and body.get("reason")=="READ_TIMEOUT":
                    if refuse:
                        return 200,{**VERSION,"decision":"REVIEW","reason":"POLICY_DENIED"}
                    return 201, {**VERSION,"decision":"GRANTED","orderId":"o-old","requestId":body["requestId"],
                                 "executionId":"e-new","previousExecutionId":"e-old","recoveryNumber":1,
                                 "keyVersion":"k1","reservedUsdMicros":"2000"}
                return False
            s.intercept=route
            s.start([CREATOR],nowMs=1000)
            watch(lambda:len(s.reports)==1 and s.rows("SELECT fault,reported FROM executions")==[("READ_TIMEOUT",1)])
            s.stop()
            s.start([],nowMs=301001)
            watch(lambda:len(s.authorizations)==2)
            if refuse:
                watch(lambda:s.count("beat")>=3)
            else:
                watch(lambda:s.rows("SELECT page IS NOT NULL FROM jobs")==[(1,)])
            s.stop()
            recovered[0]=True
            before=len(s.queries)
            if refuse:
                assert route("collection/requests/old",{})[1]["decision"]=="REUSE"
            for _ in range(2):
                beats=s.count("beat")
                s.start([],nowMs=302000)
                watch(lambda:s.count("beat")>=beats+2)
                s.stop()
            queries=s.queries[before:]
            assert all(q==s.authorizations[1] for q in queries)
            assert len(queries)==(2 if refuse else 0)
            done=s.rows("SELECT page IS NOT NULL FROM jobs")[0][0]
            assert done==(0 if refuse else 1)
            log("recovery", decision="REVIEW" if refuse else "GRANTED", original_now_reusable=refuse, restarts_after_decision=2,
                lookup_missing_recovery=len(queries), lookup_original=queries.count("old"), provider_sends=len(s.dispatch), done=done)

def input_conflict():
    for duplicate in (False,True):
        with isolated() as s:
            def raw_payload(path,body):
                if path=="/mock/page":
                    prefix=b'"workId":"0007",' if duplicate else b''
                    return 200,b'{"items":[{'+prefix+b'"workId":"0009"}],"hasMore":false,"nextPosition":null,"providerRequestId":"mock-id"}'
                return False
            s.intercept=raw_payload
            s.start([CREATOR])
            watch(lambda:len(s.reports)==1 and s.rows("SELECT reported FROM executions")==[(1,)])
            assert s.reports[0]["items"]==[{"workId":"0009"}]
            log("duplicate_id", duplicate=duplicate, reported=s.reports[0]["outcome"], persisted_last_id=s.rows("SELECT json_extract(page,'$.items[0].workId') FROM jobs")[0][0])

def shutdown_during_request():
    with isolated() as s:
        def hold(path,body):
            if path=="/mock/page":
                time.sleep(.75)
            if path=="collection/requests/old":
                return 200, {**VERSION,"orderId":"o-old","decision":"WAIT"}
            return False
        s.intercept=hold
        s.start([CREATOR])
        watch(lambda:len(s.dispatch)==1)
        ack=s.ipc({"type":"shutdown"})
        code=s.child.wait(timeout=5)
        assert "Ok" in ack and code==0
        s.stop()
        s.start([])
        watch(lambda:s.count("beat")>=3)
        state=s.rows("SELECT sent,receipt IS NOT NULL,reported FROM executions")
        assert state==[(1,0,0)] and s.queries==["old"] and len(s.dispatch)==1
        log("shutdown", shutdown_confirmed=True, sent=1,received=0,reported=0,restart_original_lookups=len(s.queries),repeat_sends=len(s.dispatch)-1)

TESTS={"empty":empty_page,"order":out_of_order,"assignment":assignment_returned,"batch":batch_rejected,"recovery":recovery_readback,"input":input_conflict,"shutdown":shutdown_during_request}
if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("daemon",type=Path)
    p.add_argument("cases",nargs="*")
    args=p.parse_args()
    lab.BIN=args.daemon.resolve(strict=True)
    lab.BASE=Path(__file__).resolve().parent
    for name in args.cases or TESTS:
        TESTS[name]()

