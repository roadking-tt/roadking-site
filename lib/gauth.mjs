// Google 访问令牌：Cloud Run 上用服务账号（metadata server）
const MD = 'http://metadata.google.internal/computeMetadata/v1/';
let tok = null, exp = 0, pid = process.env.GCP_PROJECT || '';
export async function token() {
  if (process.env.GOOGLE_TOKEN) return process.env.GOOGLE_TOKEN;
  if (tok && Date.now() < exp - 60000) return tok;
  const r = await fetch(MD + 'instance/service-accounts/default/token', { headers: { 'Metadata-Flavor': 'Google' } });
  if (!r.ok) throw new Error('metadata token ' + r.status);
  const j = await r.json(); tok = j.access_token; exp = Date.now() + j.expires_in * 1000; return tok;
}
export async function projectId() {
  if (pid) return pid;
  const r = await fetch(MD + 'project/project-id', { headers: { 'Metadata-Flavor': 'Google' } });
  if (!r.ok) throw new Error('metadata project ' + r.status);
  return (pid = (await r.text()).trim());
}
export async function gfetch(url, opt = {}, tries = 4) {
  for (let i = 0; ; i++) {
    const r = await fetch(url, Object.assign({}, opt, { headers: Object.assign({ authorization: 'Bearer ' + await token() }, opt.headers || {}) }));
    if ((r.status === 429 || r.status >= 500) && i < tries) { await new Promise(s => setTimeout(s, 300 * (i + 1) * (i + 1))); continue; }
    return r;
  }
}
// 测试服务（K_SERVICE 以 -staging 结尾）用 stg_ 开头的集合，不碰正式数据
export const PREFIX = /-staging$/.test(process.env.K_SERVICE || '') || process.env.RK_ENV === 'staging' ? 'stg_' : '';
