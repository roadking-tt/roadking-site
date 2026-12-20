// Firestore（Road King 的数据库）—— 直接调 REST API
import { gfetch, projectId, PREFIX } from './gauth.mjs';
const API = 'https://firestore.googleapis.com/v1/';
const ROOT = async () => 'projects/' + await projectId() + '/databases/(default)/documents';
const col = n => PREFIX + n;
function enc(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === 'string') return { stringValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(enc) } };
  if (typeof v === 'object') return { mapValue: { fields: encFields(v) } };
  return { stringValue: String(v) };
}
function encFields(o) { const f = {}; for (const k of Object.keys(o)) if (o[k] !== undefined) f[k] = enc(o[k]); return f; }
function dec(x) {
  if (!x || 'nullValue' in x) return null;
  if ('booleanValue' in x) return x.booleanValue;
  if ('integerValue' in x) return Number(x.integerValue);
  if ('doubleValue' in x) return x.doubleValue;
  if ('stringValue' in x) return x.stringValue;
  if ('timestampValue' in x) return x.timestampValue;
  if ('arrayValue' in x) return (x.arrayValue.values || []).map(dec);
  if ('mapValue' in x) return decFields(x.mapValue.fields || {});
  return null;
}
function decFields(f) { const o = {}; for (const k of Object.keys(f || {})) o[k] = dec(f[k]); return o; }
const docOut = d => d && Object.assign(decFields(d.fields), { _id: d.name.split('/').pop() });
async function fs(path, opt = {}) {
  const r = await gfetch(API + path, opt);
  const t = await r.text(); let j = {}; try { j = t ? JSON.parse(t) : {}; } catch (e) { j = { raw: t }; }
  if (!r.ok) { const e = new Error('Firestore ' + r.status + ' ' + String(j.error && j.error.message || t).slice(0, 300)); e.fsStatus = r.status; throw e; }
  return j;
}
const J = b => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
export async function get(c, id) {
  try { return docOut(await fs(await ROOT() + '/' + col(c) + '/' + encodeURIComponent(id))); }
  catch (e) { if (e.fsStatus === 404) return null; throw e; }
}
export async function list(c) {
  const root = await ROOT(), out = []; let pt = '';
  do {
    const q = new URLSearchParams({ pageSize: '1000' }); if (pt) q.set('pageToken', pt);
    const j = await fs(root + '/' + col(c) + '?' + q);
    for (const d of j.documents || []) out.push(docOut(d));
    pt = j.nextPageToken || '';
  } while (pt);
  return out;
}
export async function commit(writes) {
  const root = await ROOT();
  const w = writes.map(x => {
    if (x.del) return { delete: root + '/' + col(x.del[0]) + '/' + x.del[1] };
    const [c, id, obj] = x.set;
    const o = { update: { name: root + '/' + col(c) + '/' + id, fields: encFields(obj) } };
    if (x.ifMissing) o.currentDocument = { exists: false };
    return o;
  });
  return (await fs(root.replace(/\/documents$/, '/documents:commit'), J({ writes: w }))).writeResults || [];
}
export const set = (c, id, obj) => commit([{ set: [c, id, obj] }]);
export const del = (c, id) => commit([{ del: [c, id] }]);
