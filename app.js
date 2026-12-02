/* global Calc */
'use strict';

const S = { data: null, quotes: [], tab: 'calc', order: null, lastResult: null, plId: null, verId: null, zoneFilter: '', dirty: {} };
const view = document.getElementById('view');
const UNIT_LABEL = {
  pct: '% trên cước',
  awb: 'đ / vận đơn',
  kg: 'đ / kg (có tối thiểu)',
  kg_zone: 'đ / kg theo zone',
  pkg: 'đ / kiện',
  line: 'đ / dòng hàng',
  pct_value: '% tiền thuế (có tối thiểu)',
};
const MODE_LABEL = {
  list: 'Giá niêm yết UPS',
  cost: 'Giữ nguyên như giá gốc',
  markup: 'Giá gốc + %',
  fixed: 'Số tiền tự đặt',
  free: 'Miễn phí',
};

// ---------- tiện ích
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (n) => (n == null || isNaN(n) ? '' : Math.round(n).toLocaleString('vi-VN'));
const pct = (n) => (n * 100).toFixed(1).replace('.', ',') + '%';
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const clone = (x) => JSON.parse(JSON.stringify(x));
const $ = (sel, el = view) => el.querySelector(sel);
const $$ = (sel, el = view) => [...el.querySelectorAll(sel)];

function toast(text, isErr) {
  const t = document.getElementById('toast');
  t.textContent = text;
  t.className = 'toast' + (isErr ? ' err' : '');
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (t.hidden = true), isErr ? 6000 : 2500);
}

async function api(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Lỗi máy chủ');
  return data;
}

async function saveCollection(name, value, label) {
  try {
    await api('PUT', '/api/' + name, value);
    S.dirty[name === 'price-lists' ? 'priceLists' : name] = false;
    toast('Đã lưu ' + label);
    return true;
  } catch (e) {
    toast('Không lưu được: ' + e.message, true);
    return false;
  }
}

function readFileBase64(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1]);
    r.onerror = () => reject(new Error('Không đọc được file'));
    r.readAsDataURL(file);
  });
}

function pickFile(accept) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.onchange = () => resolve(input.files[0] || null);
    input.click();
  });
}

function zoneOptions(selected, withNone) {
  const opts = withNone ? ['<option value="">— không phục vụ —</option>'] : [];
  for (const z of S.data.zoneKeys) opts.push(`<option value="${z}" ${String(selected) === z ? 'selected' : ''}>Zone ${z}</option>`);
  return opts.join('');
}

function serviceName(key) {
  const s = S.data.services.find((x) => x.key === key);
  return s ? s.name : key;
}

function newOrder() {
  return {
    date: today(),
    customer: '',
    priceListId: (S.data.priceLists[0] || {}).id || '',
    country: '',
    service: 'saver_nondoc',
    envelope: false,
    pieces: [{ w: '', l: '', wd: '', h: '', qty: 1 }],
    extras: {},
    agreedPrice: '',
    sellBase: '',
    sellRate: '',
    markupPct: '',
    surgeSellRate: '',
    note: '',
  };
}

// ---------- điều hướng
document.getElementById('tabs').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-tab]');
  if (!b) return;
  const pending = Object.entries(S.dirty).filter(([, v]) => v).map(([k]) => k);
  if (pending.length && !confirm('Có thay đổi chưa lưu. Vẫn chuyển trang (bỏ thay đổi)?')) return;
  if (pending.length) {
    S.dirty = {};
    return load().then(() => switchTab(b.dataset.tab));
  }
  switchTab(b.dataset.tab);
});

function switchTab(tab) {
  S.tab = tab;
  $$('#tabs button', document).forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  render();
}

window.addEventListener('beforeunload', (e) => {
  if (Object.values(S.dirty).some(Boolean)) {
    e.preventDefault();
    e.returnValue = '';
  }
});

function render() {
  ({ calc: renderCalc, history: renderHistory, pricelists: renderPriceLists, versions: renderVersions, zones: renderZones })[S.tab]();
}

async function load() {
  S.data = await api('GET', '/api/state');
  S.quotes = await api('GET', '/api/quotes');
  if (!S.order) S.order = newOrder();
}

