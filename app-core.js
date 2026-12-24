/* Plaid Rust — ядро приложения: язык, магазин, корзина, авторизация, сервера, помощь */
(function () {
  'use strict';

  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const store = {
    get(key, fallback) {
      try { const raw = localStorage.getItem('plaidrust.' + key); return raw ? JSON.parse(raw) : fallback; }
      catch (e) { return fallback; }
    },
    set(key, value) {
      try { localStorage.setItem('plaidrust.' + key, JSON.stringify(value)); } catch (e) { /* приватный режим */ }
    },
    del(key) { try { localStorage.removeItem('plaidrust.' + key); } catch (e) { /* ignore */ } }
  };

  const state = {
    lang: store.get('lang', 'ru') === 'en' ? 'en' : 'ru',
    cart: store.get('cart', []),
    promo: store.get('promo', ''),
    user: store.get('user', null),
    token: store.get('token', ''),
    orders: store.get('orders', []),
    serverFilter: 'all',
    view: 'shop',
    igTab: 'priv',
    modalVariant: {},
    currentProduct: null,
    pendingCheckout: false
  };

  if (!Array.isArray(state.cart)) state.cart = [];
  if (!Array.isArray(state.orders)) state.orders = [];
  if (!state.orders || typeof state.orders !== 'object') state.orders = [];

  /* ---------------- API воркера: вход через Steam и заказы ---------------- */
  const API = String(window.PLAID_API || '').replace(/\/+$/, '');
  const apiEnabled = !!API;

  async function api(path, opts) {
    const o = opts || {};
    const headers = Object.assign({}, o.headers || {});
    if (state.token) headers['Authorization'] = 'Bearer ' + state.token;
    if (o.body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(API + path, {
      method: o.method || 'GET',
      headers: headers,
      body: o.body !== undefined ? JSON.stringify(o.body) : undefined
    });
    let data = null;
    try { data = await res.json(); } catch (e) { data = null; }
    if (!res.ok) {
      const err = new Error((data && data.error) || ('HTTP ' + res.status));
      err.status = res.status;
      throw err;
    }
    return data || {};
  }

  function consumeSteamHash() {
    const h = location.hash || '';
    const m = h.match(/[#&]steam_token=([a-f0-9]{64})/i);
    const failed = /[#&]steam_error=1/.test(h);
    if (!m && !failed) return;
    try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* ignore */ }
    if (m) {
      state.token = m[1].toLowerCase();
      store.set('token', state.token);
    }
    if (failed) toast(t('auth.errSteam'));
  }

  async function loadMe() {
    if (!apiEnabled || !state.token) return;
    try {
      const me = await api('/api/me');
      state.user = { nick: me.nick || me.steamId, steamId: me.steamId, loginAt: me.loginAt || new Date().toISOString(), real: true };
      store.set('user', state.user);
    } catch (e) {
      if (e.status === 401) { state.token = ''; store.del('token'); state.user = null; store.del('user'); }
    }
    renderAuthArea(); renderCart();
    if (state.user) {
      await loadOrders();
      if (state.pendingCheckout) {
        state.pendingCheckout = false;
        if (cartTotals().count) doCheckout();
      }
    }
  }

  async function loadOrders() {
    if (!apiEnabled || !state.token) return;
    try {
      const res = await api('/api/orders');
      state.orders = Array.isArray(res.orders) ? res.orders : [];
    } catch (e) { /* оставляем прежний список */ }
  }

  const t = (key, vars) => {
    const dict = window.I18N[state.lang] || window.I18N.ru;
    let str = dict[key] != null ? dict[key] : (window.I18N.ru[key] != null ? window.I18N.ru[key] : key);
    if (vars) Object.keys(vars).forEach((k) => { str = str.replace(new RegExp('\\{' + k + '\\}', 'g'), vars[k]); });
    return str;
  };
  const L = (obj) => (obj && typeof obj === 'object' ? (obj[state.lang] != null ? obj[state.lang] : obj.ru) : obj);
  const fmt = (n) => Math.round(Number(n) || 0).toLocaleString('ru-RU').replace(/[\u00A0\u202F]/g, ' ');
  const price = (n) => fmt(n) + ' ₽';

  /* ---------------- Тост ---------------- */
  function toast(message, kind) {
    const wrap = $('#toasts');
    if (!wrap) return;
    const el = document.createElement('div');
    el.className = 'toast' + (kind ? ' ' + kind : '');
    el.textContent = message;
    wrap.appendChild(el);
    setTimeout(() => { el.style.opacity = '0'; el.style.transform = 'translateY(8px)'; el.style.transition = '.2s'; }, 2600);
    setTimeout(() => el.remove(), 2900);
  }

  async function copyText(text, okMsg) {
    try {
      if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); }
      else throw new Error('no clipboard');
      toast(okMsg || t('toast.copied'), 'ok');
    } catch (e) {
      const ta = document.createElement('textarea');
      ta.value = text; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
      document.body.appendChild(ta); ta.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch (err) { ok = false; }
      ta.remove();
      if (ok) toast(okMsg || t('toast.copied'), 'ok'); else toast(text);
    }
  }

  /* ---------------- Модалки / корзина / блокировка скролла ---------------- */
  function refreshLock() {
    const anyOpen = $$('.modal.open').length > 0 || ($('#cartDrawer') && $('#cartDrawer').classList.contains('open'));
    document.body.classList.toggle('locked', anyOpen);
    const ov = $('#overlay');
    if (ov) ov.classList.toggle('open', ($('#cartDrawer') && $('#cartDrawer').classList.contains('open')) || $$('.modal.open').length > 0);
  }
  function openModal(id) {
    const m = document.getElementById(id);
    if (!m) return;
    $$('.modal.open').forEach((x) => { if (x !== m) x.classList.remove('open'); });
    m.classList.add('open');
    refreshLock();
    const focusable = m.querySelector('input, select, button:not(.modal-close)');
    if (focusable && id === 'authModal') setTimeout(() => focusable.focus(), 60);
  }
  function closeModal(el) {
    const m = typeof el === 'string' ? document.getElementById(el) : el;
    if (m) m.classList.remove('open');
    refreshLock();
  }
  function openCart() {
    $('#cartDrawer').classList.add('open');
    refreshLock();
  }
  function closeCart() {
    $('#cartDrawer').classList.remove('open');
    refreshLock();
  }

  /* ---------------- Корзина ---------------- */
  const ALL_PRODUCTS = () => window.PRODUCTS;

  function findProduct(productId) { return ALL_PRODUCTS().find((p) => p.id === productId) || null; }
  function findVariant(product, variantId) {
    if (!product) return null;
    return product.variants.find((v) => v.id === variantId) || product.variants[0] || null;
  }
  function cartKey(productId, variantId) { return productId + '|' + variantId; }
  function cartDetails() {
    const items = [];
    state.cart.forEach((it) => {
      const p = findProduct(it.productId);
      if (!p) return;
      const v = findVariant(p, it.variantId);
      if (!v) return;
      items.push({ key: it.key, product: p, variant: v, qty: Math.max(1, Math.min(99, it.qty || 1)), unit: v.price });
    });
    return items;
  }
  function cartTotals() {
    const items = cartDetails();
    const subtotal = items.reduce((s, it) => s + it.unit * it.qty, 0);
    const discount = state.promo === 'PLAID10' ? Math.round(subtotal * 0.1) : 0;
    return { items, subtotal, discount, total: subtotal - discount, count: items.reduce((s, it) => s + it.qty, 0) };
  }
  function saveCart() {
    store.set('cart', state.cart);
    renderCart();
    renderProductCardsBadges();
  }
  function addToCart(productId, variantId, qty) {
    const p = findProduct(productId);
    if (!p) return;
    const v = findVariant(p, variantId);
    if (!v) return;
    const key = cartKey(p.id, v.id);
    const found = state.cart.find((it) => it.key === key);
    if (found) found.qty = Math.min(99, (found.qty || 1) + (qty || 1));
    else state.cart.push({ key, productId: p.id, variantId: v.id, qty: qty || 1 });
    saveCart();
    toast(t('cart.added'), 'ok');
  }
  function setQty(key, delta) {
    const it = state.cart.find((x) => x.key === key);
    if (!it) return;
    it.qty = (it.qty || 1) + delta;
    if (it.qty <= 0) state.cart = state.cart.filter((x) => x.key !== key);
    if (it.qty > 99) it.qty = 99;
    saveCart();
  }
  function removeItem(key) {
    state.cart = state.cart.filter((x) => x.key !== key);
    saveCart();
  }

  function renderCartBadge() {
    const { count } = cartTotals();
    const el = $('#cartCount');
    if (!el) return;
    el.textContent = String(count);
    el.classList.toggle('hidden', count === 0);
  }

  function renderCart() {
    const { items, subtotal, discount, total, count } = cartTotals();
    renderCartBadge();
    const body = $('#cartBody');
    const foot = $('#cartFoot');
    if (!body || !foot) return;
    if (!items.length) {
      body.innerHTML = '<div class="cart-empty">' + esc(t('cart.empty')) + '</div>';
      foot.classList.add('hidden');
      return;
    }
    foot.classList.remove('hidden');
    body.innerHTML = items.map((it) => {
      const name = L(it.product.name);
      const variantLabel = it.product.variants.length > 1 ? L(it.variant.label) : '';
      return '<div class="cart-item" data-key="' + esc(it.key) + '">' +
        '<div class="ci-emblem">' + esc(it.product.letter || 'P') + '</div>' +
        '<div class="ci-main">' +
          '<div class="ci-name">' + esc(name) + (variantLabel ? ' · ' + esc(variantLabel) : '') + '</div>' +
          '<div class="ci-sub">' + esc(t('shop.ranksTitle')) + '</div>' +
          '<div class="ci-bottom">' +
            '<div class="ci-qty"><button type="button" data-qty="-1" aria-label="−">−</button><span>' + it.qty + '</span><button type="button" data-qty="1" aria-label="+">+</button></div>' +
            '<div><span class="ci-price">' + price(it.unit * it.qty) + '</span><button type="button" class="ci-remove" data-remove>' + esc(t('cart.remove')) + '</button></div>' +
          '</div>' +
        '</div>' +
      '</div>';
    }).join('');
    $('#cartSubtotal').textContent = price(subtotal);
    const discRow = $('#cartDiscountRow');
    discRow.classList.toggle('hidden', discount <= 0);
    $('#cartDiscount').textContent = '−' + price(discount);
    $('#cartTotal').textContent = price(total);
    const promoInput = $('#promoInput');
    if (promoInput) promoInput.value = state.promo || '';
    const note = $('#cartFoot .muted');
    if (note) {
      if (apiEnabled) note.textContent = state.user ? t('cart.orderNote') : t('cart.steamNote');
      else note.textContent = state.user ? t('cart.steamNote').replace('Для оформления войдите через Steam', 'Демо-оплата: заказ сохранится в браузере').replace('Sign in via Steam to check out', 'Demo checkout: the order is saved in your browser') : t('cart.steamNote');
    }
  }

  /* ---------------- Магазин: карточки ---------------- */
  function emblemSvg(accent, letter) {
    const id = 'g' + Math.random().toString(36).slice(2, 8);
    return '<div class="emblem">' +
      '<svg viewBox="0 0 100 100" aria-hidden="true">' +
        '<defs><linearGradient id="' + id + '" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="' + accent + '"/><stop offset="1" stop-color="#5c0f0c"/></linearGradient></defs>' +
        '<path d="M50 4 88 17v30c0 24-15.5 39.5-38 49C27.5 86.5 12 71 12 47V17L50 4Z" fill="url(#' + id + ')" stroke="rgba(255,255,255,.35)" stroke-width="2"/>' +
        '<path d="M50 10 82 21v26c0 20-12.6 33.5-32 42-19.4-8.5-32-22-32-42V21L50 10Z" fill="none" stroke="rgba(255,255,255,.22)" stroke-width="1.5"/>' +
      '</svg>' +
      '<span class="emblem-letter">' + esc(letter) + '</span>' +
    '</div>';
  }

  function discountPct(v) {
    if (!v || !v.old || v.old <= v.price) return 0;
    return Math.round((1 - v.price / v.old) * 100);
  }

  function renderProductCardsBadges() {
    /* перерисовка бейджей не требуется: цены статичны, корзина отображается в шапке */
  }

  function renderShop() {
    const ranks = $('#ranksGrid');
    if (!ranks) return;

    ranks.innerHTML = window.PRODUCTS.map((p) => {
      const first = p.variants[0];
      const minPrice = Math.min.apply(null, p.variants.map((v) => v.price));
      const oldFirst = first.old;
      const pct = discountPct(first);
      const badge = p.deal ? '<span class="badge day">' + esc(t('shop.dayDeal')) + ' −' + pct + '%</span>' : (pct ? '<span class="badge">−' + pct + '%</span>' : '');
      return '<article class="product-card" data-product="' + esc(p.id) + '" tabindex="0" role="button" aria-label="' + esc(L(p.name)) + '">' +
        '<div class="product-visual' + (p.img ? ' has-art' : '') + '" style="--glow:' + p.glow + '">' + badge + (p.img ? '<img class="product-art" src="' + esc(p.img) + '" alt="" loading="lazy">' : emblemSvg(p.accent, p.letter)) + '</div>' +
        '<div class="product-body">' +
          '<div class="product-name">' + esc(L(p.name)) + '</div>' +
          '<div class="product-tag">' + esc(L(p.tag)) + '</div>' +
          '<p class="product-desc">' + esc(L(p.desc)) + '</p>' +
          '<div class="product-price"><span class="price-new">' + (p.variants.length > 1 ? esc(t('shop.from')) + ' ' : '') + price(minPrice) + '</span><span class="price-old">' + price(oldFirst) + '</span></div>' +
          '<div class="product-actions">' +
            '<button type="button" class="btn btn-primary btn-sm" data-buy="' + esc(p.id) + '">' + esc(t('shop.buy')) + '</button>' +
          '</div>' +
        '</div>' +
      '</article>';
    }).join('');
  }

  function openProductModal(productId) {
    const p = findProduct(productId);
    if (!p) return;
    state.currentProduct = p.id;
    if (!state.modalVariant[p.id]) state.modalVariant[p.id] = p.variants[0].id;
    renderProductModal();
    openModal('productModal');
  }

  function renderProductModal() {
    const p = findProduct(state.currentProduct);
    const box = $('#productModalBox');
    if (!p || !box) return;
    const v = findVariant(p, state.modalVariant[p.id]);
    const pct = discountPct(v);
    const name = L(p.name);
    const variantsHtml = p.variants.length > 1 ? '<div class="variant-row">' + p.variants.map((vr) =>
      '<button type="button" class="variant-btn' + (vr.id === v.id ? ' on' : '') + '" data-variant="' + esc(vr.id) + '"><b>' + esc(L(vr.label)) + '</b><span>' + price(vr.price) + '</span></button>'
    ).join('') + '</div>' : '';
    box.innerHTML =
      '<button type="button" class="x-btn modal-close" data-close-modal aria-label="Закрыть"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg></button>' +
      (p.img ? '<img class="modal-art" src="' + esc(p.img) + '" alt="' + esc(name) + '">' : '<div class="modal-emblem">' + emblemSvg(p.accent, p.letter) + '</div>') +
      '<h2 class="modal-title">' + esc(name) + '</h2>' +
      '<p class="modal-sub">' + esc(L(p.tag)) + ' · ' + esc(t('shop.ranksTitle')) + '</p>' +
      '<div class="modal-price"><span class="price-new">' + price(v.price) + '</span><span class="price-old">' + price(v.old) + '</span>' + (pct ? '<span class="badge" style="position:static">−' + pct + '%</span>' : '') + '</div>' +
      (p.variants.length > 1 ? '<div class="modal-sub" style="margin-bottom:4px">' + esc(t('modal.duration')) + '</div>' + variantsHtml : '') +
      '<p class="muted" style="font-size:14px;margin-top:14px">' + esc(L(p.desc)) + '</p>' +
      '<div class="muted" style="font-size:12px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;margin-top:16px">' + esc(t('modal.perks')) + '</div>' +
      '<ul class="perk-list">' + L(p.perks).map((perk) => '<li><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12.5 9.5 18 20 6.5"/></svg><span>' + esc(perk) + '</span></li>').join('') + '</ul>' +
      (p.kit ? '<div class="kit-box"><div class="kit-title">' + esc(t('modal.kit')) + '</div><ul class="kit-list">' + L(p.kit).map((line) => '<li><span class="kit-dot"></span><span>' + esc(line) + '</span></li>').join('') + '</ul></div>' : '') +
      '<div class="modal-actions">' +
        '<button type="button" class="btn btn-ghost" data-add-cart="' + esc(p.id) + '">' + esc(t('modal.add')) + '</button>' +
        '<button type="button" class="btn btn-primary" data-buy-now="' + esc(p.id) + '">' + esc(t('modal.buyNow')) + '</button>' +
      '</div>' +
      '<p class="modal-note">' + esc(t('shop.demoNote')) + '</p>';
  }

  /* ---------------- Корзина: события ---------------- */
  function bindCartEvents() {
    const drawer = $('#cartDrawer');
    const overlay = $('#overlay');
    if (overlay) overlay.addEventListener('click', () => { closeCart(); $$('.modal.open').forEach((m) => m.classList.remove('open')); refreshLock(); });
    if ($('#cartBtn')) $('#cartBtn').addEventListener('click', openCart);
    if ($('#cartClose')) $('#cartClose').addEventListener('click', closeCart);

    if (drawer) drawer.addEventListener('click', (e) => {
      const item = e.target.closest('.cart-item');
      if (!item) return;
      const key = item.getAttribute('data-key');
      const qtyBtn = e.target.closest('[data-qty]');
      if (qtyBtn) { setQty(key, Number(qtyBtn.getAttribute('data-qty'))); return; }
      if (e.target.closest('[data-remove]')) { removeItem(key); }
    });

    if ($('#promoBtn')) $('#promoBtn').addEventListener('click', () => {
      const input = $('#promoInput');
      const code = (input.value || '').trim().toUpperCase();
      if (!code) { state.promo = ''; store.set('promo', ''); renderCart(); toast(t('cart.promoRemoved')); return; }
      if (code === 'PLAID10') { state.promo = code; store.set('promo', code); renderCart(); toast(t('cart.promoOk'), 'ok'); }
      else { toast(t('cart.promoBad')); }
    });

    if ($('#checkoutBtn')) $('#checkoutBtn').addEventListener('click', () => {
      const { count } = cartTotals();
      if (!count) return;
      if (!state.user) { state.pendingCheckout = true; closeCart(); openAuthModal(); return; }
      doCheckout();
    });
  }

  function buildOrderLines(order) {
    const lines = [];
    lines.push(t('order.no') + ': ' + order.id);
    lines.push(t('order.player') + ': ' + (order.player || order.nick || '') + ' (' + (order.steamId || (state.user && state.user.steamId) || '—') + ')');
    (order.items || []).forEach((it) => lines.push('• ' + it.qty + ' × ' + it.name + ' — ' + price(it.price)));
    if (order.discount > 0) lines.push(t('cart.discount') + ': −' + price(order.discount));
    lines.push(t('order.total') + ': ' + price(order.total));
    return lines.join('\n');
  }

  function showOrderModal(order) {
    const sum = $('#orderSummary');
    if (sum) sum.textContent = buildOrderLines(order);
    openModal('orderModal');
  }

  async function doCheckout() {
    const { items, subtotal, discount, total } = cartTotals();
    if (!items.length) return;
    if (apiEnabled) {
      if (!state.token) { state.pendingCheckout = true; closeCart(); openAuthModal(); return; }
      const payload = {
        items: items.map((it) => ({
          name: (it.product.type === 'rank' ? it.product.name : L(it.product.name)) + (it.product.type === 'rank' ? ' · ' + L(it.variant.label) : ''),
          qty: it.qty,
          price: it.unit * it.qty
        })),
        subtotal: subtotal,
        discount: discount,
        promo: state.promo || ''
      };
      try {
        const res = await api('/api/orders', { method: 'POST', body: payload });
        if (res.order) state.orders.unshift(res.order);
        state.cart = [];
        saveCart();
        closeCart();
        showOrderModal(res.order || { id: '—', items: items.map((it) => ({ name: L(it.product.name), qty: it.qty, price: it.unit * it.qty })), subtotal, discount, total });
      } catch (e) {
        toast(t('order.err'));
      }
      return;
    }
    const order = {
      id: 'PL-' + Date.now().toString(36).toUpperCase().slice(-6),
      date: new Date().toISOString(),
      player: state.user ? state.user.nick : '',
      steamId: state.user && state.user.steamId ? state.user.steamId : '',
      items: items.map((it) => ({
        name: (it.product.type === 'rank' ? it.product.name : L(it.product.name)) + (it.product.type === 'rank' ? ' · ' + L(it.variant.label) : ''),
        qty: it.qty, price: it.unit * it.qty, unit: it.unit
      })),
      subtotal, discount, total
    };
    state.orders.unshift(order);
    store.set('orders', state.orders);
    state.cart = [];
    saveCart();
    closeCart();
    showOrderModal(order);
  }

  /* ---------------- Авторизация через Steam (демо) ---------------- */
  function steamIcon() {
    return '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M11.98 2a10 10 0 0 0-9.96 9.04l5.36 2.22a2.84 2.84 0 0 1 1.6-.5h.16l2.39-3.46v-.05a3.8 3.8 0 1 1 3.8 3.8h-.08l-3.4 2.43v.13a2.85 2.85 0 0 1-5.67.36L2.3 14.37A10 10 0 1 0 11.98 2Zm-4.3 15.2-1.28-.53a2.14 2.14 0 0 0 3.83-.92 2.14 2.14 0 0 0-2.93-1.98l1.33.55a1.58 1.58 0 0 1-1.2 2.92l.25-.04Zm4.32-5.1a2.53 2.53 0 1 0 0-5.06 2.53 2.53 0 0 0 0 5.06Zm0-.62a1.9 1.9 0 1 1 0-3.82 1.9 1.9 0 0 1 0 3.82Z"/></svg>';
  }

  function renderAuthArea() {
    const area = $('#authArea');
    if (!area) return;
    if (state.user) {
      const nick = state.user.nick || 'Player';
      const initial = nick.trim().charAt(0).toUpperCase() || 'P';
      area.innerHTML =
        '<div class="user-menu">' +
          '<button type="button" class="user-chip" id="userChipBtn" aria-haspopup="true" aria-expanded="false">' +
            '<span class="avatar">' + esc(initial) + '</span><span class="uname">' + esc(nick) + '</span>' +
            '<svg class="chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="m6 9 6 6 6-6"/></svg>' +
          '</button>' +
          '<div class="user-drop" id="userDrop">' +
            '<div class="ud-head"><b>' + esc(nick) + '</b><small>' + esc(state.user.steamId || '') + '</small></div>' +
            '<button type="button" data-profile><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/></svg>' + esc(t('auth.profile')) + '</button>' +
            '<button type="button" class="danger" data-logout><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h11"/></svg>' + esc(t('auth.logout')) + '</button>' +
          '</div>' +
        '</div>';
      const chip = $('#userChipBtn');
      const drop = $('#userDrop');
      chip.addEventListener('click', (e) => {
        e.stopPropagation();
        const open = drop.classList.toggle('open');
        chip.setAttribute('aria-expanded', String(open));
      });
      document.addEventListener('click', () => { drop.classList.remove('open'); chip.setAttribute('aria-expanded', 'false'); });
      drop.querySelector('[data-profile]').addEventListener('click', () => { drop.classList.remove('open'); openProfileModal(); });
      drop.querySelector('[data-logout]').addEventListener('click', () => {
        drop.classList.remove('open');
        state.user = null; store.del('user');
        if (apiEnabled) { state.token = ''; store.del('token'); state.orders = []; }
        renderAuthArea(); renderCart();
        toast(t('auth.logoutDone'));
      });
    } else {
      area.innerHTML = '<button type="button" class="btn btn-steam" data-open-auth>' + steamIcon() + '<span class="long">' + esc(t('auth.login')) + '</span></button>';
    }
    $$('[data-open-auth]').forEach((btn) => {
      if (btn.id === 'mmAuthBtn') return;
      if (btn.dataset.bound) return;
      btn.dataset.bound = '1';
      btn.addEventListener('click', () => openAuthModal());
    });
    const mmBtn = $('#mmAuthBtn');
    if (mmBtn) {
      const label = mmBtn.querySelector('span');
      if (label) label.textContent = state.user ? t('auth.profile') : t('auth.login');
      mmBtn.onclick = () => { if (state.user) openProfileModal(); else openAuthModal(); };
    }
  }

  function openAuthModal() {
    const err = $('#authError');
    if (err) { err.classList.add('hidden'); err.textContent = ''; }
    if (apiEnabled) {
      const real = $('#authReal'); if (real) real.classList.remove('hidden');
      const form = $('#authForm'); if (form) form.classList.add('hidden');
      const note = $('#authNote'); if (note) note.classList.add('hidden');
      const demo = $('#authDemoWrap'); if (demo) demo.classList.add('hidden');
      const btn = $('#steamLoginBtn');
      if (btn) btn.setAttribute('href', API + '/auth/steam?return=' + encodeURIComponent(location.origin + location.pathname));
    }
    const nickInput = $('#authNick');
    if (nickInput && state.user) nickInput.value = state.user.nick || '';
    openModal('authModal');
  }

  function bindAuthEvents() {
    const form = $('#authForm');
    if (!form) return;
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const nickEl = $('#authNick');
      const idEl = $('#authSteamId');
      const errEl = $('#authError');
      const submit = form.querySelector('button[type=submit]');
      const nick = (nickEl.value || '').trim();
      const sid = (idEl.value || '').trim();
      const showErr = (msg) => { errEl.textContent = msg; errEl.classList.remove('hidden'); };
      if (nick.length < 2 || nick.length > 24) { showErr(t('auth.errNick')); nickEl.focus(); return; }
      if (sid && !/^7656119\d{10}$/.test(sid)) { showErr(t('auth.errId')); idEl.focus(); return; }
      errEl.classList.add('hidden');
      if (window.STEAM_LOGIN_URL) { window.location.href = window.STEAM_LOGIN_URL + '?nick=' + encodeURIComponent(nick); return; }
      state.user = { nick, steamId: sid || '76561198000000000', loginAt: new Date().toISOString() };
      store.set('user', state.user);
      closeModal('authModal');
      renderAuthArea(); renderCart();
      toast(t('auth.welcome', { nick }), 'ok');
      if (state.pendingCheckout) {
        state.pendingCheckout = false;
        if (cartTotals().count) doCheckout();
      }
    });
  }

  function profileOrderHtml(o) {
    const when = o.date || o.createdAt || '';
    const st = o.status || '';
    const stColor = st === 'paid' ? '#43c97a' : (st === 'cancelled' ? '#ff8a80' : '#ffb648');
    const stHtml = st ? ' <span style="font-size:11px;font-weight:700;color:' + stColor + '">· ' + esc(t('order.status.' + st)) + '</span>' : '';
    const items = Array.isArray(o.items) ? o.items : [];
    const whenStr = when ? new Date(when).toLocaleString(state.lang === 'ru' ? 'ru-RU' : 'en-GB') : '—';
    return '<div class="cart-item" style="cursor:default"><div class="ci-emblem">' + esc(o.id.slice(-2)) + '</div><div class="ci-main">' +
      '<div class="ci-name">' + esc(t('order.no')) + ' ' + esc(o.id) + stHtml + '</div>' +
      '<div class="ci-sub">' + esc(whenStr) + ' · ' + esc(o.player || o.nick || '') + '</div>' +
      '<div class="ci-sub" style="margin-top:6px">' + items.map((it) => esc(it.qty + ' × ' + it.name)).join('<br>') + '</div>' +
      '<div class="ci-bottom"><span class="muted" style="font-size:12px">' + esc(t('profile.items')) + '</span><span class="ci-price">' + price(o.total) + '</span></div>' +
    '</div></div>';
  }

  function renderProfileModal() {
    const body = $('#profileBody');
    if (!body) return;
    const u = state.user;
    if (!u) return;
    const initial = (u.nick || 'P').charAt(0).toUpperCase();
    const dateStr = u.loginAt ? new Date(u.loginAt).toLocaleString(state.lang === 'ru' ? 'ru-RU' : 'en-GB') : '—';
    const ordersHtml = state.orders.length
      ? state.orders.map(profileOrderHtml).join('')
      : '<div class="cart-empty" style="padding:26px 10px">' + esc(t('profile.noOrders')) + '</div>';
    body.innerHTML =
      '<div style="display:flex;gap:14px;align-items:center;margin-bottom:18px">' +
        '<div class="avatar" style="width:54px;height:54px;font-size:22px;border-radius:14px">' + esc(initial) + '</div>' +
        '<div><b style="font-size:18px">' + esc(u.nick) + '</b><div class="muted" style="font-size:13px">' + esc(t('profile.steamId')) + ': ' + esc(u.steamId) + '</div>' +
        '<div class="muted" style="font-size:12px">' + esc(t('profile.loginDate')) + ': ' + esc(dateStr) + '</div></div>' +
      '</div>' +
      '<div class="muted" style="font-size:12px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;margin-bottom:10px">' + esc(t('profile.orders')) + '</div>' +
      '<div style="display:flex;flex-direction:column;gap:10px;max-height:300px;overflow:auto">' + ordersHtml + '</div>' +
      '<div class="modal-actions"><button type="button" class="btn btn-ghost" id="profileLogout">' + esc(t('profile.signOut')) + '</button></div>';
    const btn = $('#profileLogout');
    if (btn) btn.addEventListener('click', () => {
      state.user = null; store.del('user');
      if (apiEnabled) { state.token = ''; store.del('token'); state.orders = []; }
      closeModal('profileModal');
      renderAuthArea(); renderCart();
      toast(t('auth.logoutDone'));
    });
  }

  async function openProfileModal() {
    const body = $('#profileBody');
    if (!body) return;
    if (apiEnabled && state.token) await loadOrders();
    const u = state.user;
    if (!u) return;
    renderProfileModal();
    openModal('profileModal');
  }

  /* ---------------- Сервера ---------------- */
  function teamName(team) {
    const map = { all: 'servers.all', solo: 'servers.solo', duo: 'servers.duo', trio: 'servers.trio', nolimit: 'servers.nolimit' };
    return t(map[team] || 'servers.all');
  }

  // Ближайший вайп: день недели (0–6) + время по Москве (UTC+3)
  function nextWipeDate(day, time) {
    const parts = String(time || '20:00').split(':');
    const hh = Number(parts[0]) || 20;
    const mm = Number(parts[1]) || 0;
    const now = new Date();
    const mskNow = new Date(now.getTime() + (now.getTimezoneOffset() + 180) * 60000);
    const res = new Date(mskNow.getTime());
    res.setHours(hh, mm, 0, 0);
    let diff = (Number(day) - res.getDay() + 7) % 7;
    if (diff === 0 && res.getTime() <= mskNow.getTime()) diff = 7;
    res.setDate(res.getDate() + diff);
    return res;
  }

  function formatWipeDate(d) {
    const months = state.lang === 'ru'
      ? ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря']
      : ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return d.getDate() + ' ' + months[d.getMonth()];
  }

  function wipeInfo(s) {
    const d = nextWipeDate(s.wipe, s.wipeTime);
    return {
      schedule: t('servers.wipeAt', { day: t('day.' + s.wipe), time: s.wipeTime || '20:00' }),
      next: t('servers.nextWipe', { date: formatWipeDate(d) + ', ' + (s.wipeTime || '20:00') + ' ' + t('servers.msk') })
    };
  }

  function renderServers() {
    const grid = $('#serversGrid');
    const filterWrap = $('#serverFilter');
    if (!grid || !filterWrap) return;
    const filters = ['all', 'solo', 'duo', 'trio', 'nolimit'];
    if (!filters.includes(state.serverFilter)) state.serverFilter = 'all';
    filterWrap.innerHTML = filters.map((f) => '<button type="button" role="tab" aria-selected="' + (f === state.serverFilter) + '" class="' + (f === state.serverFilter ? 'on' : '') + '" data-filter="' + f + '">' + esc(teamName(f)) + '</button>').join('');

    const list = window.SERVERS.filter((s) => state.serverFilter === 'all' || s.team === state.serverFilter);
    grid.innerHTML = list.map((s) => {
      const pct = Math.min(100, Math.round((s.online / s.max) * 100));
      const w = wipeInfo(s);
      return '<article class="server-card">' +
        '<div class="server-top">' +
          '<div class="server-num">#' + s.id + '</div>' +
          '<div><div class="server-name">Plaid Classic #' + s.id + ' — ' + esc(teamName(s.team)) + '</div>' +
          '<div class="server-sub"><span class="tag red">' + esc(t('shop.modeClassic')) + '</span><span>' + esc(w.schedule) + '</span></div></div>' +
          '<div class="server-online"><b>' + s.online + ' / ' + s.max + '</b><span>' + esc(t('servers.online')) + '</span></div>' +
        '</div>' +
        '<div class="bar"><i style="width:' + pct + '%"></i></div>' +
        '<div class="server-sub server-wipe-next"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg><span>' + esc(w.next) + '</span></div>' +
        '<div class="server-bottom">' +
          '<div class="server-addr">' + esc(s.addr) + '</div>' +
          '<button type="button" class="btn btn-ghost btn-sm" data-copy-addr="' + esc(s.addr) + '">' + esc(t('servers.copy')) + '</button>' +
          '<a class="btn btn-primary btn-sm" href="steam://connect/' + esc(s.addr) + '">' + esc(t('servers.play')) + '</a>' +
        '</div>' +
      '</article>';
    }).join('');

    const totalOn = window.SERVERS.reduce((sum, s) => sum + s.online, 0);
    const totalMax = window.SERVERS.reduce((sum, s) => sum + s.max, 0);
    const sumEl = $('#serversSummary');
    if (sumEl) sumEl.textContent = t('servers.summary', { on: fmt(totalOn), max: fmt(totalMax) });
  }

  function bindServerEvents() {
    const wrap = $('#serversGrid');
    const filter = $('#serverFilter');
    if (filter) filter.addEventListener('click', (e) => {
      const b = e.target.closest('[data-filter]');
      if (!b) return;
      state.serverFilter = b.getAttribute('data-filter');
      renderServers();
    });
    if (wrap) wrap.addEventListener('click', (e) => {
      const b = e.target.closest('[data-copy-addr]');
      if (b) copyText(b.getAttribute('data-copy-addr'), t('servers.copied'));
    });
  }

  /* ---------------- Помощь ---------------- */
  function faqAccordion(container, items) {
    if (!container) return;
    container.innerHTML = items.map((it, i) =>
      '<div class="faq-item' + (i === 0 ? ' open' : '') + '">' +
        '<button type="button" class="faq-q" aria-expanded="' + (i === 0) + '"><span>' + esc(L(it.q)) + '</span>' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg></button>' +
        '<div class="faq-a">' + esc(L(it.a)) + '</div>' +
      '</div>'
    ).join('');
    container.querySelectorAll('.faq-q').forEach((btn) => {
      btn.addEventListener('click', () => {
        const item = btn.closest('.faq-item');
        const open = item.classList.toggle('open');
        btn.setAttribute('aria-expanded', String(open));
      });
    });
  }

  function renderIngameMenu() {
    const wrap = $('#igMenu');
    if (!wrap) return;
    const tabs = [
      { id: 'priv', label: t('ig.tab.priv') },
      { id: 'wipes', label: t('ig.tab.wipes') }
    ];
    let body = '';
    if (state.igTab === 'close') {
      body = '<div class="ig-closed"><p>' + esc(t('ig.closed')) + '</p><button type="button" class="btn btn-primary btn-sm" data-ig-tab="priv">' + esc(t('ig.open')) + '</button></div>';
    } else if (state.igTab === 'wipes') {
      body = window.SERVERS.map((s) => {
        const w = wipeInfo(s);
        return '<div class="ig-row"><div><b>Plaid Classic #' + s.id + ' — ' + esc(teamName(s.team)) + '</b><span>' + esc(w.schedule) + '</span></div><em>' + esc(w.next.replace(/^[^:]+:\s*/, '')) + '</em></div>';
      }).join('') + '<p class="ig-note">' + esc(t('ig.wipesNote')) + '</p>';
    } else {
      body = window.PRODUCTS.map((p) => {
        const min = Math.min.apply(null, p.variants.map((v) => v.price));
        return '<div class="ig-row"><div><b>' + esc(L(p.name)) + '</b><span>' + esc(L(p.tag)) + ' · ' + esc('/kit ' + p.id + ' · /skin') + '</span></div><em>' + esc(t('ig.rankFrom')) + ' ' + price(min) + '</em></div>';
      }).join('') + '<p class="ig-note">' + esc(t('ig.privNote')) + '</p>';
    }
    const totalOn = window.SERVERS.reduce((sum, s) => sum + s.online, 0);
    wrap.innerHTML =
      '<div class="ig-bar"><span class="ig-logo">PLAID <i>RUST</i></span><span class="ig-title">' + esc(t('ig.menuTitle')) + '</span><span class="ig-online"><i class="dot-live"></i>' + esc(t('ig.online')) + ': ' + fmt(totalOn) + '</span></div>' +
      '<div class="ig-tabs">' + tabs.map((tb) => '<button type="button" class="ig-tab' + (state.igTab === tb.id ? ' on' : '') + '" data-ig-tab="' + tb.id + '">' + esc(tb.label) + '</button>').join('') + '<button type="button" class="ig-tab ig-close" data-ig-tab="close">' + esc(t('ig.close')) + '</button></div>' +
      '<div class="ig-body">' + body + '</div>' +
      '<p class="ig-plugin">' + esc(t('ig.plugin')) + '</p>';
  }

  function renderHelp() {
    faqAccordion($('#helpFaq'), window.HELP_FAQ);
    const rules = $('#rulesList');
    if (rules) rules.innerHTML = window.HELP_RULES.map((r) => '<li>' + esc(L(r)) + '</li>').join('');
    renderIngameMenu();
  }

  /* ---------------- Язык ---------------- */
  function applyStaticI18n() {
    document.documentElement.lang = state.lang;
    document.title = t('meta.title');
    const metaDesc = document.querySelector('meta[name="description"]');
    if (metaDesc) metaDesc.setAttribute('content', t('meta.desc'));
    $$('[data-i18n]').forEach((el) => { el.textContent = t(el.getAttribute('data-i18n')); });
    $$('[data-i18n-ph]').forEach((el) => { el.setAttribute('placeholder', t(el.getAttribute('data-i18n-ph'))); });
    $$('[data-i18n-aria]').forEach((el) => { el.setAttribute('aria-label', t(el.getAttribute('data-i18n-aria'))); });
    $$('.lang-switch button').forEach((b) => b.classList.toggle('on', b.getAttribute('data-lang') === state.lang));
    if (apiEnabled) {
      const shopNote = $('#shopNote'); if (shopNote) shopNote.textContent = t('shop.liveNote');
      const orderSub = $('#orderSub'); if (orderSub) orderSub.textContent = t('order.pendingNote');
    }
  }

  function setLang(lang) {
    if (lang !== 'ru' && lang !== 'en') return;
    if (lang === state.lang) return;
    state.lang = lang;
    store.set('lang', lang);
    renderAll();
    toast(t('toast.lang'));
  }

  function renderAll() {
    applyStaticI18n();
    renderShop();
    renderServers();
    renderHelp();
    renderAuthArea();
    renderCart();
    if (window.PlaidTools && typeof window.PlaidTools.renderAll === 'function') window.PlaidTools.renderAll();
    if ($('#productModal') && $('#productModal').classList.contains('open') && state.currentProduct) renderProductModal();
    $$('#mainNav a, #mobileMenu a[data-view]').forEach((a) => a.classList.toggle('active', a.getAttribute('data-view') === state.view));
  }

  /* ---------------- Инициализация ---------------- */
  function bindGlobalEvents() {
    $$('.lang-switch').forEach((sw) => sw.addEventListener('click', (e) => {
      const b = e.target.closest('[data-lang]');
      if (b) setLang(b.getAttribute('data-lang'));
    }));

    // магазин: клик по карточке / кнопке
    document.addEventListener('click', (e) => {
      const buy = e.target.closest('[data-buy]');
      if (buy) { e.stopPropagation(); openProductModal(buy.getAttribute('data-buy')); return; }
      const card = e.target.closest('.product-card');
      if (card && !e.target.closest('[data-close-modal]')) {
        const id = card.getAttribute('data-product');
        if (id) openProductModal(id);
      }
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        const card = e.target.closest && e.target.closest('.product-card');
        if (card && e.target === card) { e.preventDefault(); openProductModal(card.getAttribute('data-product')); }
      }
    });

    // модалка товара
    const pModal = $('#productModal');
    if (pModal) pModal.addEventListener('click', (e) => {
      if (e.target === pModal) { closeModal(pModal); return; }
      const vbtn = e.target.closest('[data-variant]');
      if (vbtn && state.currentProduct) {
        state.modalVariant[state.currentProduct] = vbtn.getAttribute('data-variant');
        renderProductModal();
        return;
      }
      const add = e.target.closest('[data-add-cart]');
      if (add && state.currentProduct) {
        const p = findProduct(state.currentProduct);
        addToCart(p.id, state.modalVariant[p.id]);
        return;
      }
      const now = e.target.closest('[data-buy-now]');
      if (now && state.currentProduct) {
        const p = findProduct(state.currentProduct);
        addToCart(p.id, state.modalVariant[p.id]);
        closeModal(pModal);
        openCart();
        return;
      }
      if (e.target.closest('[data-close-modal]')) closeModal(pModal);
    });

    // все модалки: закрытие
    $$('.modal').forEach((m) => m.addEventListener('click', (e) => {
      if (e.target === m) closeModal(m);
      if (e.target.closest('[data-close-modal]')) closeModal(m);
    }));
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      const open = $$('.modal.open');
      if (open.length) { closeModal(open[open.length - 1]); return; }
      if ($('#cartDrawer').classList.contains('open')) closeCart();
    });

    // мобильное меню
    const burger = $('#burgerBtn');
    const mm = $('#mobileMenu');
    if (burger && mm) {
      burger.addEventListener('click', () => {
        const open = mm.classList.toggle('open');
        burger.setAttribute('aria-expanded', String(open));
      });
      mm.addEventListener('click', (e) => {
        if (e.target.closest('a')) { mm.classList.remove('open'); burger.setAttribute('aria-expanded', 'false'); }
      });
    }

    // интерактивное меню сервера в игре (превью на вкладке «Помощь»)
    const ig = $('#igMenu');
    if (ig) ig.addEventListener('click', (e) => {
      const b = e.target.closest('[data-ig-tab]');
      if (!b) return;
      state.igTab = b.getAttribute('data-ig-tab') || 'priv';
      renderIngameMenu();
    });

    // маршрутизация по вкладкам: #/shop, #/servers, #/tools, #/help
    window.addEventListener('hashchange', applyRoute);

    const year = $('#year');
    if (year) year.textContent = String(new Date().getFullYear());
  }

  function startDealTimer() {
    const el = $('#dealTimer');
    if (!el) return;
    const tick = () => {
      const now = new Date();
      const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0);
      let diff = Math.max(0, Math.floor((next - now) / 1000));
      const h = String(Math.floor(diff / 3600)).padStart(2, '0');
      const m = String(Math.floor((diff % 3600) / 60)).padStart(2, '0');
      const s = String(diff % 60).padStart(2, '0');
      el.childNodes[0].nodeValue = h + ':' + m + ':' + s;
    };
    tick();
    setInterval(tick, 1000);
  }

  const VIEWS = ['shop', 'servers', 'tools', 'help'];

  function currentRoute() {
    const raw = (location.hash || '').replace(/^#\/?/, '').split(/[?&]/)[0];
    return VIEWS.includes(raw) ? raw : 'shop';
  }

  function applyRoute() {
    const view = currentRoute();
    state.view = view;
    $$('.page-view').forEach((sec) => sec.classList.toggle('active', sec.getAttribute('data-view') === view));
    $$('#mainNav a, #mobileMenu a[data-view]').forEach((a) => a.classList.toggle('active', a.getAttribute('data-view') === view));
    const mm = $('#mobileMenu');
    if (mm) mm.classList.remove('open');
    const burger = $('#burgerBtn');
    if (burger) burger.setAttribute('aria-expanded', 'false');
    window.scrollTo(0, 0);
  }

  function init() {
    consumeSteamHash();
    bindGlobalEvents();
    bindCartEvents();
    bindAuthEvents();
    bindServerEvents();
    if (window.PlaidTools && typeof window.PlaidTools.init === 'function') window.PlaidTools.init();
    renderAll();
    applyRoute();
    startDealTimer();
    if (apiEnabled) loadMe();
  }

  window.Plaid = {
    $, $$, esc, t, L, fmt, price, toast, copyText, openModal, closeModal, openCart, closeCart,
    state, store, renderAuthArea, renderCart, renderProductCardsBadges, applyRoute
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
