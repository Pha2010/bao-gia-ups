// Công thức tính giá gốc UPS, giá bán cho khách và lãi/lỗ.
// Dùng được cả trên trình duyệt (window.Calc) và Node (require) để kiểm thử.
(function (root) {
  const EPS = 1e-9;

  function pickVersion(versions, date) {
    const sorted = [...versions].sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? 1 : -1));
    return sorted.find((v) => v.effectiveFrom <= date) || null;
  }

  function roundWeight(service, w) {
    if (service === 'saver_doc' || service === 'saver_nondoc') {
      if (w <= 20) return Math.max(0.5, Math.ceil(w * 2 - EPS) / 2);
      return Math.ceil(w - EPS);
    }
    return Math.max(1, Math.ceil(w - EPS));
  }

  function fmt(n) {
    return Math.round(n).toLocaleString('vi-VN');
  }

  // Tra giá trong một bảng cước (dùng chung cho giá gốc UPS và bảng giá bán riêng)
  function lookupRate(table, zone, w, envelope) {
    if (!table) throw new Error('Chưa có bảng cước cho dịch vụ này');
    if (envelope && table.envelope && w <= 0.5 + EPS) {
      const v = table.envelope[zone];
      if (v == null) throw new Error(`Không có giá Envelope cho zone ${zone}`);
      return { amount: v, detail: 'UPS Envelope' };
    }
    const steps = table.steps || [];
    const bands = table.bands || [];
    const maxStep = steps.length ? steps[steps.length - 1].w : 0;
    if (steps.length && w <= maxStep + EPS) {
      const s = steps.find((x) => x.w >= w - EPS);
      const v = s.z[zone];
      if (v == null) throw new Error(`Không có giá zone ${zone} mức ${s.w} kg`);
      return { amount: v, detail: `Mức ${s.w} kg` };
    }
    if (!bands.length) throw new Error(`Dịch vụ này chỉ nhận tối đa ${maxStep} kg`);
    let band = bands.find((b) => w >= b.from - EPS && (b.to == null || w <= b.to + EPS));
    if (!band) band = w < bands[0].from ? bands[0] : bands[bands.length - 1];
    const rate = band.z[zone];
    if (rate == null) throw new Error(`Không có giá zone ${zone} khung ${band.from}${band.to ? '-' + band.to : '+'} kg`);
    let amount = rate * w;
    let detail = `${fmt(rate)}/kg × ${w} kg`;
    if (table.min && table.min[zone] != null && amount < table.min[zone]) {
      amount = table.min[zone];
      detail += ` → áp mức tối thiểu`;
    }
    return { amount, detail };
  }

  function unitAmount(unit, p, ctx) {
    const amount = Number(p.amount) || 0;
    const min = Number(p.min) || 0;
    switch (unit) {
      case 'awb':
        return amount;
      case 'kg':
        return Math.max(amount * ctx.w, min);
      case 'kg_zone':
        return (Number((p.byZone || {})[ctx.zone]) || 0) * ctx.w;
      case 'pkg':
      case 'line':
        return amount * (Number(ctx.count) || 0);
      case 'pct_value':
        return Math.max((amount / 100) * (Number(ctx.value) || 0), min);
      default:
        return 0;
    }
  }

  function isActive(cat, extras) {
    if (cat.auto) return true;
    const v = extras[cat.key];
    if (cat.unit === 'pkg' || cat.unit === 'line' || cat.unit === 'pct_value') return Number(v) > 0;
    return !!v;
  }

  const DEFAULT_LIMITS = { ahLongest: 122, ahSecond: 76, ahWeight: 25, lpGirth: 300, lpMinWeight: 40, omWeight: 70, omLength: 274, omGirth: 400 };

  // Kiểm tra từng kiện theo quy định Demand Surcharge (SDS, 26/10/2026):
  // kiện dính loại nào tính loại đó, dính nhiều loại tính nhiều loại; riêng Large Package thì không tính Additional Handling.
  // Large Package: dài + vòng > 300 cm và không quá 400 cm. Cân tính cước = max(cân thật, quy đổi, 40 kg nếu LP).
  function checkPiece(p, divisor, L, applyRules) {
    const w = Number(p.w) || 0;
    const sides = [Number(p.l) || 0, Number(p.wd) || 0, Number(p.h) || 0].sort((a, b) => b - a);
    const girth = sides[0] + 2 * sides[1] + 2 * sides[2];
    const dim = (sides[0] * sides[1] * sides[2]) / divisor;
    const r = { w, dim, sides, girth, flags: [], reasons: {} };
    if (applyRules) {
      const om = [];
      if (w > L.omWeight) om.push(`nặng ${w} kg > ${L.omWeight} kg`);
      if (sides[0] > L.omLength) om.push(`cạnh dài ${sides[0]} cm > ${L.omLength} cm`);
      if (girth > L.omGirth) om.push(`dài + vòng ${girth} cm > ${L.omGirth} cm`);
      const lp = girth > L.lpGirth && girth <= L.omGirth ? [`dài + vòng ${girth} cm > ${L.lpGirth} cm`] : [];
      const ah = [];
      if (sides[0] > L.ahLongest) ah.push(`cạnh dài nhất ${sides[0]} cm > ${L.ahLongest} cm`);
      if (sides[1] > L.ahSecond) ah.push(`cạnh thứ hai ${sides[1]} cm > ${L.ahSecond} cm`);
      if (w > L.ahWeight) ah.push(`nặng ${w} kg > ${L.ahWeight} kg`);
      if (p.irregular) ah.push('không đóng thùng carton / hình trụ');
      if (om.length) {
        r.flags.push('om');
        r.reasons.om = om;
      }
      if (lp.length) {
        r.flags.push('lp');
        r.reasons.lp = lp;
      }
      if (ah.length && !lp.length) {
        r.flags.push('ah');
        r.reasons.ah = ah;
      }
    }
    r.flag = r.flags[0] || null;
    r.billable = Math.max(w, dim, r.flags.includes('lp') ? L.lpMinWeight : 0);
    return r;
  }

  function chargeWeight(order, divisor, limits, applyRules) {
    const L = { ...DEFAULT_LIMITS, ...(limits || {}) };
    let actual = 0;
    let dim = 0;
    let chargeable = 0;
    let pieces = 0;
    const detect = { ah: 0, lp: 0, om: 0 };
    const reasons = { ah: [], lp: [], om: [] };
    const checks = [];
    (order.pieces || []).forEach((p, i) => {
      const qty = Math.max(1, Math.floor(Number(p.qty) || 1));
      const c = checkPiece(p, divisor, L, applyRules);
      checks.push(c);
      actual += c.w * qty;
      dim += c.dim * qty;
      chargeable += c.billable * qty;
      pieces += qty;
      for (const f of c.flags) {
        detect[f] += qty;
        reasons[f].push(`Kiện ${i + 1}${qty > 1 ? ` (×${qty})` : ''}: ${c.reasons[f].join(', ')}`);
      }
    });
    return { actual, dim, pieces, chargeable, detect, reasons, checks, lpMin: L.lpMinWeight };
  }

  function calcQuote(state, order) {
    const errors = [];
    const warnings = [];
    const out = { errors, warnings, lines: [] };

    const version = pickVersion(state.versions, order.date);
    if (!version) {
      errors.push('Không có bảng giá gốc nào hiệu lực vào ngày ' + order.date);
      return out;
    }
    out.version = { id: version.id, name: version.name, effectiveFrom: version.effectiveFrom };

    const pl = state.priceLists.find((p) => p.id === order.priceListId);
    if (!pl) errors.push('Chưa chọn bảng giá khách');

    const country = state.zones.find((z) => z.code === order.country);
    if (!country) {
      errors.push('Chưa chọn nước đến');
      return out;
    }

    let service = order.service;
    // Phụ phí theo kiện chỉ áp cho dịch vụ hàng nhỏ (không áp cho Freight)
    const wt = chargeWeight(order, version.dimDivisor || 5000, version.limits || state.defaultLimits, service !== 'freight');
    out.weights = { ...wt, divisor: version.dimDivisor };
    out.pieceChecks = wt.checks;
    if (wt.detect.om) warnings.push('Có kiện vượt giới hạn tối đa của UPS – UPS có thể từ chối nhận, cần hỏi trước');
    if (wt.detect.lp) warnings.push(`Kiện lớn (Large Package) tính cước tối thiểu ${wt.lpMin} kg/kiện`);
    if (wt.chargeable <= 0) {
      errors.push('Chưa nhập cân nặng');
      return out;
    }
    if (service === 'saver_doc') {
      const docMax = ((version.tables.saver_doc || {}).steps || []).slice(-1)[0];
      if (docMax && wt.chargeable > docMax.w + EPS) {
        warnings.push(`Chứng từ trên ${docMax.w} kg tính theo giá Hàng hóa`);
        service = 'saver_nondoc';
      }
    }
    const svc = (state.services || []).find((s) => s.key === service) || { zoneCol: 'saver', name: service };
    const zone = country[svc.zoneCol];
    out.service = service;
    out.serviceName = svc.name;
    out.zone = zone;
    out.country = country;
    if (!zone) {
      errors.push(`UPS không có dịch vụ ${svc.name} đi ${country.name}`);
      return out;
    }

    const w = roundWeight(service, wt.chargeable);
    out.weights.rounded = w;
    // Cân tính cước bán cho khách: hệ số quy đổi riêng của bảng giá khách (vd. ÷5000 thay vì ÷5500)
    const sellDivisor = (pl && Number(pl.dimDivisor)) || version.dimDivisor || 5000;
    const wtSell = sellDivisor === version.dimDivisor ? wt : chargeWeight(order, sellDivisor, version.limits || state.defaultLimits, service !== 'freight');
    const wSell = Math.max(w, roundWeight(service, wtSell.chargeable));
    out.weights.sellDivisor = sellDivisor;
    out.weights.sellDim = wtSell.dim;
    out.weights.sellRounded = wSell;
    if (service === 'freight' && w < 71) warnings.push('Worldwide Express Freight dành cho hàng từ 71 kg – dưới mức này bị tính giá tối thiểu');
    const envelope = !!order.envelope && service === 'saver_doc';

    // ---- Cước chính
    let costBase;
    try {
      costBase = lookupRate(version.tables[service], zone, w, envelope);
    } catch (e) {
      errors.push(e.message);
      return out;
    }
    if (!pl) return out;

    // Cước bán: nhập tay cho đơn > % riêng của đơn > bảng giá bán riêng > % của bảng giá khách
    let sellBase;
    const base = pl.base || {};
    const byZonePct = (base.pct || {})[service] || {};
    const plPct = byZonePct[zone] != null && byZonePct[zone] !== '' ? Number(byZonePct[zone]) : Number(base.defaultPct) || 0;
    out.plPct = plPct;
    const hasNum = (v) => v !== '' && v != null && !isNaN(Number(v));
    let costAtSellWeight;
    try {
      costAtSellWeight = wSell === w ? costBase : lookupRate(version.tables[service], zone, wSell, envelope);
    } catch (e) {
      errors.push(e.message);
      return out;
    }
    if (Number(order.sellRate) > 0) {
      sellBase = { amount: Number(order.sellRate) * wSell, detail: `${fmt(Number(order.sellRate))}/kg × ${wSell} kg (nhập tay)` };
    } else if (Number(order.sellBase) > 0) {
      sellBase = { amount: Number(order.sellBase), detail: 'Cước bán nhập tay' };
    } else if (hasNum(order.markupPct)) {
      sellBase = { amount: costAtSellWeight.amount * (1 + Number(order.markupPct) / 100), detail: `Giá UPS ${wSell} kg + ${Number(order.markupPct)}% (riêng đơn này)` };
    } else if (base.mode === 'table' && base.tables && base.tables[service]) {
      try {
        sellBase = lookupRate(base.tables[service], zone, wSell, envelope);
        sellBase.detail = 'Theo bảng giá bán – ' + sellBase.detail;
      } catch (e) {
        errors.push('Bảng giá bán: ' + e.message);
        return out;
      }
    } else {
      sellBase = { amount: costAtSellWeight.amount * (1 + plPct / 100), detail: `Giá UPS ${wSell} kg + ${plPct}%` };
    }
    out.suggestedBase = costAtSellWeight.amount * (1 + plPct / 100);
    out.costAtSell = costAtSellWeight.amount;
    out.lines.push({ key: 'base', name: 'Cước vận chuyển', cost: costBase.amount, sell: sellBase.amount, costDetail: costBase.detail, sellDetail: sellBase.detail });

    // ---- Phụ phí (giá gốc tính theo cân UPS, giá bán tính theo cân bán)
    const extras = order.extras || {};
    const ctx = { w, zone };
    const ctxSell = { w: wSell, zone };
    let costFuelBasis = costBase.amount;
    let sellFuelBasis = sellBase.amount;
    const fscCat = state.catalog.find((c) => c.unit === 'pct');

    for (const cat of state.catalog) {
      if (cat.unit === 'pct') continue;
      const detected = cat.detect ? wt.detect[cat.detect] : 0;
      if (cat.detect ? !detected : !isActive(cat, extras)) continue;
      const p = effectiveParams((version.surcharges || {})[cat.key], order.date);
      if (cat.unit === 'kg_zone') out.surgeCostRate = Number((p.byZone || {})[zone]) || 0;
      if (cat.detect && !Number(p.amount) && ((pl.surcharges || {})[cat.key] || {}).mode !== 'fixed') continue;
      const extra = { count: cat.detect ? detected : extras[cat.key], value: extras[cat.key] };
      const c = { ...ctx, ...extra };
      const cs = { ...ctxSell, ...extra };
      const list = unitAmount(cat.unit, p, c);
      const disc = Number(p.discount) || 0;
      const cost = list * (1 - disc / 100);
      // Cùng đơn giá nhưng tính trên cân bán (khác giá gốc với phụ phí tính theo kg)
      const listSell = unitAmount(cat.unit, p, cs);
      const costRateSell = listSell * (1 - disc / 100);
      const rule = (pl.surcharges || {})[cat.key] || { mode: 'cost', value: 0 };
      let sell;
      switch (rule.mode) {
        case 'list': sell = listSell; break;
        case 'markup': sell = costRateSell * (1 + (Number(rule.value) || 0) / 100); break;
        case 'fixed': {
          const v = Number(rule.value) || 0;
          const byZone = {};
          byZone[zone] = v;
          sell = unitAmount(cat.unit, { amount: v, min: 0, byZone }, cs);
          break;
        }
        case 'free': sell = 0; break;
        default: sell = costRateSell;
      }
      // Surge fee bán cho khách nhập riêng cho đơn (đ/kg) – giá gốc vẫn theo cấu hình
      const surgeSell = cat.unit === 'kg_zone' && Number(order.surgeSellRate) > 0 ? Number(order.surgeSellRate) : 0;
      if (surgeSell) sell = surgeSell * wSell;
      if (cat.auto && cost === 0 && sell === 0) continue;
      if (!cat.auto && list === 0 && rule.mode !== 'fixed') {
        warnings.push(`Chưa nhập mức niêm yết UPS cho "${cat.name}" (Giá gốc UPS → Phụ phí)`);
      }
      if (cat.fuel) {
        costFuelBasis += cost;
        sellFuelBasis += sell;
      }
      out.lines.push({
        key: cat.key,
        name: cat.name + (cat.detect ? ` × ${detected} kiện` : ''),
        cost,
        sell,
        costDetail: (cat.unit === 'kg_zone' ? `${fmt((p.byZone || {})[zone])}/kg × ${w} kg` : disc ? `Niêm yết ${fmt(list)} − ${disc}%` : '')
          + (p.activeFrom ? ` (mốc ${p.activeFrom})` : ''),
        sellDetail: surgeSell ? `${fmt(surgeSell)}/kg × ${wSell} kg (nhập tay)` : modeLabel(rule),
        reason: cat.detect ? wt.reasons[cat.detect].join('; ') : '',
      });
    }

    if (fscCat) {
      const p = effectiveParams((version.surcharges || {})[fscCat.key], order.date);
      // % FSC UPS công bố theo tuần (tự lấy từ UPS); chưa có dữ liệu tuần thì dùng số nhập ở giá gốc
      const week = pickFscWeek(state.fsc, order.date);
      const listPct = week ? week.pct : Number(p.amount) || 0;
      out.fscWeek = week;
      const disc = Number(p.discount) || 0;
      const costPct = listPct * (1 - disc / 100);
      const rule = (pl.surcharges || {})[fscCat.key] || { mode: 'cost' };
      let sellPct;
      switch (rule.mode) {
        case 'cost': sellPct = costPct; break;
        case 'markup': sellPct = costPct * (1 + (Number(rule.value) || 0) / 100); break;
        case 'fixed': sellPct = Number(rule.value) || 0; break;
        case 'free': sellPct = 0; break;
        default: sellPct = listPct;
      }
      if (!listPct) warnings.push('Chưa có % phụ phí xăng dầu (FSC) – vào "Giá gốc UPS" bấm "Lấy FSC từ UPS"');
      else if (!week) warnings.push(`Chưa có FSC tuần của ngày ${order.date} – đang dùng ${listPct}% nhập ở giá gốc`);
      else if (daysBetween(week.from, order.date) > 13) warnings.push(`FSC mới nhất có là tuần ${week.from} – UPS chưa có (hoặc app chưa lấy) FSC tuần của ngày gửi`);
      const cost = (costFuelBasis * costPct) / 100;
      const sell = (sellFuelBasis * sellPct) / 100;
      if (cost || sell) {
        const src = week ? `UPS ${round2(listPct)}% tuần ${week.from}` : `UPS ${round2(listPct)}%`;
        out.lines.push({ key: fscCat.key, name: fscCat.name, cost, sell, reason: src + (disc ? `, mình trả ${100 - disc}%` : ''), costDetail: `${round2(costPct)}% × ${fmt(costFuelBasis)}`, sellDetail: `${round2(sellPct)}% × ${fmt(sellFuelBasis)}` });
      }
    }

    if (Number(base.fixedPerAwb)) {
      out.lines.push({ key: 'service_fee', name: 'Phí dịch vụ', cost: 0, sell: Number(base.fixedPerAwb), costDetail: '', sellDetail: 'Cố định/vận đơn' });
    }

    // ---- Tổng
    const costTotal = out.lines.reduce((s, l) => s + l.cost, 0);
    let sellTotal = out.lines.reduce((s, l) => s + l.sell, 0);
    const roundTo = Number(pl.roundTo) || 0;
    if (roundTo > 0) {
      const rounded = Math.ceil(sellTotal / roundTo - EPS) * roundTo;
      if (Math.abs(rounded - sellTotal) > 0.5) {
        out.lines.push({ key: 'rounding', name: 'Làm tròn', cost: 0, sell: rounded - sellTotal, costDetail: '', sellDetail: `Lên bội số ${fmt(roundTo)}` });
      }
      sellTotal = rounded;
    }
    out.suggestedSell = sellTotal;
    const agreed = Number(order.agreedPrice);
    out.usingAgreed = agreed > 0;
    out.sellTotal = agreed > 0 ? agreed : sellTotal;
    out.costTotal = costTotal;
    out.profit = out.sellTotal - costTotal;
    out.margin = out.sellTotal ? out.profit / out.sellTotal : 0;
    // Lãi/lỗ tính trên giá chưa VAT (VAT đầu vào/đầu ra khấu trừ nhau)
    out.vatPct = Number(pl.vatPct) || 0;
    out.sellWithVat = out.sellTotal * (1 + out.vatPct / 100);
    out.costVatPct = Number(version.vatPct) || 0;
    out.costWithVat = costTotal * (1 + out.costVatPct / 100);
    out.priceListName = pl.name;
    return out;
  }

  // Giá gốc phụ phí theo mốc thời gian: lấy mốc gần nhất (không sau ngày gửi) đè lên mức cơ bản
  function effectiveParams(p, date) {
    p = p || {};
    const tl = p.timeline || [];
    let best = null;
    for (const t of tl) if (t.from <= date && (!best || t.from > best.from)) best = t;
    if (!best) return p;
    const { from, ...vals } = best;
    return { ...p, ...vals, activeFrom: from };
  }

  // Tuần FSC áp dụng cho ngày gửi = dòng có ngày hiệu lực gần nhất, không sau ngày gửi
  function pickFscWeek(fsc, date) {
    const hist = (fsc && fsc.history) || [];
    let best = null;
    for (const h of hist) if (h.from <= date && (!best || h.from > best.from)) best = h;
    return best;
  }

  function daysBetween(a, b) {
    return Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
  }

  function round2(n) {
    return Math.round(n * 100) / 100;
  }

  function modeLabel(rule) {
    switch (rule.mode) {
      case 'cost': return 'Như giá gốc';
      case 'markup': return `Giá gốc + ${rule.value || 0}%`;
      case 'fixed': return `Cố định ${fmt(Number(rule.value) || 0)}`;
      case 'free': return 'Miễn phí cho khách';
      default: return 'Giá niêm yết UPS';
    }
  }

  const api = { calcQuote, pickVersion, pickFscWeek, effectiveParams, roundWeight, lookupRate, chargeWeight, fmt };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Calc = api;
})(this);
