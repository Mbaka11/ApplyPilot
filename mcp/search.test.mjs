import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rank, search } from './search.mjs';

const profile = {skills:['Python','C++','Java','R'], education:['Machine learning'], availability:{term:'Hiver 2027'}};
const job = {company:'Example',title:'Machine Learning Intern',description:'Python, C++, JavaScript, Spark'};
test('separate internship season from graduation', () => {
  const summer = rank({...job,description:'Internships for the summer of 2027. Graduating in winter 2027.'},profile,'Hiver 2027');
  assert.equal(summer.season,'conflict');
  assert.equal(rank({...job,description:'Graduating in winter 2027.'},profile,'Winter 2027').season,'unknown');
  assert.ok(rank({...job,title:job.title+' Hiver 2027'},profile,'Winter 2027').score > summer.score);
});
test('skill boundaries and possible prior applications', () => {
  const result = rank(job,profile,'Winter 2027',[{job:{title:'Other'},status:'offre'},{job,status:'soumise'}]);
  assert.deepEqual(result.matched,['Python','C++']);
  assert.ok(result.verify.includes('Spark'));
  assert.equal(result.possiblePriorStatus,'soumise');
  assert.ok(result.domains.includes('ai'));
});
test('one unavailable board does not hide other results', async t => {
  const data = {id:1,location:{name:'Montréal'},title:'Stage IA',absolute_url:'https://example.org/job'};
  t.mock.method(globalThis,'fetch',async url => {
    if (url.includes('/failed/')) throw new Error();
    return Response.json(url.endsWith('/1') ? {content:'&lt;p&gt;Python&lt;/p&gt;'} : {jobs:[data,data,{...data,title:'Manager'}]});
  });
  const result = await search({boards:['failed','ok'],linkedin:false,limit:5},profile,[]);
  assert.ok(result.sources.failed.error);
  assert.equal(result.total,1);
  assert.deepEqual(result.items[0].matched,['Python']);
});
