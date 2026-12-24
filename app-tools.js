/* Plaid Rust — инструменты: бинды, FPS, рейд, монументы, ошибки подключения */
(function () {
  'use strict';
  const P = window.Plaid;
  const { $, $$, esc, t, L, fmt, toast, copyText } = P;

  const ts = {
    tool: 'binds',
    bindCat: 'all',
    bindSearch: '',
    bindSel: new Set(window.BINDS.filter((b) => b.defaultOn).map((b) => b.id)),
    bindKeys: {},
    fpsPreset: 'balance',
    fpsScale: window.FPS_PRESETS.balance.scale,
    raidGroup: 'all',
    raidSearch: '',
    raidTargetId: window.RAID_TARGETS[0].id,
    monoSearch: '',
    connSearch: ''
  };

  /* ================= TOOL TABS ================= */
  function setTool(tool) {
    ts.tool = tool;
    $$('#toolTabs .tool-tab').forEach((b) => b.classList.toggle('on', b.getAttribute('data-tool') === tool));
    $$('.tool-panel').forEach((p) => p.classList.toggle('on', p.getAttribute('data-panel') === tool));
  }

  function bindToolTabs() {
    const tabs = $('#toolTabs');
    if (!tabs) return;
    tabs.addEventListener('click', (e) => {
      const b = e.target.closest('[data-tool]');
      if (b) setTool(b.getAttribute('data-tool'));
    });
  }

  /* ================= BINDS ================= */
  function bindCatsList() {
    return ['all', 'move', 'combat', 'farm', 'chat', 'plaid', 'misc'];
  }

  function renderBindCats() {
    const wrap = $('#bindsCats');
    if (!wrap) return;
    wrap.innerHTML = bindCatsList().map((c) =>
      '<button type="button" class="chip' + (c === ts.bindCat ? ' on' : '') + '" data-bind-cat="' + c + '">' + esc(t('binds.cat.' + c)) + '</button>'
    ).join('');
  }

  function bindMatches(b) {
    if (ts.bindCat !== 'all' && b.cat !== ts.bindCat) return false;
    const q = ts.bindSearch.trim().toLowerCase();
    if (!q) return true;
    const hay = [L(b.title), b.title.ru, b.title.en, L(b.desc), b.desc.ru, b.desc.en, b.cmd, b.key].join(' ').toLowerCase();
    return hay.indexOf(q) !== -1;
  }

  function keyOptions(current) {
    const list = window.BIND_KEYS.slice();
    if (!list.includes(current)) list.unshift(current);
    return list.map((k) => '<option value="' + esc(k) + '"' + (k === current ? ' selected' : '') + '>' + esc(k) + '</option>').join('');
  }

  function renderBindsList() {
    const wrap = $('#bindsList');
    if (!wrap) return;
    const list = window.BINDS.filter(bindMatches);
    if (!list.length) {
      wrap.innerHTML = '<div class="note-box" style="grid-column:1/-1;margin:0">' + esc(t('connect.empty').split('.')[0]) + ' — ' + esc(ts.bindSearch) + '</div>';
      updateBindsOutput();
      return;
    }
    wrap.innerHTML = list.map((b) => {
      const key = ts.bindKeys[b.id] || b.key;
      const on = ts.bindSel.has(b.id);
      return '<div class="bind-card' + (on ? ' on' : '') + '" data-bind="' + esc(b.id) + '">' +
        '<input class="bind-check" type="checkbox" data-bind-check="' + esc(b.id) + '"' + (on ? ' checked' : '') + ' aria-label="' + esc(L(b.title)) + '">' +
        '<div class="bind-main">' +
          '<div class="bind-title"><span>' + esc(L(b.title)) + '</span>' +
            '<span class="tag">' + esc(t('binds.cat.' + b.cat)) + '</span>' +
            (b.server ? '<span class="tag red">' + esc(t('binds.serverOnly')) + '</span>' : '') +
          '</div>' +
          '<div class="bind-desc">' + esc(L(b.desc)) + '</div>' +
          '<div class="bind-row">' +
            '<select class="bind-key" data-bind-key="' + esc(b.id) + '" aria-label="key">' + keyOptions(key) + '</select>' +
            '<code class="bind-cmd">bind ' + esc(key) + ' ' + esc(b.cmd) + '</code>' +
          '</div>' +
        '</div>' +
      '</div>';
    }).join('');
    updateBindsOutput();
  }

  function buildBindLines() {
    const list = window.BINDS.filter((b) => ts.bindSel.has(b.id));
    const lines = list.map((b) => 'bind ' + (ts.bindKeys[b.id] || b.key) + ' ' + b.cmd);
    if (!lines.length) return '';
    const chunks = [];
    for (let i = 0; i < lines.length; i += 15) chunks.push(lines.slice(i, i + 15));
    return chunks.map((ch) => {
      if (ch.length === 1) return ch[0] + '\nwritecfg';
      return 'meta.exec ' + ch.map((l) => '"' + l.replace(/"/g, '\\"') + '"').join(' ') + ' "writecfg"';
    }).join('\n');
  }

  function updateBindsOutput() {
    const out = $('#bindsOutput');
    const count = $('#bindsCount');
    if (!out) return;
    const n = window.BINDS.filter((b) => ts.bindSel.has(b.id)).length;
    if (count) count.textContent = String(n);
    const str = buildBindLines();
    out.textContent = str || t('binds.emptyOut');
  }

  function bindBindsEvents() {
    const cats = $('#bindsCats');
    if (cats) cats.addEventListener('click', (e) => {
      const b = e.target.closest('[data-bind-cat]');
      if (!b) return;
      ts.bindCat = b.getAttribute('data-bind-cat');
      renderBindCats();
      renderBindsList();
    });

    const search = $('#bindsSearch');
    if (search) search.addEventListener('input', () => { ts.bindSearch = search.value || ''; renderBindsList(); });

    const list = $('#bindsList');
    if (list) {
      list.addEventListener('change', (e) => {
        const chk = e.target.closest('[data-bind-check]');
        if (chk) {
          const id = chk.getAttribute('data-bind-check');
          if (chk.checked) ts.bindSel.add(id); else ts.bindSel.delete(id);
          const card = chk.closest('.bind-card');
          if (card) card.classList.toggle('on', chk.checked);
          updateBindsOutput();
          return;
        }
        const keySel = e.target.closest('[data-bind-key]');
        if (keySel) {
          const id = keySel.getAttribute('data-bind-key');
          ts.bindKeys[id] = keySel.value;
          const card = keySel.closest('.bind-card');
          const cmd = card ? card.querySelector('.bind-cmd') : null;
          if (cmd) cmd.textContent = 'bind ' + keySel.value + ' ' + window.BINDS.find((b) => b.id === id).cmd;
          updateBindsOutput();
        }
      });
    }

    const reset = $('#bindsReset');
    if (reset) reset.addEventListener('click', () => {
      ts.bindSel = new Set(window.BINDS.filter((b) => b.defaultOn).map((b) => b.id));
      ts.bindKeys = {};
      renderBindsList();
    });

    const copy = $('#bindsCopy');
    if (copy) copy.addEventListener('click', () => {
      const str = buildBindLines();
      if (!str) { toast(t('binds.emptyOut')); return; }
      copyText(str, t('binds.copied'));
    });
  }

  /* ================= FPS ================= */
  function presetName(id) { return t('fps.preset.' + id); }

  function renderFpsPresets() {
    const wrap = $('#fpsPresets');
    if (!wrap) return;
    wrap.innerHTML = window.FPS_PRESET_ORDER.map((id) =>
      '<button type="button" class="preset-card' + (id === ts.fpsPreset ? ' on' : '') + '" data-fps-preset="' + id + '">' +
        '<b>' + esc(presetName(id)) + '</b><span>' + esc(t('fps.preset.' + id + '.d')) + '</span>' +
      '</button>'
    ).join('');
    updateFpsOutput();
  }

  function updateFpsOutput() {
    const out = $('#fpsOutput');
    const val = $('#fpsScaleVal');
    const slider = $('#fpsScale');
    if (!out) return;
    const preset = window.FPS_PRESETS[ts.fpsPreset] || window.FPS_PRESETS.balance;
    if (val) val.textContent = ts.fpsScale + '%';
    if (slider && Number(slider.value) !== ts.fpsScale) slider.value = String(ts.fpsScale);
    const scale = (ts.fpsScale / 100).toFixed(2).replace(/0$/, '');
    const gpuSel = $('#fpsGpu');
    const ramSel = $('#fpsRam');
    const resSel = $('#fpsRes');
    const gpuText = gpuSel && gpuSel.selectedOptions[0] ? gpuSel.selectedOptions[0].textContent : '';
    const resText = resSel && resSel.selectedOptions[0] ? resSel.selectedOptions[0].textContent : '';
    const ramText = (ramSel ? ramSel.value : '16') + ' GB';
    const lines = [];
    lines.push(t('fps.headComment'));
    lines.push('// ' + t('fps.preset') + ': ' + presetName(ts.fpsPreset) + (gpuText ? ' | ' + gpuText : '') + ' | RAM ' + ramText + (resText ? ' | ' + resText : ''));
    preset.cmds.forEach((c) => lines.push(c));
    lines.push('graphics.renderscale ' + scale);
    lines.push('writecfg');
    out.textContent = lines.join('\n');
  }

  function pickFpsPreset() {
    const gpu = $('#fpsGpu') ? $('#fpsGpu').value : 'mid';
    const ram = Number($('#fpsRam') ? $('#fpsRam').value : 16);
    const res = Number($('#fpsRes') ? $('#fpsRes').value : 1080);
    const gpuScore = { integrated: 0, low: 1, mid: 2, high: 3, ultra: 4 }[gpu] != null ? { integrated: 0, low: 1, mid: 2, high: 3, ultra: 4 }[gpu] : 2;
    let score = gpuScore;
    if (ram <= 8) score -= 1;
    if (ram >= 32) score += 1;
    if (res >= 2160) score -= 1;
    let preset;
    if (score <= 0) preset = 'max';
    else if (score === 1) preset = 'pvp';
    else if (score <= 3) preset = 'balance';
    else preset = 'beauty';
    ts.fpsPreset = preset;
    ts.fpsScale = window.FPS_PRESETS[preset].scale;
    renderFpsPresets();
    toast(t('fps.picked', { name: presetName(preset) }), 'ok');
  }

  function bindFpsEvents() {
    const presets = $('#fpsPresets');
    if (presets) presets.addEventListener('click', (e) => {
      const b = e.target.closest('[data-fps-preset]');
      if (!b) return;
      const id = b.getAttribute('data-fps-preset');
      ts.fpsPreset = id;
      ts.fpsScale = window.FPS_PRESETS[id].scale;
      renderFpsPresets();
    });
    const slider = $('#fpsScale');
    if (slider) slider.addEventListener('input', () => { ts.fpsScale = Number(slider.value) || 100; updateFpsOutput(); });
    ['fpsGpu', 'fpsRam', 'fpsRes'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.addEventListener('change', updateFpsOutput);
    });
    const pick = $('#fpsPick');
    if (pick) pick.addEventListener('click', pickFpsPreset);
    const reset = $('#fpsReset');
    if (reset) reset.addEventListener('click', () => {
      ts.fpsPreset = 'beauty';
      ts.fpsScale = window.FPS_PRESETS.beauty.scale;
      renderFpsPresets();
    });
    const copy = $('#fpsCopy');
    if (copy) copy.addEventListener('click', () => copyText($('#fpsOutput').textContent, t('fps.copied')));
  }

  /* ================= RAID ================= */
  function renderRaidGroups() {
    const wrap = $('#raidGroups');
    if (!wrap) return;
    const groups = ['all'].concat(window.RAID_GROUPS);
    wrap.innerHTML = groups.map((g) =>
      '<button type="button" class="chip' + (g === ts.raidGroup ? ' on' : '') + '" data-raid-group="' + g + '">' + esc(g === 'all' ? t('binds.cat.all') : t('raid.group.' + g)) + '</button>'
    ).join('');
  }

  function raidMatches(row) {
    if (ts.raidGroup !== 'all' && row.g !== ts.raidGroup) return false;
    const q = ts.raidSearch.trim().toLowerCase();
    if (!q) return true;
    return [row.n.ru, row.n.en].join(' ').toLowerCase().indexOf(q) !== -1;
  }

  function renderRaidTable() {
    const tbody = $('#raidTbody');
    if (!tbody) return;
    const rows = window.RAID_TARGETS.filter(raidMatches);
    const html = [];
    let lastGroup = null;
    rows.forEach((r) => {
      if (r.g !== lastGroup) {
        lastGroup = r.g;
        html.push('<tr class="t-group"><td colspan="7">' + esc(t('raid.group.' + r.g)) + '</td></tr>');
      }
      html.push('<tr data-raid-row="' + esc(r.id) + '"' + (r.id === ts.raidTargetId ? ' class="on"' : '') + '>' +
        '<td class="t-name">' + esc(L(r.n)) + '</td>' +
        '<td class="t-hp">' + fmt(r.hp) + '</td>' +
        '<td class="t-exp">×' + r.c4 + '</td>' +
        '<td class="t-exp">×' + r.rocket + '</td>' +
        '<td class="t-exp">×' + r.satchel + '</td>' +
        '<td class="t-exp">×' + r.bean + '</td>' +
        '<td class="t-exp">×' + r.ammo + '</td>' +
      '</tr>');
    });
    if (!html.length) html.push('<tr><td colspan="7" style="color:var(--muted);padding:22px;text-align:center">—</td></tr>');
    tbody.innerHTML = html.join('');
  }

  function renderRaidTargets() {
    const sel = $('#raidTarget');
    if (!sel) return;
    sel.innerHTML = window.RAID_GROUPS.map((g) => {
      const opts = window.RAID_TARGETS.filter((r) => r.g === g).map((r) =>
        '<option value="' + esc(r.id) + '"' + (r.id === ts.raidTargetId ? ' selected' : '') + '>' + esc(L(r.n)) + '</option>'
      ).join('');
      return '<optgroup label="' + esc(t('raid.group.' + g)) + '">' + opts + '</optgroup>';
    }).join('');
  }

  function updateRaidCalc() {
    const target = window.RAID_TARGETS.find((r) => r.id === ts.raidTargetId) || window.RAID_TARGETS[0];
    const exp = $('#raidExplosive') ? $('#raidExplosive').value : 'c4';
    const qtyEl = $('#raidQty');
    let qty = Math.max(1, Math.min(999, Number(qtyEl ? qtyEl.value : 1) || 1));
    if (qtyEl && Number(qtyEl.value) !== qty) qtyEl.value = String(qty);
    const perCount = target[exp] || 0;
    const sulfur = window.RAID_SULFUR[exp] || 0;
    const need = perCount * qty;
    const per = perCount * sulfur;
    const total = need * sulfur;
    const needEl = $('#raidNeed');
    const perEl = $('#raidPer');
    const totalEl = $('#raidTotal');
    if (needEl) needEl.textContent = fmt(need) + ' × ' + t('exp.' + exp);
    if (perEl) perEl.textContent = fmt(per) + ' (' + fmt(perCount) + ' × ' + fmt(sulfur) + ')';
    if (totalEl) totalEl.textContent = fmt(total);
  }

  function selectRaidTarget(id) {
    if (!window.RAID_TARGETS.some((r) => r.id === id)) return;
    ts.raidTargetId = id;
    const sel = $('#raidTarget');
    if (sel) sel.value = id;
    $$('#raidTbody tr[data-raid-row]').forEach((tr) => tr.classList.toggle('on', tr.getAttribute('data-raid-row') === id));
    updateRaidCalc();
  }

  function bindRaidEvents() {
    const groups = $('#raidGroups');
    if (groups) groups.addEventListener('click', (e) => {
      const b = e.target.closest('[data-raid-group]');
      if (!b) return;
      ts.raidGroup = b.getAttribute('data-raid-group');
      renderRaidGroups();
      renderRaidTable();
    });
    const search = $('#raidSearch');
    if (search) search.addEventListener('input', () => { ts.raidSearch = search.value || ''; renderRaidTable(); });
    const tbody = $('#raidTbody');
    if (tbody) tbody.addEventListener('click', (e) => {
      const tr = e.target.closest('tr[data-raid-row]');
      if (tr) selectRaidTarget(tr.getAttribute('data-raid-row'));
    });
    const sel = $('#raidTarget');
    if (sel) sel.addEventListener('change', () => { ts.raidTargetId = sel.value; selectRaidTarget(sel.value); });
    const exp = $('#raidExplosive');
    if (exp) exp.addEventListener('change', updateRaidCalc);
    const qty = $('#raidQty');
    if (qty) qty.addEventListener('input', updateRaidCalc);
    const minus = $('#raidMinus');
    if (minus) minus.addEventListener('click', () => {
      const q = $('#raidQty');
      q.value = String(Math.max(1, (Number(q.value) || 1) - 1));
      updateRaidCalc();
    });
    const plus = $('#raidPlus');
    if (plus) plus.addEventListener('click', () => {
      const q = $('#raidQty');
      q.value = String(Math.min(999, (Number(q.value) || 1) + 1));
      updateRaidCalc();
    });
  }

  /* ================= MONUMENTS ================= */
  function renderMonuments() {
    const grid = $('#monoGrid');
    if (!grid) return;
    const q = ts.monoSearch.trim().toLowerCase();
    const list = window.MONUMENTS.filter((m) => !q || [m.n.ru, m.n.en, m.en, L(m.note)].join(' ').toLowerCase().indexOf(q) !== -1);
    if (!list.length) {
      grid.innerHTML = '<div class="note-box" style="grid-column:1/-1;margin:0">' + esc(t('connect.empty')) + '</div>';
      return;
    }
    let hasStar = false;
    grid.innerHTML = list.map((m) => {
      const cams = m.cams || [];
      if (cams.some((c) => c.indexOf('****') !== -1)) hasStar = true;
      const camHtml = cams.length
        ? '<div class="cam-label">' + esc(t('mono.cams')) + '</div><div class="cam-chips">' + cams.map((c) =>
            '<button type="button" class="cam-chip" data-cam="' + esc(c) + '">' + esc(c) + '</button>'
          ).join('') + '</div>'
        : '';
      return '<article class="mono-card">' +
        '<div class="mono-head"><b>' + esc(L(m.n)) + '</b><small>' + esc(m.en) + '</small>' +
          '<span class="tag ' + (m.card === 'red' ? 'red' : m.card === 'green' ? 'green' : '') + '" style="margin-left:auto">' + esc(t('mono.card.' + m.card)) + '</span>' +
        '</div>' +
        '<p>' + esc(L(m.note)) + '</p>' + camHtml +
      '</article>';
    }).join('') + (hasStar ? '<div class="note-box" style="grid-column:1/-1;margin:0">' + esc(t('mono.starNote')) + '</div>' : '');
  }

  function bindMonumentsEvents() {
    const search = $('#monoSearch');
    if (search) search.addEventListener('input', () => { ts.monoSearch = search.value || ''; renderMonuments(); });
    const grid = $('#monoGrid');
    if (grid) grid.addEventListener('click', (e) => {
      const chip = e.target.closest('[data-cam]');
      if (!chip) return;
      const code = chip.getAttribute('data-cam');
      copyText(code, t('mono.copied', { code }));
    });
  }

  /* ================= CONNECT ERRORS ================= */
  function renderErrors() {
    const wrap = $('#errList');
    const empty = $('#errEmpty');
    if (!wrap) return;
    const q = ts.connSearch.trim().toLowerCase();
    const list = window.CONNECT_ERRORS.filter((e) => {
      if (!q) return true;
      return [e.t, e.cat, e.m.ru, e.m.en, e.f.ru, e.f.en].join(' ').toLowerCase().indexOf(q) !== -1;
    });
    if (empty) empty.classList.toggle('hidden', list.length > 0);
    wrap.innerHTML = list.map((e) =>
      '<div class="err-card">' +
        '<button type="button" class="err-head" aria-expanded="false">' +
          '<span>' + esc(e.t) + '</span>' +
          '<span class="tag ' + (e.cat === 'steam' ? '' : 'red') + ' err-cat">' + esc(t('connect.cat.' + e.cat)) + '</span>' +
          '<svg class="chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="m6 9 6 6 6-6"/></svg>' +
        '</button>' +
        '<div class="err-body">' +
          '<strong>' + esc(t('connect.meaning')) + '</strong><p>' + esc(L(e.m)) + '</p>' +
          '<p><strong>' + esc(t('connect.fix')) + '</strong></p><p>' + esc(L(e.f)) + '</p>' +
        '</div>' +
      '</div>'
    ).join('');
  }

  function bindConnectEvents() {
    const search = $('#connectSearch');
    if (search) search.addEventListener('input', () => { ts.connSearch = search.value || ''; renderErrors(); });
    const wrap = $('#errList');
    if (wrap) wrap.addEventListener('click', (e) => {
      const head = e.target.closest('.err-head');
      if (!head) return;
      const card = head.closest('.err-card');
      const open = card.classList.toggle('open');
      head.setAttribute('aria-expanded', String(open));
    });
  }

  /* ================= RENDER ALL / INIT ================= */
  function renderAll() {
    renderBindCats();
    renderBindsList();
    renderFpsPresets();
    renderRaidGroups();
    renderRaidTargets();
    renderRaidTable();
    updateRaidCalc();
    renderMonuments();
    renderErrors();
    const bf = $('#bindsFaq');
    if (bf) renderFaq(bf);
  }

  function renderFaq(container) {
    const items = window.BIND_FAQ;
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

  function init() {
    bindToolTabs();
    bindBindsEvents();
    bindFpsEvents();
    bindRaidEvents();
    bindMonumentsEvents();
    bindConnectEvents();
    setTool(ts.tool);
  }

  window.PlaidTools = { init, renderAll, state: ts };
})();
