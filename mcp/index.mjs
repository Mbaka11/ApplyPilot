import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { DATA_DIR, getConfig, getProfile } from '../server/src/config.js';
import { listCvs, publicCv, getCvText } from '../server/src/cvs.js';
import { createCvFileActions } from '../server/src/cv-files.js';
import { listApplications, summary, STATUSES } from '../server/src/store.js';

const server = new McpServer({ name: 'applypilot', version: '1.0.0' });
function tool(name, description, shape, read) {
  server.registerTool(name, {
    description, inputSchema: z.strictObject(shape),
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  }, args => {
    try {
      return { content: [{ type: 'text', text: JSON.stringify(read(args)) }] };
    } catch {
      // Parsing errors can contain private YAML or filesystem paths.
      return { isError: true, content: [{ type: 'text', text: 'Lecture impossible. Vérifier la configuration locale et les identifiants.' }] };
    }
  });
}

const sections = ['headline','summary','identity','links','workAuthorization','student',
  'availability','preferences','standardAnswers','education','experience','projects',
  'extracurricular','skills','languages','letter'];
tool('get_profile', 'Lire uniquement les rubriques demandées du profil privé.', {
  sections: z.array(z.enum(sections)).min(1).max(sections.length),
}, ({ sections }) => {
  const profile = getProfile();
  return Object.fromEntries(sections.map(key => [key, profile[key] ?? null]));
});

function folders() {
  const cfg = getConfig();
  const local = path.join(DATA_DIR, 'cvs');
  const folders = new Map();
  if (cfg.cvDir) folders.set('configured', cfg);
  if (fs.existsSync(local) && path.resolve(local) !== cfg.cvDir) {
    folders.set('local', { cvDir: local, cvs: cfg.cvs });
  }
  // A fresh checkout has no configured CV directory yet.
  return folders;
}

function catalog(cfg) {
  const { cvs, error } = listCvs(cfg);
  if (error) throw new Error();
  return cvs;
}
tool('list_cvs', 'Lister les CV visibles dans ApplyPilot, avec langues, tags et identifiants.', {},
  () => [...folders()].flatMap(([folder, cfg]) => catalog(cfg).map(cv => ({
    ...publicCv(cv), folder, id: folder + ':' + cv.id,
  }))));

tool('read_cv', 'Lire le texte du PDF par identifiant. Repli sur la source LaTeX si nécessaire.', {
  id: z.string().min(1).max(270),
}, ({ id }) => {
  const cfg = folders().get(id.split(':')[0]);
  const key = id.slice(id.indexOf(':') + 1);
  const cv = catalog(cfg).find(c => c.id === key);
  const { pdfPath } = createCvFileActions().details(cfg, key);
  let text = '';
  try {
    text = execFileSync('pdftotext', ['-enc','UTF-8',pdfPath,'-'], {
      windowsHide: true, timeout: 8000, encoding: 'utf8', stdio: ['ignore','pipe','pipe'],
    }).trim();
  } catch { /* Optional local PDF reader. */ }
  const source = text ? 'pdf' : 'latex';
  text ||= getCvText(cv);
  if (!text) throw new Error();
  return { ...publicCv(cv), id, source, text: text.slice(0, 30000), truncated: text.length > 30000 };
});

tool('list_applications', 'Historique par date de création décroissante. Recherche par entreprise ou titre.', {
  query: z.string().trim().max(200).optional(), status: z.enum(STATUSES).optional(),
  offset: z.number().int().nonnegative().default(0), limit: z.number().int().min(1).max(50).default(20),
}, ({ query, status, offset, limit }) => {
  // The shared store creates the directory on first use. Avoid that on a fresh installation.
  const apps = history();
  const matches = apps.map(summary).filter(a => (!status || a.status === status)
    && (!query || [a.company,a.title].some(v => String(v ?? '').toLowerCase().includes(query.toLowerCase()))));
  const items = matches.slice(offset, offset + limit).map(({ url, jobKey, letterFile, ...item }) => item);
  return { total: matches.length, items, nextOffset: offset + limit < matches.length ? offset + limit : null };
});

import { search, rank } from './search.mjs';

const term = z.string().max(50).optional();
function history() {
  return fs.existsSync(path.join(DATA_DIR, 'applications')) ? listApplications() : [];
}
server.registerTool('search_internships', {
  description: 'Recherche Canada. Une catégorie LinkedIn publique expérimentale et les portails employeurs Greenhouse (tous domaines). Classement local selon le profil.',
  inputSchema: z.strictObject({
    boards: z.array(z.string().regex(/^[a-z0-9_-]{1,60}$/)).max(8).default(['stripe','lyft','robinhood','affirm','faire','instacart']),
    linkedin: z.boolean().default(true),
    category: z.enum(['ai','dev','data','consulting']).default('dev'),
    limit: z.number().int().min(1).max(40).default(15), term,
  }),
  annotations: {readOnlyHint:true, destructiveHint:false, openWorldHint:true},
}, async args => {
  try {
    const data = await search(args,getProfile(),history());
    return {content:[{type:'text',text:JSON.stringify(data)}]};
  } catch {
    return {isError:true,content:[{type:'text',text:'Recherche impossible. Vérifier le profil et les paramètres.'}]};
  }
});
tool('analyze_internship','Évaluer localement une offre complète ou importée selon le même barème.',{
  title:z.string().min(1).max(400), company:z.string().max(200), description:z.string().max(50000),
  location:z.string().max(200).optional(), term,
}, ({term,...job}) => {
  const profile = getProfile();
  return rank(job,profile,term ?? profile.availability?.termEn ?? profile.availability?.term,history());
});

import { registerDraft } from './prepare.mjs';
registerDraft(server);
import { registerForms } from './forms.mjs';
registerForms(server);
await server.connect(new StdioServerTransport());
