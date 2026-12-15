import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

test('MCP prepares one isolated, editable draft and preserves existing applications', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'dot-test-'));
  const env = {...process.env,APPLYPILOT_DATA_DIR:dir,APPLYPILOT_CV_DIR:dir,
    APPLYPILOT_CONFIG:path.join(dir,'config.yaml'), APPLYPILOT_PROFILE:path.join(dir,'profile.yaml')};
  fs.writeFileSync(env.APPLYPILOT_PROFILE,'identity: {firstName: Alex, lastName: Example}');
  const source = String.raw`\documentclass{article}
\newcommand{\cvsection}[1]{\par\textbf{#1}\par}
\newcommand{\cvindent}{1em}
\begin{document}
\cvsection{Summary}
I build models and write software to solve practical problems in a team.

\cvsection{Skills}
\hspace{\cvindent}\textbf{Programming}: Java, Python, SQL\par
\end{document}`;
  fs.writeFileSync(path.join(dir,'CV_EN.tex'),source);
  fs.writeFileSync(path.join(dir,'CV_EN.pdf'),'original');
  const client = new Client({name:'test',version:'1'});
  t.after(async () => {await client.close();fs.rmSync(dir,{recursive:true,force:true});});
  await client.connect(new StdioClientTransport({command:process.execPath,env,
    args:[fileURLToPath(new URL('./index.mjs',import.meta.url))]}));
  const input = {job:{company:'Example', title:'Intern Summer 2027', location:'Toronto',language:'en',
    url:'https://example.org/jobs/123',description:'Build tools using Python for the data team. '.repeat(7)},
    cvId:'configured:CV_EN',about:'I build tools in Python for practical problems.',
    body:'Dear team,\n\n'+'I enjoy building models and testing their performance with data. '.repeat(6)+'\n\nSincerely,'};
  const run = args => client.callTool({name:'prepare_application',arguments:args});
  assert.ok((await run({...input,job:{...input.job,title:'Intern Winter 2027'}})).isError);
  assert.ok((await run({...input,about:'\\input{file}'})).isError);
  const result = await run(input);
  assert.ok(!result.isError,result.content[0].text);
  const draft = JSON.parse(result.content[0].text);
  assert.equal(draft.created,true);
  for (const file of [draft.cv,draft.letter]) assert.equal(fs.readFileSync(file).subarray(0,4).toString(),'%PDF');
  assert.equal(path.basename(draft.cv),'CV_Alex_Example_Example.pdf');
  assert.equal(path.basename(draft.letter),'Lettre_Alex_Example_Example.pdf');
  assert.equal(path.basename(path.dirname(draft.cv)),'Example - Intern Summer 2027');
  assert.equal(path.basename(path.dirname(path.dirname(draft.letter))), 'draft');
  const folder = path.join(dir,'applications',draft.id);
  assert.match(fs.readFileSync(path.join(folder,'cv-tailored','main.tex'),'utf8'),/Python, Java, SQL/);
  const app = JSON.parse(fs.readFileSync(path.join(folder,'application.json')));
  assert.equal(app.status,'en cours');
  assert.equal(app.cvTailored.useForForms,false);
  assert.equal(app.letter.body,input.body);
  assert.equal(fs.readFileSync(path.join(dir,'CV_EN.tex'),'utf8'),source);
  assert.equal(JSON.parse((await run(input)).content[0].text).created,false);
  assert.equal(fs.readdirSync(path.join(dir,'applications')).length,1);
});
