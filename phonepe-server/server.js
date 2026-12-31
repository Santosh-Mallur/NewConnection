/*
  PhonePe Payment Gateway (Standard Checkout v2) - test server for the New Connection form.

  Runs on this computer. It keeps the PhonePe client secret off the web page, and:
    - serves the form pages (v2-phonepe/ is the one with PhonePe)
    - POST /api/phonepe/pay          create a PhonePe payment, returns the PayPage URL
    - GET  /api/phonepe/status/:id   ask PhonePe whether the order was paid
    - POST /api/phonepe/refund       refund a paid order (for example, CPC rejected it)
    - GET  /api/phonepe/payments     the payments this server has recorded

  Settings come from phonepe-server/.env (copy .env.example). Defaults to PhonePe's UAT (sandbox).
  No packages to install: needs Node.js 18 or newer.

  Start:  node phonepe-server/server.js      then open http://localhost:8787/v2-phonepe/
*/
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DATA_FILE = path.join(__dirname, 'payments.json');

// ---------- settings ----------
function loadEnv() {
  const f = path.join(__dirname, '.env');
  if (!fs.existsSync(f)) return;
  for (const line of fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/);
    if (m && !line.trim().startsWith('#') && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
loadEnv();
const CFG = {
  port: Number(process.env.PORT || 8787),
  clientId: process.env.PHONEPE_CLIENT_ID || '',
  clientSecret: process.env.PHONEPE_CLIENT_SECRET || '',
  clientVersion: process.env.PHONEPE_CLIENT_VERSION || '1',
  env: (process.env.PHONEPE_ENV || 'UAT').toUpperCase()
};
const HOSTS = CFG.env === 'PROD'
  ? {auth: 'https://api.phonepe.com/apis/identity-manager/v1/oauth/token', pg: 'https://api.phonepe.com/apis/pg'}
  : {auth: 'https://api-preprod.phonepe.com/apis/pg-sandbox/v1/oauth/token', pg: 'https://api-preprod.phonepe.com/apis/pg-sandbox'};
const configured = () => Boolean(CFG.clientId && CFG.clientSecret);

// ---------- payment records (a JSON file stands in for the department's database) ----------
function readData() { try { return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); } catch { return {}; } }
function saveRecord(id, patch) { const d = readData(); d[id] = {...(d[id] || {}), ...patch, updatedAt: new Date().toISOString()}; fs.writeFileSync(DATA_FILE, JSON.stringify(d, null, 2)); return d[id]; }

// ---------- PhonePe API ----------
let token = null; // {value, expiresAt (epoch seconds)}
async function getToken() {
  const now = Math.floor(Date.now() / 1000);
  if (token && token.expiresAt - 60 > now) return token.value;
  const body = new URLSearchParams({client_id: CFG.clientId, client_version: CFG.clientVersion, client_secret: CFG.clientSecret, grant_type: 'client_credentials'});
  const r = await fetch(HOSTS.auth, {method: 'POST', headers: {'Content-Type': 'application/x-www-form-urlencoded'}, body});
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error('PhonePe login failed (' + r.status + '): ' + (r.status === 401 ? 'wrong PHONEPE_CLIENT_ID, PHONEPE_CLIENT_SECRET or PHONEPE_CLIENT_VERSION in phonepe-server/.env' : (j.message || j.code || 'unknown error')));
  let exp = Number(j.expires_at) || now + 600;
  if (exp > 1e12) exp = Math.floor(exp / 1000); // in case it is given in milliseconds
  token = {value: j.access_token, expiresAt: exp};
  return token.value;
}
async function pp(method, p, body) {
  const r = await fetch(HOSTS.pg + p, {method, headers: {'Content-Type': 'application/json', Authorization: 'O-Bearer ' + await getToken()}, body: body ? JSON.stringify(body) : undefined});
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(j.message || j.code || ('PhonePe error ' + r.status)); e.status = r.status; e.body = j; throw e; }
  return j;
}

// ---------- helpers ----------
const safeId = s => String(s || '').replace(/[^A-Za-z0-9_-]/g, '-').slice(0, 40);
function send(res, code, obj) { res.writeHead(code, {'Content-Type': 'application/json'}); res.end(JSON.stringify(obj)); }
function readBody(req) { return new Promise((ok, bad) => { let b = ''; req.on('data', c => { b += c; if (b.length > 1e5) req.destroy(); }); req.on('end', () => { try { ok(b ? JSON.parse(b) : {}); } catch (e) { bad(e); } }); }); }
const TYPES = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.pdf': 'application/pdf'};

