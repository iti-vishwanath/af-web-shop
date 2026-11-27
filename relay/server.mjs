#!/usr/bin/env node
// Local relay for development: node relay/server.mjs
//   AF_S2S_TOKEN=... APP_ID=website-yourname.github.io node relay/server.mjs
// Optional: PORT (8787), ALLOWED_ORIGINS (default http://localhost:8080,http://127.0.0.1:8080), TRUST_PROXY=1 to use X-Forwarded-For.
import http from 'node:http';
import { handleRelay, MAX_BODY } from './core.mjs';

const env = {
  AF_S2S_TOKEN: process.env.AF_S2S_TOKEN,
  APP_ID: process.env.APP_ID,
  ALLOWED_ORIGINS: process.env.ALLOWED_ORIGINS || 'http://localhost:8080,http://127.0.0.1:8080',
  AF_BASE_URL: process.env.AF_BASE_URL,
};
const port = Number(process.env.PORT || 8787);

if (!env.AF_S2S_TOKEN || !env.APP_ID) {
  console.error('Set AF_S2S_TOKEN and APP_ID (e.g. APP_ID=website-yourname.github.io).');
  process.exit(1);
}

const server = http.createServer((req, res) => {
  const chunks = []; let size = 0; let aborted = false;
  req.on('data', (c) => { size += c.length; if (size > MAX_BODY * 2) { aborted = true; res.writeHead(413).end(); req.destroy(); } else chunks.push(c); });
  req.on('end', async () => {
    if (aborted) return;
    const fwd = process.env.TRUST_PROXY === '1' ? String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() : '';
    const out = await handleRelay({
      method: req.method, path: new URL(req.url, 'http://x').pathname,
      headers: { origin: req.headers.origin || '' }, bodyText: Buffer.concat(chunks).toString('utf8'),
      clientIp: fwd || req.socket.remoteAddress?.replace(/^::ffff:/, ''),
    }, env);
    res.writeHead(out.status, out.headers).end(out.body);
    console.log(`${new Date().toISOString()} ${req.method} ${req.url} -> ${out.status}`);
  });
});
server.listen(port, '127.0.0.1', () => console.log(`AF relay on http://127.0.0.1:${port}  app=${env.APP_ID}  origins=${env.ALLOWED_ORIGINS}`));
