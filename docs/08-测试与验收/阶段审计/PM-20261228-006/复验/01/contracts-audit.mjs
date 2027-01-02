/** Isolated probes of the existing strict catalog projection and of three
 * unmounted upstream methods. Baseline assertions record counterexamples.
 * All network functions in the extracted methods are replaced with fakes. */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import test from 'node:test';

const root = fileURLToPath(new URL('../../../server/', import.meta.url));
const require = createRequire(root + 'package.json');
require('ts-node').register({
  project: root + 'apps/frontend/tsconfig.json', transpileOnly:true,
  moduleTypes: { '**':'cjs' }, compilerOptions:{module:'CommonJS'},
});
const { pageData, catalog } = require('./libraries/nestjs-libraries/src/matrix/collection/input.ts');
test('Matrix mock.catalog.page and inputs needed for stage 2',()=>{
  const first={workId:'1',title:'Synthetic',episode:null,publishedAt:'2026-12-24T00:00:00.000Z',durationMs:1400,mixId:null};
  const parse=extra=>pageData({items:[first,{...first,workId:'2',...extra}],hasMore:false,nextPosition:null},catalog);
  assert.equal(parse({}).items.length,2);
  for (const extra of [{publishedAt:null},{suggest_words:['Synthetic']},{topics:['Synthetic']}]){
    assert.throws(()=>parse(extra),err=>{
      console.log('catalog',Object.keys(extra)[0],err.getStatus(),err.getResponse().code);
      return err.getStatus()===400 && err.getResponse().code==='INVALID_INPUT';
    });
  }
});
const ts = require('typescript');
const text=readFileSync(root+'libraries/nestjs-libraries/src/integrations/social/youtube.provider.ts','utf8');
const chunk=(begin,end)=>{
  const i=text.indexOf(begin),j=text.indexOf(end,i+begin.length);
  assert.ok(i>0 && j>i);
  return text.slice(i,j);
};
const source='class YoutubeProvider {\n'+
  chunk('private static readonly YOUTUBE_PROCESSING_WAIT_MS', 'private async youtubeMediaSize')+
  chunk('private async youtubeChunkStream(', 'async postPending(')+
  '\n}\nnew YoutubeProvider()';
let reply;
const fake=async()=>reply();
const provider=runInNewContext(ts.transpileModule(source,{compilerOptions:{
   target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,
}}).outputText,{fetch:fake,stripQuery:()=>'',getSsrfSafeDispatcher:()=>null,
  RefreshToken:Error,BadBody:Error,setHeartbeatDetails:()=>{}});
provider.fetch=fake;
const uri='https://example.test/fixture';
test('Unmounted upstream 206 does not prove matching byte range', async()=>{
  reply=()=>new Response('fake',{status:206,headers:{'Content-Range':'bytes 8-11/1000'}});
  const content=await provider.youtubeChunkStream(uri,4,7);
  assert.equal(await new Response(content).text(),'fake');
  console.log('range requested 4-7, received 8-11, accepted');
  reply=()=>new Response('fake',{status:200});
  await assert.rejects(provider.youtubeChunkStream(uri,4,7));
});
test('Unmounted upstream upload session probe can return untrusted IDs or offsets',async()=>{
  for(const [response,field,expected] of [
    [Response.json({id:'synthetic-1'}),'videoId','synthetic-1'],
    [Response.json({}),'videoId','undefined'],
    [new Response(null,{status:308,headers:{Range:'bytes=0-699'}}),'uploadedBytes',700],
    [new Response(null,{status:308,headers:{Range:'bytes=0-1099'}}),'uploadedBytes',1100],
  ]){
    reply=()=>response;
    const out=await provider.probeUploadSession('',uri,1000);
    console.log('session size=1000',JSON.stringify(out));
    assert.equal(out[field],expected);
  }
});
test('Unmounted upstream ready means stop waiting for thumbnail, not successful processing',async()=>{
  for (const [processingStatus,status] of [['processing','pending'],['succeeded','ready'],['failed','ready'],['terminated','ready'],[undefined,'ready']]){
    reply=()=>Response.json({items:[{processingDetails:{processingStatus}}]});
    const out=await provider.youtubeProcessingStatus('',{videoId:'synthetic-1'});
    console.log('processing',String(processingStatus),'->',out.status);
    assert.equal(out.status,status);
  }
  let reads=0;
  reply=()=>{reads++;return Response.json({items:[]});};
  const late=await provider.youtubeProcessingStatus('',{videoId:'synthetic-1',processingSince:Date.now()-601000});
  assert.equal(late.status,'ready');assert.equal(reads,0);
  console.log('elapsed 601s ->',late.status,'fresh status requests',reads);
});