// =====================================================================
// TÍNH GIÁ
// =====================================================================
function renderCalc() {
  const o = S.order;
  const nonAuto = S.data.catalog.filter((c) => !c.auto && !c.detect);
  view.innerHTML = `
  <div class="grid-calc">
    <div class="card">
      <h2>Thông tin đơn</h2>
      <div class="row">
        <label class="f"><span>Ngày gửi</span><input type="date" id="o-date" value="${esc(o.date)}"></label>
        <label class="f"><span>Bảng giá khách</span>
          <select id="o-pl">${S.data.priceLists.map((p) => `<option value="${esc(p.id)}" ${p.id === o.priceListId ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
        </label>
      </div>
      <label class="f"><span>Khách hàng</span><input id="o-customer" value="${esc(o.customer)}" placeholder="Tên khách (không bắt buộc)"></label>
      <label class="f"><span>Nước đến</span>
        <input id="o-country" list="countries" value="${esc(countryLabel(o.country))}" placeholder="Gõ tên hoặc mã nước, vd: US, Nhật, Japan">
        <datalist id="countries">${S.data.zones.map((z) => `<option value="${esc(z.code + ' – ' + z.name)}">`).join('')}</datalist>
      </label>
      <label class="f"><span>Dịch vụ</span>
        <select id="o-service">${S.data.services.map((s) => `<option value="${s.key}" ${s.key === o.service ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select>
      </label>
      <label class="opt" id="env-wrap" ${o.service === 'saver_doc' ? '' : 'hidden'}><input type="checkbox" id="o-envelope" ${o.envelope ? 'checked' : ''}> Dùng UPS Envelope (chứng từ ≤ 0,5 kg)</label>

      <h3>Kiện hàng</h3>
      <table class="pieces">
        <tr class="small muted"><td>Cân (kg)</td><td>Dài (cm)</td><td>Rộng</td><td>Cao</td><td>Số kiện</td><td title="Không đóng thùng carton, hoặc hàng hình trụ (thùng tròn, lốp xe…)">Không<br>carton</td><td></td></tr>
        ${o.pieces.map((p, i) => `
        <tr data-i="${i}">
          <td><input type="number" step="0.01" min="0" data-k="w" value="${esc(p.w)}"></td>
          <td><input type="number" step="1" min="0" data-k="l" value="${esc(p.l)}"></td>
          <td><input type="number" step="1" min="0" data-k="wd" value="${esc(p.wd)}"></td>
          <td><input type="number" step="1" min="0" data-k="h" value="${esc(p.h)}"></td>
          <td><input type="number" step="1" min="1" data-k="qty" value="${esc(p.qty)}"></td>
          <td style="text-align:center"><input type="checkbox" data-k="irregular" ${p.irregular ? 'checked' : ''} title="Không đóng thùng carton / hình trụ"></td>
          <td>${o.pieces.length > 1 ? `<button class="link" data-del="${i}" title="Xóa kiện">✕</button>` : ''}</td>
        </tr>
        <tr><td colspan="7" class="pflag" id="pf-${i}"></td></tr>`).join('')}
      </table>
      <button class="link" id="add-piece">+ Thêm kiện</button>

      <h3>Phụ phí phát sinh</h3>
      <div class="small muted" style="margin-bottom:4px">FSC, surge fee, phí hải quan và phụ phí theo kiện (Additional Handling, Large Package, Over Max) app tự tính. Đánh dấu thêm nếu đơn có:</div>
      ${nonAuto.map((c) => {
        const v = o.extras[c.key];
        if (c.unit === 'pkg' || c.unit === 'line' || c.unit === 'pct_value') {
          const ph = c.unit === 'pkg' ? 'số kiện' : c.unit === 'line' ? 'số dòng' : 'tiền thuế';
          return `<div class="opt"><label for="x-${c.key}">${esc(c.name)}</label><input type="number" min="0" id="x-${c.key}" data-extra="${c.key}" value="${esc(v || '')}" placeholder="${ph}"></div>`;
        }
        return `<div class="opt"><input type="checkbox" id="x-${c.key}" data-extra="${c.key}" ${v ? 'checked' : ''}><label for="x-${c.key}">${esc(c.name)}</label></div>`;
      }).join('')}

      <h3>Giá chốt với khách</h3>
      <label class="f"><span>Nếu đã báo khách giá khác, nhập vào đây để so với giá gốc</span>
        <input type="number" min="0" id="o-agreed" value="${esc(o.agreedPrice)}" placeholder="Để trống = dùng giá theo bảng giá khách">
      </label>
      <label class="f"><span>Ghi chú</span><input id="o-note" value="${esc(o.note)}"></label>
      <div class="actions">
        <button class="btn" id="reset">Làm đơn mới</button>
      </div>
    </div>
    <div>
      <div class="card" id="result"></div>
      <div class="card" style="margin-top:16px" id="compare"></div>
    </div>
    <div class="card setup" id="setup">${setupFormHtml()}</div>
  </div>`;
  bindSetupForm();

  const upd = (fn) => (e) => {
    fn(e);
    updateResult();
  };
  $('#o-date').addEventListener('change', upd((e) => (o.date = e.target.value)));
  $('#o-pl').addEventListener('change', (e) => {
    o.priceListId = e.target.value;
    renderCalc();
  });
  $('#o-customer').addEventListener('input', (e) => (o.customer = e.target.value));
  $('#o-note').addEventListener('input', (e) => (o.note = e.target.value));
  $('#o-country').addEventListener('input', upd((e) => (o.country = parseCountry(e.target.value))));
  $('#o-service').addEventListener('change', upd((e) => {
    o.service = e.target.value;
    $('#env-wrap').hidden = o.service !== 'saver_doc';
  }));
  $('#o-envelope').addEventListener('change', upd((e) => (o.envelope = e.target.checked)));
  $('#o-agreed').addEventListener('input', upd((e) => (o.agreedPrice = e.target.value)));
  $$('.pieces input').forEach((inp) => inp.addEventListener(inp.type === 'checkbox' ? 'change' : 'input', upd((e) => {
    const i = Number(e.target.closest('tr').dataset.i);
    o.pieces[i][e.target.dataset.k] = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
  })));
  $$('[data-del]').forEach((b) => b.addEventListener('click', () => {
    o.pieces.splice(Number(b.dataset.del), 1);
    renderCalc();
  }));
  $('#add-piece').addEventListener('click', () => {
    o.pieces.push({ w: '', l: '', wd: '', h: '', qty: 1 });
    renderCalc();
  });
  $$('[data-extra]').forEach((inp) => inp.addEventListener(inp.type === 'checkbox' ? 'change' : 'input', upd((e) => {
    o.extras[e.target.dataset.extra] = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
  })));
  $('#reset').addEventListener('click', () => {
    S.order = newOrder();
    renderCalc();
  });
  updateResult();
}

function countryLabel(code) {
  const z = S.data.zones.find((x) => x.code === code);
  return z ? z.code + ' – ' + z.name : code || '';
}

function parseCountry(text) {
  const t = text.trim();
  if (!t) return '';
  const code = t.split(' – ')[0].trim().toUpperCase();
  if (S.data.zones.some((z) => z.code === code)) return code;
  const low = t.toLowerCase();
  const hit = S.data.zones.filter((z) => z.name.toLowerCase().includes(low));
  return hit.length === 1 ? hit[0].code : '';
}

function updateResult() {
  const o = S.order;
  const box = $('#result');
  if (!o.country) {
    box.innerHTML = `<h2>Kết quả</h2><p class="muted">Chọn nước đến và nhập cân nặng để xem giá.</p>`;
    $('#compare').innerHTML = '';
    S.lastResult = null;
    renderSetup(null);
    return;
  }
  const r = Calc.calcQuote(S.data, o);
  S.lastResult = r;
  renderPieceFlags(r);
  renderSetup(r);
  const msgs = r.errors.map((m) => `<div class="msg err">${esc(m)}</div>`).join('') + r.warnings.map((m) => `<div class="msg warn">⚠ ${esc(m)}</div>`).join('');
  if (r.errors.length || r.sellTotal == null) {
    box.innerHTML = `<h2>Kết quả</h2>${msgs}`;
    renderCompare();
    return;
  }
  const good = r.profit >= 0;
  const wt = r.weights;
  const wtxt = `Cân thật ${num(wt.actual)} kg · UPS tính: quy đổi ${num(wt.dim)} kg (÷${wt.divisor}) → <b>${num(wt.rounded)} kg</b>`
    + (wt.sellDivisor !== wt.divisor ? ` · Bán khách: quy đổi ${num(wt.sellDim)} kg (÷${wt.sellDivisor}) → <b>${num(wt.sellRounded)} kg</b>` : '');
  box.innerHTML = `
    <h2>Kết quả <span class="badge ${good ? 'good' : 'bad'}">${good ? 'LÃI' : 'LỖ'}</span></h2>
    <div class="summary">
      <div class="stat"><div class="k">Giá gốc UPS</div><div class="v">${fmt(r.costTotal)}</div></div>
      <div class="stat"><div class="k">Giá bán khách${r.usingAgreed ? ' (giá chốt)' : ''}</div><div class="v">${fmt(r.sellTotal)}</div></div>
      <div class="stat ${good ? 'good' : 'bad'}"><div class="k">${good ? 'Lãi' : 'Lỗ'} (${pct(r.margin)} giá bán)</div><div class="v">${good ? '' : '−'}${fmt(Math.abs(r.profit))}</div></div>
    </div>
    <div class="small muted" style="margin-bottom:8px">
      ${esc(r.country.name)} · ${esc(r.serviceName)} · <b>Zone ${esc(r.zone)}</b> · ${wtxt}<br>
      Giá gốc: ${esc(r.version.name)} (từ ${esc(r.version.effectiveFrom)}) · Bảng giá khách: ${esc(r.priceListName)}
    </div>
    ${msgs}
    <table>
      <tr><th>Hạng mục</th><th class="num">Giá gốc</th><th class="num">Giá bán</th><th class="num">Chênh lệch</th></tr>
      ${r.lines.map((l) => `
        <tr>
          <td>${esc(l.name)}${l.reason ? `<div class="detail">${esc(l.reason)}</div>` : ''}${l.costDetail || l.sellDetail ? `<div class="detail">${esc(l.costDetail)}${l.costDetail && l.sellDetail ? ' | bán: ' : ''}${esc(l.sellDetail)}</div>` : ''}</td>
          <td class="num">${fmt(l.cost)}</td><td class="num">${fmt(l.sell)}</td>
          <td class="num ${l.sell - l.cost < 0 ? 'neg' : ''}">${fmt(l.sell - l.cost)}</td>
        </tr>`).join('')}
      ${r.usingAgreed ? `<tr><td>Giá theo bảng giá khách</td><td></td><td class="num">${fmt(r.suggestedSell)}</td><td></td></tr>` : ''}
      <tr class="total"><td>Tổng (chưa VAT)</td><td class="num">${fmt(r.costTotal)}</td><td class="num">${fmt(r.sellTotal)}</td><td class="num ${good ? 'pos' : 'neg'}">${fmt(r.profit)}</td></tr>
      ${r.vatPct || r.costVatPct ? `<tr><td>Gồm VAT <span class="small muted">(gốc ${r.costVatPct}% · bán ${r.vatPct}%)</span></td><td class="num">${fmt(r.costWithVat)}</td><td class="num">${fmt(r.sellWithVat)}</td><td class="num small muted">${fmt(r.sellWithVat - r.costWithVat)}</td></tr>` : ''}
    </table>
    <div class="actions"><button class="btn primary" id="save-quote">Lưu báo giá</button><button class="btn" id="copy-quote">Chép nội dung báo khách</button></div>`;
  $('#save-quote').addEventListener('click', saveQuote);
  $('#copy-quote').addEventListener('click', copyQuote);
  renderCompare();
}

// ---------- Khung "Thiết lập giá bán" (bên phải màn Tính giá)
function currentPl() {
  return S.data.priceLists.find((p) => p.id === S.order.priceListId);
}

function setupFormHtml() {
  const o = S.order;
  const pl = currentPl();
  if (!pl) return '<p class="muted">Chưa có bảng giá khách.</p>';
  const fsc = (pl.surcharges || {}).fsc || { mode: 'cost', value: 0 };
  return `
    <h2>Thiết lập giá bán</h2>
    <fieldset><legend>Riêng đơn này</legend>
      <label class="f"><span>Cước bán (đ/kg)</span><input type="number" min="0" id="s-base" value="${esc(o.sellRate || '')}" placeholder="theo bảng giá"></label>
      <div class="small muted" id="s-base-total" style="margin:-4px 0 8px"></div>
      <label class="f"><span>hoặc % cộng thêm trên giá UPS</span><input type="number" id="s-pct" value="${esc(o.markupPct ?? '')}" placeholder="theo bảng giá"></label>
      <label class="f"><span>Surge fee bán khách (đ/kg)</span><input type="number" min="0" step="1000" id="s-surge" value="${esc(o.surgeSellRate || '')}" placeholder="như giá gốc"></label>
      <div class="small muted">Để trống = dùng bảng giá "${esc(pl.name)}". Ô cước bán được ưu tiên hơn ô %. Surge nhập ở đây chỉ đổi giá bán, giá gốc UPS giữ nguyên.</div>
      <div id="s-savepct"></div>
    </fieldset>
    <fieldset><legend>Bảng giá "${esc(pl.name)}" <span class="small">(tự lưu)</span></legend>
      <label class="f"><span>Cân quy đổi bán khách: D×R×C chia</span><input type="number" min="1000" step="500" id="s-dim" value="${esc(pl.dimDivisor || '')}" placeholder="như UPS"></label>
      <label class="f"><span>FSC thu khách</span>
        <select id="s-fsc">
          <option value="cost" ${fsc.mode === 'cost' ? 'selected' : ''}>Bằng % mình trả (FSC UPS × 50%)</option>
          <option value="list" ${fsc.mode === 'list' ? 'selected' : ''}>Đủ % UPS công bố</option>
          <option value="fixed" ${fsc.mode === 'fixed' ? 'selected' : ''}>% tự đặt</option>
          <option value="free" ${fsc.mode === 'free' ? 'selected' : ''}>Không thu</option>
        </select>
      </label>
      <label class="f" id="s-fscv-wrap" ${fsc.mode === 'fixed' ? '' : 'hidden'}><span>% FSC thu khách</span><input type="number" step="0.01" id="s-fscv" value="${esc(fsc.value || '')}"></label>
      <div class="small muted">Phụ phí khác: giữ nguyên đơn giá như giá gốc, tính trên cân bán. Muốn đổi → tab "Bảng giá khách".</div>
    </fieldset>
    <div id="setup-sum"></div>`;
}

function bindSetupForm() {
  const o = S.order;
  const pl = currentPl();
  if (!pl) return;
  $('#s-base').addEventListener('input', (e) => {
    o.sellRate = e.target.value;
    o.sellBase = '';
    updateResult();
  });
  $('#s-pct').addEventListener('input', (e) => {
    o.markupPct = e.target.value;
    updateResult();
  });
  $('#s-surge').addEventListener('input', (e) => {
    o.surgeSellRate = e.target.value;
    updateResult();
  });
  let timer;
  const autosave = () => {
    clearTimeout(timer);
    timer = setTimeout(() => saveCollection('price-lists', S.data.priceLists, `bảng giá "${pl.name}"`), 600);
  };
  $('#s-dim').addEventListener('input', (e) => {
    const v = Number(e.target.value);
    if (e.target.value && v < 1000) return;
    if (v) pl.dimDivisor = v;
    else delete pl.dimDivisor;
    updateResult();
    autosave();
  });
  $('#s-fsc').addEventListener('change', (e) => {
    pl.surcharges.fsc = { ...(pl.surcharges.fsc || {}), mode: e.target.value };
    $('#s-fscv-wrap').hidden = e.target.value !== 'fixed';
    updateResult();
    autosave();
  });
  $('#s-fscv').addEventListener('input', (e) => {
    pl.surcharges.fsc = { ...(pl.surcharges.fsc || {}), value: Number(e.target.value) || 0 };
    updateResult();
    autosave();
  });
}

function renderSetup(r) {
  const sum = document.getElementById('setup-sum');
  if (!sum) return;
  const pctIn = document.getElementById('s-pct');
  const baseIn = document.getElementById('s-base');
  const saveBox = document.getElementById('s-savepct');
  if (!r || r.errors.length || r.sellTotal == null) {
    sum.innerHTML = '<p class="muted small">Nhập nước đến và cân nặng để xem tổng quan giá bán.</p>';
    saveBox.innerHTML = '';
    return;
  }
  const kgSell = r.weights.sellRounded;
  const upsRate = r.costAtSell / kgSell;
  pctIn.placeholder = `theo bảng giá: ${r.plPct}%`;
  document.getElementById('s-surge').placeholder = `như giá gốc: ${fmt(r.surgeCostRate || 0)}`;
  baseIn.placeholder = `theo bảng giá: ${fmt(r.suggestedBase / kgSell)}`;
  const baseLine = r.lines.find((l) => l.key === 'base');
  document.getElementById('s-base-total').innerHTML =
    `Giá UPS: ${fmt(upsRate)}/kg · Đang bán: <b>${fmt(baseLine.sell / kgSell)}/kg × ${num(kgSell)} kg = ${fmt(baseLine.sell)}</b>`;

  // % tương ứng với cước đang bán → cho phép lưu làm mặc định của bảng giá (dịch vụ + zone)
  const effPct = r.costAtSell ? (baseLine.sell / r.costAtSell - 1) * 100 : 0;
  const custom = Number(S.order.sellRate) > 0 || Number(S.order.sellBase) > 0 || (S.order.markupPct !== '' && S.order.markupPct != null);
  saveBox.innerHTML = custom
    ? `<button class="btn" id="s-save-pct" style="margin-top:8px;width:100%">Lưu ${effPct.toFixed(2).replace('.', ',')}% làm giá bán cho ${esc(r.serviceName)} · Zone ${esc(r.zone)}</button>`
    : '';
  if (custom) {
    document.getElementById('s-save-pct').addEventListener('click', async () => {
      const pl = currentPl();
      pl.base.pct = pl.base.pct || {};
      pl.base.pct[r.service] = pl.base.pct[r.service] || {};
      pl.base.pct[r.service][r.zone] = Math.round(effPct * 100) / 100;
      if (await saveCollection('price-lists', S.data.priceLists, `bảng giá "${pl.name}"`)) {
        S.order.sellBase = '';
        S.order.sellRate = '';
        S.order.markupPct = '';
        renderCalc();
      }
    });
  }

  const get = (k) => r.lines.filter((l) => l.key === k).reduce((s, l) => s + l.sell, 0);
  const base = get('base');
  const fsc = get('fsc');
  const round = get('rounding');
  const other = r.lines.filter((l) => !['base', 'fsc', 'rounding'].includes(l.key)).reduce((s, l) => s + l.sell, 0);
  const good = r.profit >= 0;
  const kg = r.weights.sellRounded;
  sum.innerHTML = `
    <h3 style="margin-top:4px">Tổng quan giá bán</h3>
    <table class="sumtbl">
      <tr><td>Cước bán <span class="small muted">(${num(kg)} kg · ${fmt(base / kg)}/kg)</span></td><td class="num">${fmt(base)}</td></tr>
      <tr><td>Phụ phí</td><td class="num">${fmt(other)}</td></tr>
      <tr><td>FSC</td><td class="num">${fmt(fsc)}</td></tr>
      ${round ? `<tr><td>Làm tròn</td><td class="num">${fmt(round)}</td></tr>` : ''}
      ${r.usingAgreed ? `<tr><td>Giá chốt với khách</td><td class="num">${fmt(r.sellTotal)}</td></tr>` : ''}
    </table>
    <div class="stat" style="margin-top:10px"><div class="k">Giá bán chưa VAT</div><div class="v">${fmt(r.sellTotal)}</div></div>
    <div class="stat" style="margin-top:8px"><div class="k">Khách trả gồm VAT ${r.vatPct}%</div><div class="v">${fmt(r.sellWithVat)}</div></div>
    <div class="stat ${good ? 'good' : 'bad'}" style="margin-top:8px"><div class="k">${good ? 'Lãi' : 'Lỗ'} · ${pct(r.margin)} giá bán</div><div class="v">${good ? '' : '−'}${fmt(Math.abs(r.profit))}</div></div>`;
}

const FLAG_LABEL ={ om: 'Over Max', lp: 'Large Package', ah: 'Additional Handling' };
function renderPieceFlags(r) {
  (r.pieceChecks || []).forEach((c, i) => {
    const cell = document.getElementById('pf-' + i);
    if (!cell) return;
    if (!c.flags || !c.flags.length) {
      cell.innerHTML = '';
      return;
    }
    const extra = c.flags.includes('lp') && c.billable > Math.max(c.w, c.dim) ? ` <span class="small muted">· tính cước ${num(c.billable)} kg</span>` : '';
    cell.innerHTML = c.flags
      .map((f) => `<span class="badge ${f === 'om' ? 'bad' : 'warnb'}">${FLAG_LABEL[f]}</span> <span class="small muted">${esc(c.reasons[f].join(', '))}</span>`)
      .join('<br>') + extra;
  });
}

function num(n) {
  return (Math.round(n * 100) / 100).toLocaleString('vi-VN');
}

function renderCompare() {
  const o = S.order;
  const rows = S.data.services.map((s) => {
    const r = Calc.calcQuote(S.data, { ...o, service: s.key, agreedPrice: '', sellBase: '', sellRate: '' });
    if (r.errors.length) return `<tr><td>${esc(s.name)}</td><td colspan="4" class="muted small">${esc(r.errors[0])}</td></tr>`;
    return `<tr${s.key === o.service ? ' style="font-weight:600"' : ''}><td><button class="link" data-svc="${s.key}">${esc(s.name)}</button> <span class="small muted">zone ${esc(r.zone)}</span></td>
      <td class="num">${fmt(r.costTotal)}</td><td class="num">${fmt(r.sellTotal)}</td>
      <td class="num ${r.profit < 0 ? 'neg' : 'pos'}">${fmt(r.profit)}</td><td class="num">${pct(r.margin)}</td></tr>`;
  });
  $('#compare').innerHTML = `<h2>So sánh các dịch vụ</h2>
    <table><tr><th>Dịch vụ</th><th class="num">Giá gốc</th><th class="num">Giá bán</th><th class="num">Lãi/Lỗ</th><th class="num">%</th></tr>${rows.join('')}</table>`;
  $$('[data-svc]', $('#compare')).forEach((b) => b.addEventListener('click', () => {
    o.service = b.dataset.svc;
    renderCalc();
  }));
}

async function saveQuote() {
  const r = S.lastResult;
  const o = S.order;
  try {
    const q = await api('POST', '/api/quotes', {
      order: clone(o),
      summary: {
        customer: o.customer, date: o.date, country: r.country.code, countryName: r.country.name,
        service: r.service, serviceName: r.serviceName, zone: r.zone, weight: r.weights.rounded,
        cost: r.costTotal, sell: r.sellTotal, profit: r.profit, margin: r.margin,
        costWithVat: r.costWithVat, sellWithVat: r.sellWithVat,
        priceList: r.priceListName, version: r.version.name, note: o.note,
      },
      lines: r.lines,
    });
    S.quotes.unshift(q);
    toast('Đã lưu báo giá');
  } catch (e) {
    toast('Không lưu được: ' + e.message, true);
  }
}

function copyQuote() {
  const r = S.lastResult;
  const lines = r.lines.filter((l) => l.sell).map((l) => `- ${l.name}: ${fmt(l.sell)} đ`);
  const text = [
    `BÁO GIÁ VẬN CHUYỂN UPS${S.order.customer ? ' – ' + S.order.customer : ''}`,
    `Tuyến: Việt Nam → ${r.country.name}`,
    `Dịch vụ: ${r.serviceName}`,
    `Cân nặng tính cước: ${num(r.weights.rounded)} kg`,
    ...(r.usingAgreed ? [] : lines),
    `Tổng cộng: ${fmt(r.sellTotal)} đ${r.vatPct ? ` (chưa VAT; gồm VAT ${r.vatPct}%: ${fmt(r.sellWithVat)} đ)` : ''}`,
  ].join('\n');
  navigator.clipboard.writeText(text).then(() => toast('Đã chép – dán vào Zalo/email để gửi khách'), () => toast('Không chép được', true));
}

// =====================================================================
// LỊCH SỬ
// =====================================================================
function renderHistory() {
  const f = S.historyFilter || 'all';
  const list = S.quotes.filter((q) => f === 'all' || (f === 'loss' ? q.summary.profit < 0 : q.summary.profit >= 0));
  const sum = (k) => list.reduce((s, q) => s + (q.summary[k] || 0), 0);
  view.innerHTML = `
  <div class="card">
    <div class="row" style="align-items:center;margin-bottom:10px">
      <h2 style="margin:0">Lịch sử báo giá (${list.length})</h2>
      <div style="flex:0 0 auto" class="row">
        <select id="h-filter" style="width:auto">
          <option value="all" ${f === 'all' ? 'selected' : ''}>Tất cả</option>
          <option value="loss" ${f === 'loss' ? 'selected' : ''}>Chỉ đơn lỗ</option>
          <option value="profit" ${f === 'profit' ? 'selected' : ''}>Chỉ đơn lãi</option>
        </select>
        <button class="btn" id="h-csv">Xuất Excel (CSV)</button>
      </div>
    </div>
    ${list.length ? `
    <div class="scroll"><table>
      <tr><th>Ngày gửi</th><th>Khách</th><th>Nước</th><th>Dịch vụ</th><th class="num">Kg</th><th class="num">Giá gốc</th><th class="num">Giá bán</th><th class="num">Lãi/Lỗ</th><th class="num">%</th><th></th></tr>
      ${list.map((q) => { const s = q.summary; return `
      <tr>
        <td>${esc(s.date)}</td><td>${esc(s.customer)}</td><td>${esc(s.countryName)} <span class="small muted">z${esc(s.zone)}</span></td>
        <td>${esc(s.serviceName)}</td><td class="num">${num(s.weight)}</td>
        <td class="num">${fmt(s.cost)}</td><td class="num">${fmt(s.sell)}</td>
        <td class="num ${s.profit < 0 ? 'neg' : 'pos'}">${fmt(s.profit)}</td><td class="num">${pct(s.margin)}</td>
        <td style="white-space:nowrap"><button class="link" data-open="${q.id}">Mở</button><button class="link danger" data-rm="${q.id}">Xóa</button></td>
      </tr>`; }).join('')}
      <tr class="total"><td colspan="5">Tổng</td><td class="num">${fmt(sum('cost'))}</td><td class="num">${fmt(sum('sell'))}</td><td class="num ${sum('profit') < 0 ? 'neg' : 'pos'}">${fmt(sum('profit'))}</td><td></td><td></td></tr>
    </table></div>` : '<p class="muted">Chưa có báo giá nào được lưu.</p>'}
  </div>`;
  $('#h-filter').addEventListener('change', (e) => {
    S.historyFilter = e.target.value;
    renderHistory();
  });
  $('#h-csv').addEventListener('click', () => exportCsv(list));
  $$('[data-open]').forEach((b) => b.addEventListener('click', () => {
    const q = S.quotes.find((x) => x.id === b.dataset.open);
    S.order = { ...newOrder(), ...clone(q.order) };
    switchTab('calc');
  }));
  $$('[data-rm]').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm('Xóa báo giá này?')) return;
    await api('DELETE', '/api/quotes/' + b.dataset.rm);
    S.quotes = S.quotes.filter((x) => x.id !== b.dataset.rm);
    renderHistory();
  }));
}

