/**
 * Plaid Rust — Cloudflare Worker: вход через Steam (OpenID 2.0) и заказы
 * с ручным подтверждением оплаты администратором.
 *
 * Привязки и переменные (wrangler.toml или панель Cloudflare):
 *   ORDERS          — KV namespace (заказы и сессии)
 *   ADMIN_TOKEN     — секрет: токен для админ-панели /admin
 *   SITE_URL        — URL сайта, куда возвращаем игрока: https://plaidrust.ru/
 *   ALLOWED_ORIGINS — (необязательно) csv дополнительных origin сайта
 *
 * Маршруты:
 *   GET  /auth/steam                    — старт входа через Steam
 *   GET  /auth/steam/callback           — проверка ответа Steam, выдача токена
 *   GET  /api/me                        — профиль игрока по токену
 *   POST /api/orders                    — создать заказ (статус pending)
 *   GET  /api/orders                    — мои заказы
 *   GET  /api/admin/orders              — все заказы (X-Admin-Token)
 *   POST /api/admin/orders/<id>/confirm — подтвердить оплату (X-Admin-Token)
 *   GET  /admin                         — HTML-панель администратора
 */

const STEAM_OPENID = 'https://steamcommunity.com/openid/login';

const DEFAULT_ORIGINS = [
  'https://plaidrust.ru',
  'https://www.plaidrust.ru',
  'https://koyczzz-glitch.github.io'
];

function envOrigins(env) {
  const list = DEFAULT_ORIGINS.slice();
  if (env && env.ALLOWED_ORIGINS) {
    String(env.ALLOWED_ORIGINS).split(',').forEach((s) => {
      const v = s.trim();
      if (v) list.push(v);
    });
  }
  return list;
}

function isAllowedOrigin(origin, env) {
  if (!origin) return false;
  if (envOrigins(env).includes(origin)) return true;
  try {
    const u = new URL(origin);
    return u.hostname === 'localhost' || u.hostname === '127.0.0.1';
  } catch (e) {
    return false;
  }
}

function isAllowedReturn(ret, env) {
  try {
    const u = new URL(ret);
    return isAllowedOrigin(u.origin, env);
  } catch (e) {
    return false;
  }
}

function corsHeaders(request, env) {
  const origin = request.headers.get('Origin') || '';
  const h = {
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Admin-Token',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin'
  };
  if (origin && isAllowedOrigin(origin, env)) h['Access-Control-Allow-Origin'] = origin;
  return h;
}

function json(data, status, cors) {
  return new Response(JSON.stringify(data), {
    status: status || 200,
    headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, cors || {})
  });
}

function redirect(location) {
  return new Response(null, { status: 302, headers: { Location: location } });
}

function randomHex(bytes) {
  const b = new Uint8Array(bytes);
  crypto.getRandomValues(b);
  let out = '';
  for (let i = 0; i < b.length; i++) out += b[i].toString(16).padStart(2, '0');
  return out;
}

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/* ---------------- Сессии ---------------- */

async function createSession(env, session) {
  const token = randomHex(32);
  await env.ORDERS.put('session:' + token, JSON.stringify(session), { expirationTtl: 60 * 60 * 24 * 30 });
  return token;
}

async function getSession(request, env) {
  const auth = request.headers.get('Authorization') || '';
  const m = auth.match(/^Bearer\s+([a-f0-9]{64})$/i);
  if (!m) return null;
  const raw = await env.ORDERS.get('session:' + m[1].toLowerCase());
  if (!raw) return null;
  try {
    const s = JSON.parse(raw);
    s.token = m[1].toLowerCase();
    return s;
  } catch (e) {
    return null;
  }
}

function isAdmin(request, env) {
  const given = request.headers.get('X-Admin-Token') || '';
  const need = env.ADMIN_TOKEN || '';
  if (!need) return false;
  return safeEqual(given, need);
}

/* ---------------- Steam OpenID 2.0 ---------------- */

function startSteam(request, env, url) {
  const siteUrl = (env.SITE_URL || 'https://plaidrust.ru/').trim();
  let ret = url.searchParams.get('return') || siteUrl;
  if (!isAllowedReturn(ret, env)) ret = siteUrl;

  const callback = url.origin + '/auth/steam/callback?return=' + encodeURIComponent(ret);
  const q = new URLSearchParams({
    'openid.ns': 'http://specs.openid.net/auth/2.0',
    'openid.mode': 'checkid_setup',
    'openid.return_to': callback,
    'openid.realm': url.origin + '/',
    'openid.identity': 'http://specs.openid.net/auth/2.0/identifier_select',
    'openid.claimed_id': 'http://specs.openid.net/auth/2.0/identifier_select'
  });
  return redirect(STEAM_OPENID + '?' + q.toString());
}

