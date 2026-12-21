// roadkingtrucktrailer.ca —— Road King Truck & Trailer 维修记录网站（独立的 Google Cloud 项目）
import crypto from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as S from './store.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
const str = (v, max = 500) => String(v == null ? '' : v).trim().slice(0, max);
const newId = () => Date.now().toString(36) + crypto.randomBytes(4).toString('hex');
const isDate = s => /^\d{4}-\d{2}-\d{2}$/.test(s);

// ---------- 登录 ----------
let SECRET = process.env.RK_SECRET || '';
async function secret() {
  if (SECRET) return SECRET;
  let c = await S.get('config', 'secret');
  if (!c) { try { await S.create('config', 'secret', { v: crypto.randomBytes(32).toString('hex') }); } catch (e) {} c = await S.get('config', 'secret'); }
  return (SECRET = c.v);
}
const hashPw = (p, salt = crypto.randomBytes(16).toString('hex')) => salt + ':' + crypto.scryptSync(String(p), salt, 32).toString('hex');
function checkPw(p, h) {
  const [salt, x] = String(h || '').split(':');
  if (!salt || !x) return false;
  const y = crypto.scryptSync(String(p), salt, 32).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(x), Buffer.from(y));
}
const b64 = s => Buffer.from(s).toString('base64url');
async function makeToken(u, ver) {
  const body = b64(JSON.stringify({ u, v: ver || 0, t: Date.now() }));
  return body + '.' + crypto.createHmac('sha256', await secret()).update(body).digest('base64url');
}
async function userOf(req) {
  const t = String(req.headers['authorization'] || '').replace(/^Bearer\s+/i, '');
  const [body, sig] = t.split('.');
  if (!body || !sig) return null;
  const good = crypto.createHmac('sha256', await secret()).update(body).digest('base64url');
  if (sig.length !== good.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(good))) return null;
  let p; try { p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')); } catch (e) { return null; }
  const u = await S.get('users', p.u);
  if (!u || (u.ver || 0) !== (p.v || 0)) return null;   // 改密码后旧登录失效
  return { u: p.u, name: u.name || p.u, role: u.role || 'staff' };
}
const uid = u => str(u, 80).toLowerCase();
const validUser = u => /^[a-z0-9._@-]{3,80}$/.test(u);

// ---------- 数据整理 ----------
function cleanCustomer(b) {
  const c = { businessName: str(b.businessName, 80), name: str(b.name, 200), address: str(b.address, 500), gst: str(b.gst, 60), contact: str(b.contact, 120), phone: str(b.phone, 60), email: str(b.email, 200) };
  if (!c.businessName) throw bad('Business name is required');
  if (!c.name) throw bad('Company name is required');
  return c;
}
function cleanRecord(b, settings) {
  const date = str(b.date, 10);
  if (!isDate(date)) throw bad('Date is required');
  // 车头 / 车厢：可以都选；选了的必须填号码
  const truck = !!b.truck, trailer = !!b.trailer;
  const truckNo = truck ? str(b.truckNo, 60) : '', trailerNo = trailer ? str(b.trailerNo, 60) : '';
  if (!truck && !trailer) throw bad('Tick Truck or Trailer');
  if (truck && !truckNo) throw bad('Enter the Truck #');
  if (trailer && !trailerNo) throw bad('Enter the Trailer #');
  const lines = (Array.isArray(b.lines) ? b.lines : []).map(l => {
    const labour = l.kind === 'labour';
    const activity = labour ? (str(l.activity, 300) || settings.labourName || 'Labour') : str(l.activity, 300);
    const qty = r2(l.qty), rate = r2(l.rate);
    return { date: isDate(str(l.date, 10)) ? str(l.date, 10) : date, kind: labour ? 'labour' : 'item', activity, qty, rate, amount: r2(qty * rate) };
  }).filter(l => l.activity || l.qty || l.rate);
  if (!lines.length) throw bad('Add at least one line');
  for (const l of lines) if (!l.activity) throw bad('Every line needs an Activity');
  return { date, truck, truckNo, trailer, trailerNo, notes: str(b.notes, 1000), lines, total: r2(lines.reduce((s, l) => s + l.amount, 0)) };
}
const bad = m => Object.assign(new Error(m), { status: 400 });
// Labour 默认工时单价固定 $100/小时（Settings 里已不再提供修改）
const DEF_SETTINGS = { labourName: 'Labour', labourRate: 100 };
async function settings() { return Object.assign({}, DEF_SETTINGS); }

