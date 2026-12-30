import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { copyFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { mock } from 'node:test';
import { fileURLToPath } from 'node:url';
import { api, database, domain, schema } from '../../../server/scripts/matrix-collection.fixture.mjs';
import { setCatalogPolicy } from '../../../server/scripts/matrix-collection.catalog-fixture.mjs';
import { management } from '../../../scripts/quality/recovery-management.mjs';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const root = join(repo,'server');
const require = createRequire(join(root, 'package.json'));
const started = new Date().toISOString();
const log = (scenario, data) => console.log(JSON.stringify({scenario, ...data}, (_,value)=>typeof value==='bigint'?String(value):value));
const synthetic = () => randomBytes(18).toString('hex');
assert.equal(process.env.DATABASE_URL, undefined);
assert.equal(process.env.REDIS_URL, undefined);
assert.equal(process.cwd(), process.env.TMPDIR);
assert.equal(process.env.HOME, process.env.TMPDIR);
log('isolated', {
  started,
  node: process.version,
  prisma: require('@prisma/client/package.json').version,
  nest: require('@nestjs/core/package.json').version,
  postgres:'postgres:16-alpine',redis:'redis:8.2.10-bookworm',
  git:execFileSync('git',['-C',repo,'rev-parse','HEAD'],{encoding:'utf8'}).trim(),
});
await database();
const dbUrl = new URL(process.env.DATABASE_URL);
assert.equal(dbUrl.hostname, '127.0.0.1');
assert.equal(dbUrl.pathname, '/collection');
assert.equal(new URL(process.env.REDIS_URL).hostname, '127.0.0.1');
copyFileSync(join(root, schema), 'schema.prisma');
execFileSync(process.execPath, [join(root,'node_modules/prisma/build/index.js'), 'db','push','--skip-generate','--schema','schema.prisma'], {stdio:'pipe'});
const {nextPreview, runWeb, runDebug} = await import('./ui.mjs');
const preview=await nextPreview(root,require);
process.env.FRONTEND_URL=preview.origin;
const {app, db, call, devices} = await api();
app.useLogger(false);
const billing = app.get(domain('collection').SourceBilling);
const receipts = app.get(domain('collection').MatrixReceipts);
const apiBase = await app.getUrl();
const auth = (station,body,status=201)=>call(station,'collection/authorize',body,status);
const save = (station,body,status=200)=>call(station,'collection/receipts',body,status);
const read = (station,id,status=200)=>call(station,'collection/requests/'+id,undefined,status);
const lookup = (station,id,status=200)=>call(station,'collection/receipts/'+id,undefined,status);
const sync = (station,status=200)=>call(station,'workstations/sync',{version:1,recovery:true},status);
const row = ({executionId})=>db.matrixSourceAttempt.findUniqueOrThrow({where:{executionId}});
const discovery = id=>({version:1,requestId:id,policyVersion:'p1',batchId:'batch-1',scope:'discovery',endpoint:'mock.discovery.page',params:{platform:'douyin',query:id},position:{cursor:'0'}});
const profile = id=>({...discovery(id),endpoint:'mock.creator.profile',params:{platform:'douyin',secUserId:'sec-'+id}});
const catalog = (id,params,assignmentId,cursor='0')=>({...discovery(id),scope:'assigned',assignmentId,endpoint:'mock.catalog.page',params,position:{cursor}});
const receipt = ({requestId,orderId,executionId},suffix='')=>({version:1,requestId,orderId,executionId,receiptId:'receipt-'+requestId+suffix});
const page = (grant,items=[],nextPosition=null,suffix='')=>({...receipt(grant,suffix),outcome:'PAGE',providerRequestId:'up-'+grant.requestId,items,hasMore:!!nextPosition,nextPosition});
const fault = (grant,error,more={})=>({...receipt(grant),outcome:'UNKNOWN',error,...more});
const work = (workId,title='演示')=>({workId,title,episode:null,publishedAt:'2026-01-01T00:00:00.000Z',durationMs:60000,mixId:null});
const register = async (organizationId,identityRef)=>{
 const actor = {organizationId,identityRef};
 return {...actor,...await call(actor,'workstations/register',{version:1})};
};
async function create(id,settings={}){
 await db.organization.create({data:{id,name:'测试矩阵-'+id}});
 await db.matrixSourceAccount.create({data:{id,keyVersion:'k1',upper:2000n,price:1800n,balance:20000000n,accountRate:1000,endpointRate:500,...settings,policies:{create:{organizationId:id,version:'p1',batchId:'batch-1'}}}});
 const [a,b] = await Promise.all([register(id,'A'),register(id,'B')]);
 return {id,a,b};
}
async function bind(a,requestId,creatorUid='000999'){
 const request=profile(requestId);
 const grant=await auth(a,request);
 const key={platform:'douyin',creatorUid};
 const params={...key,secUserId:request.params.secUserId};
 const result=await save(a,page(grant,[{...params,displayName:'虚构样例',source:'IMPORT'}]));
 assert.equal(result.result,'ACK');
 const {assignment}=await call(a,'creators/claim',{version:1,...key,source:'IMPORT',batchId:'batch-1'});
 return {params,key,assignmentId:assignment.assignmentId};
}
function control(id,a,b){
 return management({db,id,billing,devices},[{name:'A',actor:a},{name:'B',actor:b}],(message)=>message);
}
const checkMissing=(organizationId,grant)=>billing.verifyMissing(organizationId,grant.executionId,{localMissing:true,cacheMissing:true,chargeUnknown:true});
const retry=(grant,id)=>({version:1,orderId:grant.orderId,previousExecutionId:grant.executionId,requestId:id,reason:'READ_TIMEOUT'});
const tests=[];
function scenario(name,fn){tests.push({name,fn});}

scenario('S01-balance',async()=>{
 const {id,a,b}=await create('balance',{balance:2000n});
 const first=await auth(a,discovery('reserve-first'));
 const before=await auth(b,discovery('reserve-second'),200);
 assert.equal(before.reason,'BALANCE');
 await billing.balance(id,2000n);
 const after=await auth(b,discovery('reserve-second'),0);
 const rows=await db.matrixSourceAttempt.findMany({where:{accountId:id}});
 const entry=await db.matrixSourceAccount.findUniqueOrThrow({where:{id}});
 assert.equal((await row(first)).state,'IN_FLIGHT');
 const sum=rows.reduce((s,r)=>s+r.reserved,0n);
 log('S01-balance',{before:before.reason,after:after.value.decision,balance:entry.balance,reserved:sum,states:rows.map(x=>x.state),firstBeforeSnapshot:rows.find(x=>x.executionId===first.executionId).createdAt<entry.lastSuccess});
 assert.equal(after.value.decision,'GRANTED');
 assert.equal(sum,4000n);
 const {id:i2,a:x,b:y}=await create('balance-timeout',{balance:2000n});
 const stalled=await auth(x,discovery('reserve-expired'));
 await save(x,fault(stalled,'READ_TIMEOUT'));
 const old=(await sync(y)).recovery.holds.map(x=>x.reason);
 await billing.balance(i2,2000n);
 const fresh=(await sync(y)).recovery.holds.map(x=>x.reason);
 const extra=await auth(y,discovery('reserve-extra'),0);
 const t=await row(stalled);
 log('S01-timeout',{old,fresh,firstState:t.state,firstReserved:t.reserved,second:extra.value.decision});
 assert.deepEqual(old,['BALANCE']);assert.deepEqual(fresh,[]);assert.equal(extra.value.decision,'GRANTED');
});

scenario('S02-alert',async()=>{
 const {id,a}=await create('alert-resume');
 const tasks=[{workstationId:a.workstationId,taskId:'same-task'}];
 const cycles=[];
 for(let i=0;i<2;i++){
   const grant=await auth(a,discovery('hold-'+i));
   await save(a,fault(grant,'402'));
   const seen=await billing.affected(id,'402',tasks);
   const again=await billing.affected(id,'402',tasks);
   const counts=await billing.counts(id,'402');
   const holds=(await sync(a)).recovery.holds.map(x=>x.reason);
   await billing.balance(id,20000000n);
   const ready=await billing.resumeBatch(id,'402',10);
   cycles.push({holds,inserted:seen.count,duplicates:again.count,counted:counts.tasks,resumed:ready.length});
 }
 log('S02-alert',{cycles});assert.deepEqual(cycles.map(x=>x.resumed),[1,0]);
 const other=await create('alert-state');
 await save(other.a,fault(await auth(other.a,discovery('hold-state')),'402'));
 const key={workstationId:other.a.workstationId,taskId:'toggle'};
 await billing.affected(other.id,'402',[key]);
 const changed=await billing.affected(other.id,'402',[{...key,state:'MANUAL'}]);
 await billing.balance(other.id,20000000n);
 const ready=await billing.resumeBatch(other.id,'402',10);
 log('S02-state',{updated:changed.count,manualReturned:ready.length});assert.equal(ready.length,1);
});

scenario('S03-429',async()=>{
 const {id,a}=await create('throttle');
 const grants=await Promise.all(Array.from({length:5},(_,i)=>auth(a,discovery('q'+i))));
 const until=new Date(Date.now()+60000).toISOString();
 for(const grant of grants.slice(0,5))await save(a,fault(grant,'429',{scope:'endpoint',retryAt:until}));
 const latest=()=>db.matrixSourceAlert.findFirstOrThrow({where:{accountId:id,reason:'429'}});
 const exhausted=await latest();
 await billing.restore(id,'mock.discovery.page','429','verified-01');
 const next=await auth(a,discovery('q6'));
 const seventh=await auth(a,discovery('q7'));
 const secondUntil=new Date(Date.now()+30000).toISOString();
 await save(a,fault(next,'429',{scope:'endpoint',retryAt:secondUntil}));
 const reopened=await latest();
 await save(a,fault(seventh,'429',{scope:'endpoint',retryAt:secondUntil}));
 const later=await latest();
 log('S03-429',{initialHits:exhausted.hits,initialBlocked:exhausted.until===null,secondIncidentFirst:{hits:reopened.hits,timed:!!reopened.until},secondIncidentSecond:{hits:later.hits,timed:!!later.until,blocking:later.blocking},heartbeat:(await sync(a)).recovery.holds.map(x=>({reason:x.reason,until:x.until}))});
 assert.equal(later.until,null);
});

scenario('S04-rotation',async()=>{
 const {id,a,b}=await create('rotated');
 const stale=await auth(a,discovery('stale403'));
 const credential=await auth(b,discovery('rotating'));
 await save(b,fault(credential,'401'));
 await billing.restore(id,'account','401','k2');
 const allowed=await sync(a);
 const response=await save(a,fault(stale,'403',{scope:'endpoint'}));
 const after=await sync(a);
 const paused=await auth(b,discovery('fresh403'),0);
 log('S04-rotation',{before:allowed.recovery.holds,oldResponse:response.result,after:after.recovery.holds,new:paused.value.decision});
 await billing.restore(id,'account','401','k1');
 log('S04-resolved',{versionRolledBack:(await sync(a)).recovery.keyVersion==='k1'});
 assert.equal(paused.value.decision,'PAUSED');
});

scenario('S05-holds',async()=>{
 for(const event of ['403','429']){
   const {id,a,b}=await create('holds-'+event);
   const {params,assignmentId}=await bind(a,'existing-'+event);
   const primary=await auth(a,profile('hold-'+event));
   const secondary=await auth(a,catalog('list-'+event,params,assignmentId));
   const fields=event==='403'?{scope:'endpoint'}:{scope:'endpoint',retryAt:new Date(Date.now()+60000).toISOString()};
   const saves=[];
   for(const g of [primary,secondary])saves.push((await save(a,fault(g,event,fields))).result);
   const holds=(await sync(b)).recovery.holds.map(({scope,reason})=>({scope,reason}));
   const other=await auth(b,discovery('independent-'+event));
   log('S05-holds',{event,saves,holds,unrelated:other.decision});assert.equal(holds.length,2);
 }
});

scenario('S06-evidence',async()=>{
 const {id,a,b}=await create('evidence');
 const {params,assignmentId,key}=await bind(a,'transfer-uid');
 const g=await auth(a,catalog('catalog-transfer',params,assignmentId));
 const current=await devices.assign(id,key,b.workstationId,assignmentId);
 const posted=fault(g,'402');
 const saved=await save(a,posted),looked=await lookup(a,posted.receiptId);
 const attempt=await row(g);
 const peer=await auth(b,catalog('transfer-peer',params,current.assignmentId),0);
 log('S06-evidence',{saved:saved.result,looked:looked.result,hasBilling:'billing' in saved,state:attempt.state,reserved:attempt.reserved,holds:(await sync(b)).recovery.holds.length,next:peer.value.decision});
 assert.equal(saved.result,'EVIDENCE_ONLY');assert.equal(looked.result,'EVIDENCE_ONLY');
 const before=await db.matrixAssignment.findUniqueOrThrow({where:{organizationId_platform_creatorUid:{organizationId:id,...key}}});
 await devices.disable(id,b.workstationId);
 const claimed=await devices.assign(id,key,a.workstationId,before.assignmentId);
 const check=await call(a,'workstations/sync',{version:1,assignmentId:claimed.assignmentId});
 log('S06-released',{staleExpectedAccepted:!!check.assignment,assignmentChanged:before.assignmentId!==claimed.assignmentId});
});

scenario('S07-blacklist',async()=>{
 const {id,a,b}=await create('blocked');
 const uid='000177';
 const g=await auth(a,profile('brand-new'));
 const claim=await call(b,'creators/claim',{platform:'douyin',creatorUid:uid,source:'SEARCH',batchId:'batch-1',version:1});
 await setCatalogPolicy(db,id,uid,{blocked:true});
 const body=page(g,[{platform:'douyin',creatorUid:uid,secUserId:'sec-brand-new',displayName:'纯模拟',source:'IMPORT'}]);
 const res=await save(a,body,0);
 const second=await save(a,body,0);
 const fetched=await lookup(a,body.receiptId,0);
 const entry=await row(g);
 const current=await read(a,g.requestId);
 const peer=await auth(b,profile('brand-new'),0);
 const unrelated=await auth(a,discovery('unrelated'));
 log('S07-blacklist',{claimed:claim.result,status:res.status,code:res.value.code,repeat:second.status,lookup:fetched.status,order:current.decision,peer:peer.value.decision,state:entry.state,reserved:entry.reserved,receipts:await db.matrixSourceReceipt.count({where:{executionId:g.executionId}}),unrelated:unrelated.decision});
 assert.equal(res.value.code,'CREATOR_BLOCKED');assert.equal(fetched.status,404);
 assert.equal(current.decision,'WAIT');assert.equal(entry.state,'IN_FLIGHT');
});

scenario('S08-body-size',async()=>{
 const {id,a}=await create('size');
 const {params,assignmentId}=await bind(a,'body-size');
 const grant=await auth(a,catalog('size-work',params,assignmentId));
 const body=page(grant,Array.from({length:20},(_,i)=>work(String(1000+i),'类'.repeat(1800))));
 const bytes=Buffer.byteLength(JSON.stringify(body));
 const reply=await save(a,body,0);
 const missing=await lookup(a,body.receiptId,0);
 const state=(await row(grant)).state;
 const result=await receipts.save(a,body);
 const present=await lookup(a,body.receiptId,0);
 log('S08-body-size',{bytes,items:body.items.length,status:reply.status,keys:Object.keys(reply.value).sort(),lookupBefore:missing.status,stateBefore:state,domain:result.result,lookupAfter:present.status,works:await db.matrixCatalogWork.count({where:{organizationId:id}})});
 assert.equal(reply.status,413);assert.equal(missing.status,404);assert.equal(state,'IN_FLIGHT');assert.equal(result.result,'ACK');
 for(const bytes of [102400,102401]){
  const {a:station}=await create('size-'+bytes);
  const {params:key,assignmentId:assigned}=await bind(station,'exact-'+bytes);
  const authz=await auth(station,catalog('body-'+bytes,key,assigned));
  const data=page(authz,Array.from({length:20},(_,i)=>work(String(1100+i),'类'.repeat(1640))));
  const difference=bytes-Buffer.byteLength(JSON.stringify(data));
  assert.ok(difference>=0);
  for(let i=0;i<data.items.length;i++)data.items[i].title+='a'.repeat(Math.floor(difference/20)+(i<difference%20?1:0));
  assert.equal(Buffer.byteLength(JSON.stringify(data)),bytes);
  const res=await save(station,data,0);
  log('S08-exact',{bytes,items:data.items.length,largestTitle:Math.max(...data.items.map(w=>w.title.length)),status:res.status,state:(await row(authz)).state});
  assert.equal(res.status,bytes===102400?200:413);
 }

});

scenario('S09-policy',async()=>{
 const {id,a,b}=await create('policy');
 const admin=control(id,a,b);
 const {finance:f}=await admin.finance();
 const original={daily:f.daily,monthly:f.monthly,paused:f.paused,endpointRate:f.endpointRate,accountRate:f.accountRate};
 await admin.execute('policy',{...original,paused:true,daily:'0'});
 const pause=await auth(b,discovery('old-settings'),0);
 await admin.execute('policy',{...original,endpointRate:15});
 const after=await auth(b,discovery('old-settings'),0);
 const {finance:current}=await admin.finance();
 log('S09-policy',{before:pause.value.decision,after:after.value.decision,paused:current.paused,daily:current.daily,rate:current.endpointRate});
 assert.equal(pause.value.decision,'PAUSED');assert.equal(after.value.decision,'GRANTED');
});

scenario('S10-screen',async()=>{
 const {id,a}=await create('claim');
 const key={platform:'douyin',creatorUid:'12345'};
 const claim=await call(a,'creators/claim',{version:1,...key,source:'SEARCH',batchId:'batch-1'});
 const proofCount=await db.matrixSourceReceipt.count({where:{organizationId:id}});
 const req={...discovery('synthetic-legacy'),scope:'assigned',assignmentId:claim.assignment.assignmentId,endpoint:'mock.creator.page',params:key};
 const r=await auth(a,req,0);
 const creator=await db.matrixSourceCreator.findFirstOrThrow({where:{organizationId:id}});
 log('S10-screen',{evidence:proofCount,claim:claim.result,screening:creator.screening,legacy:r.value.decision});
 assert.equal(proofCount,0);assert.equal(r.value.decision,'GRANTED');
});

scenario('S11-empty',async()=>{
 const {id,a}=await create('empty');
 const key={platform:'douyin',creatorUid:'000888'};
 const {assignment}=await call(a,'creators/claim',{version:1,...key,source:'IMPORT',batchId:'batch-1'});
 for(const body of [
   discovery('empty-discovery'),
   {...discovery('empty-legacy'),scope:'assigned',assignmentId:assignment.assignmentId,endpoint:'mock.creator.page',params:key},
   {...discovery('empty-v5'),position:{offset:'0',search_id:'',backtrace:'',page:'1'}}
 ]){
   const position=body.position.cursor?{cursor:'777'}:{offset:'1',search_id:'s',backtrace:'b',page:'2'};
   const grant=await auth(a,body);
   const res=await save(a,page(grant,[],position),0);
   const entry=await row(grant);
   const next=await auth(a,{...body,requestId:body.requestId+'-2',position},0);
   log('S11-empty',{endpoint:body.endpoint,v5:!!body.position.page,status:res.status,result:res.value.result,state:entry.state,estimate:entry.estimate,next:next.value.decision});
   assert.equal(res.value.result,'ACK');assert.equal(next.value.decision,'GRANTED');
 }
});

scenario('S12-deadline',async()=>{
 const {id,a}=await create('deadline');
 const at=Date.parse('2032-01-01T03:00:00Z');
 mock.timers.enable({apis:['Date'],now:at});
 let active=false,advanced=false;
 // Move the clock 2 ms only while the real SQL lookup of prior recovery attempts is in progress.
 db.$on('query',event=>{
   if(active && !advanced && /SELECT.*"MatrixTikHubRecovery"\s+WHERE/.test(event.query)){
     mock.timers.setTime(at+300001);advanced=true;
   }
 });
 try{
   const grant=await auth(a,discovery('deadline'));
   await save(a,fault(grant,'READ_TIMEOUT'));
   mock.timers.setTime(at+1);
   await checkMissing(id,grant);
   mock.timers.setTime(at+299999);
   const before=await auth(a,retry(grant,'no-cross'),0);
   active=true;
   const crossing=await auth(a,retry(grant,'cross'),0);
   active=false;
   const first=await row(grant);
   const second=await db.matrixSourceAttempt.findFirst({where:{orderId:grant.orderId,number:2}});
   log('S12-deadline',{confirmedAtMs:first.checkedAt-first.timedOutAt,before:before.value.decision,advanced,after:crossing.value.decision,secondAtMs:second?second.createdAt-first.timedOutAt:null});
   assert.equal(before.value.decision,'WAIT');
   assert.equal(advanced,true);
   assert.equal(crossing.value.decision,'GRANTED');
 }finally{active=false;mock.timers.reset();}
});

async function run(){
 const issues=[];
 try{
   for(const {name,fn} of tests){
     try{await fn();}
     catch(error){
       issues.push(name);
       const line=error.stack?.split('\n').filter(x=>/audit\.mjs:|ui\.mjs:/.test(x)).map(x=>x.match(/(?:audit|ui)\.mjs:\d+/)?.[0])[0];
       log('unexpected-test-failure',{name,line,kind:error.name,code:error.code,status:error.status});
     }
   }
 }finally{await app.close();await preview.stop();}
 log('done',{finished:new Date().toISOString(),scenarios:tests.length,issues});
 if(issues.length)process.exitCode=1;
}

const adminEmail='matrix-demo@example.test';
const opEmail='matrix-demo-user@example.test';
const altEmail='matrix-demo-new@example.test';
const initial=synthetic();
const password=synthetic();
const http=async(path, cookie=null, body=undefined, expected=200,extra={})=>{
 const response=await fetch(apiBase+path,{method:body===undefined?'GET':'POST',headers:{
   'Origin':preview.origin,'X-Matrix-CSRF':'1','Content-Type':'application/json',...(cookie?{cookie}:{}),...extra
 },body:body===undefined?undefined:JSON.stringify(body)});
 assert.equal(response.status,expected);
 return response;
};
async function login(email,pass=initial,status=200){
 const result=await http('/auth/login',null,{email,password:pass,provider:'LOCAL'},status);
 return result.headers.getSetCookie().find(x=>x.startsWith('auth='))?.split(';')[0];
}
const get=async(path,cookie)=>(await http(path,cookie)).json();
const post=async(path,cookie,body,status=201)=>(await http(path,cookie,body,status)).json();
let orgId,admin,cookie,otherCookie,member,receiver,target,retained;
scenario('S13-members',async()=>{
 const {hash}=require('bcrypt');
 orgId='operating';
 await db.organization.create({data:{id:orgId,name:'演示甲'}});
 await db.user.create({data:{email:adminEmail,password:await hash(initial,10),providerName:'LOCAL',timezone:0,organizations:{create:{organizationId:orgId,role:'ADMIN'}}}});
 admin=await login(adminEmail);
 await http('/matrix/members',admin,{email:opEmail,initialPassword:initial},403,{'X-Matrix-CSRF':''});
 await http('/matrix/members',admin,{email:opEmail,initialPassword:initial},403,{Origin:'https://invalid.test'});
 member=await post('/matrix/members',admin,{email:opEmail,initialPassword:initial});
 receiver=await post('/matrix/members',admin,{email:altEmail,initialPassword:initial});
 for(const email of [opEmail,altEmail]){
   const prior=await login(email);
   await http('/user/self',prior,undefined,403);
   await http('/notifications/list',prior,undefined,403);
   await post('/user/change-password',prior,{currentPassword:initial,newPassword:password},200);
   await http('/user/self',prior,undefined,403);
   await login(email,initial,400);
 }
 cookie=await login(opEmail,password);otherCookie=await login(altEmail,password);
 await http('/matrix/members',cookie,undefined,403);
 const sessions=app.get(domain('session').MatrixSessions);
 const channels=app.get(domain('channels').MatrixChannels);
 const owner=await sessions.resolve(cookie.slice(5));
 const bindChannel=async internalId=>{
    const req=await channels.beginGrant(owner);
    const binding={internalId,name:'演示'+internalId,scopesVerified:true,encryptedToken:synthetic(),encryptedRefreshToken:synthetic(),expiresAt:new Date(Date.now()+600000)};
    return channels.confirmGrant(owner,req.id,internalId,binding);
 };
 target=await bindChannel('A');retained=await bindChannel('B');
 await db.notifications.createMany({data:Array.from({length:13},(_,i)=>({organizationId:orgId,matrixChannelId:i===0?target.id:retained.id,content:'SampleNotice-'+i}))});
 const before=(await get('/user/self',cookie)).accessRevision;
 const old=await channels.beginGrant(owner,target.id);
 const transfer={channelId:target.id,memberId:receiver.id,revision:target.matrixRevision};
 const changed=await post('/matrix/channels/transfer',admin,transfer);
 await post('/matrix/channels/transfer',admin,transfer,409);
 await assert.rejects(channels.confirmGrant(owner,old.id,'A',{internalId:'A',name:'演示A',scopesVerified:true,encryptedToken:synthetic(),encryptedRefreshToken:synthetic(),expiresAt:new Date(Date.now()+600000)}),{status:409});
 const after=(await get('/user/self',cookie)).accessRevision;
 const oldOwner=await get('/notifications',cookie),freshOwner=await get('/notifications',otherCookie);
 const latest=await get('/notifications/list',cookie);
 assert.ok(after>before);assert.equal(oldOwner.total,12);assert.equal(freshOwner.total,1);assert.equal(latest.notifications.length,10);
 assert.ok(latest.notifications.every(x=>x.content!=='SampleNotice-0'));
 const a=(await get('/integrations/list',cookie)).integrations;
 assert.deepEqual(a.map(x=>x.internalId),['B']);
 log('S13-members',{expectedDenials:true,transferred:changed.matrixOwnerId===receiver.id,grantAfter:changed.matrixGrant,accessDelta:after-before,operatorUnread:oldOwner.total,secondOperatorUnread:freshOwner.total,latest:latest.notifications.length});
});

scenario('S14-paging',async()=>{
 const stamp=new Date('2032-05-05T04:30:00Z');
 let count=0;
 for(const size of [101,301,501]){
  const data=Array.from({length:size-count},(_,i)=>({id:'sample-post-'+(i+count),organizationId:orgId,integrationId:retained.id,publishDate:stamp,state:'QUEUE',content:'SamplePost-'+(i+count),group:'grp-'+(i+count)}));
  await db.post.createMany({data});
  count=size;
  await db.$executeRawUnsafe('ANALYZE "Post"');
  for(const limit of [100,20]){
    const ids=[];
    for(let p=0;p<Math.ceil(count/limit);p++){
      const res=await get('/posts/list?state=all&limit='+limit+'&page='+p,cookie);
      assert.equal(res.t,count);
      ids.push(...res.p.map(x=>x.i));
    }
    const unique=new Set(ids);
    const missingSamples=Array.from({length:count},(_,i)=>'sample-post-'+i).filter(x=>!unique.has(x)).slice(0,2);
    const repeats=ids.filter((x,i)=>ids.indexOf(x)!==i).slice(0,2);
    log('S14-paging',{size,count:ids.length,limit,unique:unique.size,missing:count-unique.size,missingSamples,repeats});
  }
 }
});

scenario('S15-calendar-http',async()=>{
 const values=[
   ['2029-07-16T13:59:59.000Z','sixteen-normal'],
   ['2029-07-16T13:59:59.999Z','sixteen-ms'],
   ['2029-07-16T23:59:59.500Z','sixteen-late'],
   ['2029-07-17T00:00:00.000Z','seventeen-next'],
 ];
 await db.post.createMany({data:values.map(([time,title])=>({organizationId:orgId,integrationId:retained.id,publishDate:new Date(time),state:'QUEUE',content:title,group:'sample-'+title}))});
 const from='/posts?startDate=2029-07-16T00:00:00Z&endDate=2029-07-16T23:59:59';
 const exact=await get(from+'.999Z',cookie);
 const ui=await get(from+'Z',cookie);
 log('S15-calendar-http',{exact:exact.p.length,noMillis:ui.p.length,hasFinalFraction:ui.p.some(x=>x.c==='sixteen-late')});
 assert.equal(exact.p.length,3);assert.equal(ui.p.length,2);
});

scenario('S16-operating-ui',async()=>{
 await runWeb({log,preview,require,root,apiBase,email:opEmail,password});
 await http('/user/self',cookie,undefined,403);
 cookie=await login(opEmail,password);
 log('S16-relogin',{olderSessionDenied:true});
});

scenario('S17-debug-ui',async()=>{
 await runDebug({log,root,require});
});

scenario('S18-disable',async()=>{
 const previous=await get('/notifications',cookie);
 const r=await post('/matrix/members/disable',admin,{memberId:member.id});
 assert.equal(r.disabled,true);
 await http('/user/self',cookie,undefined,403);
 await http('/notifications/list',cookie,undefined,403);
 await http('/posts/list',cookie,undefined,403);
 const remains=await db.notifications.count({where:{organizationId:orgId}});
 const peer=await get('/notifications',otherCookie);
 log('S18-disable',{visibleBefore:previous.total,apiDeniedAfter:true,preserved:remains,peerTotal:peer.total});
});

scenario('S19-denied-recovery',async()=>{
 const {id,a}=await create('denied');
 const at=Date.parse('2032-03-03T04:00:00Z');
 mock.timers.enable({apis:['Date'],now:at});
 try{
   const grant=await auth(a,discovery('original-id'));
   await save(a,fault(grant,'READ_TIMEOUT'));
   mock.timers.setTime(at+300100);
   await checkMissing(id,grant);
   const eligible=await read(a,grant.requestId);
   await db.matrixSourceAccount.update({where:{id},data:{daily:2000n}});
   const rejected=await auth(a,retry(grant,'denied-retry'),0);
   const old=await read(a,grant.requestId,0);
   const next=await read(a,'denied-retry',0);
   const late=await save(a,page(grant,[],null,'-return'),0);
   const oldAfter=await read(a,grant.requestId,0);
   const nextAfter=await read(a,'denied-retry',0);
   log('S19-denied-recovery',{eligible:eligible.decision,decision:rejected.value.decision,reason:rejected.value.reason,lookupOld:old.value.decision,lookupNew:next.status,late:late.value.result,lookupOldAfter:oldAfter.value.decision,lookupNewAfter:nextAfter.status});
   assert.equal(eligible.decision,'RECOVERY_ELIGIBLE');assert.equal(rejected.value.decision,'REVIEW');assert.equal(next.status,404);assert.equal(oldAfter.value.decision,'REUSE');
 }finally{mock.timers.reset()}
});

await run();
