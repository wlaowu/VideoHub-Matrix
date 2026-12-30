// Disposable CLI dev server. No deployment settings, real platform or customer data.
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createServer} from 'node:net';
import {createRequire} from 'node:module';
import {resolve,join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
assert.equal(process.argv[2],'--isolated');
const binary=resolve(process.argv[3]);
const dir=mkdtempSync(join(tmpdir(),'matrix-wf-review-'));
const namespace='matrix-review';
const server=createServer().listen(0,'127.0.0.1');
await once(server,'listening');
const port=server.address().port;
const address='127.0.0.1:'+port;
await new Promise(done=>server.close(done));
for (const n of ['TEMPORAL_API_KEY','TEMPORAL_ADDRESS','TEMPORAL_NAMESPACE','TEMPORAL_TLS','DATABASE_URL','REDIS_URL']) assert(!process.env[n]);
Object.assign(process.env,{TEMPORAL_ADDRESS:address,TEMPORAL_NAMESPACE:namespace,TEMPORAL_TLS:'false'});
const require=createRequire(resolve('server/package.json'));
const {Connection,Client,WorkflowIdReusePolicy}=require('@temporalio/client');
const {NestFactory}=require('@nestjs/core');
let child,conn,worker,client;
const out=(event,data)=>console.log(JSON.stringify({event,...data}));
async function start(){
 child=spawn(binary,['server','start-dev','--headless','--ip','127.0.0.1','--port',String(port),'--namespace',namespace,'--db-filename',join(dir,'test.sqlite')],
  {cwd:dir,env:{HOME:dir,PATH:process.env.PATH},stdio:['ignore','ignore','inherit']});
 for(let i=0;i<45;i++){
   if(child.exitCode!==null)throw Error('dev server stopped: '+child.exitCode);
   try{
     conn=await Connection.connect({address,connectTimeout:500});
     await conn.withDeadline(Date.now()+800,()=>conn.workflowService.describeNamespace({namespace}));
     client=new Client({connection:conn,namespace});return;
   }catch(error){
     if(conn)await conn.close().catch(()=>{});
     conn=undefined;if(i===44)throw error;
     await delay(200);
   }
 }
}
async function stop(){
 if(conn)await conn.close();
 conn=undefined;
 if(child?.exitCode===null && child?.signalCode===null){
  const closed=once(child,'exit');
  child.kill('SIGINT');
  await Promise.race([closed,delay(12000,null,{ref:false}).then(()=>child.kill('SIGTERM'))]);
  await closed;
 }
}
const startJob=(id,taskQueue='matrix-main',limit='75s')=>client.workflow.start('matrixReadinessWorkflow',{workflowId:id,taskQueue,workflowExecutionTimeout:limit,workflowIdReusePolicy:WorkflowIdReusePolicy.REJECT_DUPLICATE});
try{
 await start();
 const queued=await startJob('before-restart');
 assert.equal((await queued.describe()).status.name,'RUNNING');
 await stop();await start();
 const restored=client.workflow.getHandle('before-restart');
 assert.equal((await restored.describe()).status.name,'RUNNING');
 out('dev-restart',{restored:true});
 const {AppModule}=require('./apps/orchestrator/dist/apps/orchestrator/src/app.module.js');
 worker=await NestFactory.create(AppModule,{logger:['error'],abortOnError:false});
 await worker.listen(0,'127.0.0.1');
 const h=()=>fetch('http://127.0.0.1:'+worker.getHttpServer().address().port+'/health/status',{signal:AbortSignal.timeout(15000)});
 const result=await restored.result();
 assert.deepEqual(result,{protocolVersion:1,providers:['youtube']});
 const events=(await restored.fetchHistory()).events;
 out('matrix-main',{status:(await h()).status,...result,activities:events.filter(e=>e.activityTaskCompletedEventAttributes).length});
 const handles=await Promise.all(['job1','job2','job3','job4','job5'].map(id=>startJob(id)));
 const jobs=await Promise.all(handles.map(j=>j.result()));
 jobs.forEach(j=>assert.deepEqual(j,result));
 await assert.rejects(startJob('job1'),{name:'WorkflowExecutionAlreadyStartedError'});
 out('concurrency',{completed:jobs.length,rejectedSameId:true,policy:'explicit REJECT_DUPLICATE'});
 const absent=await startJob('no-listener','matrix-unused','3s');
 await assert.rejects(absent.result());
 const state=(await absent.describe()).status.name;
 const status=(await h()).status;
 out('control',{unusedQueue:state,namespaceStatus:status});
 assert.equal(state,'TIMED_OUT');assert.equal(status,200);
}finally{
 try{if(worker)await worker.close()}finally{await stop();rmSync(dir,{recursive:true,force:true})}
}