// ---------- 接口 ----------
const api = {
  async 'GET state'(req, me) {
    const users = await S.all('users');
    return { setup: users.length === 0, user: me, settings: me ? await settings() : undefined };
  },
  async 'POST setup'(req, me, b) {   // 第一次打开：建第一个管理员账号（只在一个账号都没有时可用）
    if ((await S.all('users')).length) throw bad('Already set up');
    const u = uid(b.u);
    if (!validUser(u)) throw bad('Username: 3+ letters, numbers or . _ @ -');
    if (String(b.p || '').length < 8) throw bad('Password: at least 8 characters');
    await S.create('users', u, { name: str(b.name, 80) || u, role: 'admin', pw: hashPw(b.p), ver: 0, created: new Date().toISOString() });
    return { token: await makeToken(u, 0) };
  },
  async 'POST login'(req, me, b) {
    const u = uid(b.u), x = validUser(u) && await S.get('users', u);
    if (!x || !checkPw(b.p, x.pw)) { await new Promise(s => setTimeout(s, 600)); throw Object.assign(new Error('Wrong username or password'), { status: 401 }); }
    return { token: await makeToken(u, x.ver || 0) };
  },
  async 'POST password'(req, me, b) {
    const x = await S.get('users', me.u);
    if (!checkPw(b.old, x.pw)) throw bad('Current password is wrong');
    if (String(b.p || '').length < 8) throw bad('New password: at least 8 characters');
    const ver = (x.ver || 0) + 1;
    await S.put('users', me.u, Object.assign(x, { pw: hashPw(b.p), ver }));
    return { token: await makeToken(me.u, ver) };
  },
  async 'GET users'(req, me) {
    admin(me);
    return (await S.all('users')).map(x => ({ u: x._id, name: x.name, role: x.role })).sort((a, b) => a.u.localeCompare(b.u));
  },
  async 'POST users'(req, me, b) {   // 管理员加员工账号 / 重设密码
    admin(me);
    const u = uid(b.u);
    if (!validUser(u)) throw bad('Username: 3+ letters, numbers or . _ @ -');
    if (String(b.p || '').length < 8) throw bad('Password: at least 8 characters');
    const old = await S.get('users', u);
    if (old && old.role === 'admin' && u !== me.u) throw bad('Cannot change another admin');
    await S.put('users', u, { name: str(b.name, 80) || (old && old.name) || u, role: old ? old.role : (b.role === 'admin' ? 'admin' : 'staff'), pw: hashPw(b.p), ver: ((old && old.ver) || 0) + 1, created: (old && old.created) || new Date().toISOString() });
    return { ok: true };
  },
  async 'DELETE users'(req, me, b, q) {
    admin(me);
    const u = uid(q.get('u'));
    if (u === me.u) throw bad('Cannot delete yourself');
    const x = await S.get('users', u);
    if (x && x.role === 'admin') throw bad('Cannot delete an admin');
    await S.remove('users', u);
    return { ok: true };
  },
  async 'GET settings'() { return settings(); },
  async 'POST settings'(req, me, b) {
    admin(me);
    const s = { labourName: str(b.labourName, 60) || 'Labour', labourRate: r2(b.labourRate) };
    await S.put('config', 'settings', s);
    return s;
  },
  async 'GET customers'() {
    const [cs, rs] = await Promise.all([S.all('customers'), S.all('records')]);
    const agg = {};
    for (const r of rs) {
      const a = agg[r.customerId] = agg[r.customerId] || { records: 0, open: 0, openTotal: 0, last: '' };
      a.records++;
      if (!r.invoiced) { a.open++; a.openTotal = r2(a.openTotal + (r.total || 0)); }
      if (r.date > a.last) a.last = r.date;
    }
    return cs.map(c => Object.assign(c, { id: c._id, _id: undefined, _ut: undefined }, agg[c._id] || { records: 0, open: 0, openTotal: 0, last: '' }))
      .sort((a, b) => (a.businessName || a.name).localeCompare(b.businessName || b.name, 'en', { sensitivity: 'base' }));
  },
  async 'POST customers'(req, me, b) {
    const c = cleanCustomer(b);
    const id = b.id ? str(b.id, 40) : newId();
    const old = b.id ? await S.get('customers', id) : null;
    if (b.id && !old) throw bad('Customer not found');
    const all = await S.all('customers');
    if (all.some(x => x._id !== id && (x.businessName || '').toLowerCase() === c.businessName.toLowerCase())) throw bad('A customer with this business name already exists');
    if (all.some(x => x._id !== id && x.name.toLowerCase() === c.name.toLowerCase())) throw bad('A customer with this company name already exists');
    Object.assign(c, { created: (old && old.created) || new Date().toISOString(), createdBy: (old && old.createdBy) || me.u, updated: new Date().toISOString() });
    await S.put('customers', id, c);
    return Object.assign(c, { id });
  },
  async 'DELETE customers'(req, me, b, q) {
    admin(me);
    const id = str(q.get('id'), 40);
    if ((await S.all('records')).some(r => r.customerId === id)) throw bad('This customer has repair records — delete those first');
    await S.remove('customers', id);
    return { ok: true };
  },
  async 'GET records'(req, me, b, q) {
    const cid = str(q.get('customer'), 40);
    const rs = (await S.all('records')).filter(r => !cid || r.customerId === cid).map(r => Object.assign(r, { id: r._id, _id: undefined, _ut: undefined }));
    return rs.sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.created || '').localeCompare(a.created || ''));
  },
  async 'POST records'(req, me, b) {
    const cust = await S.get('customers', str(b.customerId, 40));
    if (!cust) throw bad('Customer not found');
    const r = cleanRecord(b, await settings());
    const id = b.id ? str(b.id, 40) : newId();
    const old = b.id ? await S.get('records', id) : null;
    if (b.id && !old) throw bad('Record not found');
    if (old && old.invoiced) throw bad('This record is already invoiced');
    Object.assign(r, { customerId: cust._id, invoiced: false, created: (old && old.created) || new Date().toISOString(), createdBy: (old && old.createdBy) || me.u, updated: new Date().toISOString(), updatedBy: me.u });
    await S.put('records', id, r);
    return Object.assign(r, { id });
  },
  async 'DELETE records'(req, me, b, q) {
    const id = str(q.get('id'), 40), old = await S.get('records', id);
    if (old && old.invoiced) throw bad('This record is already invoiced');
    await S.remove('records', id);
    return { ok: true };
  },
};
function admin(me) { if (!me || me.role !== 'admin') throw Object.assign(new Error('Admin only'), { status: 403 }); }
const OPEN = new Set(['GET state', 'POST setup', 'POST login']);

