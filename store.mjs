// Road King 的数据：Cloud Run 上存本项目自己的 Firestore（集合名 rk_ 开头）；
// 本机测试（RK_LOCAL=1）存到一个 JSON 文件
import { readFile, writeFile } from 'node:fs/promises';

const LOCAL = !!process.env.RK_LOCAL;
const FILE = process.env.RK_LOCAL_FILE || '/tmp/roadking-data.json';
let mem = null;
async function loadLocal() {
  if (!mem) { try { mem = JSON.parse(await readFile(FILE, 'utf8')); } catch (e) { mem = {}; } }
  return mem;
}
async function saveLocal() { await writeFile(FILE, JSON.stringify(mem, null, 1)); }

let fsdb = null;
const db = async () => fsdb || (fsdb = await import('./lib/firestore.mjs'));
const C = name => 'rk_' + name;

// 读整个集合（数据量小，直接全读）
export async function all(name) {
  if (LOCAL) { const m = await loadLocal(); return Object.entries(m[name] || {}).map(([id, v]) => Object.assign({}, v, { _id: id })); }
  return (await db()).list(C(name));
}
export async function get(name, id) {
  if (LOCAL) { const m = await loadLocal(); const v = (m[name] || {})[id]; return v ? Object.assign({}, v, { _id: id }) : null; }
  return (await db()).get(C(name), id);
}
export async function put(name, id, obj) {
  const o = Object.assign({}, obj); delete o._id; delete o._ut;
  if (LOCAL) { const m = await loadLocal(); (m[name] = m[name] || {})[id] = o; await saveLocal(); return; }
  await (await db()).set(C(name), id, o);
}
export async function remove(name, id) {
  if (LOCAL) { const m = await loadLocal(); if (m[name]) delete m[name][id]; await saveLocal(); return; }
  await (await db()).del(C(name), id);
}
// 只在不存在时创建（用于第一个管理员账号，防止重复创建）
export async function create(name, id, obj) {
  if (LOCAL) { const m = await loadLocal(); if ((m[name] || {})[id]) throw Object.assign(new Error('exists'), { status: 409 }); return put(name, id, obj); }
  const d = await db();
  await d.commit([{ set: [C(name), id, obj], ifMissing: true }]);
}
