import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { DATA_DIR, getProfile } from '../server/src/config.js';
import { appDir } from '../server/src/store.js';

function clean(value, max) {
  return String(value || '').normalize('NFC').replace(/[^\p{L}\p{N} -]+/gu,' ')
    .replace(/\s+/g,' ').trim().slice(0,max).trim();
}

// Preserve previous exports if the letter is edited or two openings share a title.
function exportPdf(source, folder, role, stem) {
  const bytes = fs.readFileSync(source);
  if (bytes.subarray(0,5).toString() !== '%PDF-') throw new Error('PDF invalide');
  const target = path.join(DATA_DIR,'generated',folder,'draft',role);
  fs.mkdirSync(target,{recursive:true});
  const hash = createHash('sha256').update(bytes).digest('hex').slice(0,10);
  for (const suffix of ['', ' - ' + hash]) {
    const file = path.join(target,stem + suffix + '.pdf');
    try {
      fs.writeFileSync(file,bytes,{flag:'wx'});
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      if (!fs.readFileSync(file).equals(bytes)) continue;
    }
    return file;
  }
  throw new Error('Conflit de noms de fichiers');
}

export function documents(app) {
  const dir = appDir(app.id);
  const filename = app.letter?.fileName;
  if (!app.cvTailored || !filename || !/^[^\\/:]+\.pdf$/i.test(filename)) throw new Error('Documents absents');
  const {firstName,lastName} = getProfile().identity;
  const role = clean(app.job.company,24)+' - '+clean(app.job.title,64);
  const stem = [clean(firstName,18), clean(lastName,22), clean(app.job.company,26)]
    .filter(Boolean).join('_').replace(/ +/g,'_');
  return {
    cv:exportPdf(path.join(dir,'cv-tailored','CV.pdf'),'CV',role,'CV_'+stem),
    letter:exportPdf(path.join(dir,filename),'Lettres',role,'Lettre_'+stem),
  };
}