async function fetchSteamNick(steamId) {
  try {
    const r = await fetch('https://steamcommunity.com/profiles/' + steamId + '/?xml=1', {
      headers: { 'User-Agent': 'Mozilla/5.0 (Plaid Rust site)' }
    });
    if (r.ok) {
      const t = await r.text();
      const m = /<steamID><!\[CDATA\[([\s\S]*?)\]\]><\/steamID>/.exec(t);
      if (m && m[1].trim()) return m[1].trim().slice(0, 64);
    }
  } catch (e) { /* нет ника — используем SteamID */ }
  return '';
}

async function steamCallback(request, env, url) {
  const siteUrl = (env.SITE_URL || 'https://plaidrust.ru/').trim();
  let ret = url.searchParams.get('return') || siteUrl;
  if (!isAllowedReturn(ret, env)) ret = siteUrl;

  const fail = () => redirect(ret + '#steam_error=1');

  const mode = url.searchParams.get('openid.mode') || '';
  const claimed = url.searchParams.get('openid.claimed_id') || '';
  if (mode !== 'id_res') return fail();

  const idMatch = /^https?:\/\/steamcommunity\.com\/openid\/id\/(\d{17})$/.exec(claimed);
  if (!idMatch) return fail();

  /* Проверка подписи ответа у Steam (check_authentication) */
  const form = new URLSearchParams();
  for (const pair of url.searchParams) {
    if (pair[0].startsWith('openid.')) form.set(pair[0], pair[1]);
  }
  form.set('openid.mode', 'check_authentication');

  let valid = false;
  try {
    const resp = await fetch(STEAM_OPENID, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString()
    });
    const text = await resp.text();
    valid = /(^|\n)is_valid:true(\r?\n|$)/.test(text.trim() + '\n');
  } catch (e) {
    valid = false;
  }
  if (!valid) return fail();

  const steamId = idMatch[1];
  const nick = (await fetchSteamNick(steamId)) || steamId;
  const session = { steamId: steamId, nick: nick, loginAt: new Date().toISOString() };
  const token = await createSession(env, session);
  return redirect(ret + '#steam_token=' + token);
}

/* ---------------- Заказы ---------------- */

function orderId() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const b = new Uint8Array(6);
  crypto.getRandomValues(b);
  let s = '';
  for (let i = 0; i < b.length; i++) s += alphabet[b[i] % alphabet.length];
  return 'PL-' + s;
}

async function allOrders(env) {
  const out = [];
  let cursor;
  do {
    const res = await env.ORDERS.list({ prefix: 'order:', cursor: cursor });
    for (const k of res.keys) {
      const raw = await env.ORDERS.get(k.name);
      if (raw) {
        try { out.push(JSON.parse(raw)); } catch (e) { /* пропускаем битый заказ */ }
      }
    }
    cursor = res.list_complete ? null : res.cursor;
  } while (cursor);
  out.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  return out;
}

async function createOrder(request, env, cors) {
  const session = await getSession(request, env);
  if (!session) return json({ ok: false, error: 'unauthorized' }, 401, cors);

  let body;
  try { body = await request.json(); } catch (e) { return json({ ok: false, error: 'bad_json' }, 400, cors); }

  const items = [];
  const src = Array.isArray(body && body.items) ? body.items.slice(0, 50) : [];
  for (const it of src) {
    if (!it) continue;
    const name = String(it.name == null ? '' : it.name).slice(0, 200).trim();
    const qty = Math.max(1, Math.min(99, parseInt(it.qty, 10) || 1));
    const price = Math.max(0, Math.round(Number(it.price) || 0));
    if (!name) continue;
    items.push({ name: name, qty: qty, price: price });
  }
  if (!items.length) return json({ ok: false, error: 'empty_cart' }, 400, cors);

  const subtotal = Math.max(0, Math.round(Number(body.subtotal) || 0));
  const discount = Math.max(0, Math.min(subtotal, Math.round(Number(body.discount) || 0)));
  const total = subtotal - discount;

  let id = orderId();
  for (let i = 0; i < 5; i++) {
    const exists = await env.ORDERS.get('order:' + id);
    if (!exists) break;
    id = orderId();
  }

  const order = {
    id: id,
    steamId: session.steamId,
    nick: session.nick,
    items: items,
    subtotal: subtotal,
    discount: discount,
    total: total,
    promo: String((body && body.promo) || '').slice(0, 32),
    status: 'pending',
    createdAt: new Date().toISOString()
  };
  await env.ORDERS.put('order:' + id, JSON.stringify(order));
  return json({ ok: true, order: order }, 200, cors);
}

