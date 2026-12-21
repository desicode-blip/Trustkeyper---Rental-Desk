// Rental Desk inbox importer (Mac, launchd). No AI, no browser.
// Reads GPT's gpt-*.json files from the inbox folder and adds new leads straight to the live desk's
// Firestore (project trustkeyper-rental-desk), with the same rules as the desk page's importer
// (public/discovery.js inboxLead): valid Indian mobile, tenant/owner only, Hyderabad, 7-day freshness
// counted from the file's save time, duplicate check by phone (owners: phone + society + rent) or post link.
// Each file then moves to done/ with a .result.json note. A file with a failed save stays and is retried.
// Runs at login, every 10 minutes and after wake (launchd). Status: config/macImporter in Firestore.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import {initializeApp, cert, applicationDefault} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';

const HOME = os.homedir();
const SUPPORT = path.join(HOME, 'Library/Application Support/TrustKeyper');
const INBOX = process.env.RD_INBOX || path.join(HOME, 'RentalDesk-Inbox');
const KEY = process.env.RD_KEY || path.join(SUPPORT, 'rentaldesk-importer-key.json');
// No key file (the org blocks service-account keys): use the one-time Google sign-in made with
// `gcloud auth application-default login` (stored in ~/.config/gcloud/application_default_credentials.json).
const ADC = process.env.GOOGLE_APPLICATION_CREDENTIALS || path.join(HOME, '.config/gcloud/application_default_credentials.json');
const PROJECT = 'trustkeyper-rental-desk';
const LOG = path.join(HOME, 'Library/Logs/rentaldesk-importer.log');
const log = (...a) => fs.appendFileSync(LOG, new Date().toISOString() + ' ' + a.join(' ') + '\n');

const pad = n => String(n).padStart(2, '0');
const localDay = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const docKey = id => String(id).replace(/[^A-Za-z0-9_\-.~:@+]/g, '_').slice(0, 190) || 'lead';
// Same as the desk's phone(): Indian mobile from any text, else ''.
function phone(value) {
  const raw = String(value ?? '').replace(/\.0$/, '');
  const ind = x => {let s = x.replace(/\D/g, ''); if (s.length === 12 && s.startsWith('91')) s = s.slice(2); if (s.length === 11 && s.startsWith('0')) s = s.slice(1); return /^[6-9]\d{9}$/.test(s) ? s : '';};
  let r = ind(raw); if (r) return r;
  for (const p of raw.match(/\+?\s*\d[\d\s-]{7,16}\d/g) || []) {r = ind(p); if (r) return r;}
  return '';
}

