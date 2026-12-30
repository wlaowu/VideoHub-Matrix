/**
 * Isolated requirement probe. Uses Matrix's /launches page, date logic and
 * list repository with synthetic in-memory data. No server or database.
 * The assertions lock the observed baseline to detect changes on replay.
 */
import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const root = fileURLToPath(new URL('../../../server/', import.meta.url));
const require = createRequire(root + 'package.json');
globalThis.AsyncLocalStorage = AsyncLocalStorage;
require.extensions['.css'] = () => {};
require('ts-node').register({
  project: root + 'apps/frontend/tsconfig.json',
  transpileOnly: true,
  moduleTypes: { '**': 'cjs' },
  compilerOptions: { module: 'CommonJS', jsx: 'react-jsx', experimentalDecorators: true },
});
require('tsconfig-paths').register({
  baseUrl: root,
  paths: require('./tsconfig.base.json').compilerOptions.paths,
});
const { JSDOM } = require('jsdom');
const origin = 'https://matrix.example.test';
const dom = new JSDOM('<!doctype html><body></body>', { url: origin + '/launches' });
Object.assign(globalThis, {
  window: dom.window, document: dom.window.document, localStorage: dom.window.localStorage,
  HTMLElement: dom.window.HTMLElement, Node: dom.window.Node,
});
window.matchMedia = () => ({matches: false});
const { render, cleanup, waitFor } = require('@testing-library/react');
const { createElement: h } = require('react');
const { SearchParamsContext } = require('next/dist/shared/lib/hooks-client-context.shared-runtime');
const { FetchWrapperComponent } = require('@gitroom/helpers/utils/custom.fetch');
const { AppRouterContext } = require('next/dist/shared/lib/app-router-context.shared-runtime');
const { minifyPosts } = require('@gitroom/helpers/utils/posts.list.minify');
const { SWRConfig } = require('swr');
const { default: Launches } = require('@gitroom/frontend/app/(app)/(site)/launches/page');
const times = require('@gitroom/frontend/components/layout/set.timezone');
const { PostsReadRepository } = require('@gitroom/nestjs-libraries/database/prisma/posts/posts.read.repository');
const requests = [];
let posts = [];
const buildPost = (id, publishDate, state='QUEUE') => ({
  id, integration: {id:'channel',providerIdentifier:'youtube'}, publishDate,
  content: 'Synthetic-' + id, state, tags: [], intervalInDays:null
});
globalThis.fetch = async (url) => {
  const target = new URL(url);
  assert.equal(target.origin,origin);
  requests.push(target);
  if (target.pathname === '/integrations/list') {
    return Response.json({integrations:[{id:'channel',identifier:'youtube',name:'Channel',time:[]}]});
  }
  if (target.pathname === '/posts') {
    const start=Date.parse(target.searchParams.get('startDate'));
    const end=Date.parse(target.searchParams.get('endDate'));
    const selected=posts.filter(({publishDate})=>Date.parse(publishDate)>=start && Date.parse(publishDate)<=end);
    return Response.json(minifyPosts({posts:selected}));
  }
  throw new Error('Unmocked endpoint');
};
async function renderCalendar(options) {
  const view=render(h(SWRConfig,{value:{provider:()=>new Map()}},
    h(FetchWrapperComponent,{baseUrl:origin},
      h(AppRouterContext.Provider,{value:{}},h(SearchParamsContext.Provider,
        {value:new URLSearchParams(options)},await Launches())))));
  await waitFor(()=>assert.equal(view.queryAllByText('Synthetic-control').length,1),{timeout:4000});
  const counts=Object.fromEntries(posts.map(post=>[post.id,view.queryAllByText(post.content).length]));
  const query=requests.filter(t=>t.pathname==='/posts').at(-1).searchParams;
  cleanup();
  await new Promise(resolve=>setImmediate(resolve));
  return {counts,display:query.get('display'),start:query.get('startDate'),end:query.get('endDate')};
}

