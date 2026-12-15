import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const client = new Client({name:'applypilot-check',version:'1.0.0'});
await client.connect(new StdioClientTransport({
  command: process.execPath, args:[fileURLToPath(new URL('./index.mjs',import.meta.url))],
}));
async function call(name, args = {}, error = false) {
  const result = await client.callTool({name, arguments:args});
  assert.equal(!!result.isError, error, name);
  if (!error) return JSON.parse(result.content[0].text);
}
try {
  const {tools} = await client.listTools();
  assert.equal(tools.length,8);
  assert.deepEqual(tools.filter(t => !t.annotations.readOnlyHint).map(t => t.name),['prepare_application','fill_application']);
  await call('search_internships',{boards:['../unsafe']},true);
  await call('analyze_internship',{title:'Stage',company:'Example',description:'Python'});
  if (process.argv.includes('--live')) {
    const {sources,items} = await call('search_internships');
    console.log(sources,items.slice(0,4).map(j => [j.title,j.score,j.matched,j.season]));
    assert.ok(items.every((j,i) => !i || j.score <= items[i-1].score));
  }
  const profile = await call('get_profile',{sections:['skills']});
  assert.deepEqual(Object.keys(profile),['skills']);
  console.log('Profil avec compétences', !!profile.skills);
  await call('get_profile',{sections:['voluntaryDisclosures']},true);
  await call('read_cv',{id:'../profile.yaml'},true);
  const cvs = await call('list_cvs');
  console.log('CV', cvs.length);
  for (const {id} of cvs) {
    const cv = await call('read_cv',{id});
    assert.ok(cv.text.length);
    console.log(cv.language,cv.source,cv.text.length);
  }
  const page = await call('list_applications',{limit:1});
  console.log('Candidatures',page.total);
  assert.equal(page.items.length,Math.min(page.total,1));
  if (page.nextOffset) {
    const next = await call('list_applications',{offset:page.nextOffset,limit:1});
    assert.ok(next.items[0].id !== page.items[0].id);
  }
  await call('list_applications',{limit:51},true);
} finally { await client.close(); }
