// P0 对照。只用隔离 A4、回环与临时数据，实际等待五分钟。取得证据不代表放行。
import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
assert.deepEqual(process.argv.slice(2), ['--isolated']);
assert.equal(process.env.DATABASE_URL, undefined);
assert.equal(process.env.REDIS_URL, undefined);
const { lab, discover, respond, sample } = await import(
  pathToFileURL(resolve('scripts/quality/collection-lab.mjs'))
);
const { scenario, close } = await lab();
const log = (test, fields) => console.log('OBSERVE ' + JSON.stringify({test, ...fields}));
const proof = { localMissing: true, cacheMissing: true, chargeUnknown: true };
const answer = (which) => ({
  providerRequestId: 'offline-' + which, items: [sample], nextPosition: null, hasMore: false
});
const before = 'receipt-before-grant', between = 'receipt-before-final-sync';
const absent = 'receipt-still-missing';
try {
  assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
  assert.equal(new URL(process.env.REDIS_URL).hostname,'127.0.0.1');
  await Promise.all([before, between, absent].map(test =>
    scenario(test, async ({id, billing, station, until, attempts, call, packets, db}) => {
      const desk = await station('test');
      const sequence = [];
      const record = (label) => sequence.push(label);
      const lookup = () => call(desk.actor, 'collection/requests/' + discover.requestId);
      desk.serve = (payload, res) => {
        record('provider-' + packets.length);
        if (packets.length === 1) return;
        assert.equal(packets.length, 2);
        respond(res, 200, answer('second'));
      };
      await desk.start({recoverySync:true, requests:[discover]});
      await until(()=> desk.read('SELECT reported FROM executions')[0]?.reported, 'first timeout');
      await desk.stop();
      const original = (await attempts())[0];
      assert.equal(original.state, 'TIMEOUT_UNKNOWN');
      assert.equal(packets.length,1);
      const {requestId, orderId, executionId, timedOutAt} = original;
      assert.ok(timedOutAt instanceof Date);
      await billing.verifyMissing(id, executionId, proof);
      const first = (await lookup()).decision;
      assert.notEqual(first,'RECOVERY_ELIGIBLE');
      const deadline = timedOutAt.getTime() + 300000;
      log(test, {initial:first, wait:'five real minutes'});
      await wait(Math.max(0, deadline - Date.now()) + 400);
      const elapsed = Date.now() - timedOutAt;
      assert.ok(elapsed >= 300000);
      await billing.verifyMissing(id, executionId, proof);
      const second = (await lookup()).decision;
      assert.equal(second,'RECOVERY_ELIGIBLE');
      let permission, ack = false;
      const deliver = async () => {
        assert.equal(packets.length,1);
        assert.equal(ack,false);
        const evidence=await call(desk.actor,'collection/receipts',{
          version:1, requestId, orderId, executionId, receiptId:'offline-late',
          outcome:'PAGE', ...answer('first')
        });
        assert.equal(evidence.result,'ACK');
        assert.equal((await lookup()).decision,'REUSE');
        ack=true;
        record('original-ACK-REUSE');
      };
      desk.before=async h=>{
        if(h.route==='collection/authorize' && h.body.reason==='READ_TIMEOUT'){
          if(test===before) await deliver();
          record('request-permission');
        }
        if(permission && h.route==='workstations/sync' && !h.body.recovery){
          if(test===between&&!ack){
            const local=desk.read('SELECT sent FROM executions WHERE attempt=1');
            assert.equal(local.length,1);
            assert.equal(local[0].sent,0);
            record('unsent-on-disk');
            await deliver();
          }
          record('start-final-sync');
        }
      };
      desk.after=async h=>{
        if(h.route==='collection/authorize' && h.body.reason==='READ_TIMEOUT'){
          permission=h.value.decision;
          record(permission);
        }
        if(permission && h.route==='workstations/sync' && !h.body.recovery){
          assert.equal(h.status,200);
          record('end-final-sync');
        }
      };
      await desk.start({recoverySync:true});
      await until(()=>desk.job(requestId)?.page || desk.job(requestId)?.evidence,'local outcome');
      await desk.stop();
      const accepted=await db.matrixSourceOrder.findUniqueOrThrow({where:{id:orderId}});
      const list=await attempts();
      const final=(await lookup()).decision;
      const local=desk.read('SELECT evidence, page IS NOT NULL AS confirmed FROM jobs')[0];
      const states=list.map(x=>x.state);
      const sum=list.reduce((n,a)=>n+Number(a.estimate),0);
      const originalWon=accepted.acceptedExecution===executionId;
      log(test,{elapsed,second,sequence,packets:packets.length,states,estimateMicros:sum,originalWon,final,local});
      assert.equal(final,'REUSE');
      assert.equal(ack,test!==absent);
      assert.equal(permission,test===before?'REUSE':'GRANTED');
      assert.equal(originalWon,test!==absent);
      assert.equal(packets.length,test===before?1:2);
      assert.equal(list.length,packets.length);
      if(test===between){
        assert.deepEqual(states,['PAGE','EVIDENCE']);
        assert.equal(sum,3600);
        assert.ok(sequence.indexOf('original-ACK-REUSE')<sequence.indexOf('start-final-sync'));
        assert.ok(sequence.indexOf('end-final-sync')<sequence.indexOf('provider-2'));
      }
    })
  ));
} finally {
  await close();
}
