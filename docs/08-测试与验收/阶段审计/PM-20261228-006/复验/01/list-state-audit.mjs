/** Synthetic historical and future posts. No network, no database. */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
const root=fileURLToPath(new URL('../../../server/',import.meta.url));
const require=createRequire(root+'package.json');
require('ts-node').register({
  project:root+'apps/frontend/tsconfig.json',transpileOnly:true,
  moduleTypes:{'**':'cjs'},compilerOptions:{module:'CommonJS',experimentalDecorators:true},
});
require('tsconfig-paths').register({baseUrl:root,paths:require('./tsconfig.base.json').compilerOptions.paths});
require('reflect-metadata');
const {plainToInstance}=require('class-transformer');
const {validateSync}=require('class-validator');
const {GetPostsListDto}=require('@gitroom/nestjs-libraries/dtos/posts/get.posts.list.dto');
const {PostsReadRepository}=require('@gitroom/nestjs-libraries/database/prisma/posts/posts.read.repository');
const {MatrixCalendar}=require('@gitroom/nestjs-libraries/matrix/calendar');
const {expandPostsList}=require('@gitroom/helpers/utils/posts.list.minify');
const operator={orgId:'org',role:'USER',matrixOperator:true,memberId:'test-operator',mustChangePassword:false};
const dataset=['ERROR','PUBLISHED','QUEUE','DRAFT'].flatMap(state=>['past','future'].map(time=>({
  id:time+'-'+state,content:'Synthetic',integration:{id:'channel',providerIdentifier:'youtube'},
  state,publishDate:new Date(time==='past'?'2020-01-01':'2099-01-01'),intervalInDays:null,tags:[],
})));
const select=where=>{
  assert.equal(where.integration.matrixOwnerId,operator.memberId);
  assert.equal(where.integration.organizationId,operator.orgId);
  return dataset.filter(row=>(!where.publishDate || row.publishDate>=where.publishDate.gte)
    && (typeof where.state==='string'?where.state===row.state:where.state.in.includes(row.state)));
};
const repo=new PostsReadRepository({model:{post:{
  count:async({where})=>select(where).length,
  findMany:async({where,skip,take})=>select(where).slice(skip,skip+take),
}}});
const service=new MatrixCalendar({},repo);
test('Every permitted list state excludes the synthetic past ERROR',async()=>{
  for(const state of ['all','scheduled','draft','published','error']){
    const request=plainToInstance(GetPostsListDto,{state,page:'0',limit:'100'});
    const invalid=validateSync(request).map(error=>error.property);
    if(state==='error'){
      assert.deepEqual(invalid,['state']);
      console.log('state=error rejected by DTO');
      continue;
    }
    assert.deepEqual(invalid,[]);
    const response=expandPostsList(await service.list(operator,request));
    const ids=response.posts.map(p=>p.id);
    console.log('state='+state,JSON.stringify(ids));
    assert.equal(ids.includes('past-ERROR'),false);
    assert.equal(ids.includes('future-ERROR'),state==='all');
    assert.equal(ids.includes('past-PUBLISHED'),state==='published');
  }
});
