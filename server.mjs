// Road King 网站入口（Cloud Run）
import http from 'node:http';
import { handle } from './app.mjs';
http.createServer((req, res) => {
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost');
  if (/^www\./i.test(host)) { res.writeHead(301, { location: 'https://' + host.replace(/^www\./i, '') + req.url }); return res.end(); }
  handle(req, res, new URL(req.url, 'https://' + host), '');
}).listen(process.env.PORT || 8080, () => console.log('roadking listening on', process.env.PORT || 8080));