function exportCsv(list) {
  const head = ['Ngày gửi', 'Khách', 'Mã nước', 'Nước', 'Dịch vụ', 'Zone', 'Kg tính cước', 'Giá gốc (chưa VAT)', 'Giá bán (chưa VAT)', 'Lãi/Lỗ', '% lãi', 'Giá gốc gồm VAT', 'Giá bán gồm VAT', 'Bảng giá khách', 'Giá gốc áp dụng', 'Ghi chú', 'Lưu lúc'];
  const rows = list.map((q) => {
    const s = q.summary;
    return [s.date, s.customer, s.country, s.countryName, s.serviceName, s.zone, s.weight, Math.round(s.cost), Math.round(s.sell), Math.round(s.profit), (s.margin * 100).toFixed(1), Math.round(s.costWithVat || 0), Math.round(s.sellWithVat || 0), s.priceList, s.version, s.note, q.savedAt];
  });
  const csv = [head, ...rows].map((r) => r.map((c) => `"${String(c == null ? '' : c).replace(/"/g, '""')}"`).join(',')).join('\r\n');
  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `bao-gia-${today()}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

// =====================================================================
// BẢNG GIÁ KHÁCH
// =====================================================================
function renderPriceLists() {
  const lists = S.data.priceLists;
  if (!lists.find((p) => p.id === S.plId)) S.plId = (lists[0] || {}).id;
  const pl = lists.find((p) => p.id === S.plId);
  const ver = Calc.pickVersion(S.data.versions, today()) || S.data.versions[0];
  view.innerHTML = `
  <div class="grid-side">
    <div>
      <div class="list">${lists.map((p) => `<button data-pl="${esc(p.id)}" class="${p.id === S.plId ? 'active' : ''}">${esc(p.name)}<small>${esc(p.note || '')}</small></button>`).join('')}</div>
      <div class="actions"><button class="btn" id="pl-new">+ Bảng mới</button>${pl ? '<button class="btn" id="pl-dup">Nhân bản</button>' : ''}</div>
    </div>
    <div class="card">${pl ? priceListEditor(pl, ver) : '<p class="muted">Chưa có bảng giá nào.</p>'}</div>
  </div>`;
  $$('[data-pl]').forEach((b) => b.addEventListener('click', () => {
    S.plId = b.dataset.pl;
    renderPriceLists();
  }));
  $('#pl-new').addEventListener('click', () => {
    const name = prompt('Tên bảng giá mới (vd: Khách VIP, Đại lý A):');
    if (!name) return;
    const base = clone(lists[0] || {});
    const p = { ...base, id: 'pl-' + Date.now().toString(36), name, note: '' };
    lists.push(p);
    S.plId = p.id;
    S.dirty.priceLists = true;
    renderPriceLists();
  });
  if (!pl) return;
  $('#pl-dup').addEventListener('click', () => {
    const p = { ...clone(pl), id: 'pl-' + Date.now().toString(36), name: pl.name + ' (bản sao)' };
    lists.push(p);
    S.plId = p.id;
    S.dirty.priceLists = true;
    renderPriceLists();
  });
  bindPriceListEditor(pl);
}

function priceListEditor(pl, ver) {
  const b = pl.base;
  b.pct = b.pct || {};
  b.tables = b.tables || {};
  const zk = S.data.zoneKeys;
  return `
    <div class="row" style="align-items:center"><h2 style="margin:0">${esc(pl.name)}</h2>
      <div style="flex:0 0 auto">${S.dirty.priceLists ? '<span class="dirty">● Chưa lưu</span> ' : ''}<button class="btn primary" id="pl-save">Lưu bảng giá</button> <button class="btn danger" id="pl-del">Xóa</button></div></div>
    <div class="row" style="margin-top:12px">
      <label class="f"><span>Tên bảng giá</span><input data-f="name" value="${esc(pl.name)}"></label>
      <label class="f"><span>Ghi chú</span><input data-f="note" value="${esc(pl.note || '')}"></label>
    </div>
    <div class="row">
      <label class="f"><span>Làm tròn giá bán lên bội số (đ)</span><input type="number" min="0" data-f="roundTo" value="${esc(pl.roundTo)}"></label>
      <label class="f"><span>VAT thu khách (%)</span><input type="number" min="0" data-f="vatPct" value="${esc(pl.vatPct)}"></label>
      <label class="f"><span>Cân quy đổi bán: chia</span><input type="number" min="1000" data-f="dimDivisor" value="${esc(pl.dimDivisor || '')}" placeholder="như UPS"></label>
      <label class="f"><span>Phí dịch vụ cố định / vận đơn (đ)</span><input type="number" min="0" data-fb="fixedPerAwb" value="${esc(b.fixedPerAwb || 0)}"></label>
    </div>

    <h3>1. Cước vận chuyển</h3>
    <div class="opt"><input type="radio" name="bm" id="bm-markup" value="markup" ${b.mode !== 'table' ? 'checked' : ''}><label for="bm-markup">Giá gốc UPS cộng thêm %</label></div>
    <div class="opt"><input type="radio" name="bm" id="bm-table" value="table" ${b.mode === 'table' ? 'checked' : ''}><label for="bm-table">Dùng bảng giá bán riêng (nhập từ Excel cùng mẫu UPS)</label></div>
    ${b.mode !== 'table' ? `
      <label class="f" style="max-width:260px;margin-top:8px"><span>% cộng thêm mặc định</span><input type="number" data-fb="defaultPct" value="${esc(b.defaultPct)}"></label>
      <div class="small muted">Muốn zone nào khác mặc định thì nhập vào ô bên dưới, để trống = dùng mặc định.</div>
      <div class="scroll" style="margin-top:6px"><table class="zone-grid">
        <tr><th style="text-align:left">Dịch vụ</th>${zk.map((z) => `<th>Z${z}</th>`).join('')}</tr>
        ${S.data.services.map((s) => `<tr><td style="text-align:left;white-space:nowrap">${esc(s.name)}</td>${zk.map((z) => `<td><input type="number" data-pz="${s.key}|${z}" value="${esc(((b.pct[s.key] || {})[z]) ?? '')}" placeholder="${esc(b.defaultPct)}"></td>`).join('')}</tr>`).join('')}
      </table></div>` : `
      <table style="margin-top:8px"><tr><th>Dịch vụ</th><th>Bảng giá bán</th></tr>
        ${S.data.services.map((s) => { const t = b.tables[s.key]; return `<tr><td>${esc(s.name)}</td><td>${t ? `<span class="badge good">Có</span> ${t.steps.length} mức cân, ${t.bands.length} khung/kg` : '<span class="badge bad">Chưa có</span>'}</td></tr>`; }).join('')}
      </table>
      <div class="actions"><button class="btn" id="pl-import">Nhập bảng giá bán từ Excel…</button></div>
      <div class="small muted">File Excel phải cùng bố cục với file giá gốc UPS (tiêu đề "Express Saver Non-Document Rates", dòng "(kg) 1 2 3 …").</div>`}

    <h3>2. Phụ phí thu khách</h3>
    <div class="small muted" style="margin-bottom:6px">Giá gốc lấy từ giai đoạn: <b>${esc(ver ? ver.name : '—')}</b>. "Giá niêm yết UPS" = mức UPS công bố, trước khi SDS chiết khấu.</div>
    <div class="scroll"><table>
      <tr><th>Phụ phí</th><th>Đơn vị</th><th>Giá gốc hiện tại</th><th>Thu khách theo</th><th>Giá trị</th></tr>
      ${S.data.catalog.map((c) => {
        const rule = pl.surcharges[c.key] || { mode: 'list', value: 0 };
        const needValue = rule.mode === 'markup' || rule.mode === 'fixed';
        const valHint = rule.mode === 'markup' ? '%' : c.unit === 'pct' ? '%' : c.unit === 'pct_value' ? '%' : 'đ';
        return `<tr>
          <td>${esc(c.name)}</td><td class="small muted">${esc(UNIT_LABEL[c.unit])}</td>
          <td class="small">${esc(costHint(c, ver))}</td>
          <td><select data-sm="${c.key}">${Object.entries(MODE_LABEL).map(([k, v]) => `<option value="${k}" ${rule.mode === k ? 'selected' : ''}>${v}</option>`).join('')}</select></td>
          <td>${needValue ? `<div class="row" style="align-items:center"><input type="number" class="w-num" data-sv="${c.key}" value="${esc(rule.value)}"> <span class="small muted" style="flex:0">${valHint}</span></div>` : ''}</td>
        </tr>`;
      }).join('')}
    </table></div>`;
}

function costHint(c, ver) {
  if (!ver) return '';
  const p = ver.surcharges[c.key] || {};
  const d = Number(p.discount) || 0;
  if (c.unit === 'kg_zone') {
    const vals = Object.values(p.byZone || {}).filter((x) => Number(x));
    return vals.length ? `theo zone, giảm ${d}%` : 'chưa nhập';
  }
  const a = Number(p.amount) || 0;
  const unit = c.unit === 'pct' || c.unit === 'pct_value' ? '%' : 'đ';
  if (d >= 100) return `Miễn 100% (niêm yết ${fmt(a)}${unit})`;
  const net = a * (1 - d / 100);
  return `${unit === '%' ? net.toFixed(2) : fmt(net)}${unit}${d ? ` (niêm yết ${fmt(a)}${unit} − ${d}%)` : ''}`;
}

function bindPriceListEditor(pl) {
  const mark = () => {
    S.dirty.priceLists = true;
  };
  $$('[data-f]').forEach((i) => i.addEventListener('input', () => {
    const k = i.dataset.f;
    pl[k] = i.type === 'number' ? Number(i.value) : i.value;
    mark();
  }));
  $$('[data-fb]').forEach((i) => i.addEventListener('input', () => {
    pl.base[i.dataset.fb] = Number(i.value);
    mark();
  }));
  $$('input[name=bm]').forEach((i) => i.addEventListener('change', () => {
    pl.base.mode = i.value;
    mark();
    renderPriceLists();
  }));
  $$('[data-pz]').forEach((i) => i.addEventListener('input', () => {
    const [svc, z] = i.dataset.pz.split('|');
    pl.base.pct[svc] = pl.base.pct[svc] || {};
    if (i.value === '') delete pl.base.pct[svc][z];
    else pl.base.pct[svc][z] = Number(i.value);
    mark();
  }));
  $$('[data-sm]').forEach((s) => s.addEventListener('change', () => {
    const k = s.dataset.sm;
    pl.surcharges[k] = { ...(pl.surcharges[k] || {}), mode: s.value };
    mark();
    renderPriceLists();
  }));
  $$('[data-sv]').forEach((i) => i.addEventListener('input', () => {
    pl.surcharges[i.dataset.sv].value = Number(i.value);
    mark();
  }));
  $('#pl-save').addEventListener('click', async () => {
    if (await saveCollection('price-lists', S.data.priceLists, 'bảng giá khách')) renderPriceLists();
  });
  $('#pl-del').addEventListener('click', async () => {
    if (S.data.priceLists.length <= 1) return toast('Phải giữ lại ít nhất 1 bảng giá', true);
    if (!confirm(`Xóa bảng giá "${pl.name}"?`)) return;
    S.data.priceLists = S.data.priceLists.filter((p) => p.id !== pl.id);
    if (S.order.priceListId === pl.id) S.order.priceListId = S.data.priceLists[0].id;
    await saveCollection('price-lists', S.data.priceLists, 'bảng giá khách');
    renderPriceLists();
  });
  const imp = $('#pl-import');
  if (imp) imp.addEventListener('click', async () => {
    const f = await pickFile('.xlsx,.xls');
    if (!f) return;
    try {
      const parsed = await api('POST', '/api/parse-excel', { base64: await readFileBase64(f) });
      pl.base.tables = parsed.tables;
      mark();
      toast(`Đã đọc ${Object.keys(parsed.tables).length} bảng giá bán – bấm "Lưu bảng giá"`);
      renderPriceLists();
    } catch (e) {
      toast(e.message, true);
    }
  });
}

// =====================================================================
// GIÁ GỐC UPS (theo giai đoạn)
// =====================================================================
function renderVersions() {
  const vers = [...S.data.versions].sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? 1 : -1));
  if (!vers.find((v) => v.id === S.verId)) S.verId = (Calc.pickVersion(vers, today()) || vers[0] || {}).id;
  const v = vers.find((x) => x.id === S.verId);
  const active = Calc.pickVersion(vers, today());
  view.innerHTML = `
  <div class="grid-side">
    <div>
      <div class="list">${vers.map((x) => `<button data-ver="${esc(x.id)}" class="${x.id === S.verId ? 'active' : ''}">${esc(x.name)}<small>Từ ${esc(x.effectiveFrom)}${active && x.id === active.id ? ' · đang áp dụng' : ''}</small></button>`).join('')}</div>
      <div class="actions" style="flex-direction:column">
        ${v ? '<button class="btn" id="v-copy">+ Giai đoạn mới (chép từ bản đang chọn)</button>' : ''}
        <button class="btn" id="v-import">+ Nhập giai đoạn mới từ Excel UPS…</button>
      </div>
      <p class="small muted">Mỗi đơn tự lấy giai đoạn có "hiệu lực từ" gần nhất, không sau ngày gửi.</p>
    </div>
    <div class="card">${v ? versionEditor(v) : '<p class="muted">Chưa có giá gốc. Bấm "Nhập giai đoạn mới từ Excel UPS".</p>'}</div>
  </div>`;
  $$('[data-ver]').forEach((b) => b.addEventListener('click', () => {
    S.verId = b.dataset.ver;
    renderVersions();
  }));
  $('#v-import').addEventListener('click', importVersion);
  if (!v) return;
  $('#v-copy').addEventListener('click', () => {
    const d = prompt('Giai đoạn mới có hiệu lực từ ngày (YYYY-MM-DD):', today());
    if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return;
    const n = { ...clone(v), id: 'v-' + d + '-' + Date.now().toString(36), name: 'UPS từ ' + d, effectiveFrom: d };
    S.data.versions.push(n);
    S.verId = n.id;
    S.dirty.versions = true;
    renderVersions();
  });
  bindVersionEditor(v);
}

function versionEditor(v) {
  const zk = S.data.zoneKeys;
  const svc = S.verSvc && v.tables[S.verSvc] ? S.verSvc : Object.keys(v.tables)[0];
  S.verSvc = svc;
  const t = v.tables[svc];
  return `
    <div class="row" style="align-items:center"><h2 style="margin:0">${esc(v.name)}</h2>
      <div style="flex:0 0 auto">${S.dirty.versions || S.dirty.catalog ? '<span class="dirty">● Chưa lưu</span> ' : ''}<button class="btn primary" id="v-save">Lưu giá gốc</button> <button class="btn danger" id="v-del">Xóa giai đoạn</button></div></div>
    <div class="row" style="margin-top:12px">
      <label class="f"><span>Tên giai đoạn</span><input data-vf="name" value="${esc(v.name)}"></label>
      <label class="f"><span>Hiệu lực từ ngày</span><input type="date" data-vf="effectiveFrom" value="${esc(v.effectiveFrom)}"></label>
      <label class="f"><span>Hệ số quy đổi (Dim)</span><input type="number" data-vf="dimDivisor" value="${esc(v.dimDivisor)}"></label>
      <label class="f"><span>VAT giá gốc (%)</span><input type="number" data-vf="vatPct" value="${esc(v.vatPct ?? 0)}"></label>
    </div>
    <div class="small muted">Công thức giá gốc: [(cước + surge × kg) × (1 + FSC) + phí hải quan] × (1 + VAT). FSC thực trả = % UPS công bố × (1 − chiết khấu).</div>
    ${v.note ? `<div class="small muted">Ghi chú file UPS: ${esc(v.note)}</div>` : ''}

    ${fscSectionHtml()}

    <h3>Phụ phí giá gốc</h3>
    <div class="small muted" style="margin-bottom:6px">Nhập <b>mức niêm yết UPS</b> + <b>% SDS chiết khấu</b>. Giá gốc thực trả = niêm yết × (1 − chiết khấu). "Tính FSC" = phụ phí này bị cộng thêm % xăng dầu.</div>
    <div class="scroll"><table>
      <tr><th>Phụ phí</th><th>Đơn vị</th><th>Tự tính</th><th>Mức niêm yết UPS</th><th>Tối thiểu</th><th>Chiết khấu %</th><th>Tính FSC</th><th class="num">Thực trả</th><th>Mốc thời gian</th><th></th></tr>
      ${S.data.catalog.map((c) => {
        const p = v.surcharges[c.key] || (v.surcharges[c.key] = { amount: 0, min: 0, discount: 0, byZone: {} });
        const hasMin = c.unit === 'kg' || c.unit === 'pct_value';
        return `<tr>
          <td>${esc(c.name)}</td><td class="small muted">${esc(UNIT_LABEL[c.unit])}</td>
          <td style="text-align:center"><input type="checkbox" data-ca="${c.key}" ${c.auto ? 'checked' : ''} ${c.unit === 'pct' || c.unit === 'kg_zone' ? 'disabled' : ''} title="Luôn tính cho mọi đơn"></td>
          <td>${c.unit === 'kg_zone' ? '<span class="small muted">nhập theo zone ↓</span>' : `<input type="number" class="w-num" data-sa="${c.key}|amount" value="${esc(p.amount)}">`}${c.unit === 'pct' ? '<div class="small muted">dự phòng khi chưa có FSC tuần</div>' : ''}</td>
          <td>${hasMin ? `<input type="number" class="w-num" data-sa="${c.key}|min" value="${esc(p.min)}">` : ''}</td>
          <td><input type="number" class="w-num" min="0" max="100" data-sa="${c.key}|discount" value="${esc(p.discount)}"></td>
          <td style="text-align:center">${c.unit === 'pct' ? '' : `<input type="checkbox" data-cf="${c.key}" ${c.fuel ? 'checked' : ''}>`}</td>
          <td class="num small">${c.unit === 'kg_zone' ? '' : c.unit === 'pct' || c.unit === 'pct_value' ? ((Number(p.amount) || 0) * (1 - (Number(p.discount) || 0) / 100)).toFixed(2) + '%' : fmt((Number(p.amount) || 0) * (1 - (Number(p.discount) || 0) / 100))}</td>
          <td style="white-space:nowrap">${c.unit === 'pct' ? '<span class="small muted">tự lấy theo tuần</span>' : `<button class="link" data-tl-open="${c.key}">${(p.timeline || []).length ? `${p.timeline.length} mốc ▾` : '+ Thêm mốc'}</button>`}</td>
          <td>${c.custom ? `<button class="link danger" data-crm="${c.key}">Xóa</button>` : ''}</td>
        </tr>
        ${S.tlOpen === c.key ? timelineRowHtml(c, p) : ''}`;
      }).join('')}
    </table></div>
    <div class="small muted" style="margin-top:4px">Các ô ở trên là <b>mức ban đầu</b> của giai đoạn. Khi UPS đổi giá, bấm "+ Thêm mốc" và nhập ngày bắt đầu + mức mới; đơn gửi từ ngày đó tự dùng mức mới, đơn trước đó giữ mức cũ.</div>
    ${timelineSummaryHtml(v)}
    <div class="actions"><button class="btn" id="c-add">+ Thêm loại phụ phí</button></div>

    <h3>Surge fee (đ/kg) theo zone</h3>
    <table class="zone-grid"><tr>${zk.map((z) => `<th>Z${z}</th>`).join('')}</tr>
      <tr>${zk.map((z) => `<td><input type="number" data-sz="${z}" value="${esc((v.surcharges.surge.byZone || {})[z] ?? '')}" placeholder="0"></td>`).join('')}</tr></table>

    <h3>Điều kiện phụ phí theo kiện</h3>
    <div class="small muted" style="margin-bottom:6px">"Dài + vòng" = cạnh dài nhất + 2×rộng + 2×cao. Kiện dính loại nào tính loại đó, dính nhiều loại tính nhiều loại; riêng Large Package thì không tính Additional Handling. Large Package: dài + vòng trên ngưỡng LP và không quá ngưỡng Over Max. Không áp cho Freight.</div>
    <table style="max-width:640px">
      ${LIMIT_FIELDS.map(([k, label, unit]) => `<tr><td>${label}</td><td style="width:140px"><input type="number" data-lim="${k}" value="${esc(limitsOf(v)[k])}"></td><td class="small muted">${unit}</td></tr>`).join('')}
    </table>

    <h3>Bảng cước</h3>
    <select id="v-svc" style="width:auto;margin-bottom:8px">${Object.keys(v.tables).map((k) => `<option value="${k}" ${k === svc ? 'selected' : ''}>${esc(serviceName(k))}</option>`).join('')}</select>
    ${t ? `<div class="scroll"><table>
      <tr><th>Kg</th>${zk.map((z) => `<th class="num">Z${z}</th>`).join('')}</tr>
      ${t.envelope ? `<tr><td>Envelope</td>${zk.map((z) => `<td class="num">${fmt(t.envelope[z])}</td>`).join('')}</tr>` : ''}
      ${t.min ? `<tr><td>Tối thiểu</td>${zk.map((z) => `<td class="num">${fmt(t.min[z])}</td>`).join('')}</tr>` : ''}
      ${t.steps.map((s) => `<tr><td>${s.w}</td>${zk.map((z) => `<td class="num">${fmt(s.z[z])}</td>`).join('')}</tr>`).join('')}
      ${t.bands.map((b) => `<tr><td>${b.from}${b.to ? '–' + b.to : '+'} <span class="small muted">/kg</span></td>${zk.map((z) => `<td class="num">${fmt(b.z[z])}</td>`).join('')}</tr>`).join('')}
    </table></div>` : ''}`;
}

// ---------- Mốc thời gian của giá gốc phụ phí
function tlValue(c, t) {
  if (c.unit === 'kg_zone') {
    const vals = Object.values(t.byZone || {}).map(Number);
    return vals.length ? vals[0] : 0;
  }
  return Number(t.amount) || 0;
}

function tlText(c, t) {
  const unit = c.unit === 'pct_value' ? '%' : c.unit === 'kg_zone' ? 'đ/kg' : 'đ';
  const d = Number(t.discount) || 0;
  return `${fmt(tlValue(c, t))} ${unit}${d ? ` − ${d}%` : ''}`;
}

function timelineRowHtml(c, p) {
  const hasMin = c.unit === 'kg' || c.unit === 'pct_value';
  const tl = p.timeline || [];
  const base = c.unit === 'kg_zone' ? 'theo bảng zone bên dưới' : tlText(c, p);
  return `<tr class="tlrow"><td colspan="10"><div class="tlbox">
    <b>Mốc giá gốc – ${esc(c.name)}</b>
    <table style="max-width:640px;margin-top:6px">
      <tr><th>Áp dụng từ ngày</th><th>${c.unit === 'kg_zone' ? 'Đ/kg (mọi zone)' : 'Mức niêm yết UPS'}</th>${hasMin ? '<th>Tối thiểu</th>' : ''}<th>Chiết khấu %</th><th></th></tr>
      <tr><td class="small muted">Ban đầu (đầu giai đoạn)</td><td class="small muted" colspan="${hasMin ? 3 : 2}">${esc(base)}</td><td></td></tr>
      ${tl.map((t, i) => `<tr>
        <td><input type="date" data-tl="${c.key}|${i}|from" value="${esc(t.from)}"></td>
        <td><input type="number" class="w-num" data-tl="${c.key}|${i}|value" value="${esc(tlValue(c, t))}"></td>
        ${hasMin ? `<td><input type="number" class="w-num" data-tl="${c.key}|${i}|min" value="${esc(t.min || 0)}"></td>` : ''}
        <td><input type="number" class="w-num" min="0" max="100" data-tl="${c.key}|${i}|discount" value="${esc(t.discount || 0)}"></td>
        <td><button class="link danger" data-tl-rm="${c.key}|${i}">Xóa</button></td>
      </tr>`).join('')}
    </table>
    <div class="actions" style="margin-top:6px"><button class="btn" data-tl-add="${c.key}">+ Thêm mốc</button><button class="link" data-tl-open="${c.key}">Đóng</button></div>
    <div class="small muted">Muốn ngừng tính phụ phí từ một ngày → thêm mốc với mức 0. Nhớ bấm "Lưu giá gốc".</div>
  </div></td></tr>`;
}

function timelineSummaryHtml(v) {
  const rows = [];
  for (const c of S.data.catalog) {
    const p = v.surcharges[c.key] || {};
    for (const t of p.timeline || []) rows.push({ c, t });
  }
  if (!rows.length) return '';
  rows.sort((a, b) => (a.t.from < b.t.from ? -1 : 1));
  const now = today();
  return `<h3>Dòng thời gian giá gốc</h3>
    <table style="max-width:640px">
      <tr><th>Từ ngày</th><th>Phụ phí</th><th>Mức mới</th><th></th></tr>
      ${rows.map(({ c, t }) => {
        const eff = Calc.effectiveParams(v.surcharges[c.key], now);
        const state = t.from > now ? '<span class="badge warnb">sắp áp dụng</span>' : eff.activeFrom === t.from ? '<span class="badge good">đang áp dụng</span>' : '<span class="badge plain">đã qua</span>';
        return `<tr><td>${esc(t.from)}</td><td>${esc(c.name)}</td><td>${esc(tlText(c, t))}</td><td>${state}</td></tr>`;
      }).join('')}
    </table>`;
}

// ---------- FSC theo tuần (tự lấy từ UPS)
function fscSectionHtml() {
  const f = S.data.fsc || { history: [] };
  const cur = Calc.pickFscWeek(f, today());
  const when = (iso) => (iso ? new Date(iso).toLocaleString('vi-VN') : 'chưa');
  return `
    <h3>Phụ phí nhiên liệu (FSC) theo tuần – tự lấy từ UPS</h3>
    <div class="fscbox">
      <div class="row" style="align-items:center;flex-wrap:wrap">
        <div>
          <div class="small muted">Tuần này (từ ${esc(cur ? cur.from : '—')})</div>
          <div style="font-size:22px;font-weight:700">${cur ? String(cur.pct).replace('.', ',') + '%' : '—'}
            <span class="small muted" style="font-weight:400">→ mình trả ${cur ? String(Math.round(cur.pct * (1 - fscDiscount() / 100) * 1000) / 1000).replace('.', ',') + '%' : '—'}</span></div>
        </div>
        <div style="flex:0 0 auto;text-align:right">
          <button class="btn primary" id="fsc-refresh">Lấy FSC từ UPS ngay</button>
          <div class="small muted" style="margin-top:4px">Lấy thành công lần cuối: ${esc(when(f.lastSuccess))}</div>
        </div>
      </div>
      ${f.lastError ? `<div class="msg err" style="margin-top:8px">Lần lấy gần nhất bị lỗi: ${esc(f.lastError)}. Bạn có thể nhập tay bên dưới.</div>` : ''}
      <div class="small muted" style="margin:6px 0">App tự lấy khi mở và mỗi 6 tiếng từ <a href="${esc(f.pageUrl)}" target="_blank" rel="noopener">trang FSC của UPS Việt Nam</a> (UPS đổi vào thứ 2 hằng tuần). Mỗi đơn dùng FSC của tuần chứa ngày gửi.</div>
      <details>
        <summary class="small">Xem / sửa lịch sử FSC (${f.history.length} tuần)</summary>
        <table style="max-width:420px;margin-top:6px">
          <tr><th>Hiệu lực từ</th><th class="num">FSC UPS</th><th>Nguồn</th><th></th></tr>
          ${f.history.map((h, i) => `<tr><td>${esc(h.from)}</td><td class="num">${String(h.pct).replace('.', ',')}%</td><td class="small muted">${h.manual ? 'nhập tay' : 'UPS'}</td><td><button class="link danger" data-fscrm="${i}">Xóa</button></td></tr>`).join('')}
        </table>
        <div class="row" style="max-width:420px;margin-top:8px;align-items:end">
          <label class="f"><span>Từ ngày</span><input type="date" id="fsc-new-date" value="${esc(today())}"></label>
          <label class="f"><span>FSC UPS (%)</span><input type="number" step="0.01" id="fsc-new-pct"></label>
          <button class="btn" id="fsc-add" style="flex:0 0 auto;margin-bottom:10px">Thêm tay</button>
        </div>
      </details>
    </div>`;
}

function fscDiscount() {
  const v = Calc.pickVersion(S.data.versions, today()) || S.data.versions[0];
  return v ? Number((v.surcharges.fsc || {}).discount) || 0 : 0;
}

async function saveFscHistory(history) {
  try {
    S.data.fsc = await api('PUT', '/api/fsc', { history });
    toast('Đã lưu lịch sử FSC');
  } catch (e) {
    toast('Không lưu được: ' + e.message, true);
  }
  renderVersions();
}

function bindFscSection() {
  const btn = $('#fsc-refresh');
  if (!btn) return;
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    btn.textContent = 'Đang lấy…';
    try {
      const r = await api('POST', '/api/fsc/refresh');
      S.data.fsc = (await api('GET', '/api/state')).fsc; // chỉ cập nhật FSC, giữ nguyên các sửa đổi chưa lưu
      if (r.ok) toast(`FSC UPS tuần ${r.latest.from}: ${r.latest.pct}%`);
      else toast('Không lấy được: ' + r.error, true);
    } catch (e) {
      toast(e.message, true);
    }
    renderVersions();
  });
  $$('[data-fscrm]').forEach((b) => b.addEventListener('click', () => {
    const h = S.data.fsc.history.filter((_, i) => i !== Number(b.dataset.fscrm));
    saveFscHistory(h);
  }));
  $('#fsc-add').addEventListener('click', () => {
    const from = $('#fsc-new-date').value;
    const pctV = Number($('#fsc-new-pct').value);
    if (!from || !(pctV > 0)) return toast('Nhập ngày và % FSC', true);
    const h = S.data.fsc.history.filter((x) => x.from !== from);
    h.push({ from, pct: pctV, manual: true, source: 'manual' });
    saveFscHistory(h);
  });
}

const LIMIT_FIELDS = [
  ['omWeight', 'Over Max – cân thật lớn hơn', 'kg'],
  ['omLength', 'Over Max – cạnh dài nhất lớn hơn', 'cm'],
  ['omGirth', 'Over Max – dài + vòng lớn hơn', 'cm'],
  ['lpGirth', 'Large Package – dài + vòng lớn hơn', 'cm'],
  ['lpMinWeight', 'Large Package – cân tính cước tối thiểu mỗi kiện', 'kg'],
  ['ahLongest', 'Additional Handling – cạnh dài nhất lớn hơn', 'cm'],
  ['ahSecond', 'Additional Handling – cạnh dài thứ hai lớn hơn', 'cm'],
  ['ahWeight', 'Additional Handling – cân thật lớn hơn', 'kg'],
];

function limitsOf(v) {
  return { ...S.data.defaultLimits, ...(v.limits || {}) };
}

function bindVersionEditor(v) {
  const mark = (what = 'versions') => {
    S.dirty[what] = true;
  };
  bindFscSection();
  $$('[data-lim]').forEach((i) => i.addEventListener('change', () => {
    v.limits = { ...limitsOf(v), [i.dataset.lim]: Number(i.value) || 0 };
    mark();
  }));
  $$('[data-vf]').forEach((i) => i.addEventListener('change', () => {
    v[i.dataset.vf] = i.type === 'number' ? Number(i.value) : i.value;
    mark();
    renderVersions();
  }));
  $$('[data-sa]').forEach((i) => i.addEventListener('change', () => {
    const [k, f] = i.dataset.sa.split('|');
    v.surcharges[k][f] = Number(i.value) || 0;
    mark();
    renderVersions();
  }));
  // Mốc thời gian
  $$('[data-tl-open]').forEach((b) => b.addEventListener('click', () => {
    S.tlOpen = S.tlOpen === b.dataset.tlOpen ? null : b.dataset.tlOpen;
    renderVersions();
  }));
  $$('[data-tl-add]').forEach((b) => b.addEventListener('click', () => {
    const k = b.dataset.tlAdd;
    const p = v.surcharges[k];
    const eff = Calc.effectiveParams(p, today());
    p.timeline = p.timeline || [];
    const last = p.timeline.map((t) => t.from).sort().pop();
    const from = last && last >= today() ? new Date(Date.parse(last) + 86400000).toISOString().slice(0, 10) : today();
    p.timeline.push({ from, amount: eff.amount || 0, min: eff.min || 0, discount: eff.discount || 0, byZone: { ...(eff.byZone || {}) } });
    mark();
    renderVersions();
  }));
  $$('[data-tl-rm]').forEach((b) => b.addEventListener('click', () => {
    const [k, i] = b.dataset.tlRm.split('|');
    v.surcharges[k].timeline.splice(Number(i), 1);
    mark();
    renderVersions();
  }));
  $$('[data-tl]').forEach((inp) => inp.addEventListener('change', () => {
    const [k, i, f] = inp.dataset.tl.split('|');
    const c = S.data.catalog.find((x) => x.key === k);
    const t = v.surcharges[k].timeline[Number(i)];
    if (f === 'from') t.from = inp.value;
    else if (f === 'value' && c.unit === 'kg_zone') t.byZone = Object.fromEntries(S.data.zoneKeys.map((z) => [z, Number(inp.value) || 0]));
    else if (f === 'value') t.amount = Number(inp.value) || 0;
    else t[f] = Number(inp.value) || 0;
    v.surcharges[k].timeline.sort((a, b) => (a.from < b.from ? -1 : 1));
    mark();
    renderVersions();
  }));
  $$('[data-sz]').forEach((i) => i.addEventListener('input', () => {
    v.surcharges.surge.byZone = v.surcharges.surge.byZone || {};
    v.surcharges.surge.byZone[i.dataset.sz] = Number(i.value) || 0;
    mark();
  }));
  $$('[data-cf]').forEach((i) => i.addEventListener('change', () => {
    S.data.catalog.find((c) => c.key === i.dataset.cf).fuel = i.checked;
    mark('catalog');
  }));
  $$('[data-ca]').forEach((i) => i.addEventListener('change', () => {
    S.data.catalog.find((c) => c.key === i.dataset.ca).auto = i.checked;
    mark('catalog');
  }));
  $$('[data-crm]').forEach((b) => b.addEventListener('click', () => {
    if (!confirm('Xóa loại phụ phí này khỏi danh mục?')) return;
    S.data.catalog = S.data.catalog.filter((c) => c.key !== b.dataset.crm);
    mark('catalog');
    renderVersions();
  }));
  $('#c-add').addEventListener('click', () => {
    const name = prompt('Tên loại phụ phí mới:');
    if (!name) return;
    const unitList = 'awb = đ/vận đơn, kg = đ/kg, pkg = đ/kiện, line = đ/dòng hàng';
    const unit = (prompt('Đơn vị tính (' + unitList + '):', 'awb') || '').trim();
    if (!['awb', 'kg', 'pkg', 'line'].includes(unit)) return toast('Đơn vị không hợp lệ', true);
    const key = 'custom_' + Date.now().toString(36);
    S.data.catalog.push({ key, name, unit, auto: false, fuel: false, custom: true });
    for (const x of S.data.versions) x.surcharges[key] = { amount: 0, min: 0, discount: 0, byZone: {} };
    for (const p of S.data.priceLists) p.surcharges[key] = { mode: 'cost', value: 0 };
    mark('catalog');
    mark();
    S.dirty.priceLists = true;
    renderVersions();
  });
  $('#v-svc').addEventListener('change', (e) => {
    S.verSvc = e.target.value;
    renderVersions();
  });
  $('#v-save').addEventListener('click', saveVersions);
  $('#v-del').addEventListener('click', async () => {
    if (S.data.versions.length <= 1) return toast('Phải giữ lại ít nhất 1 giai đoạn', true);
    if (!confirm(`Xóa giai đoạn "${v.name}"? Báo giá đã lưu vẫn giữ nguyên số liệu.`)) return;
    S.data.versions = S.data.versions.filter((x) => x.id !== v.id);
    await saveVersions();
  });
}

async function saveVersions() {
  let ok = true;
  if (S.dirty.catalog) ok = await saveCollection('catalog', S.data.catalog, 'danh mục phụ phí');
  if (ok && S.dirty.priceLists) ok = await saveCollection('price-lists', S.data.priceLists, 'bảng giá khách');
  if (ok) ok = await saveCollection('versions', S.data.versions, 'giá gốc UPS');
  renderVersions();
}

async function importVersion() {
  const f = await pickFile('.xlsx,.xls');
  if (!f) return;
  let parsed;
  try {
    parsed = await api('POST', '/api/parse-excel', { base64: await readFileBase64(f) });
  } catch (e) {
    return toast(e.message, true);
  }
  const meta = parsed.meta || {};
  const d = prompt(`Đọc được ${Object.keys(parsed.tables).length} bảng cước. Hiệu lực từ ngày (YYYY-MM-DD):`, meta.validFrom || today());
  if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return;
  const prev = Calc.pickVersion(S.data.versions, d) || S.data.versions[0];
  const surcharges = {};
  for (const c of S.data.catalog) {
    surcharges[c.key] = prev && prev.surcharges[c.key] ? clone(prev.surcharges[c.key]) : { amount: 0, min: 0, discount: 0, byZone: {} };
    const disc = (meta.discounts || {})[c.key];
    if (disc) surcharges[c.key].discount = disc.discount;
  }
  const v = {
    id: 'v-' + d + '-' + Date.now().toString(36),
    name: 'UPS từ ' + d,
    effectiveFrom: d,
    dimDivisor: meta.dimDivisor || (prev && prev.dimDivisor) || 5000,
    vatPct: prev && prev.vatPct != null ? prev.vatPct : 8,
    limits: prev ? limitsOf(prev) : { ...S.data.defaultLimits },
    note: meta.note || '',
    tables: parsed.tables,
    surcharges,
  };
  S.data.versions.push(v);
  S.verId = v.id;
  S.dirty.versions = true;
  if (parsed.zones && parsed.zones.length && confirm(`File có bảng zone (${parsed.zones.length} nước). Cập nhật luôn Zone các nước theo file này?\n(Zone Freight bạn đã sửa tay sẽ được giữ lại)`)) {
    const old = new Map(S.data.zones.map((z) => [z.code, z]));
    S.data.zones = parsed.zones.map((z) => (old.get(z.code) && old.get(z.code).freightManual ? { ...z, freight: old.get(z.code).freight, freightManual: true } : z));
    await saveCollection('zones', S.data.zones, 'zone');
  }
  toast('Đã tạo giai đoạn mới. Kiểm tra % FSC, surge fee rồi bấm "Lưu giá gốc"');
  renderVersions();
}

// =====================================================================
// ZONE
// =====================================================================
function renderZones() {
  const q = S.zoneFilter.toLowerCase();
  const rows = S.data.zones.map((z, i) => ({ z, i })).filter(({ z }) => !q || z.code.toLowerCase().includes(q) || z.name.toLowerCase().includes(q) || String(z.saver) === q);
  view.innerHTML = `
  <div class="card">
    <div class="row" style="align-items:center;margin-bottom:10px">
      <h2 style="margin:0">Zone các nước – điểm đi Việt Nam (${S.data.zones.length})</h2>
      <div style="flex:0 0 auto">${S.dirty.zones ? '<span class="dirty">● Chưa lưu</span> ' : ''}<button class="btn" id="z-add">+ Thêm nước</button> <button class="btn primary" id="z-save">Lưu zone</button></div>
    </div>
    <input id="z-q" placeholder="Tìm theo tên, mã nước hoặc số zone…" value="${esc(S.zoneFilter)}" style="max-width:360px;margin-bottom:10px">
    <div class="small muted" style="margin-bottom:8px">Zone Freight: file UPS không ghi riêng cho điểm đi VN nên mặc định bằng zone Express Saver, bạn sửa được nếu UPS báo khác.</div>
    <div class="scroll"><table>
      <tr><th>Mã</th><th>Nước / vùng</th><th>Express Saver</th><th>Expedited</th><th>Freight</th></tr>
      ${rows.map(({ z, i }) => `<tr data-i="${i}">
        <td>${z.custom ? `<input data-zf="code" value="${esc(z.code)}" style="width:70px">` : `<b>${esc(z.code)}</b>`}</td>
        <td><input data-zf="name" value="${esc(z.name)}"></td>
        <td><select data-zf="saver">${zoneOptions(z.saver, true)}</select></td>
        <td><select data-zf="expedited">${zoneOptions(z.expedited, true)}</select></td>
        <td><select data-zf="freight">${zoneOptions(z.freight, true)}</select></td>
      </tr>`).join('')}
    </table></div>
  </div>`;
  const qi = $('#z-q');
  qi.addEventListener('input', () => {
    S.zoneFilter = qi.value;
    renderZones();
    const n = $('#z-q');
    n.focus();
    n.setSelectionRange(n.value.length, n.value.length);
  });
  $$('[data-zf]').forEach((el) => el.addEventListener('change', () => {
    const z = S.data.zones[Number(el.closest('tr').dataset.i)];
    const f = el.dataset.zf;
    z[f] = el.tagName === 'SELECT' ? el.value || null : el.value.trim();
    if (f === 'code') z.code = z.code.toUpperCase();
    if (f === 'freight') z.freightManual = true;
    S.dirty.zones = true;
  }));
  $('#z-add').addEventListener('click', () => {
    S.data.zones.unshift({ code: 'NEW', name: 'Nước mới', saver: null, expedited: null, freight: null, custom: true });
    S.zoneFilter = '';
    S.dirty.zones = true;
    renderZones();
  });
  $('#z-save').addEventListener('click', async () => {
    const codes = S.data.zones.map((z) => z.code);
    const dup = codes.find((c, i) => codes.indexOf(c) !== i);
    if (dup) return toast('Mã nước bị trùng: ' + dup, true);
    if (await saveCollection('zones', S.data.zones, 'zone')) renderZones();
  });
}

// ---------- Nút cập nhật link chia sẻ (chỉ có trên app chạy ở máy chính, không có trên link chia sẻ)
if (!window.BGUPS_SHARED) {
  const btn = document.createElement('button');
  btn.className = 'publish-btn';
  btn.textContent = '↑ Cập nhật link chia sẻ';
  btn.title = 'Đẩy bảng giá, giá gốc, zone, FSC hiện tại lên link nhân viên dùng';
  btn.addEventListener('click', async () => {
    if (Object.values(S.dirty).some(Boolean)) return toast('Có thay đổi chưa lưu – bấm Lưu trước rồi cập nhật link', true);
    if (!confirm('Đẩy dữ liệu hiện tại lên link chia sẻ cho nhân viên?\n(Link công khai: ai có link đều xem được giá gốc)')) return;
    btn.disabled = true;
    btn.textContent = 'Đang cập nhật…';
    try {
      const r = await api('POST', '/api/publish');
      toast(r.ok ? r.message : r.error, !r.ok);
    } catch (e) {
      toast(e.message, true);
    }
    btn.disabled = false;
    btn.textContent = '↑ Cập nhật link chia sẻ';
  });
  document.querySelector('.topbar').appendChild(btn);
}

// ---------- khởi động
load().then(render).catch((e) => {
  view.innerHTML = `<div class="msg err">Không tải được dữ liệu: ${esc(e.message)}. Hãy chắc chắn cửa sổ "CHAY-APP" đang mở.</div>`;
});