async function myOrders(request, env, cors) {
  const session = await getSession(request, env);
  if (!session) return json({ ok: false, error: 'unauthorized' }, 401, cors);
  const all = await allOrders(env);
  return json({ ok: true, orders: all.filter((o) => o.steamId === session.steamId) }, 200, cors);
}

/* ---------------- Админ-панель ---------------- */

function adminPage() {
  const html = [
    '<!doctype html>',
    '<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">',
    '<title>Plaid Rust — заказы</title>',
    '<style>',
    '*{box-sizing:border-box}body{margin:0;background:#140b0b;color:#f4e9e7;font:15px/1.45 -apple-system,Segoe UI,Roboto,Arial,sans-serif}',
    'main{max-width:900px;margin:0 auto;padding:26px 16px 60px}',
    'h1{font-size:22px;margin:0 0 16px;color:#ff6b5e}',
    '.bar{display:flex;gap:10px;flex-wrap:wrap;margin-bottom:14px}',
    'input{flex:1 1 260px;min-width:200px;padding:10px 12px;border-radius:10px;border:1px solid #4a2a28;background:#1e1111;color:#fff;font-size:15px}',
    'button{padding:10px 16px;border-radius:10px;border:0;background:#e5322d;color:#fff;font-weight:700;font-size:14px;cursor:pointer}',
    'button.ghost{background:transparent;border:1px solid #5a3230;color:#f4e9e7}',
    'button:disabled{opacity:.5;cursor:default}',
    '#msg{min-height:20px;color:#ffb648;margin:0 0 10px}',
    '.card{background:#1c1010;border:1px solid #3a2220;border-radius:14px;padding:14px 16px;margin-bottom:12px}',
    '.row{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:center}',
    '.id{font-weight:800;font-size:16px}',
    '.muted{color:#b39a97;font-size:13px}',
    '.items{margin:10px 0 0;padding:0;list-style:none;font-size:14px}',
    '.items li{padding:2px 0}',
    '.total{font-weight:800;color:#fff;margin-top:8px}',
    '.st{padding:3px 10px;border-radius:999px;font-size:12px;font-weight:700;display:inline-block}',
    '.st.pending{background:#4a3300;color:#ffb648}.st.paid{background:#143a22;color:#43c97a}.st.cancelled{background:#3a1a1a;color:#ff8a80}',
    '.actions{margin-top:10px;display:flex;gap:8px}',
    '</style></head><body><main>',
    '<h1>Plaid Rust — заказы</h1>',
    '<div class="bar"><input id="tok" type="password" placeholder="Токен администратора" autocomplete="off"><button id="load">Показать заказы</button><button id="again" class="ghost">Обновить</button></div>',
    '<p id="msg"></p><div id="list"></div>',
    '</main>',
    '<script>',
    '(function () {',
    '  var tokEl = document.getElementById("tok");',
    '  var msg = document.getElementById("msg");',
    '  var list = document.getElementById("list");',
    '  var token = sessionStorage.getItem("plaid_admin_token") || "";',
    '  tokEl.value = token;',
    '  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"\']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", \'"\': "&quot;", "\'": "&#39;" }[c]; }); }',
    '  function fmtDate(s) { try { return new Date(s).toLocaleString("ru-RU"); } catch (e) { return s || ""; } }',
    '  function fmtPrice(n) { return Number(n || 0).toLocaleString("ru-RU") + " \\u20BD"; }',
    '  function api(path, opts) {',
    '    opts = opts || {};',
    '    opts.headers = Object.assign({ "X-Admin-Token": token }, opts.headers || {});',
    '    return fetch(path, opts).then(function (r) { return r.json().then(function (d) { if (!r.ok) { throw new Error((d && d.error) || ("HTTP " + r.status)); } return d; }); });',
    '  }',
    '  function statusLabel(s) { return s === "paid" ? "Оплачен" : (s === "cancelled" ? "Отменён" : "Ожидает оплаты"); }',
    '  function render(orders) {',
    '    if (!orders.length) { list.innerHTML = "<p class=\\"muted\\">Заказов нет.</p>"; return; }',
    '    list.innerHTML = orders.map(function (o) {',
    '      var items = (o.items || []).map(function (it) { return "<li>" + esc(it.qty) + " \\u00D7 " + esc(it.name) + " \\u2014 " + fmtPrice(it.price) + "</li>"; }).join("");',
    '      var act = o.status === "pending" ? "<div class=\\"actions\\"><button data-confirm=\\"" + esc(o.id) + "\\">Подтвердить оплату</button></div>" : "";',
    '      return "<div class=\\"card\\"><div class=\\"row\\"><div><div class=\\"id\\">" + esc(o.id) + " <span class=\\"st " + esc(o.status) + "\\">" + statusLabel(o.status) + "</span></div>" +',
    '        "<div class=\\"muted\\">" + fmtDate(o.createdAt) + " \\u00B7 " + esc(o.nick) + " \\u00B7 " + esc(o.steamId) + "</div></div>" +',
    '        "<div class=\\"total\\">" + fmtPrice(o.total) + "</div></div>" +',
    '        "<ul class=\\"items\\">" + items + "</ul>" + (o.discount ? "<div class=\\"muted\\">Скидка: \\u2212" + fmtPrice(o.discount) + "</div>" : "") + act + "</div>";',
    '    }).join("");',
    '  }',
    '  function load() {',
    '    token = tokEl.value.trim();',
    '    if (!token) { msg.textContent = "Введите токен администратора"; return; }',
    '    sessionStorage.setItem("plaid_admin_token", token);',
    '    msg.textContent = "Загружаю…";',
    '    api("/api/admin/orders").then(function (d) { msg.textContent = ""; render(d.orders || []); })',
    '      .catch(function (e) { msg.textContent = "Ошибка: " + e.message; });',
    '  }',
    '  list.addEventListener("click", function (e) {',
    '    var b = e.target.closest("[data-confirm]");',
    '    if (!b) return;',
    '    var id = b.getAttribute("data-confirm");',
    '    b.disabled = true;',
    '    api("/api/admin/orders/" + encodeURIComponent(id) + "/confirm", { method: "POST" })',
    '      .then(function () { load(); })',
    '      .catch(function (e) { b.disabled = false; msg.textContent = "Ошибка: " + e.message; });',
    '  });',
    '  document.getElementById("load").addEventListener("click", load);',
    '  document.getElementById("again").addEventListener("click", load);',
    '  if (token) load();',
    '})();',
    '</script></body></html>'
  ].join('\n');
  return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
}