// ---------- 入口 ----------
const send = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)); };
export async function handle(req, res, url, base) {
  let p = url.pathname;
  if (base) {
    if (p === base) { res.writeHead(301, { location: base + '/' + url.search }); return res.end(); }
    p = p.slice(base.length) || '/';
  }
  try {
    // 首页 = 公开的公司介绍（不用登录）；/admin = 员工登录后的维修记录系统
    if (p === '/admin/') { res.writeHead(301, { location: '/admin' + url.search }); return res.end(); }
    const page = (p === '/' || p === '/index.html') ? 'home.html' : p === '/admin' ? 'admin.html' : '';
    if (page) {
      const t = await readFile(path.join(HERE, 'web', page));
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' });
      return res.end(req.method === 'HEAD' ? undefined : t);
    }
    if (p === '/logo.svg') {
      const t = await readFile(path.join(HERE, 'web', 'logo.svg'));
      res.writeHead(200, { 'content-type': 'image/svg+xml', 'cache-control': 'public, max-age=3600' });
      return res.end(t);
    }
    if (p === '/logo.png' || p === '/favicon.png') {
      const t = await readFile(path.join(HERE, 'web', p.slice(1)));
      res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'public, max-age=3600' });
      return res.end(t);
    }
    if (p === '/healthz') { res.writeHead(200, { 'content-type': 'text/plain' }); return res.end('ok'); }
    const m = p.match(/^\/api\/([a-z]+)$/);
    const h = m && api[req.method + ' ' + m[1]];
    if (!h) return send(res, 404, { ok: false, error: 'Not found' });
    const me = await userOf(req);
    if (!me && !OPEN.has(req.method + ' ' + m[1])) return send(res, 401, { ok: false, error: 'Please sign in' });
    let b = {};
    if (!/^(GET|HEAD|DELETE)$/.test(req.method)) {
      const chunks = []; let n = 0;
      for await (const c of req) { n += c.length; if (n > 1e6) return send(res, 413, { ok: false, error: 'Too large' }); chunks.push(c); }
      try { b = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch (e) { return send(res, 400, { ok: false, error: 'Bad request' }); }
    }
    const out = await h(req, me, b, url.searchParams);
    return send(res, 200, { ok: true, data: out });
  } catch (e) {
    if (!e.status) console.error('[roadking]', e);
    return send(res, e.status || 500, { ok: false, error: e.status ? e.message : 'Server error' });
  }
}
