import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { ROOT, getConfig, getProfile } from '../server/src/config.js';
import { getApplication, appDir } from '../server/src/store.js';
import { findChrome, puppeteer } from '../server/src/pdf.js';
import { letterPlainText } from '../server/src/letter.js';
import { sha256 } from '../server/src/cv-tailor.js';

import { documents } from './documents.mjs';
import { postingKey } from './prepare.mjs';

const scripts = ['dom','extract','fields','widgets','mapping','workday','successfactors'].map(name =>
  fs.readFileSync(path.join(ROOT,'extension','content',name+'.js'),'utf8')).join('\n;\n');

export function greenhouseTarget(posting, src) {
  const job = new URL(posting);
  const frame = new URL(src,job);
  const id = job.searchParams.get('gh_jid') || job.pathname.match(/\/(?:job|jobs)\/(\d+)\/?$/)?.[1];
  if (!id || !/^\d+$/.test(id) || frame.origin !== 'https://job-boards.greenhouse.io' ||
      frame.pathname !== '/embed/job_app' || frame.searchParams.get('token') !== id) return null;
  const board = frame.searchParams.get('for');
  if (!/^[\w-]+$/.test(board || '')) return null;
  if (job.hostname === 'app.careerpuck.com' && job.pathname !== '/job-board/'+board+'/job/'+id) return null;
  return frame.origin + frame.pathname + '?' + new URLSearchParams({for:board,token:id});
}

// Runs in Chrome's isolated world. Never expose the payload on the site's window.
async function fill({expected,profile,job,files,letterText}) {
  const AP = globalThis.ApplyPilot;
  const checkpoint = () => {
    if (location.href !== expected) throw new Error('Navigation');
  };
  checkpoint();
  const ctx = AP.makeContext({profile,job,files,letterText,options:{overwrite:false}});
  ctx.checkpoint = checkpoint;
  const fields = AP.scanFields();
  AP.computePageFlags(ctx,fields);
  const filled = [], review = [], selected = [];
  const permitted = new Set(['firstName','lastName','fullName','middleName','email','phone','addr1','addr2','city',
    'postal','linkedin','github','portfolio','education','experience','coverLetterText','country','province','state']);
  const page = fields.some(d => d.kind === 'file' || /first ?name|prenom|work experience|education|formation/.test(d.sig));
  if (!page) return {filled,review,selected,needsForm:true};
  for (const d of fields) {
    checkpoint();
    const el = d.el;
    const label = (d.label || d.htmlId || d.name || d.kind).slice(0,100);
    if (!el?.isConnected || d.manualReason) {
      if (d.required) review.push(label);
      continue;
    }
    if (!d.isEmpty || (el.value && d.kind !== 'select')) continue;
    if (el.form && new URL(el.form.action || location.href,location.href).origin !== location.origin) {
      review.push(label);
      continue;
    }
    if (d.kind === 'file') {
      const sig = AP.norm([d.htmlId,d.name,d.ariaLabel,d.label].join(' ').replace(/[_-]/g,' '));
      const cv = /\b(cv|resume|curriculum vitae)\b/.test(sig);
      const letter = /cover ?letter|lettre (de )?(motivation|presentation)/.test(sig);
      if ((!cv && !letter) || (cv && letter && !el.multiple) || el.files.length ||
          /transcript|portfolio|releve|passport/.test(sig) || (el.accept && !/pdf|\*\/\*/i.test(el.accept))) {
        review.push(label); continue;
      }
      const wanted = [cv && files.cv,letter && files.letter].filter(Boolean);
      const result = await AP.fillField(d,{value:wanted},ctx);
      for (const f of wanted) {
        if (result.status === 'ok' && [...el.files].some(x => x.name === f.name)) selected.push(f.name);
        else review.push(label);
      }
      continue;
    }
    if (!['text','textarea','select','date-native'].includes(d.kind) || el.type === 'password') {
      if (d.required) review.push(label);
      continue;
    }
    // Long screening questions often mention a city, phone or email incidentally.
    if (d.label.length > 75 || /[?？]/.test(d.label)) {
      review.push(label);
      continue;
    }
    const answer = AP.resolve(d,ctx);
    if (!answer || !permitted.has(answer.ruleId) || answer.missing || answer.skip || answer.value == null ||
        (d.maxLength && typeof answer.value === 'string' && answer.value.length > d.maxLength)) {
      if (d.required) review.push(label);
      continue;
    }
    const result = await AP.fillField(d,answer,ctx);
    (result.status === 'ok' && !answer.review ? filled : review).push(label);
  }
  checkpoint();
  return {filled,review,selected,needsForm:false};
}