async function main() {
  if (!fs.existsSync(INBOX)) {log('inbox missing', INBOX); return;}
  const files = fs.readdirSync(INBOX).filter(n => /^gpt-.*\.json$/i.test(n)).sort();
  let credential;
  if (fs.existsSync(KEY)) credential = cert(JSON.parse(fs.readFileSync(KEY, 'utf8')));
  else if (fs.existsSync(ADC)) {process.env.GOOGLE_APPLICATION_CREDENTIALS = ADC; process.env.GOOGLE_CLOUD_PROJECT = PROJECT; credential = applicationDefault();}
  else {log('no sign-in (key file or gcloud application-default login) - waiting files:', files.length); return;}
  const app = initializeApp({credential, projectId: PROJECT});
  const db = getFirestore(app);
  const status = patch => db.doc('config/macImporter').set({...patch, lastRun: Date.now(), host: os.hostname()}, {merge: true}).catch(e => log('status error', e.message));
  if (!files.length) {await status({waiting: 0}); return;}

  // Freshness setting and current leads (only the fields the duplicate check needs).
  const fsDoc = (await db.doc('config/fbSettings').get()).data() || {};
  const maxAgeOn = fsDoc.maxAgeOn !== false, maxAgeDays = Number(fsDoc.maxAgeDays || 7);
  const snap = await db.collection('leads').select('phone', 'kind', 'society', 'amountText', 'sourceUrl', 'deletedAt').get();
  const leads = snap.docs.map(d => d.data());

  const done = path.join(INBOX, 'done'); fs.mkdirSync(done, {recursive: true});
  const sum = {files: 0, added: 0, skipped: 0, retry: 0, reasons: {}};
  for (const name of files) {
    const file = path.join(INBOX, name);
    let rows, fileTime;
    try {fileTime = fs.statSync(file).mtimeMs; const j = JSON.parse(fs.readFileSync(file, 'utf8')); rows = Array.isArray(j) ? j : (j.leads || []);}
    catch (e) {sum.reasons['bad file'] = (sum.reasons['bad file'] || 0) + 1; log('bad file', name, e.message); continue;}
    sum.files++;
    const out = {file: name, importedAt: new Date().toISOString(), added: 0, skipped: [], by: 'mac-importer'};
    let failed = 0;
    for (const x0 of rows.slice(0, 300)) {
      const x = x0 || {};
      const skip = r => {out.skipped.push([x.sourceUrl || x.phone || '', r]); sum.skipped++; sum.reasons[r] = (sum.reasons[r] || 0) + 1;};
      const digits = phone(x.phone);
      if (!digits) {skip('no valid phone'); continue;}
      if (!['tenant', 'owner'].includes(x.kind)) {skip('kind'); continue;}
      if (x.city && !/hyderabad|secunderabad|cyberabad/i.test(x.city)) {skip('outside Hyderabad'); continue;}
      const t = Date.parse(x.postedAt || '');
      if (maxAgeOn && t && t < fileTime - maxAgeDays * 864e5) {skip('older than ' + maxAgeDays + ' days'); continue;}
      const rent0 = String(x.rent || '').replace(/\D/g, ''), soc0 = String(x.society || '').trim().toLowerCase();
      const samePhone = l => !l.deletedAt && l.kind === x.kind && String(l.phone || '').replace(/\D/g, '').slice(-10) === digits;
      const dup = x.kind === 'owner'
        ? leads.some(l => samePhone(l) && String(l.society || '').trim().toLowerCase() === soc0 && String(l.amountText || '').replace(/\D/g, '') === rent0)
        : leads.some(samePhone);
      if (dup || (x.sourceUrl && leads.some(l => l.sourceUrl === x.sourceUrl))) {skip('already on the desk'); continue;}
      const req = [x.bhk, x.furnishing, x.kind === 'tenant' && x.moveIn ? 'move-in ' + x.moveIn : '', x.kind === 'owner' && x.availableFrom ? 'available ' + x.availableFrom : ''].filter(Boolean).join(' · ');
      const brokerText = /\b(broker|brokerage|commission|agent|realtor|consultant)\b/i.test(x.notes || '') && !/no brokerage|without broker|no broker/i.test(x.notes || '');
      const now = new Date();
      const l = {
        id: crypto.randomUUID(), kind: x.kind, name: String(x.name || '').slice(0, 80), phone: digits,
        society: String(x.society || '').slice(0, 120), locality: String(x.locality || '').slice(0, 80), requirement: req.slice(0, 160),
        amountText: x.rent ? '₹' + Number(x.rent).toLocaleString('en-IN') + (x.kind === 'tenant' ? ' budget' : '') : '',
        available: 'yes', status: 'unverified', source: 'ChatGPT inbox · ' + String(x.sourceName || 'web').slice(0, 60), sourceUrl: String(x.sourceUrl || '').slice(0, 500),
        notes: String(x.notes || '').slice(0, 400), listedAt: t ? new Date(t).toISOString() : null, inboxFile: name,
        added: localDay(now), addedAt: now.toISOString(), updatedAt: now.toISOString(),
        viewers: [] // admins see it at once; the admin desk tab routes it to the right person (viewers + areaKeys)
      };
      if (x.isBroker === true || brokerText) {l.isBroker = true; l.posterType = 'agent';}
      try {await db.doc('leads/' + docKey(l.id)).set(l); leads.push(l); out.added++; sum.added++;}
      catch (e) {failed++; out.skipped.push([x.phone, 'write failed']); log('write failed', name, e.message);}
    }
    if (failed) {sum.retry++; sum.reasons['save failed, will retry'] = (sum.reasons['save failed, will retry'] || 0) + failed; continue;}
    fs.writeFileSync(path.join(done, name.replace(/\.json$/i, '.result.json')), JSON.stringify(out, null, 1));
    fs.renameSync(file, path.join(done, name));
  }
  const waiting = fs.readdirSync(INBOX).filter(n => /^gpt-.*\.json$/i.test(n)).length;
  await status({waiting, files: sum.files, added: sum.added, skipped: sum.skipped, retry: sum.retry, reasons: sum.reasons, ...(sum.files ? {lastImportAt: Date.now()} : {})});
  log(`files=${sum.files} added=${sum.added} skipped=${sum.skipped} retry=${sum.retry} waiting=${waiting} reasons=${JSON.stringify(sum.reasons)}`);
}
main().then(() => process.exit(0), e => {log('error', e.stack || e.message); process.exit(1);});
