import { parseFragment } from 'parse5';
import { normal, CATEGORIES } from '../extension/search/core.mjs';
import { searchLinkedInPage } from '../server/src/linkedin.js';

const internship = /\b(interns?|internships?|co[ -]?op|stagiaires?|stages?)\b/;
const canada = /\b(canada|toronto|montreal|vancouver|ottawa|quebec|calgary|waterloo|kitchener|edmonton|winnipeg|halifax|ontario|burnaby|mississauga|markham|british columbia)\b/;
const seasons = {winter:'winter',hiver:'winter',summer:'summer',ete:'summer',fall:'fall',automne:'fall',spring:'spring',printemps:'spring'};
function terms(s) {
  return [...normal(s).matchAll(/\b(winter|hiver|summer|ete|fall|automne|spring|printemps)\b[ -]*(?:(?:of|de)\s+)?(20\d\d)?/g)]
    .map(m => [seasons[m[1]],m[2]]);
}
function has(text, word) {
  const escaped = normal(word).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp('(?<![a-z0-9+#])' + escaped + '(?![a-z0-9+#])').test(text);
}
const technical = ['Python','Java','JavaScript','TypeScript','C++','C#','SQL','PyTorch','TensorFlow','Docker','Azure','AWS','Spark','Kubernetes','React','Scala','Rust','Go','Tableau','Power BI'];
export function rank(job, profile, term, history = []) {
  const title = normal(job.title);
  const text = normal(job.title + ' ' + (job.description || ''));
  const skills = (profile.skills || []).filter(s => typeof s === 'string' && s.trim());
  const matched = skills.filter(s => has(text,s));
  const verify = technical.filter(s => has(text,s) && !skills.some(k => normal(k) === normal(s)));
  const evidence = normal(JSON.stringify([profile.education,profile.experience,profile.projects,skills]));
  const domains = Object.entries(CATEGORIES).filter(([,v]) => v.pattern.test(title) && v.pattern.test(evidence)).map(([k]) => k);
  const [target,year] = terms(term)[0] || [];
  const found = terms(title);
  if (!found.length) {
    for (const sentence of normal(job.description).split(/[.!?;\n]/)) {
      if (/graduat|diplom|degree|fin des etudes/.test(sentence)) continue;
      if (/intern|stage|co[ -]?op|session|start date|debut/.test(sentence)) {
        found.push(...terms(sentence).filter(t => t[1]));
      }
    }
  }
  const season = !target || !found.length ? 'unknown' :
    found.some(([s,y]) => s === target && (!year || !y || year === y)) ? 'match' : 'conflict';
  const phd = /\b(ph\.?d|doctorat)\b/.test(title) && !/ph\.?d|doctorat|doctoral/.test(normal(JSON.stringify(profile.education)));
  const flags = [];
  if (!job.description) flags.push('Description indisponible, score provisoire');
  if (phd) flags.push('Doctorat à vérifier');
  if (season !== 'match') flags.push(season === 'conflict' ? 'Session différente' : 'Session à vérifier');
  const prior = history.find(a => (job.url && a.job?.url === job.url) ||
    (job.company && normal(a.job?.company) === normal(job.company) && normal(a.job?.title) === title));
  const score = Math.max(0, 10 + (domains.length ? 30 : 0) + Math.min(40,matched.length * 10)
    + (season === 'match' ? 20 : season === 'conflict' ? -35 : 0) - (phd ? 35 : 0));
  const { description, query, ...info } = job;
  return { ...info, score, domains, matched, verify, season, flags, possiblePriorStatus: prior?.status,
    excerpt: description?.slice(0,600) };
}

function plain(node) {
  return node.value ?? (node.childNodes || []).map(plain).join(' ');
}
async function greenhouse(board, suffix, signal) {
  const res = await fetch('https://boards-api.greenhouse.io/v1/boards/' + board + '/jobs' + suffix,
    { signal, redirect:'error', credentials:'omit' });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.json();
}
async function companyJobs(board, signal) {
  const {jobs} = await greenhouse(board,'',signal);
  const candidates = jobs.filter(j => internship.test(normal(j.title)) && canada.test(normal(j.location?.name))
    && /^https:\/\//.test(j.absolute_url) && Number.isSafeInteger(j.id));
  const items = [];
  for (const j of candidates.slice(0,12)) {
    let description = '';
    try {
      const {content} = await greenhouse(board,'/' + j.id,signal);
      const html = String(content || '').replaceAll('&lt;','<').replaceAll('&gt;','>');
      description = plain(parseFragment(html)).replace(/\s+/g,' ').trim().slice(0,30000);
    } catch { /* Preserve title-only results if details are unavailable. */ }
    items.push({title:j.title, company:j.company_name || board, location:j.location.name,
      url:j.absolute_url, source:'greenhouse:' + board, description});
  }
  return {items, truncated:candidates.length > items.length};
}

export async function search({boards, linkedin, category, limit, term},profile,history) {
  const signal = AbortSignal.timeout(18000);
  term ??= profile.availability?.termEn || profile.availability?.term || '';
  const requests = new Map([...new Set(boards)].map(b => [b,companyJobs(b,signal)]));
  if (linkedin) requests.set('linkedin-public',searchLinkedInPage({signal,acknowledgeExperimental:true,
    settings:{categories:[category],scope:'canada',term,maxPages:1}}));
  const results = await Promise.allSettled(requests.values());
  const sources = {};
  const jobs = new Map();
  [...requests.keys()].forEach((key,i) => {
    const result = results[i];
    if (result.status === 'rejected') {
      sources[key] = {error:key === 'linkedin-public' ? result.reason.code || 'LinkedIn indisponible' : 'Source indisponible'};
      return;
    }
    const {items,truncated} = result.value;
    sources[key] = {count:items.length,truncated};
    for (const job of items) {
      if (!internship.test(normal(job.title))) continue;
      const id = normal([job.company,job.title,job.location].join('|'));
      if (!jobs.has(id)) jobs.set(id,rank(job,profile,term,history));
    }
  });
  const ranked = [...jobs.values()].sort((a,b) => b.score - a.score);
  return {term,sources,total:ranked.length,items:ranked.slice(0,limit)};
}