test('Read-only Matrix weekly calendar at DST boundaries',async()=>{
  for (const zone of ['America/New_York','Asia/Shanghai']) {
    times.setUserTimezone(zone);
    for(const phase of ['spring','fall']){
      const spring=phase==='spring';
      posts=spring?[
        buildPost('control','2026-03-08T06:30:00.000Z'),
        buildPost('after-gap','2026-03-08T07:30:00.000Z'),
        buildPost('last-ms','2026-03-08T08:59:59.999Z'),
      ]:[
        buildPost('control','2026-11-01T05:30:00.000Z'),
        buildPost('fold-second','2026-11-01T06:30:00.000Z'),
      ];
      const result=await renderCalendar({display:'week',
        startDate:spring?'2026-03-02':'2026-10-26',endDate:spring?'2026-03-08':'2026-11-01'});
      console.log('week',zone,phase,JSON.stringify(result));
      const ny=zone==='America/New_York';
      if(spring){
        assert.equal(result.counts['after-gap'],ny?2:1);
        assert.equal(result.counts['last-ms'],0);
      } else assert.equal(result.counts['fold-second'],ny?0:1);
    }
  }
});

test('Desktop first visit in a fresh session, display date precision',async()=>{
  times.setUserTimezone('Asia/Shanghai');
  document.cookie='calendar-display=; Path=/;Max-Age=0';
  posts=[buildPost('control',times.newDayjs().hour(10).minute(0).second(0).utc().toISOString())];
  const {display}=await renderCalendar({});
  console.log('desktop initial view',display);
  assert.equal(display,'week');
  posts=[buildPost('control','2026-04-01T09:00:00.000Z'),buildPost('late','2026-04-01T15:59:59.500Z')];
  const result=await renderCalendar({display:'day',startDate:'2026-04-01',endDate:'2026-04-01'});
  console.log('day precision',JSON.stringify(result));
  assert.equal(result.counts.late,0);
});

test('Real list query with simulated Prisma rows and two valid tie orders',async()=>{
  const dataset=Array.from({length:101},(_,i)=>buildPost(String(i).padStart(3,'0'),new Date('2099-01-01T00:00:00.000Z')));
  dataset.push(buildPost('error',new Date('2020-01-01T00:00:00.000Z'),'ERROR'));
  dataset.push(buildPost('published',new Date('2020-01-01T00:00:00.000Z'),'PUBLISHED'));
  const find=where=>dataset.filter(row=>
   (!where.publishDate || row.publishDate>=where.publishDate.gte) &&
   (typeof where.state==='string'?row.state===where.state:where.state.in.includes(row.state)));
  let order;
  const repository=new PostsReadRepository({model:{post:{
    count:async({where})=>find(where).length,
    findMany:async({where,orderBy,skip,take})=>{
      order=orderBy;
      const rows=find(where);
      if (skip) rows.reverse();
      const keys=Array.isArray(orderBy)?orderBy:[orderBy];
      rows.sort((a,b)=>{
        for (const key of keys) {
          const [field,direction]=Object.entries(key)[0];
          if(+a[field]===+b[field]||a[field]===b[field])continue;
          return (a[field]>b[field]?1:-1)*(direction==='desc'?-1:1);
        }
        return 0;
      });
      return rows.slice(skip,skip+take);
    }
  }}});
  const results=[];
  for(const page of [0,1]){
    const out=await repository.getPostsList('synthetic',{state:'all',page,limit:100});
    assert.equal(out.total,101);
    results.push(...out.posts.map(p=>p.id));
  }
  const unique=new Set(results).size;
  console.log('Prisma stub',JSON.stringify({order,displayed:results.length,unique,includesPastError:results.includes('error'),includesPastPublished:results.includes('published')}));
  assert.equal(unique,100);
  const published=await repository.getPostsList('synthetic',{state:'published',page:0,limit:100});
  assert.equal(published.total,1);
});
test.after(()=>{cleanup();dom.window.close()});