export async function fillFrame(frame,payload,expected) {
  if (frame.url() !== expected) throw new Error('Destination modifiée');
  const world = frame.isolatedRealm();
  await world.evaluate(scripts);
  return world.evaluate(fill,{...payload,expected});
}

const tabs = new Map();
let browser;
async function openForm(app) {
  let page = tabs.get(app.id);
  if (!page || page.isClosed()) {
    if (!browser?.connected) browser = await puppeteer.launch({
      executablePath:findChrome(getConfig()),headless:false,defaultViewport:null,pipe:true,
    });
    page = await browser.newPage();
    tabs.set(app.id,page);
    await page.goto(app.job.url,{waitUntil:'domcontentloaded',timeout:25000});
  }
  await page.bringToFront();
  await page.waitForSelector('input[type="file"],input[type="email"],iframe[src*="greenhouse.io"]',{timeout:5000}).catch(()=>{});
  const url = page.url();
  const expected = new URL(app.job.url);
  const current = new URL(url);
  const embed = page.applyPilotEmbed;
  if (embed && url === embed) return {page,expectedUrl:embed};
  if (current.origin !== expected.origin || postingKey(url) !== app.job.jobKey ||
      !(current.pathname === expected.pathname || current.pathname.startsWith(expected.pathname.replace(/\/$/,'')+'/apply')) ||
      current.search !== expected.search || current.hash !== expected.hash) throw new Error('Destination modifiée');
  const srcs = await page.$$eval('iframe[src]',list => list.map(f=>f.src));
  const target = srcs.map(src=>greenhouseTarget(url,src)).find(Boolean);
  if (target) {
    page.applyPilotEmbed = target;
    await page.goto(target,{waitUntil:'domcontentloaded',timeout:25000});
    await page.waitForSelector('input[type="file"],input[type="email"]',{timeout:6000}).catch(()=>{});
    if (page.url() !== target) throw new Error('Redirection inattendue');
  }
  return {page,expectedUrl:target || url};
}

export async function fillApplication(id,signal) {
  const app = getApplication(id);
  if (app.id !== id || app.status !== 'en cours' || app.submittedAt || !app.cvTailored ||
      postingKey(app.job.url) !== app.job.jobKey) throw new Error('Dossier incompatible');
  const report = JSON.parse(fs.readFileSync(path.join(appDir(id),'cv-tailored','report.json'),'utf8'));
  if (report.baseCvId !== app.cvId || report.jobSha256 !== sha256(JSON.stringify([app.job.title,app.job.company,app.job.description])))
    throw new Error('CV obsolète');
  const paths = documents(app);
  const files = Object.fromEntries(Object.entries(paths).map(([key,file]) =>
    [key,{name:path.basename(file),base64:fs.readFileSync(file).toString('base64')}]));
  const {page,expectedUrl} = await openForm(app);
  signal?.throwIfAborted();
  if (getApplication(id).updatedAt !== app.updatedAt) throw new Error('Dossier modifié');
  const profile = getProfile();
  const {identity,education,experience,links} = profile;
  const payload = {profile:{identity,education,experience,links},files,job:app.job,letterText:letterPlainText({profile,letter:app.letter})};
  const result = await fillFrame(page.mainFrame(),payload,expectedUrl);
  return {...result,reviewRequired:true,documents:paths,unconfirmed:Object.values(files).map(f=>f.name).filter(n=>!result.selected.includes(n))};
}

export function registerForms(server) {
  let busy = false;
  server.registerTool('fill_application',{
    description:'Ouvrir le formulaire dans Chrome visible, remplir les champs reconnus et joindre les PDF du brouillon. Le site peut sauvegarder immédiatement. Aucune soumission.',
    inputSchema:z.strictObject({id:z.string().regex(/^draft_[a-f0-9]{12,20}$/)}),
    annotations:{readOnlyHint:false,destructiveHint:false,openWorldHint:true},
  },async ({id},{signal})=>{
    if (busy) return {isError:true,content:[{type:'text',text:'Remplissage en cours.'}]};
    busy = true;
    try {
      return {content:[{type:'text',text:JSON.stringify(await fillApplication(id,signal))}]};
    } catch {
      return {isError:true,content:[{type:'text',text:'Remplissage interrompu. Vérifier la destination, les documents et les champs déjà renseignés dans Chrome.'}]};
    } finally {busy=false;}
  });
}
