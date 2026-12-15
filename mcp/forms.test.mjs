import assert from 'node:assert/strict';
import {test} from 'node:test';
import {launchBrowser} from '../server/src/pdf.js';
import {fillFrame,greenhouseTarget} from './forms.mjs';

test('Greenhouse requires matching employer, token and origin',()=>{
  const url='https://app.careerpuck.com/job-board/example/job/123?gh_jid=123';
  const target='https://job-boards.greenhouse.io/embed/job_app?for=example&token=123';
  assert.equal(greenhouseTarget(url,target),target);
  for (const other of [target.replace('123','456'),target.replace('example','other'),target.replace('.io','.io.example.org')])
    assert.equal(greenhouseTarget(url,other),null);
});

test('real Chrome fills empty fields, selects matching PDFs and never submits',async t=>{
  const browser=await launchBrowser();
  t.after(()=>browser.close());
  const page=await browser.newPage();
  await page.setContent(`<form onsubmit="window.sent=true;return false">
    <label>First Name<input id="first_name"></label>
    <label>Last Name<input id="last_name" value="Existing"></label>
    <label>Email<input type=email id=email></label>
    <label>Resume/CV<input id=resume type=file></label>
    <label>Cover letter<input id=cover_letter type=file></label>
    <label>Transcript<input id=other type=file></label>
    <label>Can you relocate to the city of Toronto?<input id=relocation required></label>
    <label>Agree to terms<input type=checkbox required></label>
    <button type=submit onclick="window.clicked=true">Submit</button></form>`);
  const payload={profile:{identity:{firstName:'Alex',lastName:'Test',email:'alex@example.com'}},
    job:{language:'en'},files:{cv:{name:'CV - Alex - Test.pdf',base64:'JVBERi0='},letter:{name:'Lettre.pdf',base64:'JVBERi0='}}};
  const frame=page.mainFrame();
  await assert.rejects(fillFrame(frame,payload,'https://example.org'));
  const result=await fillFrame(frame,payload,page.url());
  assert.ok(result.review.some(x=>x.includes('relocate')));
  assert.deepEqual(result.selected,['CV - Alex - Test.pdf','Lettre.pdf']);
  assert.deepEqual(await page.evaluate(()=>[...document.querySelectorAll('input')].map(el=>
    el.type==='checkbox'?el.checked:el.type==='file'?el.files[0]?.name||'':el.value)),
    ['Alex','Existing','alex@example.com','CV - Alex - Test.pdf','Lettre.pdf','','',false]);
  await fillFrame(frame,payload,page.url());
  assert.equal(await page.evaluate(()=>!!(window.clicked||window.sent||window.ApplyPilot)),false);
});
