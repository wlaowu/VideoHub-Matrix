// Run from the original audit baseline. No project code is executed.
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {posix} from 'node:path';
import {createRequire} from 'node:module';
const runtime=process.argv.includes('--strip-types');
const esbuild=createRequire(process.cwd()+'/server/package.json')('esbuild');
const ts=createRequire(process.cwd()+'/server/package.json')('typescript');
const tracked=execFileSync('git',['ls-files','-z','desktop','server','scripts'],{encoding:'utf8'}).split('\0').filter(Boolean);
const paths=new Set(tracked.filter(f=>/\.[cm]?[jt]sx?$/.test(f)&&!f.endsWith('.d.ts')));
const aliases=Object.entries(JSON.parse(readFileSync('server/tsconfig.base.json','utf8')).compilerOptions.paths).filter(([k])=>k.endsWith('*'));
const resolve=(f,s)=>{
 if(!s)return;
 for(const [k,[v]] of aliases)if(s.startsWith(k.slice(0,-1)))s='server/'+v.slice(0,-1)+s.slice(k.length-1);
 if(s.startsWith('.'))s=posix.normalize(posix.join(posix.dirname(f),s));
 if(paths.has(s))return s;
 if(s.startsWith('server/')||s.startsWith('desktop/')||s.startsWith('scripts/')){
  s=s.replace(/\.js$/,'');
  for(const end of ['.ts','.tsx','.js','.jsx','.mjs','/index.ts','/index.tsx','/index.js'])if(paths.has(s+end))return s+end;
 }
};
const group=f=>/\.test\.|\.spec\.|\/tests\//.test(f)?'tests':f.startsWith('desktop/')?'desktop':/scripts\/quality|scripts\/recovery-console/.test(f)?'lab':f.startsWith('scripts/')||f.startsWith('server/scripts/')?'tool':/\/matrix\/|\/temporal\/matrix\.module|posts\.read\.repository|apps\/(backend|orchestrator)\/src\/(app\.module|health\.controller|main)\./.test(f)?'matrix':'other';
const nodes={},stats={},writers=[],overlaps=new Map(),fns=[],similar=[];
for(const f of paths){
 const g=group(f),raw=readFileSync(f,'utf8');
 const src=runtime?esbuild.transformSync(raw,{loader:f.endsWith('.tsx')?'tsx':f.endsWith('.ts')?'ts':'jsx',jsx:'preserve',target:'esnext',tsconfigRaw:{compilerOptions:{experimentalDecorators:true}}}).code:raw;
 const lines=src.trimEnd().split(/\r?\n/),sf=ts.createSourceFile(f,src,ts.ScriptTarget.Latest,true);
 const s=stats[g]??={files:0,lines:0,any:0,nonNull:0,emptyCatch:0,console:0,suppress:0,functions:0};
 s.files++;s.lines+=lines.length;
 s.suppress+=lines.filter(l=>/@ts-(ignore|expect-error|nocheck)/.test(l)).length;
 const info=nodes[f]={g,edges:[],lines:lines.length},at=n=>sf.getLineAndCharacterOfPosition(n.getStart(sf)).line+1;
 const edge=spec=>{const d=resolve(f,spec?.text);if(d&&!info.edges.includes(d))info.edges.push(d)};
 const visit=(n,scope)=>{
   if(ts.isImportDeclaration(n)&&!n.importClause?.isTypeOnly)edge(n.moduleSpecifier);
   if(ts.isExportDeclaration(n)&&!n.isTypeOnly)edge(n.moduleSpecifier);
   if(ts.isCallExpression(n)){
    if(n.expression.kind===ts.SyntaxKind.ImportKeyword||n.expression.text==='require')edge(n.arguments[0]);
    if(ts.isPropertyAccessExpression(n.expression)){
     if(n.expression.expression?.text==='console')s.console++;
     const name=n.expression.name.text,rec=n.expression.expression;
     if(ts.isPropertyAccessExpression(rec)&&/^(create(Many)?|update(Many)?|upsert|delete(Many)?)$/.test(name)&&/\/matrix\/|scripts\/quality\//.test(f))
       writers.push([f,at(n),rec.name.text,name]);
    }
   }
   if(n.kind===ts.SyntaxKind.AnyKeyword)s.any++;
   if(ts.isNonNullExpression(n))s.nonNull++;
   if(ts.isCatchClause(n)&&!n.block.statements.length)s.emptyCatch++;
   if(ts.isFunctionLike(n)&&n.body){
    s.functions++;
    const start=at(n),end=sf.getLineAndCharacterOfPosition(n.end).line+1;
    const name=n.name?.getText(sf)||n.parent.name?.getText(sf)||'callback';
    fns.push(scope={file:f,name,start,end,size:end-start+1,branches:0});
   }
   if(scope&&(ts.isIfStatement(n)||ts.isCaseClause(n)||ts.isConditionalExpression(n)||ts.isCatchClause(n)
     || ts.isWhileStatement(n)||ts.isForStatement(n)||ts.isForOfStatement(n)||ts.isForInStatement(n)
     || ts.isBinaryExpression(n)&&[ts.SyntaxKind.BarBarToken,ts.SyntaxKind.AmpersandAmpersandToken,ts.SyntaxKind.QuestionQuestionToken].includes(n.operatorToken.kind)))scope.branches++;
   ts.forEachChild(n,t=>{visit(t,scope)});
 };
 visit(sf);
 if(['desktop','matrix','lab'].includes(g)){
   const a=lines.map((s,i)=>[s.trim(),i+1]).filter(([s])=>s&&!/^(\/\/|import |[{}),;]+$)/.test(s));
   for(let i=0;i+12<=a.length;i++){
    const key=a.slice(i,i+12).map(([s])=>s).join(' ');
    if(key.length<250)continue;
    const seen=overlaps.get(key);
    if(seen&&seen[0]!==f)similar.push([seen,[f,a[i][1]]]);else overlaps.set(key,[f,a[i][1]]);
   }
 }
}
let seq=0;const active=new Set(),ids=new Map(),low=new Map(),stack=[],cycles=[];
function enumerate(v){
 ids.set(v,++seq);low.set(v,seq);active.add(v);stack.push(v);
 for(const w of nodes[v].edges){
  if(!ids.has(w)){enumerate(w);low.set(v,Math.min(low.get(v),low.get(w)))}
  else if(active.has(w))low.set(v,Math.min(low.get(v),ids.get(w)));
 }
 if(ids.get(v)===low.get(v)){const group=[];let cur;do{cur=stack.pop();group.push(cur);active.delete(cur)}while(v!==cur);if(group.length>1)cycles.push(group)}
}
for(const f of paths)if(!ids.has(f))enumerate(f);
function graph(root){
 const seen=new Set();
 function go(n){if(seen.has(n))return;seen.add(n);for(const next of nodes[n].edges)go(next)}
 go(root);return {root,files:seen.size,cycles:cycles.filter(g=>g.some(v=>seen.has(v)))};
}
const roots=['server/apps/backend/src/main.ts','server/apps/orchestrator/src/main.ts','desktop/apps/web/src/main.tsx','server/apps/frontend/src/app/(app)/(site)/launches/page.tsx'].filter(f=>paths.has(f));
const top={};
for(const g of ['desktop','matrix','lab']){
 const ls=fns.filter(x=>nodes[x.file].g===g);
 const byfield=(l,k)=>l.sort((a,b)=>b[k]-a[k]).slice(0,8);
 top[g]={byBranches:byfield(ls,'branches'),bySize:byfield(ls,'size'),files:byfield([...paths].filter(x=>nodes[x].g===g).map(x=>({file:x,lines:nodes[x].lines})),'lines')};
}
console.log(JSON.stringify({nodes,stats,roots:roots.map(graph),edges:Object.values(nodes).reduce((s,v)=>s+v.edges.length,0),cycles,top,writers,similar},null,2));
