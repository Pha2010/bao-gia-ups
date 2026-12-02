// Bản chia sẻ không có máy chủ: thay các lệnh /api/... bằng dữ liệu chụp sẵn (state.json)
// + phần sửa đổi lưu trên trình duyệt của từng người (localStorage).
(function () {
  window.BGUPS_SHARED = true; // app.js ẩn các nút chỉ dùng ở máy chính
  const KEY = 'bgups:';
  const COL = { catalog: 'catalog', zones: 'zones', versions: 'versions', 'price-lists': 'priceLists' };
  let base = null;
  const load = () => (base ||= fetch('state.json').then((r) => r.json()));
  const get = (k, d) => { try { const v = localStorage.getItem(KEY + k); return v ? JSON.parse(v) : d; } catch (e) { return d; } };
  const set = (k, v) => { try { localStorage.setItem(KEY + k, JSON.stringify(v)); return true; } catch (e) { return false; } };
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

  const realFetch = window.fetch.bind(window);
  window.fetch = async (url, opts = {}) => {
    const u = String(url);
    const i = u.indexOf('/api/');
    if (i < 0) return realFetch(url, opts);
    const [name, id] = u.slice(i + 5).split('?')[0].split('/');
    const method = (opts.method || 'GET').toUpperCase();
    const body = opts.body ? JSON.parse(opts.body) : null;
    const s = await load();

    if (name === 'state' && method === 'GET') {
      const out = { ...s };
      for (const k of Object.values(COL)) out[k] = get(k, s[k]);
      out.fsc = get('fsc', s.fsc);
      return json(out);
    }
    if (method === 'PUT' && COL[name]) {
      if (!Array.isArray(body)) return json({ error: 'Cần một danh sách' }, 400);
      return set(COL[name], body) ? json({ ok: true }) : json({ error: 'Trình duyệt không cho lưu' }, 500);
    }
    if (name === 'fsc') {
      if (id === 'refresh') return json({ ok: false, error: 'Bản chia sẻ không tự lấy FSC từ UPS – mở "Xem / sửa lịch sử FSC" và thêm tay' });
      if (method === 'PUT') {
        const f = { ...get('fsc', s.fsc), history: (body.history || []).slice().sort((a, b) => (a.from < b.from ? 1 : -1)) };
        set('fsc', f);
        return json(f);
      }
    }
    if (name === 'quotes') {
      const q = get('quotes', []);
      if (method === 'GET') return json(q);
      if (method === 'POST') {
        const item = { ...body, id: 'q-' + Date.now().toString(36), savedAt: new Date().toISOString() };
        q.unshift(item);
        set('quotes', q);
        return json(item);
      }
      if (method === 'DELETE') { set('quotes', q.filter((x) => x.id !== id)); return json({ ok: true }); }
    }
    if (name === 'parse-excel') return json({ error: 'Nhập file Excel chỉ làm được trên app chạy ở máy chính' }, 400);
    return json({ error: 'Không có chức năng này' }, 404);
  };

  // Trang chia sẻ không hiện hộp thoại của trình duyệt: xác nhận coi như đồng ý,
  // hộp nhập chữ lấy giá trị gợi ý (không có gợi ý thì bỏ qua thao tác đó).
  window.confirm = () => true;
  window.prompt = (msg, def) => (def == null ? null : String(def));

  // Thanh thông báo + nút khôi phục dữ liệu gốc
  window.addEventListener('DOMContentLoaded', async () => {
    const s = await load();
    const bar = document.createElement('div');
    bar.className = 'sharebar';
    const d = s.snapshot.split('-').reverse().join('/');
    bar.innerHTML = `Bản chia sẻ – dữ liệu giá ngày ${d}. Sửa đổi và báo giá đã lưu chỉ nằm trên trình duyệt của bạn. <button type="button" id="reset-local">Khôi phục dữ liệu gốc</button>`;
    document.body.prepend(bar);
    document.getElementById('reset-local').onclick = () => {
      try { Object.keys(localStorage).filter((k) => k.startsWith(KEY) && k !== KEY + 'quotes').forEach((k) => localStorage.removeItem(k)); } catch (e) {}
      location.reload();
    };
  });
})();