// ---------- routes ----------
async function api(req, res, url) {
  if (!configured()) return send(res, 503, {error: 'PhonePe is not set up on the server yet. Put your test Client ID and Client Secret in phonepe-server/.env and restart the server.'});

  if (req.method === 'POST' && url.pathname === '/api/phonepe/pay') {
    const b = await readBody(req);
    const rupees = Number(b.amount);
    if (!(rupees >= 1 && rupees <= 1000000)) return send(res, 400, {error: 'Amount must be between Rs 1 and Rs 10,00,000.'});
    // NOTE: for real use the server must work out the amount itself from the saved application, not trust the page.
    const merchantOrderId = 'NC-' + safeId(b.requestId) + '-' + Date.now().toString(36);
    const origin = 'http://localhost:' + CFG.port;
    const body = {
      merchantOrderId,
      amount: Math.round(rupees * 100), // paise
      expireAfter: 1200,
      metaInfo: {udf1: String(b.requestId || '').slice(0, 256), udf2: String(b.purpose || 'New Connection fee').slice(0, 256)},
      paymentFlow: {type: 'PG_CHECKOUT', message: 'New Connection fee ' + (b.requestId || ''), merchantUrls: {redirectUrl: origin + '/v2-phonepe/?ppOrder=' + merchantOrderId}}
    };
    if (/^\d{10}$/.test(String(b.phone || ''))) body.prefillUserLoginDetails = {phoneNumber: String(b.phone)};
    const j = await pp('POST', '/checkout/v2/pay', body);
    saveRecord(merchantOrderId, {requestId: b.requestId, amount: rupees, phonepeOrderId: j.orderId, state: j.state || 'PENDING', createdAt: new Date().toISOString()});
    return send(res, 200, {merchantOrderId, redirectUrl: j.redirectUrl, state: j.state});
  }

  let m;
  if (req.method === 'GET' && (m = url.pathname.match(/^\/api\/phonepe\/status\/([A-Za-z0-9_-]+)$/))) {
    const j = await pp('GET', '/checkout/v2/order/' + m[1] + '/status?details=false');
    const last = (j.paymentDetails || [])[0] || {};
    const rec = saveRecord(m[1], {state: j.state, paymentMode: last.paymentMode, transactionId: last.transactionId, errorCode: j.errorCode});
    return send(res, 200, {merchantOrderId: m[1], state: j.state, paymentMode: last.paymentMode || null, transactionId: last.transactionId || null, amount: rec.amount, errorCode: j.errorCode || null});
  }

  if (req.method === 'POST' && url.pathname === '/api/phonepe/refund') {
    const b = await readBody(req);
    const rec = readData()[b.merchantOrderId];
    if (!rec) return send(res, 404, {error: 'No payment found for that order on this server.'});
    if (rec.state !== 'COMPLETED') return send(res, 409, {error: 'Only a completed payment can be refunded. Current state: ' + rec.state});
    const merchantRefundId = 'RF-' + safeId(b.merchantOrderId).slice(0, 50) + '-' + Date.now().toString(36);
    const j = await pp('POST', '/payments/v2/refund', {merchantRefundId, originalMerchantOrderId: b.merchantOrderId, amount: Math.round(rec.amount * 100)});
    saveRecord(b.merchantOrderId, {refundId: merchantRefundId, refundState: j.state || 'PENDING', refundReason: String(b.reason || '').slice(0, 200)});
    return send(res, 200, {merchantRefundId, state: j.state, refundId: j.refundId});
  }

  if (req.method === 'GET' && (m = url.pathname.match(/^\/api\/phonepe\/refund-status\/([A-Za-z0-9_-]+)$/))) {
    const j = await pp('GET', '/payments/v2/refund/' + m[1] + '/status');
    return send(res, 200, {merchantRefundId: m[1], state: j.state, amount: j.amount});
  }

  if (req.method === 'GET' && url.pathname === '/api/phonepe/payments') return send(res, 200, readData());
  return send(res, 404, {error: 'Not found'});
}

function serveFile(req, res, url) {
  let p = decodeURIComponent(url.pathname);
  if (p === '/') { res.writeHead(302, {Location: '/v2-phonepe/'}); return res.end(); }
  let f = path.normalize(path.join(ROOT, p));
  if (!f.startsWith(ROOT) || f.startsWith(__dirname)) { res.writeHead(403); return res.end(); } // never serve the server folder (.env)
  if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  fs.readFile(f, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, {'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream'});
    res.end(data);
  });
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    serveFile(req, res, url);
  } catch (e) {
    console.error(e.message, e.body || '');
    send(res, e.status && e.status < 500 ? 400 : 502, {error: e.message, details: e.body || null});
  }
}).listen(CFG.port, '127.0.0.1', () => {
  console.log('PhonePe test server (' + CFG.env + ') on http://localhost:' + CFG.port + '/v2-phonepe/');
  if (!configured()) console.log('PhonePe is NOT set up yet: copy phonepe-server/.env.example to phonepe-server/.env and fill in your test Client ID and Secret.');
});
