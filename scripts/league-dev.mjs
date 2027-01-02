// Local league server. Memory store, no Netlify.
//   node scripts/league-dev.mjs

import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'local-dev-secret';
process.env.ADMIN_EMAILS = process.env.ADMIN_EMAILS || 'bonham.jd@gmail.com';
process.env.MEMBER_ALLOWLIST = process.env.MEMBER_ALLOWLIST || 'bonham.jd@gmail.com';
process.env.AL308_MEMORY_STORE = '1';
process.env.CONTEXT = 'dev';
process.env.BRANCH = 'local';
process.env.LEAGUE_PIN = process.env.LEAGUE_PIN || '2468';
process.env.STRIPE_RESTRICTED_KEY = process.env.STRIPE_RESTRICTED_KEY || 'rk_test_local';

const leagueFn = (await import('../netlify/functions/league.mjs')).default;
const adminFn = (await import('../netlify/functions/league-admin.mjs')).default;
const login = require('../netlify/functions/login.js');
const store = require('../netlify/functions/_store.js');
const shared = require('../netlify/functions/_shared.js');

await store.putAuth(null, 'bonham.jd@gmail.com', { hash: shared.hashPassword('local-admin-pass') });

const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.webp': 'image/webp',
};

function send(res, status, body, headers) {
  res.writeHead(status, headers || { 'Content-Type': 'text/plain' });
  res.end(body);
}

const port = Number(process.env.PORT || 4173);

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  try {
    if (url.pathname === '/api/league' || url.pathname.startsWith('/api/league/')) {
      const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : await read(req);
      const request = new Request('http://127.0.0.1:' + port + req.url, { method: req.method, headers: req.headers, body });
      const out = await leagueFn(request);
      return writeFetch(res, out);
    }
    if (url.pathname === '/api/league-admin' || url.pathname.startsWith('/api/league-admin/')) {
      const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : await read(req);
      const request = new Request('http://127.0.0.1:' + port + req.url, { method: req.method, headers: req.headers, body });
      const out = await adminFn(request);
      return writeFetch(res, out);
    }
    if (url.pathname === '/.netlify/functions/login' && req.method === 'POST') {
      const body = await read(req);
      const result = await login.handler({ httpMethod: 'POST', headers: req.headers, body: body });
      res.writeHead(result.statusCode, result.headers || {});
      res.end(result.body);
      return;
    }

    let file = url.pathname;
    if (file === '/') file = '/index.html';
    if (file === '/league') file = '/league.html';
    if (file === '/league/admin') file = '/league-admin.html';
    if (file === '/members') file = '/members.html';
    if (file === '/admin') file = '/admin.html';
    const full = path.join(root, 'public', file);
    if (!full.startsWith(path.join(root, 'public'))) return send(res, 403, 'No');
    fs.readFile(full, (err, data) => {
      if (err) return send(res, 404, 'Not found');
      send(res, 200, data, { 'Content-Type': types[path.extname(full)] || 'application/octet-stream' });
    });
  } catch (e) {
    console.error(e);
    send(res, 500, 'Error');
  }
});

function read(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function writeFetch(res, out) {
  const headers = {};
  out.headers.forEach((v, k) => { headers[k] = v; });
  res.writeHead(out.status, headers);
  res.end(Buffer.from(await out.arrayBuffer()));
}

server.listen(port, '127.0.0.1', () => {
  console.log('League dev on http://127.0.0.1:' + port + '/league');
});
