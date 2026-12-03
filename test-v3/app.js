// app.js — Nghiệp vụ: 2 bên riêng biệt, tiền null ≠ 0, thống kê tính lại sau mỗi thay đổi.
(function () {
  'use strict';
  const DB = window.CuoiDB;
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));

  let side = 'trai';
  let savedScroll = 0;
  let filters = { search: '', group: '', invited: '', returned: '', money: '' };
  try {
    const savedSide = localStorage.getItem('cuoi_last_side');
    if (savedSide === 'trai' || savedSide === 'gai') side = savedSide;
    const savedFilters = JSON.parse(localStorage.getItem('cuoi_last_filters') || 'null');
    if (savedFilters && typeof savedFilters === 'object') {
      filters.search = typeof savedFilters.search === 'string' ? savedFilters.search : '';
      filters.group = typeof savedFilters.group === 'string' ? savedFilters.group : '';
      filters.invited = savedFilters.invited === 'da' || savedFilters.invited === 'chua' ? savedFilters.invited : '';
      // Chỉ kiểm tra kiểu ở đây (renderStatusFilter sẽ xóa nếu mã không còn tồn tại),
      // vì danh sách trạng thái được định nghĩa sau đoạn này, gọi getAllStatuses() ở đây sẽ lỗi TDZ.
      filters.returned = typeof savedFilters.returned === 'string' ? savedFilters.returned : '';
      filters.money = savedFilters.money === 'co' || savedFilters.money === 'chua' ? savedFilters.money : '';
    }
    savedScroll = Number(localStorage.getItem('cuoi_last_scroll') || 0) || 0;
  } catch (e) {}
  let guests = [];
  let groups = [];
  // Các mục đang thu gọn, lưu lại để lần mở sau vẫn thu gọn như cũ.
  let collapsedGroups = new Set();
  try {
    const savedCollapsed = JSON.parse(localStorage.getItem('cuoi_collapsed_groups') || '[]');
    if (Array.isArray(savedCollapsed)) collapsedGroups = new Set(savedCollapsed.filter((x) => typeof x === 'string'));
  } catch (e) {}
  function saveCollapsedGroups() {
    try { localStorage.setItem('cuoi_collapsed_groups', JSON.stringify(Array.from(collapsedGroups))); } catch (e) {}
  }
  // Phong bì ngoài danh sách (khách đến mà không có trong danh sách mời): lưu LocalStorage.
  let outsideEnvelopes = [];
  try {
    const savedEnv = JSON.parse(localStorage.getItem('cuoi_phong_bi_ngoai') || '[]');
    if (Array.isArray(savedEnv)) outsideEnvelopes = savedEnv.filter((x) => x && typeof x.name === 'string' && x.name.trim() && Number.isInteger(x.amount) && x.amount > 0 && typeof x.id === 'string');
  } catch (e) { outsideEnvelopes = []; }
  function saveOutsideEnvelopes() { try { localStorage.setItem('cuoi_phong_bi_ngoai', JSON.stringify(outsideEnvelopes)); } catch (e) {} }
  let envelopeReturn = false; // mở form/xác nhận từ mục Tổng kết phong bì thì quay lại đó sau khi xong
  function returnToEnvelopeSummary() {
    if (!envelopeReturn) return;
    envelopeReturn = false;
    renderEnvelopeSummary();
    openOverlay('#envelopeModal');
  }
  let editingGuest = null; // {id|null, invited, returned}
  let editingGroup = null;
  let newGroupParentId = null; // khi bấm + Mục con, mục mới sẽ là con của mục này
  let pendingImport = null;
  // Vòng 2 — an toàn dữ liệu: sao lưu version 2, bản chụp trong máy + Hoàn tác.
  const BACKUP_VERSION = 2;
  // Vòng 48 — phiên bản app đang chạy; trang so với version.json trên máy chủ
  // để báo "Có bản mới" khi máy chủ đã có bản mới hơn (theo Claude vòng 47).
  // Đổi số này + version.json + CACHE trong service-worker.js mỗi lần đẩy live.
  const APP_VERSION = 'v33';
  // Kết nối B bước 1 (vòng 53): địa chỉ máy chủ Sheet, DÙNG CHUNG với trang
  // thiệp tay. Một hằng duy nhất, không rải nhiều chỗ; đổi thì sửa ở đây.
  const SHEET_API_URL = 'https://script.google.com/macros/s/AKfycbxGkVC-pnendP4VVX-q6tGdiqhG1HqLvpXZWuMOvdmOPOY68ssIzxvGwYrYHY4zQxe8_A/exec';
  // Mã khóa quản lý: cùng tên khóa localStorage với trang thiệp tay
  // ('linkmoi_manager_key'). Màn So sánh có ô nhập riêng, không dựa vào
  // việc đọc chung kho (chưa kiểm chứng trên iPhone); nếu máy đã nhớ mã
  // thì điền sẵn vào ô cho tiện. Không đưa mã vào sao lưu JSON, text xuất
  // hay code đẩy GitHub.
  const CMP_KEY_LS = 'linkmoi_manager_key';
  const UNDO_KEY = 'cuoi_hoan_tac_thay_the';
  let pendingImportValidated = null;
  let replaceReady = false; // đã chụp trong máy + đã báo tên file tải, mới cho thay thế
  let replaceDownloadName = '';
  let lastSnapshotError = ''; // lý do chụp trong máy thất bại lần gần nhất
  // Ghi LocalStorage mà NÉM lỗi ra ngoài (khác các hàm save* vốn nuốt lỗi).
  // Chỉ dùng ở đường Thay thế/Hoàn tác để lỗi đầy bộ nhớ được phát hiện
  // và khôi phục, thay vì lặng lẽ lệch dữ liệu.
  function setLSOrThrow(key, value) { localStorage.setItem(key, value); }
  let confirmCallback = null;
  let confirmCancelCallback = null;
  let saving = false;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(t._timer);
    t._timer = setTimeout(() => t.classList.remove('show'), 2600);
  }
  function openOverlay(id) { $(id).classList.add('open'); }
  function closeOverlay(id) { $(id).classList.remove('open'); }
  function closeAll() { $$('.overlay').forEach((o) => o.classList.remove('open')); }

  function sideName(s) { return s === 'trai' ? 'Nhà trai' : 'Nhà gái'; }
  function groupsFor(s) {
    // Thứ tự hiển thị có phân cấp: mục gốc theo order, ngay sau mỗi mục gốc là các mục con của nó theo order.
    const out = [];
    groups.filter((g) => g.side === s && !g.parentId).sort((a, b) => a.order - b.order).forEach((top) => {
      out.push(top);
      groups.filter((g) => g.side === s && g.parentId === top.id).sort((a, b) => a.order - b.order).forEach((c) => out.push(c));
    });
    return out;
  }
  function topGroupsFor(s) { return groups.filter((g) => g.side === s && !g.parentId).sort((a, b) => a.order - b.order); }
  function childrenOf(parentId, s) { return groups.filter((g) => g.side === s && g.parentId === parentId).sort((a, b) => a.order - b.order); }
  function siblingsOf(gr) { return gr.parentId ? childrenOf(gr.parentId, gr.side) : topGroupsFor(gr.side); }
  function groupParent(gr) { return gr && gr.parentId ? groups.find((x) => x.id === gr.parentId) : null; }
  function guestsFor(s) { return guests.filter((g) => g.side === s); }
  function groupName(id) {
    const g = groups.find((x) => x.id === id);
    if (!g) return 'Khác';
    const par = groupParent(g);
    return par ? par.name + ' / ' + g.name : g.name;
  }

  const DEFAULT_STATUSES = [
    { id: 'cho', label: 'Mình chưa mừng gì' },
    { id: 'da', label: 'Mình đã mừng cưới' },
    { id: 'thang', label: 'Chơi đầy tháng' },
    { id: 'hieu', label: 'Đám hiếu' },
    { id: 'om', label: 'Thăm ốm' },
  ];
  let customStatuses = [];
  try {
    const saved = JSON.parse(localStorage.getItem('cuoi_custom_statuses') || '[]');
    if (Array.isArray(saved)) customStatuses = saved.filter((s) => s && typeof s.id === 'string' && typeof s.label === 'string' && s.label.trim() && !DEFAULT_STATUSES.some((d) => d.id === s.id));
  } catch (e) {}
  function getAllStatuses() { return DEFAULT_STATUSES.concat(customStatuses); }
  function saveCustomStatuses() { try { localStorage.setItem('cuoi_custom_statuses', JSON.stringify(customStatuses)); } catch (e) {} }
  function returnedLabel(v) { const s = getAllStatuses().find((x) => x.id === v); return s ? s.label : DEFAULT_STATUSES[0].label; }
  function returnedClass(v) { return v === 'cho' ? 'waiting' : 'occasion'; }
  function nextReturned(v) {
    const list = getAllStatuses();
    const i = list.findIndex((x) => x.id === v);
    return list[(i + 1) % list.length].id;
  }

  // Phong bì = khách đã ghi tiền mừng lớn hơn 0. Tiền 0đ (nhập tay) không tính là phong bì.
  function envelopeTotals() {
    const env = guests.filter((g) => g.amount !== null && g.amount !== undefined && g.amount > 0);
    const per = (list) => ({ count: list.length, total: list.reduce((s, g) => s + g.amount, 0) });
    const trai = per(env.filter((g) => g.side === 'trai'));
    const gai = per(env.filter((g) => g.side === 'gai'));
    const outside = { count: outsideEnvelopes.length, total: outsideEnvelopes.reduce((s, x) => s + x.amount, 0) };
    const all = { count: trai.count + gai.count + outside.count, total: trai.total + gai.total + outside.total };
    return { trai, gai, outside, all, avg: all.count ? Math.round(all.total / all.count) : 0 };
  }
  function calcStats(list) {
    const total = list.length;
    const invited = list.filter((g) => g.invited).length;
    const withMoneyList = list.filter((g) => g.amount !== null && g.amount !== undefined);
    const totalMoney = withMoneyList.reduce((sum, g) => sum + g.amount, 0);
    return {
      total, invited, notInvited: total - invited, totalMoney,
      withMoney: withMoneyList.length, noMoney: total - withMoneyList.length,
      statusCounts: getAllStatuses().reduce((acc, s) => { acc[s.id] = list.filter((g) => g.returned === s.id).length; return acc; }, {}),
    };
  }

  function renderStats() {
    const mine = guestsFor(side);
    const st = calcStats(mine);
    const trai = calcStats(guestsFor('trai'));
    const gai = calcStats(guestsFor('gai'));
    $('#statSideLabel').textContent = sideName(side);
    $('#statTotalMoney').textContent = DB.formatAmount(st.totalMoney) + ' VNĐ';
    $('#statTotalMoneyCompact').textContent = 'Tổng tiền mừng nhận • ' + DB.formatCompact(st.totalMoney);
    $('#statTotalGuests').textContent = st.total;
    $('#statInvited').textContent = st.invited;
    $('#statNotInvited').textContent = st.notInvited;
    $('#statWithMoney').textContent = st.withMoney;
    $('#statusStats').innerHTML = getAllStatuses().map((s) =>
      '<div class="stat' + (filters.returned === s.id ? ' active' : '') + '" data-stat="status:' + esc(s.id) + '" role="button" tabindex="0"><b>' + (st.statusCounts[s.id] || 0) + '</b><span>' + esc(s.label) + '</span></div>').join('');
    const setStatActive = (id, on) => { const el = $(id); if (el && el.parentElement) el.parentElement.classList.toggle('active', !!on); };
    setStatActive('#statInvited', filters.invited === 'da');
    setStatActive('#statNotInvited', filters.invited === 'chua');
    setStatActive('#statWithMoney', filters.money === 'co');
    setStatActive('#statNoMoney', filters.money === 'chua');
    $('#statNoMoney').textContent = st.noMoney;
    $('#tabTraiSub').textContent = trai.total + ' khách';
    $('#tabGaiSub').textContent = gai.total + ' khách';
    $('#combinedTrai').textContent = DB.formatAmount(trai.totalMoney) + ' VNĐ';
    $('#combinedGai').textContent = DB.formatAmount(gai.totalMoney) + ' VNĐ';
    $('#combinedAll').textContent = DB.formatAmount(trai.totalMoney + gai.totalMoney) + ' VNĐ';
    const env = envelopeTotals();
    $('#envQuickTrai').textContent = env.trai.count + ' phong bì • ' + DB.formatAmount(env.trai.total) + ' VNĐ';
    $('#envQuickGai').textContent = env.gai.count + ' phong bì • ' + DB.formatAmount(env.gai.total) + ' VNĐ';
    $('#envQuickAvg').textContent = env.all.count ? DB.formatAmount(env.avg) + ' VNĐ' : '—';
    const ml = calcMungLaiSummary();
    $('#mlTotalLine').textContent = DB.formatAmount(ml.total) + ' VNĐ';
    $('#mlCountLine').textContent = ml.count + ' lượt';
    $$('.tab').forEach((t) => {
      const active = t.dataset.tab === side;
      t.classList.toggle('active', active);
      t.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    document.body.dataset.side = side;
  }

  function renderStatusFilter() {
    const sel = $('#filterReturned');
    const prev = filters.returned;
    sel.innerHTML = '<option value="">Mình đi mừng: Tất cả</option>' + getAllStatuses().map((s) =>
      '<option value="' + esc(s.id) + '"' + (s.id === prev ? ' selected' : '') + '>' + esc(s.label) + '</option>').join('');
    if (prev && !getAllStatuses().some((s) => s.id === prev)) { filters.returned = ''; sel.value = ''; }
  }

  function renderGroupFilter() {
    const sel = $('#filterGroup');
    const prev = filters.group;
    sel.innerHTML = '<option value="">Tất cả các nhóm</option>' + groupsFor(side).map((g) =>
      '<option value="' + esc(g.id) + '"' + (g.id === prev ? ' selected' : '') + '>' + esc(groupName(g.id)) + '</option>').join('');
  }

  function filteredGuests(groupId) {
    let list = guests.filter((g) => g.side === side && g.groupId === groupId);
    if (filters.group) {
      const fg = groups.find((x) => x.id === filters.group);
      const isSelf = groupId === filters.group;
      const isChildOfFilter = fg && !fg.parentId && (groups.find((x) => x.id === groupId) || {}).parentId === filters.group;
      if (!isSelf && !isChildOfFilter) return [];
    }
    if (filters.search) {
      const q = filters.search.toLowerCase();
      list = list.filter((g) => g.name.toLowerCase().includes(q) || (g.note || '').toLowerCase().includes(q));
    }
    if (filters.invited === 'da') list = list.filter((g) => g.invited);
    if (filters.invited === 'chua') list = list.filter((g) => !g.invited);
    if (filters.money === 'co') list = list.filter((g) => g.amount !== null && g.amount !== undefined);
    if (filters.money === 'chua') list = list.filter((g) => g.amount === null || g.amount === undefined);
    if (filters.returned) list = list.filter((g) => g.returned === filters.returned);
    // Danh sách khách luôn xếp theo tên A → Z (tiếng Việt), không xếp theo thời gian sửa nữa.
    return list.sort((a, b) => a.name.localeCompare(b.name, 'vi', { sensitivity: 'base' }));
  }

  // Ket noi A: mo trang thiep tay (DT-v2) voi ten/xung ho/ben dien san qua URL.
  // Chi truyen 3 truong nay — khong tien, khong ghi chu, khong trang thai
  // "Da moi" (trang thai dong bo qua Sheet o buoc sau). window.CuoiThiepTayBase
  // chi de test tro sang ban local; tren ban live luon dung THIEP_TAY_BASE.
  const THIEP_TAY_BASE = 'https://blvckd2096.github.io/DT-v2/thiep-tay-sua-ten.html';
  const THIEP_HONORIFICS = ['Gia đình anh chị', 'Gia đình', 'Anh chị', 'Anh', 'Chị', 'Ông', 'Bà', 'Bác', 'Cô', 'Chú', 'Thầy', 'Bạn', 'Em', 'Quý khách'];
  function splitHonorific(name) {
    const n = String(name || '').trim().replace(/\s+/g, ' ');
    for (const h of THIEP_HONORIFICS) {
      if (n.toLowerCase().startsWith(h.toLowerCase() + ' ')) return { honorific: h, name: n.slice(h.length + 1).trim() };
    }
    return { honorific: 'Bạn', name: n };
  }
  function thiepTayUrl(g) {
    const s = splitHonorific(g.name);
    const base = (typeof window !== 'undefined' && window.CuoiThiepTayBase) || THIEP_TAY_BASE;
    return base + '?ten=' + encodeURIComponent(s.name.slice(0, 120)) + '&xung=' + encodeURIComponent(s.honorific) + '&ben=' + encodeURIComponent(g.side === 'gai' ? 'gai' : 'trai');
  }
  function guestCardHTML(g) {
    const moneyVal = g.amount === null || g.amount === undefined ? '' : DB.formatAmount(g.amount);
    const notePreview = (g.note || '').trim();
    const shortNote = notePreview.length > 90 ? notePreview.slice(0, 90) + '…' : notePreview;
    return '' +
    '<article class="guest" data-guest-id="' + esc(g.id) + '">' +
      '<div class="guest-top">' +
        '<div style="min-width:0"><div class="guest-name"><button type="button" data-edit="' + esc(g.id) + '">' + esc(g.name) + '</button></div>' +
        '<div class="guest-sub">' + esc(groupName(g.groupId)) + (g.peopleCount ? ' • ' + g.peopleCount + ' người' : '') + (g.amount === null ? ' • Chưa ghi tiền' : ' • ' + DB.formatAmount(g.amount) + ' VNĐ') + '</div></div>' +
        '<button type="button" class="pill ' + (g.invited ? 'invited' : 'notinvited') + '" data-toggle-invite="' + esc(g.id) + '">' + (g.invited ? 'Đã mời' : 'Chưa mời') + '</button>' +
      '</div>' +
      '<div class="guest-middle">' +
        '<div class="money-wrap"><input type="text" inputmode="decimal" data-money="' + esc(g.id) + '" value="' + esc(moneyVal) + '" placeholder="Tiền mừng nhận" aria-label="Tiền mừng nhận của ' + esc(g.name) + '"><span>VNĐ</span></div>' +
        '<button type="button" class="pill ' + returnedClass(g.returned) + '" data-toggle-returned="' + esc(g.id) + '">' + returnedLabel(g.returned) + '</button>' +
      '</div>' +
      (shortNote ? '<div class="note-preview">' + esc(shortNote) + '</div>' : '') +
      '<div class="guest-actions"><button type="button" class="text-btn" data-expand="' + esc(g.id) + '">Chi tiết ▾</button>' +
      '<button type="button" class="text-btn" data-edit="' + esc(g.id) + '">Sửa</button>' +
      '<a class="text-btn" href="' + esc(thiepTayUrl(g)) + '" target="_blank" rel="noopener">Tạo thiệp</a>' +
      '<button type="button" class="text-btn danger" data-delete="' + esc(g.id) + '">Xóa</button></div>' +
      '<div class="guest-detail" data-detail="' + esc(g.id) + '">' +
        '<label>Nhập nhanh</label><div class="quick-row">' +
          '<button type="button" data-quick="' + esc(g.id) + '" data-amount="200000">200K</button>' +
          '<button type="button" data-quick="' + esc(g.id) + '" data-amount="300000">300K</button>' +
          '<button type="button" data-quick="' + esc(g.id) + '" data-amount="500000">500K</button>' +
          '<button type="button" data-quick="' + esc(g.id) + '" data-amount="1000000">1M</button>' +
        '</div>' +
        '<label>Chuyển nhóm</label><select data-move="' + esc(g.id) + '">' + groupsFor(side).map((gr) =>
          '<option value="' + esc(gr.id) + '"' + (gr.id === g.groupId ? ' selected' : '') + '>' + esc(groupName(gr.id)) + '</option>').join('') + '</select>' +
        '<label>Ghi chú</label><textarea data-note="' + esc(g.id) + '" maxlength="1000" placeholder="Ví dụ: Đã gửi thiệp, cần gọi xác nhận…">' + esc(g.note || '') + '</textarea>' +
        '<p class="muted small" style="margin:6px 0 0">Ghi chú lưu tự động khi bạn rời khỏi ô nhập.</p>' +
      '</div>' +
    '</article>';
  }

  function renderList() {
    const wrap = $('#guestList');
    const topGroups = topGroupsFor(side);
    let html = '';
    let totalShown = 0;
    let shownGroups = 0;
    const filtering = filters.search || filters.group || filters.invited || filters.returned || filters.money;
    // Một mục con: header + danh sách khách của riêng nó, thụt vào trong mục cha.
    function childSectionHTML(gr) {
      const list = filteredGuests(gr.id);
      if (filtering && list.length === 0) return { html: '', count: 0 };
      const allInGroup = guests.filter((g) => g.side === side && g.groupId === gr.id);
      const invitedInGroup = allInGroup.filter((g) => g.invited).length;
      const collapsed = collapsedGroups.has(gr.id);
      let h = '<section class="subgroup" data-group-section="' + esc(gr.id) + '"><div class="subgroup-head"><div><h4>' + esc(gr.name) + '</h4>' +
        '<div class="count">' + invitedInGroup + '/' + allInGroup.length + ' đã mời' + (collapsed ? ' • Đã thu gọn' : '') + '</div></div>' +
        '<div class="group-actions">' +
          '<button type="button" class="mini-btn" data-group-collapse="' + esc(gr.id) + '" aria-label="' + (collapsed ? 'Mở rộng mục' : 'Thu gọn mục') + '">' + (collapsed ? '▸' : '▾') + '</button>' +
          '<button type="button" class="mini-btn thao-tac-btn" data-group-menu="' + esc(gr.id) + '" aria-expanded="false" aria-label="Thao tác nhóm “' + esc(gr.name) + '”">Thao tác nhóm ▾</button>' +
        '</div></div>' +
        '<div class="group-menu" data-group-menu-panel="' + esc(gr.id) + '" hidden>' +
          '<button type="button" class="mini-btn" data-group-up="' + esc(gr.id) + '" aria-label="Đưa mục con lên trên">↑ Lên</button>' +
          '<button type="button" class="mini-btn" data-group-down="' + esc(gr.id) + '" aria-label="Đưa mục con xuống dưới">↓ Xuống</button>' +
          '<button type="button" class="mini-btn" data-group-rename="' + esc(gr.id) + '">Đổi tên</button>' +
          '<button type="button" class="mini-btn danger" data-group-delete="' + esc(gr.id) + '">Xóa mục</button>' +
        '</div>';
      h += '<div class="subgroup-body"' + (collapsed ? ' hidden' : '') + '>';
      if (list.length === 0) h += '<p class="muted small" style="padding:0 2px">Chưa có khách trong mục này.</p>';
      else h += list.map(guestCardHTML).join('');
      h += '</div></section>';
      return { html: h, count: list.length };
    }
    topGroups.forEach((gr) => {
      const children = childrenOf(gr.id, side);
      const directList = filteredGuests(gr.id);
      const childParts = children.map(childSectionHTML);
      const childShown = childParts.filter((x) => x.html);
      if (filtering && directList.length === 0 && childShown.length === 0) return;
      totalShown += directList.length + childParts.reduce((s, x) => s + x.count, 0);
      const altClass = (shownGroups % 2 === 1) ? ' group-alt' : '';
      shownGroups++;
      const subtreeIds = [gr.id].concat(children.map((c) => c.id));
      const allInGroup = guests.filter((g) => g.side === side && subtreeIds.includes(g.groupId));
      const invitedInGroup = allInGroup.filter((g) => g.invited).length;
      const collapsed = collapsedGroups.has(gr.id);
      html += '<section class="group' + altClass + '" data-group-section="' + esc(gr.id) + '"><div class="group-head"><div><h3>' + esc(gr.name) + '</h3>' +
        '<div class="count">' + invitedInGroup + '/' + allInGroup.length + ' đã mời' + (collapsed ? ' • Đã thu gọn' : '') + '</div></div>' +
        '<div class="group-actions">' +
          '<button type="button" class="mini-btn" data-group-collapse="' + esc(gr.id) + '" aria-label="' + (collapsed ? 'Mở rộng mục' : 'Thu gọn mục') + '">' + (collapsed ? '▸' : '▾') + '</button>' +
          '<button type="button" class="mini-btn thao-tac-btn" data-group-menu="' + esc(gr.id) + '" aria-expanded="false" aria-label="Thao tác nhóm “' + esc(gr.name) + '”">Thao tác nhóm ▾</button>' +
        '</div></div>' +
        '<div class="group-menu" data-group-menu-panel="' + esc(gr.id) + '" hidden>' +
          '<button type="button" class="mini-btn" data-group-up="' + esc(gr.id) + '" aria-label="Đưa nhóm lên trên">↑ Lên</button>' +
          '<button type="button" class="mini-btn" data-group-down="' + esc(gr.id) + '" aria-label="Đưa nhóm xuống dưới">↓ Xuống</button>' +
          '<button type="button" class="mini-btn" data-group-rename="' + esc(gr.id) + '">Đổi tên</button>' +
          '<button type="button" class="mini-btn danger" data-group-delete="' + esc(gr.id) + '">Xóa mục</button>' +
          '<button type="button" class="mini-btn" data-group-add-child="' + esc(gr.id) + '">+ Mục con</button>' +
        '</div>';
      html += '<div class="group-body"' + (collapsed ? ' hidden' : '') + '>';
      if (directList.length > 0) html += directList.map(guestCardHTML).join('');
      else if (children.length === 0) html += '<p class="muted small" style="padding:0 2px">Chưa có khách trong nhóm này.</p>';
      childShown.forEach((x) => { html += x.html; });
      html += '</div></section>';
    });
    // Nút Thêm mục mới ở cuối danh sách cho dễ thấy, ngoài nút ở thanh công cụ.
    html += '<div class="card add-group-card"><button type="button" class="add-group-bottom" data-add-group>＋ Thêm mục mới</button><p class="muted small" style="text-align:center;margin:6px 0 0">Tạo thêm một mục khách mời cho bên đang chọn.</p></div>';
    wrap.innerHTML = html;
    $('#emptyState').hidden = !(topGroups.length === 0 || (totalShown === 0 && !filters.search && !filters.group && !filters.invited && !filters.returned && !filters.money && guestsFor(side).length === 0));
    if (totalShown === 0 && guestsFor(side).length > 0) {
      wrap.innerHTML = '<div class="card empty"><b>Không tìm thấy khách phù hợp</b><span>Thử đổi từ khóa hoặc bộ lọc.</span></div>';
    }
    renderActiveFilterBar();
    if (activeStat) renderStatDetail();
  }

  function renderActiveFilterBar() {
    const bar = $('#activeFilterBar');
    if (!bar) return;
    if (activeStat) { bar.hidden = true; return; }
    const parts = [];
    if (filters.group) parts.push('Nhóm: ' + groupName(filters.group));
    if (filters.invited === 'da') parts.push('Đã mời');
    if (filters.invited === 'chua') parts.push('Chưa mời');
    if (filters.returned) parts.push(returnedLabel(filters.returned));
    if (filters.money === 'co') parts.push('Có tiền mừng nhận');
    if (filters.money === 'chua') parts.push('Chưa ghi tiền');
    if (filters.search) parts.push('Tìm: ' + filters.search);
    if (parts.length === 0) { bar.hidden = true; return; }
    bar.hidden = false;
    $('#activeFilterText').textContent = 'Đang xem: ' + parts.join(' • ') + ' — danh sách xếp A → Z, bấm lại vào ô thống kê để bỏ lọc.';
  }
  let activeStat = null; // ô thống kê đang mở list phẳng, null = xem danh sách theo mục như cũ
  function statLabelFor(stat) {
    if (stat === 'all') return 'Tất cả khách';
    if (stat === 'invited') return 'Đã mời';
    if (stat === 'notinvited') return 'Chưa mời';
    if (stat === 'withmoney') return 'Có tiền mừng nhận';
    if (stat === 'nomoney') return 'Chưa ghi tiền';
    if (stat.startsWith('status:')) return returnedLabel(stat.slice(7));
    return 'Tất cả khách';
  }
  function getStatGuests(stat) {
    let list = guestsFor(side);
    if (stat === 'all') { /* giữ nguyên */ }
    else if (stat === 'invited') list = list.filter((g) => g.invited);
    else if (stat === 'notinvited') list = list.filter((g) => !g.invited);
    else if (stat === 'withmoney') list = list.filter((g) => g.amount !== null && g.amount !== undefined);
    else if (stat === 'nomoney') list = list.filter((g) => g.amount === null || g.amount === undefined);
    else if (stat.startsWith('status:')) list = list.filter((g) => g.returned === stat.slice(7));
    else return [];
    return list.sort((a, b) => a.name.localeCompare(b.name, 'vi', { sensitivity: 'base' }));
  }
  function getExportGuests() {
    // Xuất đúng danh sách đang xem: nếu đang mở list phẳng thống kê thì xuất list đó,
    // nếu không thì xuất danh sách của bên đang chọn sau khi áp bộ lọc hiện tại (tìm, nhóm, mời, mừng, tiền), xếp A → Z.
    if (activeStat) return getStatGuests(activeStat);
    let list = guestsFor(side);
    if (filters.group) {
      const fg = groups.find((x) => x.id === filters.group);
      list = list.filter((g) => g.groupId === filters.group || (fg && !fg.parentId && (groups.find((x) => x.id === g.groupId) || {}).parentId === filters.group));
    }
    if (filters.search) {
      const q = filters.search.toLowerCase();
      list = list.filter((g) => g.name.toLowerCase().includes(q) || (g.note || '').toLowerCase().includes(q));
    }
    if (filters.invited === 'da') list = list.filter((g) => g.invited);
    if (filters.invited === 'chua') list = list.filter((g) => !g.invited);
    if (filters.money === 'co') list = list.filter((g) => g.amount !== null && g.amount !== undefined);
    if (filters.money === 'chua') list = list.filter((g) => g.amount === null || g.amount === undefined);
    if (filters.returned) list = list.filter((g) => g.returned === filters.returned);
    return list.sort((a, b) => a.name.localeCompare(b.name, 'vi', { sensitivity: 'base' }));
  }
  function buildExportText(list) {
    const invited = list.filter((g) => g.invited).length;
    const scope = activeStat ? 'Đang xem: ' + statLabelFor(activeStat) : (filters.group ? 'Nhóm: ' + groupName(filters.group) : 'Tất cả các nhóm');
    const lines = [];
    lines.push('Danh sách khách mời - ' + sideName(side));
    lines.push(scope);
    list.forEach((g, i) => {
      lines.push((i + 1) + '. ' + g.name + ' - ' + groupName(g.groupId) + ' - ' + (g.invited ? 'Đã mời' : 'Chưa mời'));
    });
    lines.push('Tổng: ' + list.length + ' khách (' + invited + ' đã mời, ' + (list.length - invited) + ' chưa mời)');
    return lines.join('\n');
  }
  function buildExportTextShort(list) {
    // Bản ngắn gọn để copy sang tạo link: chỉ tên nhóm, tên người, tổng số lượng.
    // Xếp theo từng nhóm (đúng thứ tự nhóm trong app), trong mỗi nhóm xếp A → Z.
    // Dòng tên nhóm kết thúc bằng ":" để trang tạo link nhận đúng nhóm.
    const lines = [];
    lines.push('Danh sách khách mời - ' + sideName(side));
    const seen = new Set();
    const pushGroup = (groupId) => {
      if (seen.has(groupId)) return;
      seen.add(groupId);
      const gs = list.filter((g) => g.groupId === groupId);
      if (gs.length === 0) return;
      lines.push(groupName(groupId) + ':');
      gs.forEach((g, i) => { lines.push((i + 1) + '. ' + g.name); });
    };
    groupsFor(side).forEach((gr) => pushGroup(gr.id));
    list.forEach((g) => pushGroup(g.groupId));
    lines.push('Tổng: ' + list.length + ' khách');
    return lines.join('\n');
  }
  function openTextExport(mode) {
    const list = getExportGuests();
    if (list.length === 0) { toast('Không có khách nào trong danh sách đang xem.'); return; }
    const short = mode === 'short';
    $('#textExportContent').value = short ? buildExportTextShort(list) : buildExportText(list);
    const titleEl = $('#textExportTitle'); if (titleEl) titleEl.textContent = short ? 'Xuất Text ngắn gọn' : 'Xuất Text danh sách đang xem';
    $('#textExportSummary').textContent = short
      ? list.length + ' khách • chỉ gồm tên nhóm, tên người và tổng số lượng, xếp theo nhóm, A → Z trong mỗi nhóm.'
      : list.length + ' khách • chỉ gồm tên, nhóm và trạng thái mời, xếp A → Z.';
    openOverlay('#textExportModal');
  }
  function renderStatDetail() {
    const panel = $('#statDetail');
    if (!panel) return;
    if (!activeStat) { panel.hidden = true; const gl = $('#guestList'); if (gl) gl.hidden = false; return; }
    const list = getStatGuests(activeStat);
    $('#statDetailTitle').textContent = 'Đang xem: ' + statLabelFor(activeStat);
    $('#statDetailSub').textContent = list.length + ' khách • xếp A → Z • bấm Đóng để về danh sách theo mục.';
    $('#statDetailList').innerHTML = list.length === 0
      ? '<div class="card empty"><b>Không có khách nào thuộc ô này</b><span>Thử bấm ô khác.</span></div>'
      : list.map(guestCardHTML).join('');
    panel.hidden = false;
    const gl = $('#guestList'); if (gl) gl.hidden = true;
    const es = $('#emptyState'); if (es) es.hidden = true;
  }
  function closeStatDetailView() {
    if (!activeStat) return;
    activeStat = null;
    const panel = $('#statDetail'); if (panel) panel.hidden = true;
    const gl = $('#guestList'); if (gl) gl.hidden = false;
  }
  function renderAll() { renderStats(); renderGroupFilter(); renderStatusFilter(); renderList(); renderActiveFilterBar(); }

  function refreshStatsAndTabs() { renderStats(); }

  // ---------- Lưu khách ----------
  function saveGuestRecord(g, silent) {
    const err = DB.validateGuest(g);
    if (err) { toast(err); return Promise.reject(new Error(err)); }
    g.updatedAt = DB.nowISO();
    return DB.saveGuest(g).then(() => {
      const i = guests.findIndex((x) => x.id === g.id);
      if (i >= 0) guests[i] = g; else guests.push(g);
      renderStats();
      if (!silent) toast('Đã lưu khách mời.');
    }).catch((e) => { toast('Lỗi lưu dữ liệu: ' + e.message); throw e; });
  }

  function toggleInvite(id) {
    const g = guests.find((x) => x.id === id);
    if (!g) return;
    g.invited = !g.invited;
    // Cập nhật nút tại chỗ, không render lại toàn danh sách (giữ vị trí cuộn).
    const btn = document.querySelector('[data-toggle-invite="' + CSS.escape(id) + '"]');
    if (btn) {
      btn.textContent = g.invited ? 'Đã mời' : 'Chưa mời';
      btn.className = 'pill ' + (g.invited ? 'invited' : 'notinvited');
    }
    saveGuestRecord(g, true).then(() => renderList()).catch(() => renderAll());
  }
  function toggleReturned(id) {
    const g = guests.find((x) => x.id === id);
    if (!g) return;
    g.returned = nextReturned(g.returned);
    const btn = document.querySelector('[data-toggle-returned="' + CSS.escape(id) + '"]');
    if (btn) {
      btn.textContent = returnedLabel(g.returned);
      btn.className = 'pill ' + returnedClass(g.returned);
    }
    saveGuestRecord(g, true).then(() => { renderStats(); if (activeStat) renderStatDetail(); }).catch(() => renderAll());
  }

  function saveMoneyFromInput(input) {
    const id = input.dataset.money;
    const g = guests.find((x) => x.id === id);
    if (!g) return;
    const parsed = DB.parseAmount(input.value);
    if (Number.isNaN(parsed)) {
      toast('Số tiền không hợp lệ. Chỉ nhập số.');
      input.value = g.amount === null || g.amount === undefined ? '' : DB.formatAmount(g.amount);
      return;
    }
    if (parsed === g.amount) {
      input.value = parsed === null ? '' : DB.formatAmount(parsed);
      return;
    }
    g.amount = parsed;
    saveGuestRecord(g, true).then(() => {
      input.value = parsed === null ? '' : DB.formatAmount(parsed);
      renderList();
    });
  }

  // Nhóm mặc định cho lần thêm sau = nhóm của lần nhập trước, lưu riêng từng bên.
  function getLastGroupId(s) {
    try { return localStorage.getItem('cuoi_last_group_' + s) || ''; } catch (e) { return ''; }
  }
  function setLastGroupId(s, groupId) {
    try { if (groupId) localStorage.setItem('cuoi_last_group_' + s, groupId); } catch (e) {}
  }

  // ---------- Form khách ----------
  function isFamilyGroup(groupId) {
    const gr = groups.find((x) => x.id === groupId);
    return !!(gr && gr.name.trim() === 'Gia đình');
  }
  function clampPeople(n) {
    n = parseInt(n, 10);
    if (Number.isNaN(n)) return 1;
    return Math.min(99, Math.max(1, n));
  }
  function setPeople(n) {
    const v = clampPeople(n);
    $('#fPeople').value = v;
    if (editingGuest) editingGuest.peopleCount = v;
    return v;
  }
  function updatePeopleField() {
    const show = isFamilyGroup($('#fGroup').value);
    $('#peopleField').hidden = !show;
  }
  function openGuestForm(guest) {
    editingGuest = guest
      ? { id: guest.id, invited: guest.invited, returned: guest.returned, peopleCount: (Number.isInteger(guest.peopleCount) ? guest.peopleCount : null) }
      : { id: null, invited: false, returned: 'cho', peopleCount: 1 };
    $('#guestModalTitle').textContent = guest ? 'Sửa khách mời' : 'Thêm khách mời';
    $('#fName').value = guest ? guest.name : '';
    const sel = $('#fGroup');
    const myGroups = groupsFor(side);
    // Sửa thì giữ nhóm của khách đó; thêm mới thì lấy nhóm lần nhập trước, nếu nhóm đó không còn thì về nhóm đầu tiên.
    let defaultGroupId = guest ? guest.groupId : getLastGroupId(side);
    if (!myGroups.find((gr) => gr.id === defaultGroupId)) defaultGroupId = myGroups[0] ? myGroups[0].id : '';
    sel.innerHTML = myGroups.map((gr) => '<option value="' + esc(gr.id) + '"' + (gr.id === defaultGroupId ? ' selected' : '') + '>' + esc(groupName(gr.id)) + '</option>').join('');
    $('#fAmount').value = guest && guest.amount !== null && guest.amount !== undefined ? DB.formatAmount(guest.amount) : '';
    $('#fNote').value = guest ? (guest.note || '') : '';
    $('#fPeople').value = editingGuest.peopleCount || 1;
    updatePeopleField();
    $('#guestFormError').hidden = true;
    updateGuestSegments();
    openOverlay('#guestModal');
    setTimeout(() => $('#fName').focus(), 60);
  }
  function renderStatusButtons() {
    const wrap = $('#statusButtons');
    if (!wrap || !editingGuest) return;
    wrap.innerHTML = getAllStatuses().map((s) =>
      '<button class="seg status-btn' + (editingGuest.returned === s.id ? ' active' : '') + '" type="button" data-status="' + esc(s.id) + '">' + esc(s.label) + '</button>').join('') +
      '<button class="seg add-status-btn" type="button" data-add-status>+ Thêm trạng thái</button>';
  }
  function updateGuestSegments() {
    $('#segInvited').classList.toggle('active', !!editingGuest.invited);
    $('#segNotInvited').classList.toggle('active', !editingGuest.invited);
    renderStatusButtons();
  }

  // ---------- Xác nhận ----------
  function askConfirm(title, text, okLabel, extraHTML, cb, onCancel) {
    $('#confirmTitle').textContent = title;
    $('#confirmText').textContent = text;
    $('#confirmExtra').innerHTML = extraHTML || '';
    $('#btnConfirmOk').textContent = okLabel || 'Xác nhận xóa';
    confirmCallback = cb;
    confirmCancelCallback = onCancel || null;
    openOverlay('#confirmModal');
  }

  // Khách có groupId không còn tồn tại (ví dụ file sao lưu cũ) thì đưa về nhóm Khác, không để mất khỏi danh sách.
  function normalizeOrphans() {
    const ops = [];
    ['trai', 'gai'].forEach((s) => {
      let other = groups.find((g) => g.side === s && g.name === 'Khác');
      guests.forEach((g) => {
        if (g.side !== s) return;
        if (!groups.find((gr) => gr.id === g.groupId)) {
          if (!other) {
            const maxOrder = groupsFor(s).reduce((m, x) => Math.max(m, x.order), -1);
            other = { id: DB.uid(), side: s, name: 'Khác', order: maxOrder + 1, createdAt: DB.nowISO() };
            groups.push(other); ops.push(DB.saveGroup(other));
          }
          g.groupId = other.id; g.updatedAt = DB.nowISO(); ops.push(DB.saveGuest(g));
        }
      });
    });
    return Promise.all(ops);
  }

  // Lưu chỗ đang xem: tab + bộ lọc + vị trí cuộn, để lần vào sau trở lại đúng chỗ cũ.
  function saveView() {
    try {
      localStorage.setItem('cuoi_last_side', side);
      localStorage.setItem('cuoi_last_filters', JSON.stringify(filters));
      localStorage.setItem('cuoi_last_scroll', String(Math.round(window.scrollY || 0)));
    } catch (e) {}
  }
  let scrollTimer = null;
  window.addEventListener('scroll', () => {
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(saveView, 300);
  }, { passive: true });
  document.addEventListener('visibilitychange', () => { if (document.hidden) saveView(); });
  window.addEventListener('pagehide', saveView);

  // ---------- Vòng 48: dữ liệu mẫu cho bản thử + kiểm tra bản mới ----------
  // Dữ liệu mẫu (?demo=1): CHỈ nạp khi kho khách đang trống, không bao giờ
  // ghi đè dữ liệu thật. Dùng cho bản thử (test-v3/?demo=1) để bấm được các
  // nút trước khi đẩy live, theo chỉ đạo Claude vòng 47. Tên "Khách mẫu …"
  // là dữ liệu giả, không phải khách thật.
  function seedDemoIfRequested() {
    let wantDemo = false;
    try { wantDemo = new URLSearchParams(location.search).get('demo') === '1'; } catch (e) {}
    if (!wantDemo || guests.length > 0) return Promise.resolve();
    const now = DB.nowISO();
    const gid = (sideName, groupName) => {
      const g = groups.find((x) => x.side === sideName && x.name === groupName);
      return g ? g.id : null;
    };
    const demoGuests = [
      { side: 'trai', name: 'Khách mẫu 1', group: 'Gia đình', invited: true, amount: 500000, returned: 'da' },
      { side: 'trai', name: 'Khách mẫu 2', group: 'Bạn bè', invited: true, amount: 300000, returned: 'cho' },
      { side: 'trai', name: 'Khách mẫu 3', group: 'Đồng nghiệp', invited: false, amount: null, returned: 'cho' },
      { side: 'gai', name: 'Khách mẫu 4', group: 'Gia đình', invited: true, amount: 200000, returned: 'da' },
      { side: 'gai', name: 'Khách mẫu 5', group: 'Bạn đại học', invited: true, amount: 500000, returned: 'cho' },
      { side: 'gai', name: 'Khách mẫu 6', group: 'Bạn bè', invited: false, amount: null, returned: 'cho' },
    ].map((x) => ({ id: DB.uid(), side: x.side, name: x.name, groupId: gid(x.side, x.group), invited: x.invited, amount: x.amount, returned: x.returned, peopleCount: null, note: '', createdAt: now, updatedAt: now }));
    return Promise.all(demoGuests.map((g) => DB.saveGuest(g)))
      .then(() => {
        mungLaiItems = [
          { id: DB.uid(), guestId: null, name: 'Khách mẫu 1', occasion: 'da', amount: 500000, date: '', note: '', createdAt: now },
          { id: DB.uid(), guestId: null, name: 'Khách mẫu 4', occasion: 'da', amount: 300000, date: '', note: '', createdAt: now },
        ];
        saveMungLai();
        chiThuItems = [{ id: DB.uid(), kind: 'chi', name: 'Thuê bàn ghế (mẫu)', amount: 200000, note: '', createdAt: now }];
        saveChiThu();
        outsideEnvelopes = [{ id: DB.uid(), name: 'Bạn của bố (mẫu)', amount: 400000 }];
        saveOutsideEnvelopes();
        return DB.getAllGuests();
      })
      .then((gs) => { guests = gs || []; });
  }

  // Kiểm tra bản mới: đọc version.json trên máy chủ (không qua cache trình
  // duyệt), khác bản đang chạy thì hiện banner "Có bản mới, bấm để tải lại".
  // Lỗi mạng hoặc file chưa có thì lặng lẽ bỏ qua, không báo nhầm.
  function checkAppUpdate() {
    if (!('fetch' in window)) return;
    fetch('version.json', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d && typeof d.version === 'string' && d.version !== APP_VERSION) {
          const b = document.getElementById('updateBanner');
          if (b) b.hidden = false;
        }
      })
      .catch(() => {});
  }
  // Chủ động hỏi Service Worker xem có bản mới không (trình duyệt vốn chỉ
  // kiểm tra khi mở trang; app trên màn hình chính mở đi mở lại có thể
  // không kiểm tra kịp). Gọi khi mở app và khi quay lại app.
  function requestSWUpdate() {
    if (!('serviceWorker' in navigator)) return;
    navigator.serviceWorker.getRegistration().then((reg) => { if (reg) reg.update().catch(() => {}); }).catch(() => {});
  }

  // ---------- Khởi tạo ----------
  function load() {
    return DB.ensureDefaultGroups('trai')
      .then(() => DB.ensureDefaultGroups('gai'))
      .then(() => Promise.all([DB.getAllGuests(), DB.getAllGroups()]))
      .then(([gs, grs]) => { guests = gs || []; groups = grs || []; // Chuẩn hóa mục con cũ/lỗi: mục cha không tồn tại, khác bên, là mục con, hoặc tự trỏ chính mình thì về mục gốc.
        groups.forEach((g) => { if (g.parentId) { const par = groups.find((x) => x.id === g.parentId); if (!par || par.side !== g.side || par.parentId || par.id === g.id) g.parentId = null; } });
        return normalizeOrphans(); })
      .then(() => seedDemoIfRequested())
      .then(() => {
        renderAll();
        // Khôi phục bộ lọc đã lưu vào ô nhập, rồi trở lại vị trí cuộn lần trước.
        try {
          $('#searchInput').value = filters.search;
          $('#filterInvited').value = filters.invited;
          $('#filterReturned').value = filters.returned;
          $$('[data-invite-filter]').forEach((b) => b.classList.toggle('active', b.dataset.inviteFilter === filters.invited));
          // Nhóm đã lưu có thể không còn thuộc bên này thì bỏ lọc nhóm, tránh danh sách trống oan.
          if (filters.group && !groupsFor(side).find((g) => g.id === filters.group)) { filters.group = ''; renderGroupFilter(); }
        } catch (e) {}
        renderList();
        if (savedScroll > 0) {
          requestAnimationFrame(() => requestAnimationFrame(() => window.scrollTo(0, savedScroll)));
        }
      })
      .catch((e) => { toast('Không đọc được dữ liệu: ' + e.message); });
  }

  // ---------- Sự kiện ----------
  document.addEventListener('click', (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    // Bấm một nút trong hàng "Thao tác" của nhóm (hoặc của thanh công cụ)
    // thì đóng hàng đó lại; thao tác vẫn chạy tiếp ở các nhánh dưới.
    const menuPanel = t.closest('.group-menu');
    if (menuPanel) {
      menuPanel.hidden = true;
      const tg = document.querySelector('[data-group-menu="' + CSS.escape(menuPanel.dataset.groupMenuPanel) + '"]');
      if (tg) { tg.textContent = 'Thao tác nhóm ▾'; tg.setAttribute('aria-expanded', 'false'); }
    }
    const moreRow = t.closest('#moreActionsRow');
    if (moreRow) {
      moreRow.hidden = true;
      const mb = $('#btnMoreActions');
      if (mb) { mb.textContent = 'Tùy chọn ▾'; mb.setAttribute('aria-expanded', 'false'); }
    }
    const id = (attr) => t.dataset[attr];
    if (t.dataset.tab) {
      closeStatDetailView();
      side = t.dataset.tab;
      filters.group = '';
      $('#filterGroup').value = '';
      renderAll();
      window.scrollTo(0, 0);
      saveView();
      return;
    }
    if (t.dataset.inviteFilter !== undefined) {
      closeStatDetailView();
      filters.invited = t.dataset.inviteFilter;
      $('#filterInvited').value = filters.invited;
      $$('[data-invite-filter]').forEach((b) => b.classList.toggle('active', b.dataset.inviteFilter === filters.invited));
      renderList(); saveView();
      return;
    }
    if (t.dataset.status !== undefined) {
      if (editingGuest) { editingGuest.returned = t.dataset.status; updateGuestSegments(); }
      return;
    }
    if (t.dataset.addStatus !== undefined) {
      $('#statusModalTitle').textContent = 'Thêm trạng thái mới';
      $('#sName').value = '';
      openOverlay('#statusModal');
      setTimeout(() => $('#sName').focus(), 60);
      return;
    }
    if (id('toggleInvite')) { toggleInvite(id('toggleInvite')); return; }
    if (id('toggleReturned')) { toggleReturned(id('toggleReturned')); return; }
    if (id('expand')) {
      const detail = document.querySelector('[data-detail="' + CSS.escape(id('expand')) + '"]');
      if (detail) {
        const open = detail.classList.toggle('open');
        t.textContent = open ? 'Thu gọn ▴' : 'Chi tiết ▾';
      }
      return;
    }
    if (id('envMissing')) {
      const g = guests.find((x) => x.id === id('envMissing'));
      if (!g) return;
      envelopeReturn = true;
      if (g.side !== side) {
        closeStatDetailView();
        side = g.side;
        filters.group = '';
        $('#filterGroup').value = '';
        renderAll();
        window.scrollTo(0, 0);
        saveView();
      }
      openGuestForm(g);
      return;
    }
    if (id('envOutDel')) {
      const x = outsideEnvelopes.find((v) => v.id === id('envOutDel'));
      if (!x) return;
      envelopeReturn = true;
      askConfirm('Xóa phong bì ngoài danh sách?', 'Bạn có chắc muốn xóa phong bì của “' + x.name + '” (' + DB.formatAmount(x.amount) + ' VNĐ) không?', 'Xóa phong bì', '', () => {
        outsideEnvelopes = outsideEnvelopes.filter((v) => v.id !== x.id);
        saveOutsideEnvelopes(); renderStats();
        toast('Đã xóa phong bì ngoài danh sách.');
        returnToEnvelopeSummary();
      }, () => returnToEnvelopeSummary());
      return;
    }
    if (id('edit')) { const g = guests.find((x) => x.id === id('edit')); if (g) openGuestForm(g); return; }
    if (id('delete')) {
      const g = guests.find((x) => x.id === id('delete'));
      if (!g) return;
      askConfirm('Xóa khách mời?', 'Bạn có chắc muốn xóa “' + g.name + '” không? Hành động này không thể hoàn tác.', 'Xóa khách', '', () => {
        DB.deleteGuest(g.id).then(() => {
          guests = guests.filter((x) => x.id !== g.id);
          renderAll(); toast('Đã xóa khách mời.');
        }).catch((err) => toast('Lỗi xóa: ' + err.message));
      });
      return;
    }
    if (id('quick')) {
      const g = guests.find((x) => x.id === id('quick'));
      if (!g) return;
      g.amount = Number(t.dataset.amount);
      saveGuestRecord(g, true).then(() => renderList());
      return;
    }
    if (id('groupUp') || id('groupDown')) {
      const gid = id('groupUp') || id('groupDown');
      const gr0 = groups.find((x) => x.id === gid);
      const list = gr0 ? siblingsOf(gr0) : [];
      const idx = list.findIndex((x) => x.id === gid);
      const swapIdx = id('groupUp') ? idx - 1 : idx + 1;
      if (idx < 0 || swapIdx < 0 || swapIdx >= list.length) return;
      const a = list[idx], b = list[swapIdx];
      const tmp = a.order; a.order = b.order; b.order = tmp;
      Promise.all([DB.saveGroup(a), DB.saveGroup(b)]).then(renderAll);
      return;
    }
    if (t.dataset.groupMenu !== undefined) {
      const gid = t.dataset.groupMenu;
      const panel = document.querySelector('[data-group-menu-panel="' + CSS.escape(gid) + '"]');
      if (!panel) return;
      const willOpen = panel.hidden;
      // Đóng các hàng thao tác khác để màn hình không dài thêm.
      $$('.group-menu').forEach((p) => { p.hidden = true; });
      $$('[data-group-menu]').forEach((b) => { b.textContent = 'Thao tác nhóm ▾'; b.setAttribute('aria-expanded', 'false'); });
      panel.hidden = !willOpen;
      t.textContent = willOpen ? 'Thao tác nhóm ▴' : 'Thao tác nhóm ▾';
      t.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
      return;
    }
    if (id('groupCollapse')) {
      const gid = id('groupCollapse');
      const section = document.querySelector('[data-group-section="' + CSS.escape(gid) + '"]');
      const body = section ? Array.from(section.children).find((c) => c.classList.contains('group-body') || c.classList.contains('subgroup-body')) : null;
      if (body) {
        body.hidden = !body.hidden;
        const nowCollapsed = body.hidden;
        if (nowCollapsed) collapsedGroups.add(gid); else collapsedGroups.delete(gid);
        saveCollapsedGroups();
        t.textContent = nowCollapsed ? '▸' : '▾';
        t.setAttribute('aria-label', nowCollapsed ? 'Mở rộng mục' : 'Thu gọn mục');
        const countEl = section.querySelector('.count');
        if (countEl) {
          const base = countEl.textContent.replace(' • Đã thu gọn', '');
          countEl.textContent = nowCollapsed ? base + ' • Đã thu gọn' : base;
        }
      }
      return;
    }
    if (t.dataset.collapseAll !== undefined) {
      const myGroups = groupsFor(side);
      const anyOpen = myGroups.some((g) => !collapsedGroups.has(g.id));
      myGroups.forEach((g) => { if (anyOpen) collapsedGroups.add(g.id); else collapsedGroups.delete(g.id); });
      saveCollapsedGroups();
      renderList();
      return;
    }
    if (t.dataset.addGroup !== undefined) {
      editingGroup = null; newGroupParentId = null;
      $('#groupModalTitle').textContent = 'Thêm mục mới';
      $('#gName').value = '';
      openOverlay('#groupModal');
      setTimeout(() => $('#gName').focus(), 60);
      return;
    }
    if (t.dataset.groupAddChild !== undefined) {
      const parent = groups.find((x) => x.id === t.dataset.groupAddChild);
      if (!parent) return;
      editingGroup = null; newGroupParentId = parent.id;
      $('#groupModalTitle').textContent = 'Thêm mục con cho “' + parent.name + '”';
      $('#gName').value = '';
      openOverlay('#groupModal');
      setTimeout(() => $('#gName').focus(), 60);
      return;
    }
    if (id('groupRename')) {
      const gr = groups.find((x) => x.id === id('groupRename'));
      if (!gr) return;
      editingGroup = gr;
      $('#groupModalTitle').textContent = 'Đổi tên mục';
      $('#gName').value = gr.name;
      openOverlay('#groupModal');
      setTimeout(() => $('#gName').focus(), 60);
      return;
    }
    if (id('groupDelete')) {
      const gr = groups.find((x) => x.id === id('groupDelete'));
      if (!gr) return;
      const childGroups = childrenOf(gr.id, side);
      const inGroup = guests.filter((x) => x.side === side && x.groupId === gr.id);
      const others = groupsFor(side).filter((x) => x.id !== gr.id);
      const removeGroupLocally = () => {
        groups = groups.filter((x) => x.id !== gr.id);
        collapsedGroups.delete(gr.id); saveCollapsedGroups();
      };
      // Xóa mục cha: các mục con không bị xóa, chúng trở thành mục gốc.
      const promoteChildren = () => {
        if (childGroups.length === 0) return Promise.resolve();
        const topMax = topGroupsFor(side).reduce((m, g) => Math.max(m, g.order), -1);
        return Promise.all(childGroups.map((c, i) => { c.parentId = null; c.order = topMax + 1 + i; return DB.saveGroup(c); }));
      };
      if (inGroup.length === 0 && childGroups.length === 0) {
        askConfirm('Xóa mục?', 'Xóa mục “' + groupName(gr.id) + '” không? Mục này đang trống.', 'Xóa mục', '', () => {
          DB.deleteGroup(gr.id).then(() => { removeGroupLocally(); renderAll(); toast('Đã xóa mục.'); });
        });
      } else if (inGroup.length === 0 && childGroups.length > 0) {
        askConfirm('Xóa mục cha?', 'Mục “' + gr.name + '” đang có ' + childGroups.length + ' mục con. Các mục con sẽ trở thành mục gốc, không bị xóa cùng. Bạn có chắc muốn xóa mục cha?', 'Xóa mục cha', '', () => {
          promoteChildren().then(() => DB.deleteGroup(gr.id)).then(() => load()).then(() => toast('Đã xóa mục cha, các mục con đã thành mục gốc.'));
        });
      } else if (others.length === 0) {
        toast('Không thể xóa mục cuối cùng khi vẫn còn khách. Hãy chuyển khách sang mục mới trước.');
      } else {
        const opts = others.map((o) => '<option value="' + esc(o.id) + '">' + esc(groupName(o.id)) + '</option>').join('');
        askConfirm('Xóa mục có khách?', 'Mục “' + groupName(gr.id) + '” đang có ' + inGroup.length + ' khách. Chọn mục để chuyển toàn bộ khách sang trước khi xóa:', 'Chuyển khách và xóa mục',
          '<label style="display:block;font-size:14px;font-weight:600;margin:10px 0 5px">Chuyển sang mục</label><select id="deleteGroupTarget" style="width:100%;min-height:46px;border:1px solid #e5e0da;border-radius:11px;padding:10px">' + opts + '</select>', () => {
            const target = $('#deleteGroupTarget').value;
            const moves = inGroup.map((g) => { g.groupId = target; g.updatedAt = DB.nowISO(); return DB.saveGuest(g); });
            Promise.all(moves).then(() => promoteChildren()).then(() => DB.deleteGroup(gr.id)).then(() => { collapsedGroups.delete(gr.id); saveCollapsedGroups(); return load(); }).then(() => toast('Đã chuyển khách và xóa mục.'));
          });
      }
      return;
    }
  });

  // Bấm ra ngoài hàng "Thao tác" thì đóng hàng đó lại.
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.group-menu, [data-group-menu]')) {
      $$('.group-menu').forEach((p) => { p.hidden = true; });
      $$('[data-group-menu]').forEach((b) => { b.textContent = 'Thao tác nhóm ▾'; b.setAttribute('aria-expanded', 'false'); });
    }
    if (!e.target.closest('#moreActionsRow, #btnMoreActions')) {
      const row = $('#moreActionsRow');
      if (row) row.hidden = true;
      const mb = $('#btnMoreActions');
      if (mb) { mb.textContent = 'Tùy chọn ▾'; mb.setAttribute('aria-expanded', 'false'); }
    }
  });

  // Bấm ô thống kê -> lọc và sổ ra danh sách khách thuộc ô đó, xếp A → Z (renderList đã xếp A → Z).
  // Bấm lại vào cùng 1 ô thì bỏ lọc ô đó. Bấm ô khác thì đổi sang lọc ô đó.
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-stat]');
    if (!el) return;
    // Không chặn bấm nút bên trong ô (nếu có).
    if (e.target.closest('button')) return;
    const stat = el.dataset.stat;
    let label = '';
    if (stat === 'all') {
      filters = { search: '', group: '', invited: '', returned: '', money: '' };
      $('#searchInput').value = ''; $('#filterGroup').value = ''; $('#filterInvited').value = ''; $('#filterReturned').value = '';
      label = 'Tất cả khách';
    } else {
      // Lọc theo ô mới, xóa các lọc thống kê khác để danh sách không bị giao nhau khó hiểu.
      const prevInvited = filters.invited, prevReturned = filters.returned, prevMoney = filters.money;
      filters.invited = ''; filters.returned = ''; filters.money = '';
      if (stat === 'invited') { filters.invited = prevInvited === 'da' ? '' : 'da'; label = 'Đã mời'; }
      else if (stat === 'notinvited') { filters.invited = prevInvited === 'chua' ? '' : 'chua'; label = 'Chưa mời'; }
      else if (stat === 'withmoney') { filters.money = prevMoney === 'co' ? '' : 'co'; label = 'Có tiền mừng nhận'; }
      else if (stat === 'nomoney') { filters.money = prevMoney === 'chua' ? '' : 'chua'; label = 'Chưa ghi tiền'; }
      else if (stat.startsWith('status:')) {
        const sid = stat.slice(7);
        filters.returned = prevReturned === sid ? '' : sid;
        label = returnedLabel(sid);
      } else return;
      $('#filterInvited').value = filters.invited;
      $('#filterReturned').value = filters.returned;
      if (filters.invited === '' && filters.returned === '' && filters.money === '') label = 'Đã bỏ lọc, xem tất cả';
      else label = 'Đang xem: ' + label;
    }
    // List phẳng hiện ngay dưới thống kê, không chia theo mục.
    if (stat === 'all') {
      // 'all' đã xóa hết lọc ở trên, đóng panel để về danh sách theo mục đầy đủ.
      closeStatDetailView();
      renderAll(); saveView();
      toast(label);
      return;
    }
    const wasActive = activeStat === stat;
    if (wasActive) {
      // Bấm lại cùng ô: đóng panel, về danh sách theo mục, xóa lọc ô đó.
      activeStat = null;
      filters.invited = ''; filters.returned = ''; filters.money = '';
      $('#filterInvited').value = ''; $('#filterReturned').value = '';
      const panel = $('#statDetail'); if (panel) panel.hidden = true;
      const gl = $('#guestList'); if (gl) gl.hidden = false;
      renderAll(); saveView();
      toast('Đã bỏ lọc, xem tất cả');
      return;
    }
    activeStat = stat;
    renderStats(); renderStatDetail(); saveView();
    const panel = $('#statDetail');
    if (panel) panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
    toast(label);
  });
  $('#btnCloseStatDetail').addEventListener('click', () => {
    activeStat = null;
    filters.invited = ''; filters.returned = ''; filters.money = '';
    $('#filterInvited').value = ''; $('#filterReturned').value = '';
    const panel = $('#statDetail'); if (panel) panel.hidden = true;
    const gl = $('#guestList'); if (gl) gl.hidden = false;
    renderAll(); saveView();
  });
  $('#btnExportText').addEventListener('click', () => openTextExport('full'));
  const btnExportTextShort = $('#btnExportTextShort');
  if (btnExportTextShort) btnExportTextShort.addEventListener('click', () => openTextExport('short'));
  const btnExportStat = $('#btnExportTextStat');
  if (btnExportStat) btnExportStat.addEventListener('click', () => openTextExport('full'));
  $('#btnCloseTextExport').addEventListener('click', closeAll);
  $('#btnCopyTextExport').addEventListener('click', () => {
    const ta = $('#textExportContent');
    const done = () => toast('Đã sao chép danh sách.');
    // Đường dự phòng cũ cần chọn ô text mới copy được; ô text đã 16px
    // nên iOS không tự zoom khi focus để chọn, xong thì blur ngay.
    const fallback = () => {
      ta.focus(); ta.select();
      try { document.execCommand('copy'); done(); } catch (e) { toast('Không sao chép được, hãy chọn và sao chép thủ công.'); }
      ta.blur();
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(ta.value).then(done).catch(fallback);
    } else {
      fallback();
    }
  });
  // Nâng nút "+ Thêm khách" (và các sheet) lên trên bàn phím: iOS không tự
  // thu layout khi mở bàn phím nên nút fixed ở đáy sẽ bị che. Đo chiều cao
  // bàn phím qua visualViewport rồi đẩy bằng biến --kb-height.
  function updateKbHeight(){
    if (!window.visualViewport) return;
    var vv = window.visualViewport;
    var kb = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
    document.documentElement.style.setProperty('--kb-height', kb + 'px');
  }
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', updateKbHeight);
    window.visualViewport.addEventListener('scroll', updateKbHeight);
    updateKbHeight();
  }
  $('#btnDownloadTextExport').addEventListener('click', () => {
    const blob = new Blob([$('#textExportContent').value], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'cuoi-chung-minh-danh-sach-' + side + '-' + new Date().toISOString().slice(0, 10) + '.txt';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast('Đã tải file Text.');
  });
  $('#btnClearFilters').addEventListener('click', () => {
    closeStatDetailView();
    filters = { search: '', group: '', invited: '', returned: '', money: '' };
    $('#searchInput').value = ''; $('#filterGroup').value = ''; $('#filterInvited').value = ''; $('#filterReturned').value = '';
    renderAll(); saveView();
  });

  document.addEventListener('change', (e) => {
    const el = e.target;
    if (el.dataset && el.dataset.money) { saveMoneyFromInput(el); return; }
    if (el.dataset && el.dataset.note) {
      const g = guests.find((x) => x.id === el.dataset.note);
      if (g) { g.note = el.value; saveGuestRecord(g, true).then(renderList); }
      return;
    }
    if (el.dataset && el.dataset.move) {
      const g = guests.find((x) => x.id === el.dataset.move);
      if (g) { g.groupId = el.value; saveGuestRecord(g, true).then(renderAll).then(() => toast('Đã chuyển nhóm.')); }
      return;
    }
  });

  // Định dạng lại tiền khi rời ô nhập ở form (không làm phiền lúc đang gõ).
  $('#fAmount').addEventListener('blur', (e) => {
    const p = DB.parseAmount(e.target.value);
    if (!Number.isNaN(p) && p !== null) e.target.value = DB.formatAmount(p);
  });

  $('#searchInput').addEventListener('input', (e) => { closeStatDetailView(); filters.search = e.target.value.trim(); renderList(); saveView(); });
  $('#filterGroup').addEventListener('change', (e) => { closeStatDetailView(); filters.group = e.target.value; renderList(); saveView(); });
  $('#filterInvited').addEventListener('change', (e) => { closeStatDetailView();
    filters.invited = e.target.value;
    $$('[data-invite-filter]').forEach((b) => b.classList.toggle('active', b.dataset.inviteFilter === filters.invited));
    renderList(); saveView();
  });
  $('#filterReturned').addEventListener('change', (e) => { closeStatDetailView(); filters.returned = e.target.value; renderList(); saveView(); });

  $('#btnAddGuest').addEventListener('click', () => openGuestForm(null));
  $('#btnCancelGuest').addEventListener('click', () => { closeAll(); returnToEnvelopeSummary(); });
  $('#btnCloseGuestTop').addEventListener('click', () => { closeAll(); returnToEnvelopeSummary(); });
  $('#segInvited').addEventListener('click', () => { editingGuest.invited = true; updateGuestSegments(); });
  $('#segNotInvited').addEventListener('click', () => { editingGuest.invited = false; updateGuestSegments(); });
  $('#fGroup').addEventListener('change', () => { updatePeopleField(); });
  $('#btnPeopleMinus').addEventListener('click', () => { setPeople((parseInt($('#fPeople').value, 10) || 1) - 1); });
  $('#btnPeoplePlus').addEventListener('click', () => { setPeople((parseInt($('#fPeople').value, 10) || 1) + 1); });
  $('#fPeople').addEventListener('blur', () => { setPeople($('#fPeople').value); });
  $$('#guestForm .quick-row button').forEach((b) => b.addEventListener('click', () => {
    $('#fAmount').value = DB.formatAmount(Number(b.dataset.quick));
  }));

  $('#guestForm').addEventListener('submit', (e) => {
    e.preventDefault();
    if (saving) return;
    const name = $('#fName').value.trim();
    if (!name) { const err = $('#guestFormError'); err.textContent = 'Tên khách mời là bắt buộc.'; err.hidden = false; $('#fName').focus(); return; }
    const amount = DB.parseAmount($('#fAmount').value);
    if (Number.isNaN(amount)) { const err = $('#guestFormError'); err.textContent = 'Số tiền không hợp lệ. Chỉ nhập số.'; err.hidden = false; return; }
    const groupId = $('#fGroup').value || (groupsFor(side)[0] && groupsFor(side)[0].id);
    const peopleCount = isFamilyGroup(groupId) ? clampPeople($('#fPeople').value) : null;
    if (!groupId) { toast('Chưa có nhóm nào. Hãy thêm nhóm trước.'); return; }
    saving = true;
    $('#btnSaveGuest').disabled = true;
    const rec = editingGuest.id
      ? Object.assign({}, guests.find((x) => x.id === editingGuest.id), { name, groupId, invited: editingGuest.invited, amount, returned: editingGuest.returned, peopleCount, note: $('#fNote').value })
      : { id: DB.uid(), side, name, groupId, invited: editingGuest.invited, amount, returned: editingGuest.returned, peopleCount, note: $('#fNote').value, createdAt: DB.nowISO(), updatedAt: DB.nowISO() };
    saveGuestRecord(rec, true).then(() => {
      saving = false; $('#btnSaveGuest').disabled = false;
      // Chỉ lưu nhóm khi đã lưu thành công; bấm Hủy thì không đổi nhóm mặc định.
      setLastGroupId(side, groupId);
      closeAll(); renderAll(); toast(editingGuest.id ? 'Đã cập nhật khách mời.' : 'Đã thêm khách mời.');
      returnToEnvelopeSummary();
    }).catch(() => { saving = false; $('#btnSaveGuest').disabled = false; });
  });

  $('#btnMoreActions').addEventListener('click', () => {
    const row = $('#moreActionsRow');
    const willOpen = row.hidden;
    row.hidden = !willOpen;
    $('#btnMoreActions').textContent = willOpen ? 'Tùy chọn ▴' : 'Tùy chọn ▾';
    $('#btnMoreActions').setAttribute('aria-expanded', willOpen ? 'true' : 'false');
  });
  $('#btnAddGroup').addEventListener('click', () => {
    editingGroup = null; newGroupParentId = null;
    $('#groupModalTitle').textContent = 'Thêm mục mới';
    $('#gName').value = '';
    openOverlay('#groupModal');
    setTimeout(() => $('#gName').focus(), 60);
  });
  $('#btnCancelGroup').addEventListener('click', closeAll);
  $('#btnCancelStatus').addEventListener('click', closeAll);
  $('#statusForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = $('#sName').value.trim();
    if (!name) { toast('Tên trạng thái là bắt buộc.'); return; }
    if (getAllStatuses().some((s) => s.label.toLowerCase() === name.toLowerCase())) { toast('Trạng thái này đã có.'); return; }
    const rec = { id: 'custom_' + DB.uid(), label: name };
    customStatuses.push(rec); saveCustomStatuses();
    closeAll(); renderStatusButtons(); renderStatusFilter(); renderStats();
    toast('Đã thêm trạng thái: ' + name);
  });
  $('#groupForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = $('#gName').value.trim();
    if (!name) { toast('Tên mục là bắt buộc.'); return; }
    if (editingGroup) {
      editingGroup.name = name;
      DB.saveGroup(editingGroup).then(() => { closeAll(); renderAll(); toast('Đã đổi tên mục.'); });
    } else {
      const parentId = newGroupParentId || null;
      const siblings = parentId ? childrenOf(parentId, side) : topGroupsFor(side);
      const maxOrder = siblings.reduce((m, g) => Math.max(m, g.order), -1);
      const gr = { id: DB.uid(), side, name, order: maxOrder + 1, createdAt: DB.nowISO() };
      if (parentId) gr.parentId = parentId;
      DB.saveGroup(gr).then(() => { groups.push(gr); newGroupParentId = null; closeAll(); renderAll(); toast(parentId ? 'Đã thêm mục con.' : 'Đã thêm mục mới.'); });
    }
  });

  $('#btnConfirmCancel').addEventListener('click', () => { const cb = confirmCancelCallback; confirmCallback = null; confirmCancelCallback = null; closeOverlay('#confirmModal'); if (cb) cb(); });
  $('#btnConfirmOk').addEventListener('click', () => { const cb = confirmCallback; confirmCallback = null; confirmCancelCallback = null; closeAll(); if (cb) cb(); });

  $$('.overlay').forEach((o) => o.addEventListener('click', (e) => { if (e.target === o) o.classList.remove('open'); }));

  $('#btnToggleCombined').addEventListener('click', () => {
    const box = $('#combinedBox');
    box.hidden = !box.hidden;
    $('#btnToggleCombined').textContent = box.hidden ? 'Xem tổng hợp 2 bên ▾' : 'Ẩn tổng hợp 2 bên ▴';
  });

  // Thu gọn thẻ thống kê: mặc định thu gọn, bấm "Xem chi tiết" để mở hết.
  const STATS_COLLAPSED_KEY = 'cuoi_stats_collapsed';
  const statsCard = document.querySelector('.stats');
  function applyStatsCollapsed(collapsed) {
    statsCard.classList.toggle('collapsed', collapsed);
    const b = $('#btnToggleStats');
    b.textContent = collapsed ? 'Xem chi tiết ▾' : 'Thu gọn ▴';
    b.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
  }
  let statsCollapsed = true;
  try { statsCollapsed = localStorage.getItem(STATS_COLLAPSED_KEY) !== '0'; } catch (e) {}
  applyStatsCollapsed(statsCollapsed);
  $('#btnToggleStats').addEventListener('click', () => {
    statsCollapsed = !statsCollapsed;
    try { localStorage.setItem(STATS_COLLAPSED_KEY, statsCollapsed ? '1' : '0'); } catch (e) {}
    applyStatsCollapsed(statsCollapsed);
  });

  // ---------- Chi / Thu đám cưới: mở từ màn hình chính / Cài đặt, lưu LocalStorage, chung cho cả đám cưới ----------
  let chiThuItems = [];
  try {
    const savedCT = JSON.parse(localStorage.getItem('cuoi_chi_thu') || '[]');
    if (Array.isArray(savedCT)) chiThuItems = savedCT.filter((x) => x && typeof x.name === 'string' && Number.isInteger(x.amount) && x.amount >= 0 && (x.kind === 'chi' || x.kind === 'thu' || x.kind === 'du-kien'));
  } catch (e) { chiThuItems = []; }
  let chiThuKind = 'chi';
  let chiThuFilter = null; // null = tất cả (ô Tổng), 'thu' = chỉ thu, 'chi' = chỉ chi, 'du-kien' = chỉ dự kiến
  function saveChiThu() { try { localStorage.setItem('cuoi_chi_thu', JSON.stringify(chiThuItems)); } catch (e) {} }
  function chiThuKindLabel(kind) { return kind === 'thu' ? 'Thu' : kind === 'du-kien' ? 'Dự kiến chi' : 'Chi'; }
  function renderChiThu() {
    const thu = chiThuItems.filter((x) => x.kind === 'thu').reduce((s, x) => s + x.amount, 0);
    const chi = chiThuItems.filter((x) => x.kind === 'chi').reduce((s, x) => s + x.amount, 0);
    const duKien = chiThuItems.filter((x) => x.kind === 'du-kien').reduce((s, x) => s + x.amount, 0);
    $('#chiThuTotalThu').textContent = DB.formatAmount(thu) + ' VNĐ';
    $('#chiThuTotalChi').textContent = DB.formatAmount(chi) + ' VNĐ';
    const duKienEl = $('#chiThuTotalDuKien'); if (duKienEl) duKienEl.textContent = DB.formatAmount(duKien) + ' VNĐ';
    const remainEl = $('#chiThuRemain');
    remainEl.textContent = DB.formatAmount(thu - chi - duKien) + ' VNĐ';
    remainEl.style.color = (thu - chi - duKien) < 0 ? '#a33333' : '#2f5f7d';
    const listEl = $('#chiThuList');
    if (chiThuItems.length === 0) {
      const note0 = $('#chiThuFilterNote'); if (note0) note0.hidden = true;
      listEl.innerHTML = '<div class="card empty"><b>Chưa có mục nào</b><span>Thêm mục đầu tiên ở trên.</span></div>';
      return;
    }
    const noteEl = $('#chiThuFilterNote');
    if (noteEl) {
      if (chiThuFilter) {
        const n = chiThuItems.filter((x) => x.kind === chiThuFilter).length;
        noteEl.textContent = 'Đang xem: ' + chiThuKindLabel(chiThuFilter) + ' (' + n + ' mục) — bấm lại vào ô đó hoặc bấm Tổng để xem tất cả.';
        noteEl.hidden = false;
      } else noteEl.hidden = true;
    }
    const statThu = $('#chiThuStatThu'); if (statThu) statThu.classList.toggle('active', chiThuFilter === 'thu');
    const statChi = $('#chiThuStatChi'); if (statChi) statChi.classList.toggle('active', chiThuFilter === 'chi');
    const statDuKien = $('#chiThuStatDuKien'); if (statDuKien) statDuKien.classList.toggle('active', chiThuFilter === 'du-kien');
    const statAll = $('#chiThuStatAll'); if (statAll) statAll.classList.toggle('active', chiThuFilter === null);
    const visible = chiThuFilter ? chiThuItems.filter((x) => x.kind === chiThuFilter) : chiThuItems;
    if (visible.length === 0) {
      listEl.innerHTML = '<div class="card empty"><b>Không có mục ' + chiThuKindLabel(chiThuFilter) + ' nào</b><span>Bấm Tổng để xem tất cả.</span></div>';
      return;
    }
    const sorted = visible.slice().sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    listEl.innerHTML = sorted.map((x) => '<div class="chi-thu-item"><div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start"><div style="min-width:0"><b>' + esc(x.name) + '</b><div class="muted small">' + chiThuKindLabel(x.kind) + (x.note ? ' • ' + esc(x.note) : '') + '</div></div>' +
      '<div style="text-align:right;white-space:nowrap"><div class="' + (x.kind === 'thu' ? 'chi-thu-amount-thu' : 'chi-thu-amount-chi') + '">' + (x.kind === 'thu' ? '+' : '-') + DB.formatAmount(x.amount) + ' VNĐ</div>' +
      '<button type="button" class="text-btn" data-chi-thu-edit="' + esc(x.id) + '">Sửa</button>' + (x.kind === 'du-kien' ? ' <button type="button" class="text-btn" data-chi-thu-paid="' + esc(x.id) + '">Đã chi</button>' : '') + ' <button type="button" class="text-btn danger" data-chi-thu-delete="' + esc(x.id) + '">Xóa</button></div></div></div>').join('');
  }
  function updateChiThuSegments() {
    $('#chiThuSegChi').classList.toggle('active', chiThuKind === 'chi');
    $('#chiThuSegThu').classList.toggle('active', chiThuKind === 'thu');
    const segDuKien = $('#chiThuSegDuKien'); if (segDuKien) segDuKien.classList.toggle('active', chiThuKind === 'du-kien');
  }
  let chiThuEditingId = null;
  function cancelChiThuEdit() {
    chiThuEditingId = null;
    $('#ctName').value = ''; $('#ctAmount').value = ''; $('#ctNote').value = '';
    chiThuKind = 'chi'; updateChiThuSegments();
    const sb = $('#chiThuSubmitBtn'); if (sb) sb.textContent = '+ Thêm mục';
    const cb = $('#btnCancelChiThuEdit'); if (cb) cb.hidden = true;
    const err = $('#chiThuFormError'); if (err) err.hidden = true;
  }
  function startChiThuEdit(item) {
    chiThuEditingId = item.id;
    $('#ctName').value = item.name;
    $('#ctAmount').value = DB.formatAmount(item.amount);
    $('#ctNote').value = item.note || '';
    chiThuKind = item.kind; updateChiThuSegments();
    const sb = $('#chiThuSubmitBtn'); if (sb) sb.textContent = 'Lưu thay đổi';
    const cb = $('#btnCancelChiThuEdit'); if (cb) cb.hidden = false;
    const err = $('#chiThuFormError'); if (err) err.hidden = true;
    const form = $('#chiThuForm'); if (form) form.scrollIntoView({ behavior: 'smooth', block: 'start' });
    $('#ctName').focus();
  }

  // ---------- Sổ mình đi mừng (Phương án B): tiền mình đi mừng người khác, sổ riêng ----------
  // Mỗi lượt đi mừng là 1 dòng: {id, guestId (null nếu người ngoài danh sách), name, occasion, amount, date 'YYYY-MM-DD', note, createdAt}.
  // Không tính vào tổng kết phong bì, không trừ vào chốt sổ. Lưu LocalStorage như Chi/Thu.
  let mungLaiItems = [];
  try {
    const savedML = JSON.parse(localStorage.getItem('cuoi_mung_lai') || '[]');
    if (Array.isArray(savedML)) mungLaiItems = savedML.filter((x) => x && typeof x.name === 'string' && x.name.trim() && Number.isInteger(x.amount) && x.amount > 0 && typeof x.occasion === 'string' && x.occasion);
  } catch (e) { mungLaiItems = []; }
  function saveMungLai() { try { localStorage.setItem('cuoi_mung_lai', JSON.stringify(mungLaiItems)); } catch (e) {} }
  function mungLaiOccasions() { return getAllStatuses().filter((s) => s.id !== 'cho'); }
  // Ten dip dung chung mot dang voi nhan trang thai: 'da' la dip cuoi, nhan
  // trang thai "Mình đã mừng cưới" va ten dip la mot — khong goi tat rieng.
  function occasionShort(id) {
    const s = getAllStatuses().find((x) => x.id === id);
    return s ? s.label : 'Khác';
  }
  function resolveGuestByName(name) {
    const q = String(name || '').trim();
    if (!q) return null;
    return guests.find((g) => g.name === q) || guests.find((g) => g.name.toLowerCase() === q.toLowerCase()) || null;
  }
  function mungLaiForGuest(guestId) { return guestId ? mungLaiItems.filter((x) => x.guestId === guestId) : []; }
  function mungLaiTotalForGuest(guestId) { return mungLaiForGuest(guestId).reduce((s, x) => s + x.amount, 0); }
  function calcMungLaiSummary() {
    const total = mungLaiItems.reduce((s, x) => s + x.amount, 0);
    const people = new Set(mungLaiItems.map((x) => x.guestId || ('n:' + String(x.name).toLowerCase()))).size;
    const byMap = {};
    mungLaiItems.forEach((x) => {
      if (!byMap[x.occasion]) byMap[x.occasion] = { id: x.occasion, count: 0, total: 0 };
      byMap[x.occasion].count += 1;
      byMap[x.occasion].total += x.amount;
    });
    const byOccasion = Object.values(byMap).sort((a, b) => b.total - a.total || occasionShort(a.id).localeCompare(occasionShort(b.id), 'vi'));
    return { total, count: mungLaiItems.length, people, byOccasion, avg: mungLaiItems.length ? Math.round(total / mungLaiItems.length) : 0 };
  }
  function todayLocalISO() {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function formatDateVN(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
    return m ? m[3] + '/' + m[2] + '/' + m[1] : (iso || '');
  }
  let mlOccasion = 'da';
  let mlEditingId = null;
  let mlSearch = '';
  let mlFilterOcc = '';
  function renderMlOccasionButtons() {
    const wrap = $('#mlOccasionButtons');
    if (!wrap) return;
    wrap.innerHTML = mungLaiOccasions().map((s) =>
      '<button class="seg status-btn' + (mlOccasion === s.id ? ' active' : '') + '" type="button" data-ml-occasion="' + esc(s.id) + '">' + esc(occasionShort(s.id)) + '</button>').join('');
  }
  function renderMungLai() {
    const s = calcMungLaiSummary();
    const money = (n) => DB.formatAmount(n) + ' VNĐ';
    $('#mlTotal').textContent = money(s.total);
    $('#mlCount').textContent = s.count;
    $('#mlPeople').textContent = s.people;
    $('#mlAvg').textContent = s.count ? money(s.avg) : '—';
    $('#mlByOccasion').innerHTML = s.byOccasion.length
      ? s.byOccasion.map((o) => '<div><span>' + esc(occasionShort(o.id)) + '</span><b>' + o.count + ' lượt • ' + money(o.total) + '</b></div>').join('')
      : '<div class="muted small">Chưa có lượt đi mừng nào.</div>';
    const sel = $('#mlFilterOccasion');
    sel.innerHTML = '<option value="">Dịp: Tất cả</option>' + mungLaiOccasions().map((o) =>
      '<option value="' + esc(o.id) + '"' + (o.id === mlFilterOcc ? ' selected' : '') + '>' + esc(occasionShort(o.id)) + '</option>').join('');
    let visible = mungLaiItems.slice();
    if (mlFilterOcc) visible = visible.filter((x) => x.occasion === mlFilterOcc);
    if (mlSearch) {
      const q = mlSearch.toLowerCase();
      visible = visible.filter((x) => x.name.toLowerCase().includes(q) || (x.note || '').toLowerCase().includes(q));
    }
    visible.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    const listEl = $('#mlList');
    if (!mungLaiItems.length) {
      listEl.innerHTML = '<div class="card empty"><b>Chưa có lượt đi mừng nào</b><span>Thêm lượt đầu tiên ở trên.</span></div>';
      return;
    }
    if (!visible.length) {
      listEl.innerHTML = '<div class="card empty"><b>Không tìm thấy</b><span>Thử từ khóa hoặc dịp khác.</span></div>';
      return;
    }
    listEl.innerHTML = visible.map((x) => '<div class="chi-thu-item"><div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start"><div style="min-width:0"><b>' + esc(x.name) + '</b><div class="muted small">' + esc(occasionShort(x.occasion)) + (x.date ? ' • ' + esc(formatDateVN(x.date)) : '') + (x.note ? ' • ' + esc(x.note) : '') + '</div></div>' +
      '<div style="text-align:right;white-space:nowrap"><div>' + money(x.amount) + '</div>' +
      '<button type="button" class="text-btn" data-ml-edit="' + esc(x.id) + '">Sửa</button> <button type="button" class="text-btn danger" data-ml-delete="' + esc(x.id) + '">Xóa</button></div></div></div>').join('');
  }
  function hideMlSuggest() { const el = $('#mlSuggest'); if (el) el.hidden = true; }
  function renderMlSuggest() {
    const box = $('#mlSuggest');
    const q = $('#mlName').value.trim().toLowerCase();
    if (!q) { box.hidden = true; return; }
    const matches = guests.filter((g) => g.name.toLowerCase().includes(q)).sort((a, b) => a.name.localeCompare(b.name, 'vi', { sensitivity: 'base' })).slice(0, 8);
    if (!matches.length) { box.hidden = true; return; }
    box.innerHTML = matches.map((g) => '<button type="button" data-ml-pick="' + esc(g.id) + '">' + esc(g.name) + '<small>' + esc(sideName(g.side)) + ' • ' + esc(groupName(g.groupId)) + '</small></button>').join('');
    box.hidden = false;
  }
  function cancelMlEdit() {
    mlEditingId = null;
    $('#mlName').value = ''; $('#mlAmount').value = ''; $('#mlNote').value = ''; $('#mlDate').value = todayLocalISO();
    mlOccasion = 'da'; renderMlOccasionButtons();
    const sb = $('#mlSubmitBtn'); if (sb) sb.textContent = '+ Thêm vào sổ';
    const cb = $('#btnCancelMlEdit'); if (cb) cb.hidden = true;
    const err = $('#mlFormError'); if (err) err.hidden = true;
    hideMlSuggest();
  }
  function startMlEdit(item) {
    mlEditingId = item.id;
    $('#mlName').value = item.name;
    $('#mlAmount').value = DB.formatAmount(item.amount);
    $('#mlNote').value = item.note || '';
    $('#mlDate').value = item.date || todayLocalISO();
    mlOccasion = mungLaiOccasions().some((o) => o.id === item.occasion) ? item.occasion : 'da';
    renderMlOccasionButtons();
    const sb = $('#mlSubmitBtn'); if (sb) sb.textContent = 'Lưu thay đổi';
    const cb = $('#btnCancelMlEdit'); if (cb) cb.hidden = false;
    const err = $('#mlFormError'); if (err) err.hidden = true;
    hideMlSuggest();
    const form = $('#mlForm'); if (form) form.scrollIntoView({ behavior: 'smooth', block: 'start' });
    $('#mlName').focus();
  }
  function openMungLai(prefillName) {
    cancelMlEdit();
    closeMlMigrate();
    if (prefillName) {
      $('#mlName').value = prefillName;
      $('#mlSearch').value = prefillName;
      mlSearch = prefillName;
    }
    renderMlOccasionButtons();
    renderMungLai();
    openOverlay('#mungLaiModal');
  }
  function closeMungLai() { $('#mungLaiModal').classList.remove('open'); }
  function sanitizeMungLaiList(list) {
    if (!Array.isArray(list)) return [];
    return list.filter((x) => x && typeof x.name === 'string' && x.name.trim() && Number.isInteger(x.amount) && x.amount > 0 && typeof x.occasion === 'string' && x.occasion)
      .map((x) => ({ id: x.id || DB.uid(), guestId: typeof x.guestId === 'string' ? x.guestId : null, name: String(x.name).trim(), occasion: x.occasion, amount: x.amount, date: /^\d{4}-\d{2}-\d{2}$/.test(x.date || '') ? x.date : todayLocalISO(), note: x.note || '', createdAt: x.createdAt || DB.nowISO() }));
  }
  function restoreMungLaiFromImport(data, replace) {
    // Vòng 2: file không có mục mungLai (file v1 cũ) thì GIỮ NGUYÊN, không xóa.
    if (!data || !Array.isArray(data.mungLai)) return;
    const clean = sanitizeMungLaiList(data.mungLai);
    if (replace) {
      mungLaiItems = clean;
    } else {
      const ids = new Set(mungLaiItems.map((x) => x.id));
      clean.forEach((x) => { if (!ids.has(x.id)) { mungLaiItems.push(x); ids.add(x.id); } });
    }
    saveMungLai();
  }

  // ---------- Chuyển nhanh từ trạng thái đã mừng sang Sổ mình đi mừng ----------
  // Ứng viên: khách có trạng thái đã mừng (cưới / đầy tháng / hiếu / ốm / tự thêm)
  // mà chưa có lượt đi mừng cùng dịp đó trong sổ. Ngày để trống (không nhớ ngày).
  let mlMigrateRows = [];
  function mlMigrateCandidates() {
    const occIds = new Set(mungLaiOccasions().map((s) => s.id));
    return guests.filter((g) => g.returned && occIds.has(g.returned) && !mungLaiItems.some((x) => x.occasion === g.returned && (x.guestId === g.id || (!x.guestId && x.name.toLowerCase() === g.name.toLowerCase()))))
      .sort((a, b) => a.name.localeCompare(b.name, 'vi', { sensitivity: 'base' }));
  }
  function updateMlMigrateBtn() {
    const btn = $('#btnMlDoMigrate');
    if (!btn) return;
    const n = mlMigrateRows.filter((r) => r.checked).length;
    btn.textContent = 'Chuyển ' + n + ' mục vào sổ';
    btn.disabled = n === 0;
  }
  function renderMlMigrate() {
    const list = $('#mlMigrateList');
    const empty = $('#mlMigrateEmpty');
    if (!mlMigrateRows.length) {
      list.innerHTML = '';
      empty.hidden = false;
      updateMlMigrateBtn();
      return;
    }
    empty.hidden = true;
    list.innerHTML = mlMigrateRows.map((r, i) =>
      '<div class="chi-thu-item"><div style="display:flex;gap:8px;align-items:center">' +
      '<input type="checkbox" data-ml-mig-check="' + i + '"' + (r.checked ? ' checked' : '') + ' style="width:20px;height:20px;flex:0 0 auto">' +
      '<div style="min-width:0;flex:1"><b>' + esc(r.name) + '</b><div class="muted small">' + esc(occasionShort(r.occasion)) + ' • ' + esc(sideName(r.side)) + ' • ' + esc(groupName(r.groupId)) + '</div></div>' +
      '<input type="text" data-ml-mig-amount="' + i + '" inputmode="decimal" value="' + esc(DB.formatAmount(r.amount)) + '" style="width:112px;flex:0 0 auto;text-align:right" autocomplete="off">' +
      '</div></div>').join('');
    updateMlMigrateBtn();
  }
  function openMlMigrate() {
    mlMigrateRows = mlMigrateCandidates().map((g) => ({ guestId: g.id, name: g.name, side: g.side, groupId: g.groupId, occasion: g.returned, amount: 500000, checked: true }));
    $('#mlCommonAmount').value = DB.formatAmount(500000);
    const err = $('#mlMigrateError');
    if (err) err.hidden = true;
    $('#mlMigrate').hidden = false;
    renderMlMigrate();
    const box = $('#mlMigrate');
    if (box) box.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  function closeMlMigrate() {
    const box = $('#mlMigrate');
    if (box) box.hidden = true;
    mlMigrateRows = [];
  }

  // ---------- Tổng kết phong bì đám cưới (Gói 3) ----------
  const ENVELOPE_DENOMS = [200000, 300000, 500000, 1000000];
  function calcEnvelopeSummary() {
    const env = guests.filter((g) => g.amount !== null && g.amount !== undefined && g.amount > 0);
    const totals = envelopeTotals();
    // Theo nhóm: gộp 2 bên theo tên nhóm hiển thị (nhóm con ghi "Cha / Con").
    const byGroupMap = {};
    env.forEach((g) => {
      const key = groupName(g.groupId);
      if (!byGroupMap[key]) byGroupMap[key] = { name: key, count: 0, total: 0 };
      byGroupMap[key].count += 1;
      byGroupMap[key].total += g.amount;
    });
    const byGroup = Object.values(byGroupMap).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, 'vi'));
    // Theo mệnh giá: khớp đúng 200K/300K/500K/1M, còn lại vào "Khác" (kể cả phong bì ngoài danh sách).
    const byDenom = ENVELOPE_DENOMS.map((d) => ({ label: DB.formatAmount(d) + 'đ', count: 0, total: 0 }));
    const otherDenom = { label: 'Khác', count: 0, total: 0 };
    env.concat(outsideEnvelopes.map((x) => ({ amount: x.amount }))).forEach((g) => {
      const i = ENVELOPE_DENOMS.indexOf(g.amount);
      const r = i >= 0 ? byDenom[i] : otherDenom;
      r.count += 1; r.total += g.amount;
    });
    // Từng người đã mừng mình: đủ danh sách, xếp theo tiền giảm dần, hòa thì A→Z.
    const givers = env.slice().sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name, 'vi', { sensitivity: 'base' }));
    const missing = guests.filter((g) => g.amount === null || g.amount === undefined).sort((a, b) => a.name.localeCompare(b.name, 'vi', { sensitivity: 'base' }));
    const chi = chiThuItems.filter((x) => x.kind === 'chi').reduce((s, x) => s + x.amount, 0);
    const duKien = chiThuItems.filter((x) => x.kind === 'du-kien').reduce((s, x) => s + x.amount, 0);
    return { env, totals, byGroup, byDenom, otherDenom, givers, missing, chi, duKien, remain: totals.all.total - chi - duKien, mungLai: calcMungLaiSummary() };
  }
  function renderEnvelopeSummary() {
    const s = calcEnvelopeSummary();
    const row = (label, value) => '<div><span>' + esc(label) + '</span><b>' + value + '</b></div>';
    const money = (n) => DB.formatAmount(n) + ' VNĐ';
    $('#envSumOverview').innerHTML =
      '<div class="chi-thu-stat"><b>' + s.totals.all.count + '</b><span>Phong bì</span></div>' +
      '<div class="chi-thu-stat"><b>' + money(s.totals.all.total) + '</b><span>Tổng tiền</span></div>' +
      '<div class="chi-thu-stat"><b>' + (s.totals.all.count ? money(s.totals.avg) : '—') + '</b><span>Trung bình/phong bì</span></div>' +
      '<div class="chi-thu-stat"><b>' + s.missing.length + '</b><span>Chưa ghi tiền</span></div>';
    $('#envSumBySide').innerHTML =
      row('Nhà trai', s.totals.trai.count + ' phong bì • ' + money(s.totals.trai.total)) +
      row('Nhà gái', s.totals.gai.count + ' phong bì • ' + money(s.totals.gai.total)) +
      row('Ngoài danh sách', s.totals.outside.count + ' phong bì • ' + money(s.totals.outside.total));
    $('#envSumByGroup').innerHTML = s.byGroup.length
      ? s.byGroup.map((g) => row(g.name, g.count + ' phong bì • ' + money(g.total) + ' (TB ' + money(Math.round(g.total / g.count)) + ')')).join('')
      : '<div class="muted small">Chưa có phong bì nào.</div>';
    $('#envSumByDenom').innerHTML = s.byDenom.map((d) => row(d.label, d.count + ' phong bì • ' + money(d.total))).join('') +
      (s.otherDenom.count ? row('Khác', s.otherDenom.count + ' phong bì • ' + money(s.otherDenom.total)) : '');
    $('#envSumGiversCount').textContent = s.givers.length ? '(' + s.givers.length + ' khách)' : '';
    $('#envSumGivers').innerHTML = s.givers.length
      ? s.givers.map((g, i) => {
          const mlT = mungLaiTotalForGuest(g.id);
          return '<button type="button" class="env-missing" data-env-missing="' + esc(g.id) + '">' + (i + 1) + '. ' + esc(g.name) + '<span style="float:right;font-weight:700;color:#2f5f7d">' + money(g.amount) + '</span><small>' + esc(sideName(g.side)) + ' • ' + esc(groupName(g.groupId)) + ' • ' + esc(returnedLabel(g.returned)) + (mlT > 0 ? ' • Tiền mình đi mừng: ' + DB.formatAmount(mlT) + 'đ' : '') + '</small></button>';
        }).join('')
      : '<div class="muted small">Chưa có phong bì nào.</div>';
    $('#envSumMungLai').innerHTML = s.mungLai.count
      ? row('Tổng tiền mình đi mừng', s.mungLai.count + ' lượt • ' + money(s.mungLai.total) + ' • ' + s.mungLai.people + ' người')
      : '<div class="muted small">Chưa có lượt đi mừng nào.</div>';
    $('#envSumMissingCount').textContent = s.missing.length ? '(' + s.missing.length + ' khách)' : '';
    $('#envSumMissing').innerHTML = s.missing.length
      ? s.missing.map((g) => '<button type="button" class="env-missing" data-env-missing="' + esc(g.id) + '">' + esc(g.name) + '<small>' + esc(sideName(g.side)) + ' • ' + esc(groupName(g.groupId)) + '</small></button>').join('')
      : '<div class="muted small">Đã ghi đủ tiền cho tất cả khách.</div>';
    $('#envSumClose').innerHTML =
      row('Tổng phong bì', money(s.totals.all.total)) +
      row('Tổng chi đã chi', '− ' + money(s.chi)) +
      row('Dự kiến chi', '− ' + money(s.duKien)) +
      '<div><span>Còn lại</span><b style="color:' + (s.remain < 0 ? '#a33333' : '#2f5f7d') + '">' + money(s.remain) + '</b></div>';
    $('#envOutList').innerHTML = outsideEnvelopes.length
      ? outsideEnvelopes.map((x) => '<div class="chi-thu-item"><div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start"><div style="min-width:0"><b>' + esc(x.name) + '</b><div class="muted small">Ngoài danh sách</div></div>' +
        '<div style="text-align:right;white-space:nowrap"><div>' + money(x.amount) + '</div><button type="button" class="text-btn danger" data-env-out-del="' + esc(x.id) + '">Xóa</button></div></div></div>').join('')
      : '<div class="muted small">Chưa có phong bì ngoài danh sách nào.</div>';
  }
  function openEnvelopeSummary() { renderEnvelopeSummary(); openOverlay('#envelopeModal'); }
  function buildEnvelopeSummaryText() {
    const s = calcEnvelopeSummary();
    const money = (n) => DB.formatAmount(n) + ' VNĐ';
    const lines = [];
    lines.push('Tổng kết phong bì đám cưới');
    lines.push('Tổng: ' + s.totals.all.count + ' phong bì • ' + money(s.totals.all.total) + ' • Trung bình ' + (s.totals.all.count ? money(s.totals.avg) : '—') + '/phong bì');
    lines.push('Nhà trai: ' + s.totals.trai.count + ' phong bì • ' + money(s.totals.trai.total));
    lines.push('Nhà gái: ' + s.totals.gai.count + ' phong bì • ' + money(s.totals.gai.total));
    lines.push('Ngoài danh sách: ' + s.totals.outside.count + ' phong bì • ' + money(s.totals.outside.total));
    lines.push('Theo nhóm:');
    s.byGroup.forEach((g) => lines.push('- ' + g.name + ': ' + g.count + ' phong bì • ' + money(g.total)));
    lines.push('Theo mệnh giá:');
    s.byDenom.forEach((d) => lines.push('- ' + d.label + ': ' + d.count + ' phong bì • ' + money(d.total)));
    if (s.otherDenom.count) lines.push('- Khác: ' + s.otherDenom.count + ' phong bì • ' + money(s.otherDenom.total));
    lines.push('Từng người đã mừng mình:');
    lines.push('(Số tiền là phong bì khách mừng mình. \'Tiền mình đi mừng: X\' là số tiền mình đã đi mừng họ, ghi trong Sổ mình đi mừng, không tính vào tổng phong bì.)');
    s.givers.forEach((g, i) => {
      const mlT = mungLaiTotalForGuest(g.id);
      lines.push((i + 1) + '. ' + g.name + ' (' + sideName(g.side) + ' • ' + groupName(g.groupId) + '): ' + money(g.amount) + ' • ' + returnedLabel(g.returned) + (mlT > 0 ? ' • Tiền mình đi mừng: ' + money(mlT) : ''));
    });
    lines.push('Mình đi mừng:');
    lines.push('Tổng: ' + s.mungLai.count + ' lượt • ' + money(s.mungLai.total) + ' • ' + s.mungLai.people + ' người');
    s.mungLai.byOccasion.forEach((o) => lines.push('- ' + occasionShort(o.id) + ': ' + o.count + ' lượt • ' + money(o.total)));
    lines.push('Chưa ghi tiền: ' + s.missing.length + ' khách');
    s.missing.forEach((g) => lines.push('- ' + g.name + ' (' + sideName(g.side) + ' • ' + groupName(g.groupId) + ')'));
    lines.push('Chốt sổ:');
    lines.push('Tổng phong bì: ' + money(s.totals.all.total));
    lines.push('Tổng chi: ' + money(s.chi));
    lines.push('Dự kiến chi: ' + money(s.duKien));
    lines.push('Còn lại: ' + money(s.remain));
    return lines.join('\n');
  }
  function openEnvelopeExport() {
    const s = calcEnvelopeSummary();
    $('#textExportContent').value = buildEnvelopeSummaryText();
    $('#textExportTitle').textContent = 'Tổng kết phong bì';
    $('#textExportSummary').textContent = s.totals.all.count + ' phong bì • ' + DB.formatAmount(s.totals.all.total) + ' VNĐ • ' + s.missing.length + ' khách chưa ghi tiền.';
    openOverlay('#textExportModal');
  }
  $('#btnEnvelopeSummary').addEventListener('click', openEnvelopeSummary);
  $('#btnCloseEnvelope').addEventListener('click', closeAll);
  $('#btnCloseEnvelopeTop').addEventListener('click', closeAll);
  $('#btnEnvelopeExport').addEventListener('click', openEnvelopeExport);
  // ---------- Sổ mình đi mừng: mở từ màn hình chính / Cài đặt / tổng kết phong bì / thẻ thống kê / form khách ----------
  $('#btnMungLai').addEventListener('click', () => { closeAll(); openMungLai(); });
  $('#btnMungLaiMain').addEventListener('click', () => { closeAll(); openMungLai(); });
  $('#btnOpenMungLaiFromEnvelope').addEventListener('click', () => openMungLai());
  $('#btnMungLaiTotal').addEventListener('click', () => openMungLai());
  $('#btnGuestToMungLai').addEventListener('click', () => {
    const name = ($('#fName').value || '').trim();
    if (!name) { toast('Nhập tên khách trước đã.'); return; }
    openMungLai(name);
  });
  $('#btnCloseMungLai').addEventListener('click', closeMungLai);
  $('#btnCloseMungLaiTop').addEventListener('click', closeMungLai);
  $('#mlOccasionButtons').addEventListener('click', (e) => {
    const b = e.target.closest('[data-ml-occasion]');
    if (!b) return;
    mlOccasion = b.dataset.mlOccasion;
    renderMlOccasionButtons();
  });
  $$('#mlForm [data-ml-quick]').forEach((b) => b.addEventListener('click', () => {
    $('#mlAmount').value = DB.formatAmount(Number(b.dataset.mlQuick));
    $('#mlAmount').focus();
  }));
  $('#mlName').addEventListener('input', renderMlSuggest);
  $('#mlName').addEventListener('blur', () => setTimeout(hideMlSuggest, 150));
  $('#mlSuggest').addEventListener('pointerdown', (e) => {
    const b = e.target.closest('[data-ml-pick]');
    if (!b) return;
    e.preventDefault();
    const g = guests.find((x) => x.id === b.dataset.mlPick);
    if (g) { $('#mlName').value = g.name; hideMlSuggest(); $('#mlAmount').focus(); }
  });
  $('#mlSearch').addEventListener('input', (e) => { mlSearch = e.target.value.trim(); renderMungLai(); });
  $('#mlFilterOccasion').addEventListener('change', (e) => { mlFilterOcc = e.target.value; renderMungLai(); });
  $('#btnCancelMlEdit').addEventListener('click', cancelMlEdit);
  // ---------- Chuyển nhanh từ trạng thái đã mừng ----------
  $('#btnMlMigrate').addEventListener('click', openMlMigrate);
  $('#btnMlMigrateClose').addEventListener('click', closeMlMigrate);
  $('#btnMlApplyCommon').addEventListener('click', () => {
    const v = DB.parseAmount($('#mlCommonAmount').value);
    const err = $('#mlMigrateError');
    if (v === null || Number.isNaN(v) || v <= 0) { err.textContent = 'Nhập số tiền chung lớn hơn 0.'; err.hidden = false; return; }
    err.hidden = true;
    mlMigrateRows.forEach((r) => { r.amount = v; });
    $$('#mlMigrateList [data-ml-mig-amount]').forEach((inp) => { inp.value = DB.formatAmount(v); });
  });
  $('#mlMigrateList').addEventListener('change', (e) => {
    const cb = e.target.closest('[data-ml-mig-check]');
    if (!cb) return;
    const r = mlMigrateRows[Number(cb.dataset.mlMigCheck)];
    if (r) r.checked = cb.checked;
    updateMlMigrateBtn();
  });
  $('#mlMigrateList').addEventListener('input', (e) => {
    const inp = e.target.closest('[data-ml-mig-amount]');
    if (!inp) return;
    const r = mlMigrateRows[Number(inp.dataset.mlMigAmount)];
    if (r) r.amount = DB.parseAmount(inp.value);
  });
  $('#btnMlDoMigrate').addEventListener('click', () => {
    const err = $('#mlMigrateError');
    let created = 0, skipped = 0;
    mlMigrateRows.forEach((r) => {
      if (!r.checked) return;
      if (!Number.isInteger(r.amount) || r.amount <= 0) { skipped += 1; return; }
      mungLaiItems.push({ id: DB.uid(), guestId: r.guestId, name: r.name, occasion: r.occasion, amount: r.amount, date: '', note: '', createdAt: DB.nowISO() });
      created += 1;
    });
    if (!created) { err.textContent = 'Chưa có mục nào chuyển được — kiểm tra lại số tiền từng dòng.'; err.hidden = false; return; }
    err.hidden = true;
    saveMungLai();
    closeMlMigrate();
    renderMungLai(); renderStats(); renderEnvelopeSummary();
    toast('Đã chuyển ' + created + ' mục vào sổ mình đi mừng.' + (skipped ? ' (' + skipped + ' mục bỏ qua do chưa ghi tiền.)' : ''));
  });
  $('#mlForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = $('#mlName').value.trim();
    const amount = DB.parseAmount($('#mlAmount').value);
    const date = $('#mlDate').value || todayLocalISO();
    const err = $('#mlFormError');
    if (!name) { err.textContent = 'Nhập tên người nhận.'; err.hidden = false; return; }
    if (Number.isNaN(amount) || amount === null || amount <= 0) { err.textContent = 'Nhập số tiền lớn hơn 0.'; err.hidden = false; return; }
    err.hidden = true;
    const wasEdit = !!mlEditingId;
    const g = resolveGuestByName(name);
    const old = mlEditingId ? mungLaiItems.find((x) => x.id === mlEditingId) : null;
    const rec = { id: mlEditingId || DB.uid(), guestId: g ? g.id : null, name: g ? g.name : name, occasion: mlOccasion, amount, date, note: $('#mlNote').value.trim(), createdAt: (old && old.createdAt) || DB.nowISO() };
    if (mlEditingId) {
      const i = mungLaiItems.findIndex((x) => x.id === mlEditingId);
      if (i >= 0) mungLaiItems[i] = rec;
    } else {
      mungLaiItems.push(rec);
    }
    saveMungLai();
    cancelMlEdit();
    renderMungLai(); renderStats(); renderEnvelopeSummary();
    toast(wasEdit ? 'Đã lưu thay đổi.' : 'Đã thêm vào sổ mình đi mừng.');
  });
  $('#mlList').addEventListener('click', (e) => {
    const editBtn = e.target.closest('[data-ml-edit]');
    if (editBtn) {
      const item = mungLaiItems.find((x) => x.id === editBtn.dataset.mlEdit);
      if (item) startMlEdit(item);
      return;
    }
    const delBtn = e.target.closest('[data-ml-delete]');
    if (!delBtn) return;
    const item = mungLaiItems.find((x) => x.id === delBtn.dataset.mlDelete);
    if (!item) return;
    const reopenMl = () => { renderMungLai(); openOverlay('#mungLaiModal'); };
    askConfirm('Xóa lượt đi mừng?', 'Xóa lượt mừng ' + occasionShort(item.occasion) + ' cho “' + item.name + '” (' + DB.formatAmount(item.amount) + ' VNĐ) không?', 'Xóa lượt mừng', '', () => {
      mungLaiItems = mungLaiItems.filter((x) => x.id !== item.id);
      if (mlEditingId === item.id) cancelMlEdit();
      saveMungLai(); renderMungLai(); renderStats(); renderEnvelopeSummary();
      toast('Đã xóa lượt đi mừng.');
      reopenMl();
    }, reopenMl);
  });
  $('#envOutForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = $('#envOutName').value.trim();
    const amount = DB.parseAmount($('#envOutAmount').value);
    const err = $('#envOutError');
    if (!name) { err.textContent = 'Nhập tên khách.'; err.hidden = false; return; }
    if (Number.isNaN(amount) || amount <= 0) { err.textContent = 'Nhập số tiền lớn hơn 0.'; err.hidden = false; return; }
    err.hidden = true;
    outsideEnvelopes.push({ id: DB.uid(), name, amount });
    saveOutsideEnvelopes();
    $('#envOutName').value = ''; $('#envOutAmount').value = '';
    renderStats(); renderEnvelopeSummary();
    toast('Đã thêm phong bì ngoài danh sách.');
  });

  // ---------- Vòng 2: sao lưu version 2 + bản chụp trong máy + Hoàn tác ----------
  // File sao lưu mới là version 2: gồm đủ nhóm, khách, trạng thái tự thêm,
  // sổ mình đi mừng, Thu chi và Phong bì ngoài danh sách. File version 1 cũ
  // (thiếu chiThu / phongBiNgoai) vẫn đọc được: thiếu mục nào thì GIỮ
  // NGUYÊN dữ liệu hiện có của mục đó, không bao giờ coi là rỗng.
  function buildBackupData() {
    return { app: 'cuoi-chung-minh', version: BACKUP_VERSION, exportedAt: new Date().toISOString(), groups, guests, customStatuses, mungLai: mungLaiItems, chiThu: chiThuItems, phongBiNgoai: outsideEnvelopes };
  }
  function downloadBackupFile(data, prefix) {
    const stamp = new Date().toISOString().slice(0, 10) + '-' + String(new Date().getHours()).padStart(2, '0') + String(new Date().getMinutes()).padStart(2, '0');
    const name = (prefix || 'cuoi-chung-minh-sao-luu') + '-' + stamp + '.json';
    // Chỉ biết là đã bấm tải, KHÔNG biết trình duyệt đã lưu xong chưa:
    // Safari iPhone có thể chặn hoặc lưu vào Tệp mà người dùng không để ý.
    // Vì vậy hàm trả về started chứ không khẳng định đã tải xong.
    try {
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return { name, started: true };
    } catch (e) {
      return { name, started: false };
    }
  }
  // Bản chụp trong máy ngay trước khi Thay thế: Safari iPhone có thể chặn
  // hoặc lưu file tải về vào Tệp mà người dùng không để ý, nên bản chụp này
  // mới là đường cứu chắc chắn. Lưu đủ 6 mục, có thời gian để Hoàn tác.
  function snapshotCurrentData() {
    try {
      const snap = buildBackupData();
      snap.savedAt = new Date().toISOString();
      snap.reason = 'truoc-thay-the';
      localStorage.setItem(UNDO_KEY, JSON.stringify(snap));
      lastSnapshotError = '';
      return snap;
    } catch (e) {
      // Safari giới hạn LocalStorage khoảng vài MB; đầy bộ nhớ thì setItem
      // ném lỗi. Ghi rõ lý do để bước 1 báo đúng và dừng hẳn.
      lastSnapshotError = (e && e.message) || 'Bộ nhớ trình duyệt đầy.';
      return null;
    }
  }
  function readUndoSnapshot() {
    try {
      const snap = JSON.parse(localStorage.getItem(UNDO_KEY) || 'null');
      if (!snap || !Array.isArray(snap.guests) || !Array.isArray(snap.groups)) return null;
      return snap;
    } catch (e) { return null; }
  }
  function clearUndoSnapshot() { try { localStorage.removeItem(UNDO_KEY); } catch (e) {} }
  function fmtTimeVN(iso) {
    try { const d = new Date(iso); return String(d.getDate()).padStart(2, '0') + '/' + String(d.getMonth() + 1).padStart(2, '0') + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); } catch (e) { return iso || ''; }
  }
  function updateUndoUI() {
    const btn = $('#btnUndoReplace');
    const clearBtn = $('#btnClearUndo');
    const info = $('#undoInfo');
    // Vòng 4: hiện dung lượng ước tính của bản sao lưu đầy đủ và của bản
    // chụp trong máy, để người dùng nhiều dữ liệu biết sớm khi sắp chạm
    // giới hạn LocalStorage của Safari (khoảng vài MB).
    const sizeEl = $('#backupSizeInfo');
    if (sizeEl) {
      try {
        const bytes = new Blob([JSON.stringify(buildBackupData())]).size;
        const kb = bytes / 1024;
        let txt = 'Sao lưu đầy đủ hiện tại ước tính: ' + (kb < 1024 ? kb.toFixed(1) + ' KB' : (kb / 1024).toFixed(2) + ' MB') + '.';
        if (bytes > 1024 * 1024) txt += ' Trên 1 MB (mốc nhắc nhở, không phải giới hạn của Safari) — nên xuất file sao lưu ra ngoài thường xuyên.';
        const snapRaw = localStorage.getItem(UNDO_KEY);
        if (snapRaw) {
          const skb = new Blob([snapRaw]).size / 1024;
          txt += ' Bản chụp trong máy: ' + (skb < 1024 ? skb.toFixed(1) + ' KB' : (skb / 1024).toFixed(2) + ' MB') + '.';
        }
        sizeEl.textContent = txt;
      } catch (e) { sizeEl.textContent = ''; }
    }
    if (!btn || !info) return;
    const snap = readUndoSnapshot();
    if (!snap) { btn.hidden = true; if (clearBtn) clearBtn.hidden = true; info.textContent = 'Chưa có bản chụp nào trước lần thay thế.'; return; }
    btn.hidden = false;
    if (clearBtn) clearBtn.hidden = false;
    info.textContent = 'Bản chụp trước lần thay thế gần nhất: ' + fmtTimeVN(snap.savedAt) + ' • ' + (snap.groups || []).length + ' nhóm • ' + (snap.guests || []).length + ' khách • ' + (Array.isArray(snap.chiThu) ? snap.chiThu.length : 0) + ' dòng Thu chi • ' + (Array.isArray(snap.mungLai) ? snap.mungLai.length : 0) + ' lượt đi mừng.';
  }
  function sanitizeChiThuList(list) {
    if (!Array.isArray(list)) return null; // null = file không có mục này, giữ nguyên
    return list.filter((x) => x && typeof x.name === 'string' && x.name.trim() && Number.isInteger(x.amount) && x.amount >= 0 && (x.kind === 'chi' || x.kind === 'thu' || x.kind === 'du-kien'))
      .map((x) => ({ id: typeof x.id === 'string' && x.id ? x.id : DB.uid(), kind: x.kind, name: String(x.name).trim(), amount: x.amount, note: typeof x.note === 'string' ? x.note : '', createdAt: x.createdAt || DB.nowISO() }));
  }
  function sanitizePhongBiList(list) {
    if (!Array.isArray(list)) return null;
    return list.filter((x) => x && typeof x.name === 'string' && x.name.trim() && Number.isInteger(x.amount) && x.amount > 0 && typeof x.id === 'string')
      .map((x) => ({ id: x.id, name: String(x.name).trim(), amount: x.amount }));
  }
  function sanitizeCustomStatusesList(list) {
    if (!Array.isArray(list)) return null;
    const out = [];
    list.forEach((s) => {
      if (s && typeof s.id === 'string' && typeof s.label === 'string' && s.label.trim() && !DEFAULT_STATUSES.some((d) => d.id === s.id) && !out.some((x) => x.id === s.id || x.label.toLowerCase() === s.label.toLowerCase())) out.push({ id: s.id, label: s.label.trim() });
    });
    return out;
  }
  // Kiểm tra TOÀN BỘ file trước khi xóa/ghi gì. Trả về lỗi thì dừng, không
  // đổi một byte dữ liệu nào. File rỗng khách + nhóm thì từ chối để tránh
  // xóa sạch do nhầm file.
  function validateBackupFile(data) {
    const errors = [];
    const warnings = [];
    if (!data || typeof data !== 'object') return { ok: false, errors: ['File không đúng định dạng sao lưu của Cưới chúng mình.'] };
    if (data.app && data.app !== 'cuoi-chung-minh') errors.push('File không phải sao lưu của Cưới chúng mình.');
    if (data.version !== undefined && data.version !== 1 && data.version !== 2) errors.push('Phiên bản file sao lưu không hỗ trợ (chỉ đọc version 1 và 2).');
    if (!Array.isArray(data.groups) || !Array.isArray(data.guests)) errors.push('File không đúng định dạng sao lưu của Cưới chúng mình.');
    if (errors.length) return { ok: false, errors };
    if (data.groups.length === 0 && data.guests.length === 0) errors.push('File không có khách và nhóm nào, không thay thế để tránh xóa sạch dữ liệu.');
    const seenGuest = new Set();
    data.guests.forEach((g) => {
      if (!g || !g.name || !String(g.name).trim() || (g.side !== 'trai' && g.side !== 'gai') || (g.amount !== null && g.amount !== undefined && (!Number.isInteger(g.amount) || g.amount < 0))) errors.push('File có khách mời không hợp lệ (thiếu tên, sai bên hoặc sai tiền).');
      else if (g.id) { if (seenGuest.has(g.id)) errors.push('File có khách trùng id.'); else seenGuest.add(g.id); }
    });
    const seenGroup = new Set();
    data.groups.forEach((gr) => {
      if (!gr || !gr.id || !gr.name || !String(gr.name).trim() || (gr.side !== 'trai' && gr.side !== 'gai')) errors.push('File có nhóm không hợp lệ (thiếu tên hoặc sai bên).');
      else if (seenGroup.has(gr.id)) errors.push('File có nhóm trùng id.'); else seenGroup.add(gr.id);
    });
    if (Array.isArray(data.chiThu)) {
      const badCT = data.chiThu.find((x) => !x || typeof x.name !== 'string' || !x.name.trim() || !Number.isInteger(x.amount) || x.amount < 0 || (x.kind !== 'chi' && x.kind !== 'thu' && x.kind !== 'du-kien'));
      if (badCT) errors.push('File có dòng Thu chi không hợp lệ.');
    }
    if (Array.isArray(data.phongBiNgoai)) {
      const badPB = data.phongBiNgoai.find((x) => !x || typeof x.name !== 'string' || !x.name.trim() || !Number.isInteger(x.amount) || x.amount <= 0);
      if (badPB) errors.push('File có phong bì ngoài danh sách không hợp lệ.');
    }
    if (Array.isArray(data.mungLai)) {
      const badML = data.mungLai.find((x) => !x || typeof x.name !== 'string' || !x.name.trim() || !Number.isInteger(x.amount) || x.amount <= 0 || typeof x.occasion !== 'string' || !x.occasion);
      if (badML) errors.push('File có dòng đi mừng không hợp lệ.');
    }
    const hasChiThu = Array.isArray(data.chiThu);
    const hasPhongBi = Array.isArray(data.phongBiNgoai);
    const hasMungLai = Array.isArray(data.mungLai);
    const hasCustom = Array.isArray(data.customStatuses);
    if (!hasChiThu) warnings.push('File này không chứa Thu chi, giữ nguyên Thu chi trên máy.');
    if (!hasPhongBi) warnings.push('File này không chứa Phong bì ngoài danh sách, giữ nguyên trên máy.');
    if (!hasMungLai) warnings.push('File này không chứa Sổ mình đi mừng, giữ nguyên trên máy.');
    return { ok: errors.length === 0, errors, warnings, hasChiThu, hasPhongBi, hasMungLai, hasCustom,
      counts: { groups: data.groups.length, guests: data.guests.length, chiThu: hasChiThu ? data.chiThu.length : null, mungLai: hasMungLai ? data.mungLai.length : null, phongBi: hasPhongBi ? data.phongBiNgoai.length : null } };
  }
  function countCell(fileCount, currentCount, label) {
    if (fileCount === null || fileCount === undefined) return '<div><span>' + esc(label) + '</span><b>Hiện có ' + currentCount + ' • File không có mục này, giữ nguyên</b></div>';
    return '<div><span>' + esc(label) + '</span><b>Hiện có ' + currentCount + ' • Trong file ' + fileCount + '</b></div>';
  }
  function renderImportSummary(v) {
    const el = $('#importSummary');
    if (!el || !v) return;
    el.innerHTML =
      '<div class="combined" style="margin-top:8px;text-align:left">' +
      countCell(v.counts.groups, groups.length, 'Nhóm') +
      countCell(v.counts.guests, guests.length, 'Khách') +
      countCell(v.counts.chiThu, chiThuItems.length, 'Dòng Thu chi') +
      countCell(v.counts.mungLai, mungLaiItems.length, 'Lượt Tiền mình đi mừng') +
      countCell(v.counts.phongBi, outsideEnvelopes.length, 'Phong bì ngoài danh sách') +
      '</div>' +
      (v.warnings.length ? '<p class="muted small" style="margin:8px 0 0">' + v.warnings.map(esc).join('<br>') + '</p>' : '') +
      '<p class="muted small" style="margin:8px 0 0">Gộp: thêm mục mới, mục trùng id thì ghi đè theo file. Thay thế: kiểm tra file trước, chụp trong máy và tải sao lưu trước, rồi mới xóa và ghi trong một giao dịch.</p>';
  }
  // allowedReturned: tập id trạng thái được chấp nhận. Khi nhập file, trạng
  // thái tự thêm có thể chỉ có trong FILE (chưa có trên máy), nên phải tính
  // từ trạng thái mặc định + trạng thái trên máy + trạng thái trong file.
  // Nếu không, khách dùng trạng thái tự thêm của file sẽ bị ép về 'cho'.
  function sanitizeImportedGuest(g, allowedReturned) {
    const okReturned = allowedReturned
      ? allowedReturned.has(g.returned)
      : getAllStatuses().some((s) => s.id === g.returned);
    return {
      id: g.id || DB.uid(), side: g.side, name: String(g.name).trim(),
      groupId: g.groupId || '', invited: !!g.invited,
      amount: (g.amount === null || g.amount === undefined) ? null : g.amount,
      returned: okReturned ? g.returned : 'cho',
      peopleCount: (Number.isInteger(g.peopleCount) && g.peopleCount >= 1 && g.peopleCount <= 99) ? g.peopleCount : null, note: g.note || '',
      createdAt: g.createdAt || DB.nowISO(), updatedAt: DB.nowISO(),
    };
  }
  function sanitizeImportedGroupsList(list, allGroupsForParent) {
    return (list || []).filter((gr) => gr.id && gr.name).map((gr) => {
      const clean = Object.assign({}, gr);
      clean.parentId = sanitizeImportedGroup(gr, allGroupsForParent);
      if (!clean.parentId) delete clean.parentId;
      return clean;
    });
  }

  // Cài đặt / sao lưu
  $('#btnSettings').addEventListener('click', () => { updateUndoUI(); openOverlay('#settingsModal'); });
  $('#btnCloseSettings').addEventListener('click', closeAll);

  // Kết nối B bước 1 — So sánh danh sách CCM với Sheet (CHỈ ĐỌC, vòng 53).
  // Chỉ so 4 trường: tên, bên, nhóm, Đã mời. Không kéo tiền vào màn này.
  // Server: POST getGuestLinks chỉ đọc (đã đọc lại code server: chỉ
  // getValues rồi trả về; chỉ ghi khi tab "Link mời" chưa tồn tại — trên
  // Sheet thật tab đã có nên không ghi gì).
  let cmpKeySession = '';
  let cmpRunning = false;
  function cmpStoredKey() {
    try { return (localStorage.getItem(CMP_KEY_LS) || '').trim(); } catch (e) { return ''; }
  }
  function cmpKey() {
    const v = ($('#cmpKeyInput').value || '').trim();
    return v || cmpKeySession || cmpStoredKey();
  }
  // Chuẩn hóa tên để gợi ý "có thể trùng": bỏ khoảng trắng thừa, không phân
  // biệt hoa thường, thử cả có dấu và bỏ dấu. Chỉ để gợi ý, không thao tác.
  function normName(s) {
    return String(s || '').trim().replace(/\s+/g, ' ').toLowerCase()
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  }
  function cmpSideLabel(s) { return s === 'gai' ? 'Nhà gái' : 'Nhà trai'; }
  function cmpGroupName(allGroups, groupId) {
    const g = (allGroups || []).find((x) => x.id === groupId);
    return g ? g.name : 'Nhóm không rõ';
  }
  // Rút gọn khách CCM về đúng 4 trường so sánh (bỏ tiền, trạng thái mừng,
  // ghi chú...). Đọc lại từ IndexedDB lúc bấm, không dùng bản trong bộ nhớ.
  function cmpProjectCcm(allGuests, allGroups) {
    return (allGuests || []).map((g) => ({
      id: String(g.id), name: String(g.name || '').trim(), side: g.side,
      group: cmpGroupName(allGroups, g.groupId), invited: !!g.invited,
    }));
  }
  function cmpProjectSheet(links) {
    return (links || []).map((l) => ({
      id: String(l.id), name: String(l.name || '').trim(),
      side: l.side === 'gai' ? 'gai' : 'trai',
      group: String(l.group || '').trim() || 'Nhóm không rõ',
      invited: !!l.invited,
    }));
  }
  function cmpFieldDiff(a, b) {
    const out = [];
    if (normName(a.name) !== normName(b.name)) out.push(['Tên', a.name || '—', b.name || '—']);
    if (a.side !== b.side) out.push(['Bên', cmpSideLabel(a.side), cmpSideLabel(b.side)]);
    if (normName(a.group) !== normName(b.group)) out.push(['Nhóm', a.group, b.group]);
    if (a.invited !== b.invited) out.push(['Đã mời', a.invited ? 'Đã mời' : 'Chưa mời', b.invited ? 'Đã mời' : 'Chưa mời']);
    return out;
  }
  // Ghép theo id duy nhất. Cùng tên khác id thì vào mục "có thể trùng".
  function cmpCompare(ccm, sheet) {
    const byIdSheet = new Map(sheet.map((s) => [s.id, s]));
    const byIdCcm = new Map(ccm.map((c) => [c.id, c]));
    const matched = []; const diffs = []; const onlyCcm = []; const onlySheet = [];
    ccm.forEach((c) => {
      const s = byIdSheet.get(c.id);
      if (!s) { onlyCcm.push(c); return; }
      const d = cmpFieldDiff(c, s);
      if (d.length) diffs.push({ ccm: c, sheet: s, diffs: d }); else matched.push(c);
    });
    sheet.forEach((s) => { if (!byIdCcm.has(s.id)) onlySheet.push(s); });
    const maybe = [];
    onlyCcm.forEach((c) => {
      onlySheet.forEach((s) => {
        if (normName(c.name) && normName(c.name) === normName(s.name)) maybe.push({ ccm: c, sheet: s });
      });
    });
    return { matched: matched.length, diffs, onlyCcm, onlySheet, maybe };
  }
  // Gọi POST theo đúng kiểu Apps Script chấp nhận từ trình duyệt (như trang
  // thiệp tay: Content-Type text/plain để khỏi preflight). Lỗi mạng thì thử
  // lại 1 lần; lỗi sai mã thì KHÔNG thử lại.
  function cmpPost(body, attempt) {
    return fetch(SHEET_API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body) })
      .then((r) => r.json().catch(() => { throw new Error('busy'); }))
      .catch((err) => {
        if (err && err.message === 'busy') return Promise.reject(err);
        return attempt < 1
          ? new Promise((res) => setTimeout(res, 900)).then(() => cmpPost(body, attempt + 1))
          : Promise.reject(new Error('offline'));
      });
  }
  function cmpStatus(text, isError) {
    const el = $('#cmpStatus');
    el.textContent = text; el.hidden = false;
    el.style.color = isError ? '#a33333' : '';
  }
  function cmpRowHtml(name, sub, extra) {
    return '<div class="cmp-row"><b>' + esc(name) + '</b><div class="muted small">' + esc(sub) + '</div>' + (extra || '') + '</div>';
  }
  function cmpShowResults(r) {
    $('#cmpSummary').textContent = 'Khớp hoàn toàn: ' + r.matched + ' khách • Khác nhau: ' + r.diffs.length + ' • Chỉ trong CCM: ' + r.onlyCcm.length + ' • Chỉ trên Sheet: ' + r.onlySheet.length + ' • Có thể trùng: ' + r.maybe.length;
    $('#cmpDiffCount').textContent = '• ' + r.diffs.length + ' khách';
    $('#cmpDiffList').innerHTML = r.diffs.length
      ? r.diffs.map((x) => cmpRowHtml(x.ccm.name, cmpSideLabel(x.ccm.side) + ' • ' + x.ccm.group,
          x.diffs.map((d) => '<div class="cmp-diff">' + esc(d[0]) + ': CCM: ' + esc(d[1]) + ' / Sheet: ' + esc(d[2]) + '</div>').join(''))).join('')
      : '<p class="muted small" style="margin:0">Không có khách nào khác nhau.</p>';
    $('#cmpOnlyCcmCount').textContent = '• ' + r.onlyCcm.length + ' khách';
    $('#cmpOnlyCcmList').innerHTML = r.onlyCcm.length
      ? r.onlyCcm.map((c) => cmpRowHtml(c.name, cmpSideLabel(c.side) + ' • ' + c.group + ' • ' + (c.invited ? 'Đã mời' : 'Chưa mời'))).join('')
      : '<p class="muted small" style="margin:0">Không có khách nào chỉ ở CCM.</p>';
    $('#cmpOnlySheetCount').textContent = '• ' + r.onlySheet.length + ' khách';
    $('#cmpOnlySheetList').innerHTML = r.onlySheet.length
      ? r.onlySheet.map((s) => cmpRowHtml(s.name, cmpSideLabel(s.side) + ' • ' + s.group + ' • ' + (s.invited ? 'Đã mời' : 'Chưa mời'))).join('')
      : '<p class="muted small" style="margin:0">Không có khách nào chỉ ở Sheet.</p>';
    $('#cmpMaybeCount').textContent = '• ' + r.maybe.length + ' cặp';
    $('#cmpMaybeList').innerHTML = r.maybe.length
      ? r.maybe.map((x) => cmpRowHtml(x.ccm.name, 'CCM: ' + cmpSideLabel(x.ccm.side) + ' • ' + x.ccm.group + ' • ' + (x.ccm.invited ? 'Đã mời' : 'Chưa mời') + ' — Sheet: ' + cmpSideLabel(x.sheet.side) + ' • ' + x.sheet.group + ' • ' + (x.sheet.invited ? 'Đã mời' : 'Chưa mời'))).join('')
      : '<p class="muted small" style="margin:0">Không có cặp nào có thể trùng.</p>';
    $('#cmpResults').hidden = false;
  }
  function cmpRun() {
    if (cmpRunning) return;
    const key = cmpKey();
    if (!key) { cmpStatus('Chưa nhập mã khóa. Nhập mã khóa quản lý ở trên rồi bấm So sánh lại.', true); $('#cmpKeyInput').focus(); return; }
    if (key.length < 12) { cmpStatus('Mã khóa phải dài tối thiểu 12 ký tự.', true); return; }
    cmpRunning = true;
    const btn = $('#btnCmpRun'); const oldLabel = btn.textContent;
    btn.textContent = 'Đang so sánh…'; btn.disabled = true;
    $('#cmpRetryRow').hidden = true; $('#cmpResults').hidden = true;
    cmpStatus('Đang tải danh sách trên Sheet…', false);
    Promise.all([DB.getAllGuests(), DB.getAllGroups(), cmpPost({ action: 'getGuestLinks', key }, 0)])
      .then(([allGuests, allGroups, d]) => {
        if (!d || typeof d !== 'object') throw new Error('busy');
        if (d.ok === false) {
          if (d.error === 'key') throw new Error('key');
          throw new Error('busy');
        }
        if (!Array.isArray(d.links)) throw new Error('busy');
        // Ghi nhớ mã theo lựa chọn (mặc định chỉ nhớ trong phiên này).
        if ($('#cmpRememberKey').checked) { try { localStorage.setItem(CMP_KEY_LS, key); } catch (e) {} cmpKeySession = ''; }
        else cmpKeySession = key;
        const r = cmpCompare(cmpProjectCcm(allGuests, allGroups), cmpProjectSheet(d.links));
        cmpShowResults(r);
        $('#cmpStatus').hidden = true;
      })
      .catch((err) => {
        const kind = err && err.message;
        if (kind === 'offline') cmpStatus('Không có mạng hoặc không tới được máy chủ. Kiểm tra mạng rồi bấm Thử lại.', true);
        else if (kind === 'key') cmpStatus('Mã khóa không đúng hoặc chưa nhập. Nhập mã ở trên rồi bấm So sánh lại.', true);
        else cmpStatus('Sheet đang bận hoặc máy chủ lỗi. Bấm Thử lại sau ít phút.', true);
        $('#cmpRetryRow').hidden = false;
      })
      .finally(() => { cmpRunning = false; btn.textContent = oldLabel; btn.disabled = false; });
  }
  $('#btnCompareLists').addEventListener('click', () => {
    closeAll();
    const stored = cmpStoredKey();
    if (stored && !$('#cmpKeyInput').value) $('#cmpKeyInput').value = stored;
    $('#cmpResults').hidden = true; $('#cmpRetryRow').hidden = true; $('#cmpStatus').hidden = true;
    openOverlay('#compareModal');
  });
  $('#btnCloseCompare').addEventListener('click', closeAll);
  $('#btnCloseCompareTop').addEventListener('click', closeAll);
  $('#btnCmpRun').addEventListener('click', cmpRun);
  $('#btnCmpRetry').addEventListener('click', cmpRun);
  $('#btnCmpForgetKey').addEventListener('click', () => {
    try { localStorage.removeItem(CMP_KEY_LS); } catch (e) {}
    cmpKeySession = ''; $('#cmpKeyInput').value = ''; $('#cmpRememberKey').checked = false;
    toast('Đã quên mã trên máy này.');
  });
  $('#btnChiThu').addEventListener('click', () => { closeAll(); cancelChiThuEdit(); renderChiThu(); updateChiThuSegments(); openOverlay('#chiThuModal'); });
  $('#btnChiThuMain').addEventListener('click', () => { closeAll(); cancelChiThuEdit(); renderChiThu(); updateChiThuSegments(); openOverlay('#chiThuModal'); });
  $('#btnCloseChiThu').addEventListener('click', closeAll);
  $('#btnCloseChiThuTop').addEventListener('click', closeAll);
  $('#chiThuSegChi').addEventListener('click', () => { chiThuKind = 'chi'; updateChiThuSegments(); });
  $('#chiThuSegThu').addEventListener('click', () => { chiThuKind = 'thu'; updateChiThuSegments(); });
  $('#chiThuSegDuKien').addEventListener('click', () => { chiThuKind = 'du-kien'; updateChiThuSegments(); });
  $('#chiThuStatThu').addEventListener('click', () => { chiThuFilter = (chiThuFilter === 'thu' ? null : 'thu'); renderChiThu(); });
  $('#chiThuStatChi').addEventListener('click', () => { chiThuFilter = (chiThuFilter === 'chi' ? null : 'chi'); renderChiThu(); });
  $('#chiThuStatDuKien').addEventListener('click', () => { chiThuFilter = (chiThuFilter === 'du-kien' ? null : 'du-kien'); renderChiThu(); });
  $('#chiThuStatAll').addEventListener('click', () => { chiThuFilter = null; renderChiThu(); });
  $$('#chiThuForm .quick-row button').forEach((b) => b.addEventListener('click', () => {
    const input = $('#ctAmount');
    if (b.dataset.ctQuick) { input.value = DB.formatAmount(Number(b.dataset.ctQuick)); }
    else if (b.dataset.ctAppend) {
      const digits = input.value.replace(/\D/g, '');
      if (digits) input.value = DB.formatAmount(Number(digits + '000'));
    }
    input.focus();
  }));
  $('#btnCancelChiThuEdit').addEventListener('click', cancelChiThuEdit);
  $('#chiThuForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = $('#ctName').value.trim();
    const amount = DB.parseAmount($('#ctAmount').value);
    const err = $('#chiThuFormError');
    if (!name) { err.textContent = 'Tên mục là bắt buộc.'; err.hidden = false; $('#ctName').focus(); return; }
    if (Number.isNaN(amount) || amount === null) { err.textContent = 'Số tiền không hợp lệ. Chỉ nhập số.'; err.hidden = false; return; }
    err.hidden = true;
    if (chiThuEditingId) {
      const item = chiThuItems.find((x) => x.id === chiThuEditingId);
      if (item) { item.name = name; item.amount = amount; item.note = $('#ctNote').value.trim(); item.kind = chiThuKind; }
      chiThuFilter = null;
      saveChiThu(); renderChiThu(); cancelChiThuEdit();
      toast('Đã lưu thay đổi.');
    } else {
      chiThuItems.push({ id: DB.uid(), kind: chiThuKind, name, amount, note: $('#ctNote').value.trim(), createdAt: DB.nowISO() });
      chiThuFilter = null;
      saveChiThu(); renderChiThu();
      $('#ctName').value = ''; $('#ctAmount').value = ''; $('#ctNote').value = '';
      toast('Đã thêm mục ' + chiThuKindLabel(chiThuKind).toLowerCase() + '.');
    }
  });
  $('#chiThuList').addEventListener('click', (e) => {
    const editBtn = e.target.closest('[data-chi-thu-edit]');
    if (editBtn) {
      const item = chiThuItems.find((x) => x.id === editBtn.dataset.chiThuEdit);
      if (item) startChiThuEdit(item);
      return;
    }
    const paidBtn = e.target.closest('[data-chi-thu-paid]');
    if (paidBtn) {
      const item = chiThuItems.find((x) => x.id === paidBtn.dataset.chiThuPaid);
      if (item && item.kind === 'du-kien') {
        item.kind = 'chi';
        if (chiThuEditingId === item.id) cancelChiThuEdit();
        saveChiThu(); renderChiThu(); toast('Đã chuyển sang Chi.');
      }
      return;
    }
    const btn = e.target.closest('[data-chi-thu-delete]');
    if (!btn) return;
    const item = chiThuItems.find((x) => x.id === btn.dataset.chiThuDelete);
    if (!item) return;
    const reopenChiThu = () => { renderChiThu(); openOverlay('#chiThuModal'); };
    askConfirm('Xóa mục?', 'Xóa mục “' + item.name + '” (' + DB.formatAmount(item.amount) + ' VNĐ) không?', 'Xóa mục', '', () => {
      chiThuItems = chiThuItems.filter((x) => x.id !== item.id);
      if (chiThuEditingId === item.id) cancelChiThuEdit();
      saveChiThu(); reopenChiThu(); toast('Đã xóa mục.');
    }, reopenChiThu);
  });
  $('#btnExport').addEventListener('click', () => {
    // Vòng 2: sao lưu version 2, đủ 6 mục gồm Thu chi và Phong bì ngoài.
    downloadBackupFile(buildBackupData(), 'cuoi-chung-minh-sao-luu');
    toast('Đã xuất file sao lưu.');
  });
  $('#btnImport').addEventListener('click', () => $('#importFile').click());
  $('#importFile').addEventListener('change', (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(reader.result);
        const v = validateBackupFile(data);
        if (!v.ok) throw new Error(v.errors.join(' '));
        pendingImport = data;
        pendingImportValidated = v;
        replaceReady = false;
        replaceDownloadName = '';
        const confirmBtn = $('#btnImportReplaceConfirm');
        if (confirmBtn) confirmBtn.hidden = true;
        const note = $('#importReplaceNote');
        if (note) note.hidden = true;
        closeAll(); openOverlay('#importModal');
        renderImportSummary(v);
        if (v.warnings.length) toast(v.warnings[0]);
      } catch (err) { toast('Không nhập được file: ' + err.message); }
    };
    reader.onerror = () => toast('Không đọc được file đã chọn.');
    reader.readAsText(file);
  });
  function restoreCustomStatusesFromImport(data, replace) {
    // Vòng 2: file không có mục này thì giữ nguyên. Thay thế mà file có
    // thì ghi đè theo file; Gộp thì chỉ thêm mục chưa có.
    const clean = sanitizeCustomStatusesList(data ? data.customStatuses : null);
    if (clean === null) return;
    if (replace) { customStatuses = clean; }
    else {
      clean.forEach((s) => { if (!getAllStatuses().some((x) => x.id === s.id || x.label.toLowerCase() === s.label.toLowerCase())) customStatuses.push(s); });
    }
    saveCustomStatuses();
  }
  function restoreChiThuFromImport(data, replace) {
    const clean = sanitizeChiThuList(data ? data.chiThu : null);
    if (clean === null) return; // file v1 cũ không có Thu chi: giữ nguyên
    if (replace) { chiThuItems = clean; }
    else {
      const ids = new Set(chiThuItems.map((x) => x.id));
      clean.forEach((x) => { if (!ids.has(x.id)) { chiThuItems.push(x); ids.add(x.id); } });
    }
    saveChiThu();
  }
  function restorePhongBiFromImport(data, replace) {
    const clean = sanitizePhongBiList(data ? data.phongBiNgoai : null);
    if (clean === null) return; // file v1 cũ không có Phong bì ngoài: giữ nguyên
    if (replace) { outsideEnvelopes = clean; }
    else {
      const ids = new Set(outsideEnvelopes.map((x) => x.id));
      clean.forEach((x) => { if (!ids.has(x.id)) { outsideEnvelopes.push(x); ids.add(x.id); } });
    }
    saveOutsideEnvelopes();
  }
  function sanitizeImportedGroup(gr, allGroups) {
    if (!gr.parentId || gr.parentId === gr.id) return null;
    const par = allGroups.find((x) => x.id === gr.parentId);
    if (!par || par.side !== gr.side || par.parentId) return null;
    return gr.parentId;
  }
  $('#btnImportMerge').addEventListener('click', () => {
    if (!pendingImport || !pendingImportValidated || !pendingImportValidated.ok) return;
    restoreCustomStatusesFromImport(pendingImport, false);
    restoreMungLaiFromImport(pendingImport, false);
    restoreChiThuFromImport(pendingImport, false);
    restorePhongBiFromImport(pendingImport, false);
    const ops = [];
    sanitizeImportedGroupsList(pendingImport.groups, groups.concat(pendingImport.groups)).forEach((clean) => ops.push(DB.saveGroup(clean)));
    pendingImport.guests.forEach((g) => ops.push(DB.saveGuest(sanitizeImportedGuest(g, new Set(getAllStatuses().map((s) => s.id))))));
    Promise.all(ops).then(() => load()).then(() => { pendingImport = null; pendingImportValidated = null; closeAll(); toast('Đã gộp dữ liệu từ file sao lưu.'); })
      .catch((err) => toast('Gộp chưa xong: ' + err.message + ' Dữ liệu trên máy vẫn giữ nguyên phần chưa ghi.'));
  });
  // Thay thế 2 bước (Vòng 2). Bước 1: chụp toàn bộ dữ liệu hiện có vào
  // trong máy + tải file sao lưu hiện có, rồi hiện tên file và thời gian
  // chụp để người dùng thấy rõ trước khi bấm bước 2. Bước 2 mới xóa/ghi,
  // trong một giao dịch IndexedDB; lỗi ở đâu thì dữ liệu cũ còn nguyên
  // và bản chụp vẫn còn để Hoàn tác trong Cài đặt.
  $('#btnImportReplace').addEventListener('click', () => {
    if (!pendingImport || !pendingImportValidated || !pendingImportValidated.ok) return;
    const snap = snapshotCurrentData();
    if (!snap) {
      // Vòng 3: chụp trong máy thất bại thì dừng hẳn ở bước 1, không hiện
      // nút xác nhận, không cho thay thế. Người dùng phải xuất file sao lưu
      // ra ngoài trước rồi thử lại.
      replaceReady = false;
      const confirmBtn0 = $('#btnImportReplaceConfirm');
      if (confirmBtn0) confirmBtn0.hidden = true;
      toast('Không lưu được bản chụp trong máy (' + lastSnapshotError + '). Chưa thay thế gì cả. Hãy bấm Xuất sao lưu trong Cài đặt để cất file ra ngoài rồi thử lại.');
      return;
    }
    const dl = downloadBackupFile(snap, 'cuoi-chung-minh-sao-luu-truoc-thay-the');
    replaceDownloadName = dl.name;
    replaceReady = true;
    const note = $('#importReplaceNote');
    if (note) {
      note.hidden = false;
      // Nói đúng tình trạng: chỉ biết đã bấm tải, chưa xác nhận trình duyệt
      // đã lưu xong. Đường cứu chắc chắn là bản chụp trong máy, không phải
      // file tải về.
      const dlLine = dl.started
        ? 'Đã bấm tải file sao lưu hiện có: <b>' + esc(dl.name) + '</b> — chưa xác nhận trình duyệt đã lưu xong, file có thể nằm trong Tệp.'
        : 'Không bấm tải được file qua trình duyệt, nhưng bản chụp trong máy đã lưu xong nên vẫn thay thế được.';
      note.innerHTML = dlLine + '<br>Đã chụp trong máy lúc ' + esc(fmtTimeVN(snap.savedAt)) + ' (' + (snap.groups || []).length + ' nhóm • ' + (snap.guests || []).length + ' khách). Sau khi thay thế, vào Cài đặt để Hoàn tác nếu cần.';
    }
    const confirmBtn = $('#btnImportReplaceConfirm');
    if (confirmBtn) { confirmBtn.hidden = false; confirmBtn.disabled = false; confirmBtn.focus(); }
    toast('Đã chụp trong máy xong. Xem ghi chú ở trên rồi bấm Thay thế ngay.');
  });
  $('#btnImportReplaceConfirm').addEventListener('click', async () => {
    if (!pendingImport || !pendingImportValidated || !pendingImportValidated.ok || !replaceReady) return;
    const data = pendingImport;
    const btn = $('#btnImportReplaceConfirm');
    if (btn) btn.disabled = true;
    // Chuẩn bị toàn bộ danh sách mới trong bộ nhớ trước, chưa xóa/ghi gì.
    // Tính trạng thái tự thêm trong file TRƯỚC khi chuẩn hóa khách, để
    // khách dùng trạng thái đó không bị ép về 'cho'.
    const newCustom = sanitizeCustomStatusesList(data.customStatuses);
    const allowedReturned = new Set(DEFAULT_STATUSES.concat(customStatuses, newCustom || []).map((s) => s.id));
    const cleanGroups = sanitizeImportedGroupsList(data.groups, data.groups);
    const cleanGuests = data.guests.map((g) => sanitizeImportedGuest(g, allowedReturned));
    // Chỉ ghi các mục LocalStorage mà file CÓ; thiếu mục nào giữ nguyên.
    const newMungLai = Array.isArray(data.mungLai) ? sanitizeMungLaiList(data.mungLai) : null;
    const newChiThu = sanitizeChiThuList(data.chiThu);
    const newPhongBi = sanitizePhongBiList(data.phongBiNgoai);
    const oldGroups = groups.slice();
    const oldGuests = guests.slice();
    const oldCustom = customStatuses.slice();
    const oldMungLai = mungLaiItems.slice();
    const oldChiThu = chiThuItems.slice();
    const oldPhongBi = outsideEnvelopes.slice();
    try {
      await DB.replaceAll(cleanGroups, cleanGuests);
      // Ghi LocalStorage bằng setLSOrThrow để lỗi đầy bộ nhớ được ném ra
      // thay vì lặng lẽ nuốt như các hàm save* thường dùng.
      try {
        if (newCustom !== null) setLSOrThrow('cuoi_custom_statuses', JSON.stringify(newCustom));
        if (newMungLai !== null) setLSOrThrow('cuoi_mung_lai', JSON.stringify(newMungLai));
        if (newChiThu !== null) setLSOrThrow('cuoi_chi_thu', JSON.stringify(newChiThu));
        if (newPhongBi !== null) setLSOrThrow('cuoi_phong_bi_ngoai', JSON.stringify(newPhongBi));
      } catch (writeErr) {
        // Ghi LocalStorage lỗi sau khi IndexedDB đã ghi xong: khôi phục
        // IndexedDB từ bản cũ. Nếu khôi phục này cũng lỗi thì dữ liệu có
        // thể đang dở dang — báo rõ, KHÔNG xóa bản chụp để còn Hoàn tác.
        try {
          await DB.replaceAll(oldGroups, oldGuests);
          groups = oldGroups; guests = oldGuests;
          customStatuses = oldCustom; mungLaiItems = oldMungLai; chiThuItems = oldChiThu; outsideEnvelopes = oldPhongBi;
          // Ghi lại các mục cũ; nếu bước này cũng lỗi thì dữ liệu vẫn có
          // thể lệch (IndexedDB cũ, LocalStorage mới) nên báo restoreFailed.
          setLSOrThrow('cuoi_custom_statuses', JSON.stringify(oldCustom));
          setLSOrThrow('cuoi_mung_lai', JSON.stringify(oldMungLai));
          setLSOrThrow('cuoi_chi_thu', JSON.stringify(oldChiThu));
          setLSOrThrow('cuoi_phong_bi_ngoai', JSON.stringify(oldPhongBi));
        } catch (restoreErr) {
          const e2 = new Error('Khôi phục sau lỗi cũng chưa xong.');
          e2.restoreFailed = true;
          throw e2;
        }
        throw writeErr;
      }
      groups = cleanGroups; guests = cleanGuests;
      if (newCustom !== null) customStatuses = newCustom;
      if (newMungLai !== null) mungLaiItems = newMungLai;
      if (newChiThu !== null) chiThuItems = newChiThu;
      if (newPhongBi !== null) outsideEnvelopes = newPhongBi;
      await load();
      pendingImport = null; pendingImportValidated = null; replaceReady = false;
      closeAll(); updateUndoUI();
      toast('Đã thay thế dữ liệu. Muốn quay lại thì vào Cài đặt bấm Hoàn tác lần thay thế.');
    } catch (err) {
      replaceReady = false;
      if (btn) btn.disabled = false;
      if (err && err.restoreFailed) {
        toast('Thay thế gặp lỗi và việc khôi phục cũng chưa xong. Dữ liệu có thể đang dở dang. Bản chụp trước lần thay thế vẫn còn trong Cài đặt, hãy bấm Hoàn tác để khôi phục.');
      } else {
        toast('Thay thế chưa xong, dữ liệu cũ còn nguyên: ' + (err && err.message ? err.message : 'lỗi không rõ.'));
      }
    }
  });
  $('#btnImportCancel').addEventListener('click', () => { pendingImport = null; pendingImportValidated = null; replaceReady = false; closeAll(); });
  // Hoàn tác lần thay thế gần nhất: khôi phục đủ 6 mục từ bản chụp trong máy
  // (nhóm, khách, trạng thái tự thêm, sổ mình đi mừng, Thu chi, Phong bì ngoài).
  // Chỉ xóa bản chụp sau khi TẤT CẢ các bước ghi đều xong; ghi lỗi thì giữ
  // bản chụp lại để thử hoàn tác lại sau.
  $('#btnUndoReplace').addEventListener('click', () => {
    const snap = readUndoSnapshot();
    if (!snap) { toast('Không có bản chụp nào để hoàn tác.'); return; }
    askConfirm('Hoàn tác lần thay thế?', 'Khôi phục lại dữ liệu lúc ' + fmtTimeVN(snap.savedAt) + ' (' + (snap.groups || []).length + ' nhóm • ' + (snap.guests || []).length + ' khách • ' + (Array.isArray(snap.chiThu) ? snap.chiThu.length : 0) + ' dòng Thu chi • ' + (Array.isArray(snap.mungLai) ? snap.mungLai.length : 0) + ' lượt đi mừng). Dữ liệu hiện tại sau lần thay thế sẽ bị thay bằng bản chụp này.', 'Hoàn tác',
      '', async () => {
        const cleanGroups = sanitizeImportedGroupsList(snap.groups, snap.groups);
        const cs = sanitizeCustomStatusesList(snap.customStatuses);
        const allowedReturned = new Set(DEFAULT_STATUSES.concat(customStatuses, cs || []).map((s) => s.id));
        const cleanGuests = (snap.guests || []).map((g) => sanitizeImportedGuest(g, allowedReturned));
        const ct = sanitizeChiThuList(snap.chiThu);
        const pb = sanitizePhongBiList(snap.phongBiNgoai);
        const ml = sanitizeMungLaiList(snap.mungLai);
        try {
          await DB.replaceAll(cleanGroups, cleanGuests);
          if (ct !== null) setLSOrThrow('cuoi_chi_thu', JSON.stringify(ct));
          if (pb !== null) setLSOrThrow('cuoi_phong_bi_ngoai', JSON.stringify(pb));
          setLSOrThrow('cuoi_mung_lai', JSON.stringify(ml));
          if (cs !== null) setLSOrThrow('cuoi_custom_statuses', JSON.stringify(cs));
          groups = cleanGroups; guests = cleanGuests;
          if (ct !== null) chiThuItems = ct;
          if (pb !== null) outsideEnvelopes = pb;
          mungLaiItems = ml;
          if (cs !== null) customStatuses = cs;
          await load();
          clearUndoSnapshot(); updateUndoUI(); closeAll();
          toast('Đã hoàn tác về bản chụp trước lần thay thế.');
        } catch (err) {
          toast('Hoàn tác chưa xong, bản chụp vẫn còn trong Cài đặt để thử lại: ' + (err && err.message ? err.message : 'lỗi không rõ.'));
        }
      });
  });
  $('#btnClearUndo').addEventListener('click', () => {
    // Xoa ban chup lam mat kha nang hoan tac lan thay the gan nhat:
    // hoi xac nhan, noi dung hau qua, truoc khi xoa.
    askConfirm('Xóa bản chụp trong máy?', 'Xóa rồi thì không hoàn tác lần thay thế gần nhất được nữa. Dữ liệu hiện tại không đổi — chỉ mất bản chụp dùng để hoàn tác.', 'Xóa bản chụp', '', () => {
      clearUndoSnapshot(); updateUndoUI(); toast('Đã xóa bản chụp trước lần thay thế.');
    });
  });

  // Trạng thái ban đầu: về đúng tab gần nhất đã lưu.
  document.body.dataset.side = side;
  load();
  // Vòng 48: kiểm tra bản mới khi mở app + khi quay lại app; nút banner.
  checkAppUpdate();
  requestSWUpdate();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { checkAppUpdate(); requestSWUpdate(); } });
  const btnUpdateReload = document.getElementById('btnUpdateReload');
  if (btnUpdateReload) btnUpdateReload.addEventListener('click', () => location.reload());
  const btnUpdateLater = document.getElementById('btnUpdateLater');
  if (btnUpdateLater) btnUpdateLater.addEventListener('click', () => { const b = document.getElementById('updateBanner'); if (b) b.hidden = true; });
})();
