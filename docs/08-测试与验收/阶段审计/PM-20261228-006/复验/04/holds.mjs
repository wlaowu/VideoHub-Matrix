// Diagnostic only. A hold for the next request is not itself a verdict on the current one.
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
assert.deepEqual(process.argv.slice(2), ['--isolated']);
assert.equal(process.env.DATABASE_URL, undefined);
assert.equal(process.env.REDIS_URL, undefined);
const { lab, discover, respond, sample } = await import(
  pathToFileURL(resolve('scripts/quality/collection-lab.mjs'))
);
const { scenario, close } = await lab();
try {
  for (const key of ['DATABASE_URL', 'REDIS_URL']) {
    assert.equal(new URL(process.env[key]).hostname, '127.0.0.1');
  }
  // The lab sets upper=2000 and price=1800. No payment or third party interaction.
  const plans = [
    ['ample', {}, null, null],
    ['exact-balance', {balance: 2000n}, null, 'BALANCE'],
    ['exact-day', {daily: 2000n}, null, 'DAILY'],
    ['exact-month', {monthly: 2000n}, null, 'MONTHLY'],
    ['paused-after', {}, {paused: true}, 'POLICY'],
    ['paused-before', {paused: true}, null, 'POLICY'],
    ['insufficient-before', {balance: 1999n}, null, 'BALANCE'],
  ];
  for (const [test,setup,afterGrant,expected] of plans) {
    await scenario(test,async({station, attempts, call, packets, policy, until})=>{
      await policy(setup);
      const desk=await station('first');
      let grant,probe,finalStatus,observed=0;
      const blocked=test.endsWith('-before');
      const reasons=(value)=>value.recovery.holds.map(h=>h.reason);
      desk.before=async h=>{
        if (!grant || probe || h.route!=='workstations/sync')return;
        assert.equal(packets.length,0);
        assert.equal(h.body.recovery,undefined);
        const local=desk.read('SELECT sent FROM executions');
        assert.equal(local.length,1);
        assert.equal(local[0].sent,0);
        const rows=await attempts();
        assert.equal(rows.length,1);
        assert.equal(rows[0].reserved,2000n);
        if(afterGrant)await policy(afterGrant);
        const sync=await call(desk.actor,'workstations/sync',{version:1,recovery:true});
        const lookup=await call(desk.actor,'collection/requests/'+discover.requestId);
        probe={at:'saved-before-send',next:reasons(sync),lookup:lookup.decision};
        assert.deepEqual(probe.next,expected?[expected]:[]);
        assert.equal(probe.lookup,'WAIT');
      };
      desk.after=h=>{
        if(h.route==='collection/authorize'){
          assert.equal(h.status,201);
          assert.equal(h.value.decision,'GRANTED');
          grant=true;
        }
        if(h.route==='workstations/sync' && h.body.recovery && blocked){
          assert.deepEqual(reasons(h.value),[expected]);
          observed++;
        }
        if(probe && finalStatus===undefined && h.route==='workstations/sync')finalStatus=h.status;
      };
      desk.serve=(p,res)=>{
        assert.equal(finalStatus,200);
        respond(res,200,{providerRequestId:'simulated',items:[sample],nextPosition:null,hasMore:false});
      };
      await desk.start({recoverySync:true,requests:[discover]});
      if(blocked)await until(()=>observed>=2,'two policy observations');
      else await until(()=>desk.job(discover.requestId)?.page,'confirmed page');
      await desk.stop();
      const rows=await attempts();
      assert.equal(rows.length,blocked?0:1);
      assert.equal(packets.length,blocked?0:1);
      assert.equal(Boolean(grant),!blocked);
      if(!blocked)assert.equal(rows[0].state,'PAGE');
      const result={test,grant:Boolean(grant),probe:probe??{at:'before-grant',next:[expected]},
        finalStatus:finalStatus??null,packets:packets.length,attempts:rows.length,
        occupied:rows.map(r=>Number(r.occupied)),estimated:rows.map(r=>Number(r.estimate))};
      console.log('OBSERVE '+JSON.stringify(result));
    });
  }
}finally{
  await close();
}
