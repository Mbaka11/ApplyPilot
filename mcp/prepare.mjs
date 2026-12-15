import { documents } from './documents.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { getConfig, getProfile, DATA_DIR } from '../server/src/config.js';
import { listCvs } from '../server/src/cvs.js';
import { parseTailorable, sha256, tailorCv, TailorError } from '../server/src/cv-tailor.js';
import { renderLetterHtml, letterPlainText } from '../server/src/letter.js';
import { htmlToPdf, closeBrowser } from '../server/src/pdf.js';
import { listApplications, publishDraft } from '../server/src/store.js';
import { normal } from '../extension/search/core.mjs';
import { rank } from './search.mjs';

const text = max => z.string().trim().min(1).max(max);
export const draftSchema = z.strictObject({
  job: z.strictObject({
    company:text(150), title:text(300), location:text(200), language:z.enum(['fr','en']),
    url:z.string().url().max(2000), description:text(50000).min(200),
    platform:text(50).optional(),
  }),
  cvId:text(270), about:text(900), body:text(4500).min(300),
});
class DraftError extends Error {}
function requireDraft(ok, message) {
  if (!ok) throw new DraftError(message);
}

// Match the extension's posting and application URLs (extension/content/extract.js).
export function postingKey(url) {
  const u = new URL(url);
  requireDraft(u.protocol === 'https:' && !u.username && !u.password,'Lien HTTPS public requis.');
  const host = u.hostname.replace(/^www\./,'');
  let p = decodeURIComponent(u.pathname).replace(/\/+$/, '');
  if (/myworkday(jobs|site)\.com$|workday\.com$/i.test(host)) {
    p = p.replace(/\/(apply|applyManually|autofillWithResume|useMyLastApplication)(\/.*)?$/i,'');
    return (host + '/' + p.split('/').pop()).toLowerCase();
  }
  p = p.replace(/\/(apply|application|applications|candidature|postuler|apply-now)(\/.*)?$/i,'');
  const param = ['gh_jid','jobId','jobid','job','id','jid','requisitionId','career_job_req_id'].find(k => u.searchParams.get(k));
  return (host + p + (param ? '?' + param + '=' + u.searchParams.get(param) : '')).toLowerCase();
}

function existing(job) {
  return listApplications().find(a => a.job?.jobKey === job.jobKey || a.job?.url === job.url ||
    (normal(a.job?.company) === normal(job.company) && normal(a.job?.title) === normal(job.title)
      && normal(a.job?.location) === normal(job.location)));
}

function priorDraft(app) {
  const out = {created:false,id:app.id,status:app.status};
  if (app.id.startsWith('draft_') && app.status === 'en cours' && app.cvTailored && app.letter?.fileName)
    Object.assign(out,documents(app));
  return out;
}

export async function prepare(input, signal) {
  const { job, cvId, about, body } = draftSchema.parse(input);
  job.jobKey = postingKey(job.url);
  const cfg = getConfig(), profile = getProfile();
  const analysis = rank(job,profile,'Summer 2027');
  const summer = /\b(?:summer|ete)\s+(?:(?:of|de)\s+)?2027\b/;
  const explicit = summer.test(normal(job.title)) || normal(job.description).split(/[.!?;\n]/).some(line =>
    summer.test(line) && !/graduat|diplom|degree|fin des etudes/.test(line) && /intern|stage|co[ -]?op|session|start date|debut/.test(line));
  requireDraft(analysis.season === 'match' && explicit,
    'Confirmer une offre été 2027 avec son texte intégral.');
  requireDraft(/\b(interns?|internships?|co[ -]?op|stagiaires?|stages?)\b/.test(normal(job.title + ' ' + job.description)), 'Stage non identifié.');
  const prior = existing(job);
  if (prior) return priorDraft(prior);
  const cv = listCvs(cfg).cvs.find(c => 'configured:' + c.id === cvId);
  requireDraft(cv?.texPath && cv.language === job.language,'Choisir un CV configuré avec source LaTeX dans la langue du poste.');
  requireDraft(profile.identity?.firstName && profile.identity?.lastName,'Identité du profil incomplète.');
  requireDraft(body.split(/\s+/).length <= cfg.letter.maxWords,'Raccourcir la lettre.');
  const parsed = parseTailorable(fs.readFileSync(cv.texPath,'utf8'));
  const posting = normal(job.title + ' ' + job.description);
  const weight = item => Number(posting.includes(normal(item.replace(/\\mbox\{([^}]*)\}/g,'$1'))));
  const skills = parsed.skills.map(({label,items}) => ({label,items:[...items].sort((a,b) => weight(b)-weight(a))}));
  const result = await tailorCv({ job, cv, profile, cfg, signal,
    ask:async () => ({data:{about,skills,keywords:analysis.matched},generation:{provider:'codex'}}) });
  const createdAt = new Date().toISOString();
  const report = {...result.report, createdAt, jobSha256:sha256(JSON.stringify([job.title,job.company,job.description]))};
  const letter = {language:job.language, company:job.company, body, createdAt,
    subject: (job.language === 'fr' ? 'Candidature – ' : 'Application – ') + job.title,
    fileName:job.language === 'fr' ? 'Lettre.pdf' : 'CoverLetter.pdf'};
  const dir = fs.mkdtempSync(path.join(DATA_DIR,'draft-'));
  try {
    const html = renderLetterHtml({letter,profile,cfg,job});
    letter.fit = await htmlToPdf(html,path.join(dir,letter.fileName),{cfg});
    requireDraft(letter.fit.fitsOnePage,'Lettre trop longue pour une page.');
    fs.writeFileSync(path.join(dir,'letter.html'),html);
    fs.writeFileSync(path.join(dir,'letter.txt'),letterPlainText({letter,profile}));
    const sub = path.join(dir,'cv-tailored');
    fs.mkdirSync(sub);
    fs.writeFileSync(path.join(sub,'CV.pdf'),result.pdf);
    fs.writeFileSync(path.join(sub,'main.tex'),result.tex);
    fs.writeFileSync(path.join(sub,'report.json'),JSON.stringify(report,null,2));
    signal?.throwIfAborted();
    const previous = existing(job);
    if (previous) return priorDraft(previous);
    const cvTailored = {schema:1,baseCvId:cv.id,createdAt,pages:1,language:cv.language,file:'cv-tailored/CV.pdf',useForForms:false};
    const app = publishDraft(dir,{job,cvId:cv.id,letter,cvTailored});
    const {id,status} = app;
    return {created:true,id,status,...documents(app),reviewRequired:true};
  } finally {
    fs.rmSync(dir,{recursive:true,force:true});
    await closeBrowser();
  }
}

export function registerDraft(server) {
  let busy = false;
  server.registerTool('prepare_application',{
    description:'Créer un brouillon local été 2027 avec CV et lettre PDF. Fournir le résumé CV et la lettre rédigés sans signature. Aucun envoi.',
    inputSchema:draftSchema,
    annotations:{readOnlyHint:false,destructiveHint:false,openWorldHint:false},
  },async (args,{signal}) => {
    if (busy) return {isError:true,content:[{type:'text',text:'Préparation en cours.'}]};
    busy = true;
    try {
      return {content:[{type:'text',text:JSON.stringify(await prepare(args,signal))}]};
    } catch (e) {
      const message = e instanceof DraftError || e instanceof TailorError ? e.message : 'Échec de préparation. Vérifier le profil, Chrome et LaTeX.';
      return {isError:true,content:[{type:'text',text:message}]};
    } finally { busy = false; }
  });
}