/* ---------------- fetch ---------------- */

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const cors = corsHeaders(request, env);

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

    try {
      const path = url.pathname.replace(/\/+$/, '') || '/';

      if (path === '/' && request.method === 'GET') {
        return json({ ok: true, service: 'plaid-rust-auth' }, 200, cors);
      }

      if (path === '/auth/steam' && request.method === 'GET') return startSteam(request, env, url);
      if (path === '/auth/steam/callback' && request.method === 'GET') return await steamCallback(request, env, url);

      if (path === '/api/me' && request.method === 'GET') {
        const session = await getSession(request, env);
        if (!session) return json({ ok: false, error: 'unauthorized' }, 401, cors);
        return json({ ok: true, steamId: session.steamId, nick: session.nick, loginAt: session.loginAt }, 200, cors);
      }

      if (path === '/api/orders' && request.method === 'POST') return await createOrder(request, env, cors);
      if (path === '/api/orders' && request.method === 'GET') return await myOrders(request, env, cors);

      if (path === '/api/admin/orders' && request.method === 'GET') {
        if (!isAdmin(request, env)) return json({ ok: false, error: 'forbidden' }, 403, cors);
        return json({ ok: true, orders: await allOrders(env) }, 200, cors);
      }

      const mConfirm = path.match(/^\/api\/admin\/orders\/([A-Za-z0-9-]+)\/confirm$/);
      if (mConfirm && request.method === 'POST') {
        if (!isAdmin(request, env)) return json({ ok: false, error: 'forbidden' }, 403, cors);
        const key = 'order:' + mConfirm[1];
        const raw = await env.ORDERS.get(key);
        if (!raw) return json({ ok: false, error: 'not_found' }, 404, cors);
        let order;
        try { order = JSON.parse(raw); } catch (e) { return json({ ok: false, error: 'bad_order' }, 500, cors); }
        if (order.status !== 'paid') {
          order.status = 'paid';
          order.paidAt = new Date().toISOString();
          await env.ORDERS.put(key, JSON.stringify(order));
        }
        return json({ ok: true, order: order }, 200, cors);
      }

      if (path === '/admin' && request.method === 'GET') return adminPage();

      return json({ ok: false, error: 'not_found' }, 404, cors);
    } catch (err) {
      return json({ ok: false, error: 'server_error', message: String((err && err.message) || err) }, 500, cors);
    }
  }
};
