// 샵 운영 툴 화면: 위쪽 가로 메뉴, 대시보드, 알림, 찜 목록, 메루카리 필터, 가계부.
// 재고 입력 보드는 renderer.js가 담당한다.

const won = (n) => `${Math.round(n).toLocaleString()}원`;
// 입력칸 숫자도 화면의 다른 숫자처럼 쉼표를 찍어 보여준다(입력칸은 type=text).
const fmtNum = (n) => (n == null || n === "" ? "" : Number(n).toLocaleString());
const parseNum = (s) => Number(String(s).replace(/[^\d]/g, "")) || 0;
const escapeHtml = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// ---- 위쪽 가로 메뉴 ----
const pageRenderers = {};

const navDrop = document.querySelector(".nav-drop");
const navParent = document.querySelector(".nav-parent");
function setNavMenu(open) {
  navDrop.classList.toggle("open", open);
  navParent.setAttribute("aria-expanded", open ? "true" : "false");
}

function showPage(pageId) {
  const links = document.querySelectorAll(".nav-link[data-page], .nav-sub[data-page]");
  links.forEach((l) => l.classList.toggle("active", l.dataset.page === pageId));
  // 검색·찜·필터에 있으면 위 메뉴의 "매입"에 밑줄
  navParent.classList.toggle("active", !!navDrop.querySelector(`.nav-sub[data-page="${pageId}"]`));
  setNavMenu(false);
  document.querySelectorAll(".content-body .page").forEach((p) => p.classList.toggle("active", p.id === pageId));
  document.querySelectorAll(".page-action").forEach((b) => (b.hidden = b.dataset.for !== pageId));
  document.body.dataset.page = pageId;
  if (pageRenderers[pageId]) pageRenderers[pageId]();
}

document.querySelectorAll(".nav-link[data-page], .nav-sub[data-page]").forEach((link) => {
  link.addEventListener("click", () => showPage(link.dataset.page));
});
// "매입"은 드롭다운: 누르면 메뉴가 펼쳐지고, 밖을 누르면 닫힌다
navParent.addEventListener("click", (e) => {
  e.stopPropagation();
  setNavMenu(!navDrop.classList.contains("open"));
});
document.addEventListener("click", (e) => {
  if (!navDrop.contains(e.target)) setNavMenu(false);
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape") setNavMenu(false); });

// 큰 숫자: 숫자는 크게(semibold), 단위(원, %)는 작은 회색으로 따로 붙인다.
const bigNum = (n, unit) => `${Math.round(n).toLocaleString()}<small>${unit}</small>`;

// ---- 대시보드 ----
// 단계별 재고 막대 색 (상품 보드 열 제목 태그 색과 같은 계열)
const STATUS_COLORS = { 배송전: "#d3d1cb", 업로드전: "#e9a25f", 판매중: "#5b97c9" }; // 노션 회색·주황·파랑
let brandMixData = null;

async function renderDashboard() {
  const [s, months, mix] = await Promise.all([window.api.getShopStats(), window.api.getMonthlySales(), window.api.getBrandMix()]);
  const cur = months[months.length - 1] || { revenue: 0, profit: 0 };
  const prev = months[months.length - 2];
  // 지난달 대비: 화살표 + 차이. 지난달이 없으면 비교하지 않는다.
  const vsPrev = (key) => {
    if (!prev) return "";
    const diff = cur[key] - prev[key];
    if (diff === 0) return " · 지난달과 같음";
    return ` · 지난달 <span class="${diff > 0 ? "up" : "down"}">${diff > 0 ? "▲" : "▼"}${shortWon(Math.abs(diff))}</span>`;
  };
  const marginPct = s.monthRevenue > 0 ? Math.round((s.monthProfit / s.monthRevenue) * 100) : null;
  const set = (id, html) => (document.getElementById(id).innerHTML = html);

  // 판매: 그래프 제목 줄의 이번 달 숫자
  set("revenueHero", bigNum(s.monthRevenue, "원"));
  set("revenueSub", `판매 <b>${s.monthSoldCount}건</b>${vsPrev("revenue")}`);
  set("profitHero", bigNum(s.monthProfit, "원"));
  document.getElementById("profitHero").classList.toggle("negative", s.monthProfit < 0);
  set("profitSub", `${marginPct == null ? "" : `이익률 <b>${marginPct}%</b>`}${vsPrev("profit")}`);
  dashMonths = months;
  drawDashCharts();

  // 재고
  const count = s.stockByStatus.reduce((n, g) => n + g.count, 0);
  const gap = s.stockCost - s.stockTargetKrw;
  set("stockNote", `${count}개`);
  set("marginHero", s.avgMarginPct == null ? "-" : bigNum(s.avgMarginPct, "%"));
  set("marginSub", `판매 <b>${s.soldAvgMarginPct ?? "-"}%</b> · 재고 <b>${s.stockAvgMarginPct ?? "-"}%</b>`);
  set("stockHero", bigNum(s.stockCost, "원"));
  set("stockSub", `목표 ${shortWon(s.stockTargetKrw)} · ${gap < 0 ? `<span class="down">${shortWon(-gap)} 부족</span>` : gap === 0 ? "달성" : `<span class="up">${shortWon(gap)} 초과</span>`}`);
  set("turnHero", bigNum(s.turnoverPct, "%"));
  set("turnSub", `판매 <b>${shortWon(s.turnoverSoldCost)}</b> · 진열 <b>${shortWon(s.avgListedCost)}</b>`);
  renderStockBar(s);
  brandMixData = mix;
  renderBrandMix();
}

// 최근 6개월 그래프 두 개(매출 / 순이익). 검정 선 하나, 점마다 작은 금액, 이번 달 점만 꽉 찬 검정.
let dashMonths = [];
function drawDashCharts() {
  renderLine(document.getElementById("revenueChart"), dashMonths, "revenue");
  renderLine(document.getElementById("profitChart"), dashMonths, "profit");
}
new ResizeObserver(drawDashCharts).observe(document.getElementById("revenueChart"));

function renderLine(el, data, key) {
  if (!data.length) return;
  const W = Math.round(el.clientWidth) || 480, H = Math.round(el.clientHeight) || 250;
  const padX = 22, padTop = 40, padBottom = 26;
  const vals = data.map((m) => m[key]);
  const max = Math.max(1, ...vals), min = Math.min(0, ...vals);
  const x = (i) => padX + (i * (W - padX * 2)) / Math.max(1, data.length - 1);
  const y = (v) => padTop + ((max - v) / (max - min || 1)) * (H - padTop - padBottom);
  const last = data.length - 1;
  // 숫자 글씨 자리: 양옆 점보다 낮은 점(골짜기)은 선과 겹치지 않게 점 아래에 쓴다(바닥 줄에 닿으면 위로)
  const labelY = (i) => {
    const v = vals[i], nb = [vals[i - 1], vals[i + 1]].filter((n) => n !== undefined);
    const below = nb.length && v < nb.reduce((a, b) => a + b, 0) / nb.length && y(v) + 22 < H - padBottom;
    return below ? y(v) + 19 : y(v) - 10;
  };
  el.innerHTML = `
    <svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
      <line class="lbase" x1="0" x2="${W}" y1="${y(0)}" y2="${y(0)}"/>
      <polyline class="lline" points="${vals.map((v, i) => `${x(i)},${y(v)}`).join(" ")}"/>
      ${vals.map((v, i) => `
        <circle class="ldot${i === last ? " now" : ""}${v < 0 ? " neg" : ""}" cx="${x(i)}" cy="${y(v)}" r="${i === last ? 4 : 3}"/>
        ${v ? `<text class="lval${i === last ? " now" : ""}${v < 0 ? " neg" : ""}" x="${x(i)}" y="${labelY(i)}" text-anchor="middle">${shortWon(v)}</text>` : ""}
        <text class="lmonth${i === last ? " now" : ""}" x="${x(i)}" y="${H - 6}" text-anchor="middle">${Number(data[i].month.slice(5))}월</text>`).join("")}
    </svg>`;
}

// 재고 구성: 목표 금액을 끝으로 하는 단계별 막대(빈 회색 = 목표까지 남은 만큼) + 단계마다 한 줄(개수 · 원가 · 비율)
function renderStockBar(s) {
  const target = s.stockTargetKrw;
  const scale = Math.max(target, s.stockCost) || 1;
  const segs = s.stockByStatus.map((g) => `<span style="width:${(g.cost / scale) * 100}%;background:${STATUS_COLORS[g.status]}"></span>`).join("");
  const total = s.stockCost || 1;
  document.getElementById("stockBar").innerHTML = `
    <div class="scap"><span>재고 구성</span><span>목표 ${shortWon(target)} 기준</span></div>
    <div class="target-bar">${segs}</div>
    <div class="slist">${s.stockByStatus.map((g) => `
      <div class="srow"><span><i class="sq" style="background:${STATUS_COLORS[g.status]}"></i>${g.status}</span><b>${g.count}개</b><em>${shortWon(g.cost)}</em><span class="spct">${Math.round((g.cost / total) * 100)}%</span></div>`).join("")}
    </div>`;
}

// 브랜드: 상품 수 순위 + 가는 막대 + 그 브랜드 재고원가
function renderBrandMix() {
  const box = document.getElementById("brandMix");
  const mix = brandMixData && brandMixData.count;
  if (!mix || !mix.total) {
    box.innerHTML = `<div class="empty">재고가 없어요</div>`;
    return;
  }
  const named = mix.slices.filter((x) => x.name !== "기타");
  const other = mix.slices.find((x) => x.name === "기타");
  const top = Math.max(...named.map((x) => x.value), 1);
  const row = (x, rank) => `
    <div class="brow${rank ? "" : " other"}">
      <span class="brank">${rank || ""}</span>
      <span class="bname">${escapeHtml(rank ? x.name : "그 외 브랜드")}</span>
      <span class="bbar"><i style="width:${rank ? (x.value / top) * 100 : 0}%"></i></span>
      <span class="bval">${x.count}개</span>
      <span class="bcost">${shortWon(x.cost || 0)}</span>
    </div>`;
  box.innerHTML = named.map((x, i) => row(x, i + 1)).join("") + (other ? row(other, 0) : "");
}

// 만 원 단위로 짧게: 584000 → "58.4만"
function shortWon(n) {
  const man = n / 10000;
  return `${Math.abs(man) >= 100 ? Math.round(man) : Math.round(man * 10) / 10}만`;
}

pageRenderers["page-dashboard"] = renderDashboard;

// 재고가 바뀔 때(renderer.js의 renderList) 대시보드와 알림도 같이 갱신한다.
function refreshShopPanels() {
  if (document.getElementById("page-dashboard").classList.contains("active")) renderDashboard();
  if (typeof refreshAlerts === "function") refreshAlerts();
}

// ---- 가계부 ----
// 가계부 상세 창(월별·전체 내역)이 열리면 iframe을 창 전체로 키워서, iframe 안의 흐린 막이 창 전체를 덮고
// 상세 창이 창 한가운데 오게 한다. 뒤의 가계부 화면은 iframe 안쪽 여백으로 원래 자리를 그대로 지킨다.
const ledgerFrame = document.getElementById("ledgerFrame");
let ledgerModalOpen = false;
function placeLedgerFrame() {
  const body = ledgerFrame.contentDocument && ledgerFrame.contentDocument.body;
  if (!body) return;
  if (!ledgerModalOpen) {
    ledgerFrame.classList.remove("full");
    body.style.padding = "";
    body.style.boxSizing = "";
    body.style.background = "";
    return;
  }
  const wasFull = ledgerFrame.classList.contains("full");
  if (wasFull) ledgerFrame.classList.remove("full");
  const r = ledgerFrame.getBoundingClientRect();
  const W = window.innerWidth, H = window.innerHeight;
  body.style.boxSizing = "border-box";
  body.style.background = "transparent"; // 위 메뉴가 흐린 막 아래로 비쳐 보이게
  body.style.padding = `${r.top}px ${W - r.right}px ${H - r.bottom}px ${r.left}px`;
  ledgerFrame.classList.add("full");
}
window.addEventListener("message", (e) => {
  if (e.source !== ledgerFrame.contentWindow || !e.data || !("ledgerModal" in e.data)) return;
  ledgerModalOpen = e.data.ledgerModal;
  placeLedgerFrame();
});
window.addEventListener("resize", () => ledgerModalOpen && placeLedgerFrame());
// 명세서·백업 버튼은 가계부(iframe) 기록 탭 아래에 있다. 누르면 여기로 부탁이 오고, 진행·결과 글을 돌려준다.
// 불러오기·명세서 넣기는 가계부를 새로 읽으므로, 다시 열린 뒤에도 마지막 결과 글을 다시 보낸다.
let ledgerResult = "";
let ledgerBusy = false;
function setLedgerResult(text, busy = false) {
  ledgerResult = text;
  ledgerBusy = busy;
  ledgerFrame.contentWindow.postMessage({ ledgerResult, ledgerBusy }, "*");
}
ledgerFrame.addEventListener("load", () => ledgerResult && setLedgerResult(ledgerResult, ledgerBusy));
const reloadLedger = () => ledgerFrame.contentWindow.location.reload();

const ledgerActions = {
  async import() {
    const r = await window.api.ledgerImport();
    if (r.canceled) return;
    if (!r.ok) return setLedgerResult(`불러오기 실패: ${r.error}`);
    setLedgerResult(`거래 ${r.transactionCount.toLocaleString()}건을 불러왔어요`);
    reloadLedger();
  },
  // 명세서 넣기: 카드 승인내역·통장 xls, 카드 명세서 pdf를 고르면 Claude가 대조해서 바로 반영한다.
  async statement() {
    setLedgerResult("명세서와 대조하는 중… (몇 분 걸려요)", true);
    const r = await window.api.ledgerStatement();
    if (r.canceled) return setLedgerResult("");
    if (!r.ok) return setLedgerResult(`명세서 넣기 실패: ${r.error}`);
    setLedgerResult(`추가 ${r.added} · 수정 ${r.updated} · 삭제 ${r.removed}${r.questions.length ? ` · 확인 필요 ${r.questions.length}건` : ""}`);
    reloadLedger();
    const lines = [r.summary, ...(r.questions.length ? ["", "확인이 필요한 것:", ...r.questions.map((q) => `· ${q}`)] : []), ...(r.skipped.length ? ["", "형식이 맞지 않아 안 넣은 것:", ...r.skipped.map((s) => `· ${s}`)] : [])];
    if (r.questions.length || r.skipped.length) alert(lines.join("\n"));
  },
  async export() {
    const r = await window.api.ledgerExport();
    if (r.canceled) return;
    setLedgerResult(r.ok ? `거래 ${r.transactionCount.toLocaleString()}건을 ${r.fileName}에 저장했어요` : `내보내기 실패: ${r.error}`);
  },
};
window.addEventListener("message", (e) => {
  if (e.source !== ledgerFrame.contentWindow || !e.data || !ledgerActions[e.data.ledgerAction] || ledgerBusy) return;
  ledgerActions[e.data.ledgerAction]();
});

// ---- 알림 팝업 (업로드 며칠째 + 찜 가격 인하) ----
// 업로드 며칠째 알림: 알림창을 열었다 닫으면 사라진다(다음 단계가 되면 다시 뜸).
// 찜 가격 인하 알림: 상품마다 최신 것 하나만. '보기'나 ✕를 누르면 사라진다.
const alertsBtn = document.getElementById("alertsBtn");
const alertsPopup = document.getElementById("alertsPopup");
const alertsBadge = document.getElementById("alertsBadge");
const yen = (n) => `¥${Number(n).toLocaleString()}`;
// "오늘 12:51", "어제 23:10", "10월 17일"처럼 사람이 읽기 쉬운 시각
function friendlyTime(iso) {
  const d = new Date(iso);
  const now = new Date();
  const hm = d.toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", hour12: false });
  const dayDiff = Math.round((new Date(now.toDateString()) - new Date(d.toDateString())) / 86400000);
  if (dayDiff === 0) return `오늘 ${hm}`;
  if (dayDiff === 1) return `어제 ${hm}`;
  return `${d.getMonth() + 1}월 ${d.getDate()}일`;
}
// 일반 상품은 /item/m123..., 메루카리 Shops 상품은 /shops/product/영문숫자
const mercariUrl = (id) => (/^m\d+$/.test(id) ? `https://jp.mercari.com/item/${id}` : `https://jp.mercari.com/shops/product/${id}`);
const kenzLink = (id) => `https://kenzpost.com/mercari/bid.s/${mercariUrl(id)}`;

let shownAges = [];

async function refreshAlerts() {
  const { ages, drops } = await window.api.getAlerts();
  const count = ages.length + drops.length;
  alertsBadge.textContent = count;
  alertsBadge.hidden = count === 0;
  // 열려 있는 동안 새로 뜬 것도 닫을 때 같이 본 것으로 처리한다.
  if (!alertsPopup.hidden) shownAges = ages.map(({ id, step }) => ({ id, step }));

  const ageRows = ages.length
    ? ages.map((a) => `
        <div class="alert-row">
          <div class="alert-main">
            <div class="alert-title">${escapeHtml(a.title)}</div>
            <div class="alert-sub">업로드 ${a.days}일째${a.listPrice ? ` · ${won(a.listPrice)}` : ""}</div>
          </div>
        </div>`).join("")
    : `<div class="alerts-empty">새로 알려줄 상품이 없어요</div>`;
  const dropRows = drops.length
    ? drops.map((d) => `
        <div class="alert-row">
          <div class="alert-photo" style="background-image:url('${escapeHtml(d.imageUrl || mercariPhoto(d.id))}')"></div>
          <div class="alert-main">
            <div class="alert-title">${escapeHtml(d.title)}</div>
            <div class="alert-sub">${yen(d.oldPrice)} → <b class="negative">${yen(d.newPrice)}</b></div>
          </div>
          <button class="alert-action" data-open="${d.id}" data-ack="${escapeHtml(d.dropId)}">보기</button>
          <button class="alert-close" data-ack="${escapeHtml(d.dropId)}" title="알림 지우기" aria-label="알림 지우기">✕</button>
        </div>`).join("")
    : `<div class="alerts-empty">가격이 내려간 찜 상품이 없어요</div>`;
  alertsPopup.innerHTML = `
    <div class="alerts-section-title">업로드 후 안 팔린 상품</div>${ageRows}
    <div class="alerts-section-title">찜 상품 가격 인하</div>${dropRows}`;
}

function openAlerts() {
  alertsPopup.hidden = false;
  refreshAlerts();
}
async function closeAlerts() {
  if (alertsPopup.hidden) return;
  alertsPopup.hidden = true;
  const seen = shownAges;
  shownAges = [];
  if (seen.length) {
    await window.api.seenAges(seen);
    refreshAlerts();
  }
}
function toggleAlerts(e) {
  e.stopPropagation();
  if (alertsPopup.hidden) openAlerts();
  else closeAlerts();
}
alertsBtn.addEventListener("click", toggleAlerts);
document.addEventListener("click", (e) => {
  if (!alertsPopup.hidden && !alertsPopup.contains(e.target)) closeAlerts();
});
alertsPopup.addEventListener("click", async (e) => {
  e.stopPropagation();
  const b = e.target.closest("button");
  if (!b || !b.dataset.ack) return;
  if (b.dataset.open) window.api.openExternal(kenzLink(b.dataset.open));
  await window.api.ackDrop(b.dataset.ack);
  refreshAlerts();
});
window.addEventListener("focus", refreshAlerts);
setInterval(refreshAlerts, 5 * 60 * 1000);

// ---- 찜 목록 ----
// 메루카리 상품 대표 사진은 id만 있으면 이 주소로 바로 받을 수 있다.
const mercariPhoto = (id) => `https://static.mercdn.net/item/detail/orig/photos/${id}_1.jpg`;

// 찜 목록: 이름 대신 사진 위주의 격자(사진 앱 느낌). 사진 아래 현재가와 마지막 확인.
async function renderWishlist() {
  const page = document.getElementById("page-wishlist");
  const { items, lastRunAt } = await window.api.getWishlist();
  const fmt = (iso) => (iso ? friendlyTime(iso) : "-");
  const tiles = items
    .sort((a, b) => Number(a.soldOut) - Number(b.soldOut))
    .map((w) => `
      <div class="wtile ${w.soldOut ? "dimmed" : ""}" title="${escapeHtml(w.title)}" data-open="${w.id}">
        <div class="wphoto" style="background-image:url('${w.imageUrl || mercariPhoto(w.id)}')">
          ${w.deleted ? '<span class="wtag">삭제됨</span>' : w.soldOut ? '<span class="wtag">품절</span>' : w.manual ? '<span class="wtag">직접 추가</span>' : ""}
          <button class="wremove" data-remove="${w.id}" title="찜 목록에서 삭제">✕</button>
        </div>
        <div class="wprice">${w.lastPrice != null ? yen(w.lastPrice) : "-"}</div>
        <div class="wtime">${fmt(w.checkedAt)}</div>
      </div>`).join("");
  page.innerHTML = `
    <div class="wish-add">
      <div class="add-row">
        <input id="wishLinkInput" placeholder="켄즈포스트 메루카리 링크나 jp.mercari.com 링크를 붙여넣고 Enter">
      </div>
      <div id="wishAddMsg"></div>
      <p class="hint">가격 확인은 30분마다 · 마지막 확인 ${fmt(lastRunAt)}</p>
    </div>
    <div class="wgrid">${tiles || `<div class="empty">찜 상품이 없어요</div>`}</div>`;

  const msg = document.getElementById("wishAddMsg");
  const add = async () => {
    const input = document.getElementById("wishLinkInput");
    const r = await window.api.addWishlistLink(input.value.trim());
    if (!r.ok) {
      msg.className = "inline-error";
      msg.textContent = r.error;
      return;
    }
    renderWishlist();
  };
  document.getElementById("wishLinkInput").addEventListener("keydown", (e) => { if (e.key === "Enter") add(); });
  document.getElementById("wishLinkInput").addEventListener("input", () => (msg.textContent = ""));
  page.querySelectorAll("[data-remove]").forEach((b) =>
    b.addEventListener("click", async (e) => {
      e.stopPropagation();
      if (!confirm("찜 목록에서 삭제할까요? 가격 확인도 멈춰요.")) return;
      await window.api.removeWishlistLink(b.dataset.remove);
      renderWishlist();
    })
  );
  page.querySelectorAll(".wtile[data-open]").forEach((t) =>
    t.addEventListener("click", () => window.api.openExternal(kenzLink(t.dataset.open)))
  );
}
pageRenderers["page-wishlist"] = renderWishlist;
// 가격 확인(별도 프로세스, 30분마다)이 끝나면 메인 프로세스가 알려준다 - 그때 한 번만 새로 그린다.
// (링크를 입력하는 중이면 지우지 않게 건너뛴다)
function refreshWishlistIfIdle() {
  if (!document.getElementById("page-wishlist").classList.contains("active")) return;
  const input = document.getElementById("wishLinkInput");
  if (input && (input.value || document.activeElement === input)) return;
  renderWishlist();
}
window.api.onWishlistUpdated(() => {
  refreshWishlistIfIdle();
  refreshAlerts();
});

// ---- 매입 검색 ----
// 켄즈포스트 검색 대신 메루카리 검색 API를 앱에서 바로 부른다. 결과를 누르면 켄즈포스트 상품 페이지로.
// 버튼 없이: 키워드·가격 칸은 Enter, 브랜드·카테고리·정렬은 바꾸는 즉시 검색. 마지막 조건은 기억한다.
// 메루카리 남성 카테고리 한글 이름(중분류·소분류). 목록에 없는 이름은 일본어 그대로 보인다.
const CATEGORY_KO = {
  トップス: "상의", "ジャケット/アウター": "아우터", パンツ: "바지", 靴: "신발", バッグ: "가방", スーツ: "정장",
  帽子: "모자", アクセサリー: "액세서리", 小物: "잡화", 時計: "시계", 水着: "수영복", レッグウェア: "양말·레깅스",
  アンダーウェア: "속옷", その他: "기타",
  // 상의
  "Tシャツ/カットソー(半袖/袖なし)": "반팔·민소매 티셔츠", "Tシャツ/カットソー(七分/長袖)": "긴팔 티셔츠", シャツ: "셔츠",
  ポロシャツ: "폴로셔츠", タンクトップ: "나시", "ニット/セーター": "니트·스웨터", パーカー: "후드티", カーディガン: "가디건",
  スウェット: "맨투맨", ジャージ: "트레이닝 저지", ベスト: "조끼",
  // 아우터
  テーラードジャケット: "테일러드 재킷(블레이저)", ノーカラージャケット: "노카라 재킷", "Gジャン/デニムジャケット": "데님 재킷",
  レザージャケット: "가죽 재킷", ダウンジャケット: "패딩", ライダースジャケット: "라이더 재킷", ミリタリージャケット: "밀리터리 재킷",
  ナイロンジャケット: "나일론 재킷", フライトジャケット: "항공 점퍼(MA-1)", ダッフルコート: "더플코트", ピーコート: "피코트",
  ステンカラーコート: "발마칸 코트", トレンチコート: "트렌치코트", モッズコート: "야상(모즈코트)", チェスターコート: "체스터 코트",
  スタジャン: "스타디움 점퍼", スカジャン: "스카잔", ブルゾン: "블루종", マウンテンパーカー: "마운틴 파카", ダウンベスト: "패딩 조끼",
  ポンチョ: "판초", カバーオール: "커버올",
  // 바지
  "デニム/ジーンズ": "데님·청바지", "ワークパンツ/カーゴパンツ": "워크·카고 팬츠", スラックス: "슬랙스", チノパン: "치노 팬츠",
  ショートパンツ: "반바지", ペインターパンツ: "페인터 팬츠", サルエルパンツ: "사루엘 팬츠", オーバーオール: "멜빵바지",
  // 신발
  スニーカー: "스니커즈", サンダル: "샌들", ブーツ: "부츠", モカシン: "모카신", "ドレス/ビジネス": "구두", "長靴/レインシューズ": "장화·레인부츠",
  デッキシューズ: "보트 슈즈",
  // 가방
  ショルダーバッグ: "숄더백", トートバッグ: "토트백", ボストンバッグ: "보스턴백", "リュック/バックパック": "백팩", ウエストポーチ: "웨이스트백",
  ボディーバッグ: "슬링백", ドラムバッグ: "드럼백", ビジネスバッグ: "서류가방", トラベルバッグ: "여행가방", メッセンジャーバッグ: "메신저백",
  エコバッグ: "에코백",
  // 정장
  スーツジャケット: "정장 재킷", スーツベスト: "정장 조끼", セットアップ: "셋업",
  // 모자
  キャップ: "캡", ハット: "햇", "ニットキャップ/ビーニー": "비니", "ハンチング/ベレー帽": "헌팅캡·베레모", キャスケット: "캐스케트",
  サンバイザー: "썬캡",
  // 액세서리
  ネックレス: "목걸이", ブレスレット: "팔찌", "バングル/リストバンド": "뱅글·손목밴드", リング: "반지", "ピアス(片耳用)": "귀걸이(한쪽)",
  "ピアス(両耳用)": "귀걸이(양쪽)", アンクレット: "발찌",
  // 잡화
  長財布: "장지갑", 折り財布: "반지갑", マネークリップ: "머니클립", "コインケース/小銭入れ": "동전지갑", "名刺入れ/定期入れ": "명함·카드지갑",
  キーケース: "키케이스", キーホルダー: "키홀더", ネクタイ: "넥타이", 手袋: "장갑", ハンカチ: "손수건", ベルト: "벨트", マフラー: "목도리",
  ストール: "스톨", バンダナ: "반다나", ネックウォーマー: "넥워머", サスペンダー: "멜빵", ウォレットチェーン: "지갑 체인",
  "サングラス/メガネ": "선글라스·안경", "モバイルケース/カバー": "폰케이스", 手帳: "다이어리", ストラップ: "스트랩", ネクタイピン: "넥타이핀",
  カフリンクス: "커프스", イヤマフラー: "귀마개", 傘: "우산", レインコート: "우비", ミラー: "거울", タバコグッズ: "담배용품",
  // 시계
  "腕時計(アナログ)": "아날로그 손목시계", "腕時計(デジタル)": "디지털 손목시계", ラバーベルト: "러버 시곗줄", レザーベルト: "가죽 시곗줄",
  金属ベルト: "메탈 시곗줄",
  // 수영복·양말·속옷
  一般水着: "수영복", スポーツ用: "스포츠용", ソックス: "양말", "レギンス/スパッツ": "레깅스", レッグウォーマー: "레그워머",
  トランクス: "트렁크", ボクサーパンツ: "드로즈",
};
const search = { brands: [], category: "", min: "", max: "", sort: "new", keyword: "", exclude: "", nextPageToken: "", loading: false, fx: null, seq: 0, shown: new Set(), wished: new Set() };
try { Object.assign(search, JSON.parse(localStorage.getItem("searchConditions") || "{}")); } catch {}
const saveSearch = () => {
  const { brands, category, min, max, sort, keyword, exclude } = search;
  try { localStorage.setItem("searchConditions", JSON.stringify({ brands, category, min, max, sort, keyword, exclude })); } catch {}
};
const ago = (iso) => {
  const m = Math.max(0, Math.round((Date.now() - new Date(iso)) / 60000));
  return m < 1 ? "방금" : m < 60 ? `${m}분 전` : m < 1440 ? `${Math.floor(m / 60)}시간 전` : `${Math.floor(m / 1440)}일 전`;
};

let searchReady = false;
async function setupSearchPage() {
  if (searchReady) return;
  searchReady = true;
  const tree = await window.api.menCategories();
  const sel = document.getElementById("sCategory");
  sel.innerHTML = `<option value="">카테고리 전체</option>` + (tree
    ? `<option value="${tree.id}">남성 전체</option>` + tree.groups.map((g) => `
        <optgroup label="${escapeHtml(CATEGORY_KO[g.name] || g.name)}">
          <option value="${g.id}">${escapeHtml(CATEGORY_KO[g.name] || g.name)} 전체</option>
          ${g.leaves.map((l) => `<option value="${l.id}">${escapeHtml(CATEGORY_KO[l.name] || l.name)}</option>`).join("")}
        </optgroup>`).join("")
    : "");
  sel.value = search.category;
  sel.addEventListener("change", () => { search.category = sel.value; runSearch(); });

  document.getElementById("sMin").value = fmtNum(search.min);
  document.getElementById("sMax").value = fmtNum(search.max);
  document.getElementById("sKeyword").value = search.keyword;
  document.getElementById("sExclude").value = search.exclude;
  for (const id of ["sMin", "sMax", "sKeyword", "sExclude"]) {
    document.getElementById(id).addEventListener("keydown", (e) => {
      if (e.key !== "Enter" || e.isComposing) return;
      runSearch();
    });
    // 칸을 싹 지우면 Enter 없이 바로 그 조건을 뺀다
    document.getElementById(id).addEventListener("input", (e) => {
      if (!e.target.value) runSearch();
    });
  }
  document.querySelectorAll("#sSort button").forEach((b) => {
    b.classList.toggle("active", b.dataset.sort === search.sort);
    b.addEventListener("click", () => {
      search.sort = b.dataset.sort;
      document.querySelectorAll("#sSort button").forEach((x) => x.classList.toggle("active", x === b));
      runSearch();
    });
  });

  // 브랜드: 입력하면 메루카리 브랜드 목록에서 후보, 비어 있으면 알림 필터의 브랜드를 바로 고를 수 있게
  const input = document.getElementById("sBrandInput");
  const pop = document.getElementById("sBrandPop");
  let candidates = [];
  let alertBrands = null;
  let popSeq = 0;
  const showCandidates = async () => {
    const q = input.value.trim();
    const seq = ++popSeq;
    let list;
    if (q) list = await window.api.searchBrands(q);
    else {
      if (!alertBrands) {
        const f = await window.api.getFilters();
        alertBrands = await window.api.resolveBrands(f.ok ? f.filters.brands.map((b) => b.name) : []);
      }
      list = alertBrands;
    }
    if (seq !== popSeq) return; // 그 사이 더 입력했으면 이전 결과는 버린다
    candidates = list.filter((c) => !search.brands.some((b) => b.id === c.id));
    pop.innerHTML = candidates.length
      ? (q ? "" : `<div class="spop-title">알림 브랜드</div>`) + candidates.map((c, i) => `<div class="spop-item" data-i="${i}">${escapeHtml(c.name)}</div>`).join("")
      : `<div class="spop-empty">${q ? "맞는 브랜드가 없어요" : "브랜드 이름을 입력하세요"}</div>`;
    pop.hidden = false;
  };
  const pick = (c) => {
    if (!c) return;
    search.brands.push(c);
    input.value = "";
    pop.hidden = true;
    renderBrandChips();
    runSearch();
  };
  input.addEventListener("input", showCandidates);
  input.addEventListener("focus", showCandidates);
  input.addEventListener("blur", () => setTimeout(() => (pop.hidden = true), 150));
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.isComposing) pick(candidates[0]);
    if (e.key === "Backspace" && !input.value && search.brands.length) {
      search.brands.pop();
      renderBrandChips();
      runSearch();
    }
  });
  pop.addEventListener("mousedown", (e) => {
    const it = e.target.closest("[data-i]");
    if (it) { e.preventDefault(); pick(candidates[Number(it.dataset.i)]); }
  });
  renderBrandChips();

  // 결과 끝까지 내리면 다음 페이지
  const grid = document.getElementById("sResults");
  grid.addEventListener("scroll", () => {
    if (grid.scrollTop + grid.clientHeight > grid.scrollHeight - 400) loadMore();
  });
  grid.addEventListener("click", async (e) => {
    // ♡: 누르면 찜에 넣고, 다시 누르면 뺀다
    const wish = e.target.closest("[data-wish]");
    if (wish) {
      e.stopPropagation();
      const tile = wish.closest(".stile");
      const id = wish.dataset.wish;
      if (search.wished.has(id)) {
        await window.api.removeWishlistLink(id);
        search.wished.delete(id);
        tile.classList.remove("wished");
      } else {
        const r = await window.api.addWishlistLink(mercariUrl(id), tile.dataset.thumb || null);
        if (r.ok) {
          search.wished.add(id);
          tile.classList.add("wished");
        }
      }
      return;
    }
    const tile = e.target.closest("[data-open]");
    if (tile) window.api.openExternal(kenzLink(tile.dataset.open));
  });
}

function renderBrandChips() {
  const box = document.getElementById("sBrandChips");
  box.innerHTML = search.brands.map((b, i) => `<span class="chip">${escapeHtml(b.name)}<button data-del-sbrand="${i}" title="빼기">✕</button></span>`).join("");
  box.querySelectorAll("[data-del-sbrand]").forEach((x) => x.addEventListener("click", () => {
    search.brands.splice(Number(x.dataset.delSbrand), 1);
    renderBrandChips();
    runSearch();
  }));
}

function searchConditions(pageToken = "") {
  return {
    brandIds: search.brands.map((b) => b.id),
    brandNames: search.brands.map((b) => b.name),
    categoryIds: search.category ? [Number(search.category)] : [],
    priceMin: Number(search.min) || 0,
    priceMax: Number(search.max) || 0,
    keyword: search.keyword,
    exclude: search.exclude,
    sort: search.sort,
    pageToken,
  };
}

const searchTile = (it) => `
  <div class="stile wtile${search.wished.has(it.id) ? " wished" : ""}" data-open="${it.id}" ${it.shop ? 'data-shop="1"' : ""} data-thumb="${escapeHtml(it.thumbnail || "")}" title="${escapeHtml(it.name)}">
    <div class="wphoto" style="background-image:url('${it.thumbnail || ""}')">
      ${it.updatedAt ? `<span class="wtag">${ago(it.updatedAt)}</span>` : ""}
      ${it.shop ? `<span class="wtag sshop">Shops</span>` : ""}
      <button class="swish" data-wish="${it.id}" title="찜 목록에 추가"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 13.5S2 10 2 5.8A3 3 0 0 1 8 4.5a3 3 0 0 1 6 1.3C14 10 8 13.5 8 13.5Z"/></svg></button>
    </div>
    <div class="wprice">${yen(it.price)}</div>
    <div class="wtime">${search.fx ? `≈ ${Math.round((it.price * search.fx) / 100).toLocaleString()}원` : ""}</div>
  </div>`;

// 브랜드를 연달아 넣거나 정렬을 몇 번 바꿀 때 매번 요청하지 않도록, 마지막 변경 0.4초 뒤에 한 번만 검색
let searchTimer = null;
function runSearch() {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(runSearchNow, 400);
}

// 검색은 항상 칸에 보이는 값 그대로 한다. 키워드를 지우고 Enter를 안 누른 채 브랜드를 바꿔도
// 지운 키워드가 몰래 남아 결과가 줄어드는 일이 없게, 검색 직전에 칸에서 다시 읽는다.
function readSearchInputs() {
  search.min = parseNum(document.getElementById("sMin").value) || "";
  search.max = parseNum(document.getElementById("sMax").value) || "";
  search.keyword = document.getElementById("sKeyword").value.trim();
  search.exclude = document.getElementById("sExclude").value.trim();
  document.getElementById("sMin").value = fmtNum(search.min);
  document.getElementById("sMax").value = fmtNum(search.max);
}

async function runSearchNow() {
  readSearchInputs();
  saveSearch();
  const meta = document.getElementById("sMeta");
  const grid = document.getElementById("sResults");
  const seq = ++search.seq;
  if (!search.brands.length && !search.keyword && !search.category) {
    meta.textContent = "브랜드나 키워드를 넣으면 메루카리 판매중 상품을 찾아요. 누르면 켄즈포스트로 열려요.";
    grid.innerHTML = "";
    return;
  }
  meta.textContent = "검색 중...";
  search.fx ??= (await window.api.getSettings()).fxRate;
  // 이미 찜한 상품은 ♡가 채워진 채로 보이게
  const [r, wl] = await Promise.all([window.api.mercariSearch(searchConditions()), window.api.getWishlist()]);
  search.wished = new Set(wl.items.map((w) => w.id));
  if (seq !== search.seq) return; // 그 사이 조건이 바뀌었으면 버린다
  if (!r.ok) {
    meta.textContent = r.error;
    return;
  }
  search.nextPageToken = r.nextPageToken;
  search.shown = new Set(r.items.map((i) => i.id));
  grid.scrollTop = 0;
  // 제외 키워드로 한 페이지가 통째로 빠질 수 있어서, 다음 페이지까지 없을 때만 "없음"이라고 한다
  grid.innerHTML = r.items.map(searchTile).join("") || (r.nextPageToken ? "" : SEARCH_EMPTY);
  updateSearchMeta();
  fillSearchGrid();
}

const SEARCH_EMPTY = `<div class="empty">조건에 맞는 상품이 없어요</div>`;

// 다음 페이지는 스크롤할 때만 불러오는데, 결과가 화면보다 짧으면 스크롤 자체가 안 돼서 거기서 멈춘다.
// 화면이 찰 때까지는 알아서 더 불러온다. (다른 탭에 있어 높이가 0이면 하지 않는다)
function fillSearchGrid() {
  const grid = document.getElementById("sResults");
  if (grid.clientHeight > 0 && grid.scrollHeight <= grid.clientHeight + 400) loadMore();
}

// 메루카리가 주는 전체 개수는 추정치라(실제로 넘겨 보면 더 나온다) 불러온 개수와 더 있는지만 보여준다
function updateSearchMeta() {
  const n = search.shown.size;
  document.getElementById("sMeta").textContent = n ? `판매중 ${n.toLocaleString()}개 불러옴${search.nextPageToken ? " · 아래로 내리면 더 불러와요" : " · 끝"}` : "";
}

async function loadMore() {
  if (search.loading || !search.nextPageToken) return;
  search.loading = true;
  const seq = search.seq;
  const r = await window.api.mercariSearch(searchConditions(search.nextPageToken));
  search.loading = false;
  if (seq !== search.seq) return;
  if (!r.ok) {
    // 토큰은 그대로 두니 다시 스크롤하면 같은 페이지부터 이어서 불러온다
    document.getElementById("sMeta").textContent = `판매중 ${search.shown.size.toLocaleString()}개 불러옴 · 더 불러오지 못했어요 (${r.error}) · 다시 스크롤해 보세요`;
    return;
  }
  search.nextPageToken = r.nextPageToken;
  // 넘기는 사이 새 상품이 올라오면 앞 페이지 상품이 다음 페이지에 또 나온다 - 이미 보인 건 뺀다
  const fresh = r.items.filter((i) => !search.shown.has(i.id));
  fresh.forEach((i) => search.shown.add(i.id));
  const grid = document.getElementById("sResults");
  grid.insertAdjacentHTML("beforeend", fresh.map(searchTile).join(""));
  if (!grid.children.length && !search.nextPageToken) grid.innerHTML = SEARCH_EMPTY;
  updateSearchMeta();
  fillSearchGrid();
}

pageRenderers["page-search"] = async () => {
  await setupSearchPage();
  if (!document.getElementById("sResults").children.length) runSearch();
};

// ---- 메루카리 필터 ----
let filterDraft = null;
// 마지막으로 불러오거나 저장한 필터(JSON 문자열). 초안이 이것과 다르면 저장 안 한 변경이 있는 것.
let filterSavedJson = null;
const hasUnsavedFilters = () => filterDraft && JSON.stringify(filterDraft) !== filterSavedJson;

async function loadFilterPage() {
  // 저장 안 한 변경이 있으면 GitHub에서 다시 읽지 않는다 - 다른 메뉴를 다녀와도 추가한 게 남게.
  if (hasUnsavedFilters()) return renderFilterPage(`<div class="inline-error">저장 안 한 변경이 있어요 - 저장을 눌러야 반영돼요</div>`);
  const page = document.getElementById("page-filters");
  page.innerHTML = `<div class="page-card">GitHub에서 최신 필터를 불러오는 중...</div>`;
  const r = await window.api.getFilters();
  if (!r.ok) {
    page.innerHTML = `<div class="page-card"><div class="inline-error">필터를 불러오지 못했어요: ${escapeHtml(r.error)}</div></div>`;
    return;
  }
  filterDraft = structuredClone(r.filters);
  filterSavedJson = JSON.stringify(filterDraft);
  renderFilterPage();
}

function chipList(words, makeAttrs) {
  return words.map((w, i) => `<span class="chip">${escapeHtml(w)}<button ${makeAttrs(i)} title="삭제">✕</button></span>`).join("");
}

// 왼쪽: 브랜드 목록(가격 상한, 제외 키워드 개수). 줄을 누르면 오른쪽에 그 브랜드의 제외 키워드.
// 오른쪽 위는 모든 브랜드에 적용되는 공통 제외 키워드. 저장은 오른쪽 칸 맨 아래 버튼.
let selectedFilterBrand = null;

function renderFilterPage(message = "") {
  const page = document.getElementById("page-filters");
  const f = filterDraft;
  if (!f.brands.some((b) => b.name === selectedFilterBrand)) selectedFilterBrand = f.brands[0]?.name ?? null;
  const kwCount = (name) => (f.brandExcludeKeywords[name] || []).length;
  const brandRows = f.brands
    .map((b, i) => `
      <tr data-select-brand="${escapeHtml(b.name)}" class="${b.name === selectedFilterBrand ? "selected" : ""}">
        <td class="col-action"><button class="row-remove" data-del-brand="${i}" title="삭제">−</button></td>
        <td class="col-title">${escapeHtml(b.name)}</td>
        <td class="col-kw">${kwCount(b.name) ? `제외 ${kwCount(b.name)}` : ""}</td>
        <td class="col-num"><input class="price-input" type="text" inputmode="numeric" value="${fmtNum(b.priceMax)}" data-price="${i}"><span class="unit">엔 이하</span></td>
      </tr>`).join("");
  const sel = selectedFilterBrand;
  const selWords = sel ? f.brandExcludeKeywords[sel] || [] : [];
  page.innerHTML = `
    <div class="filters-layout">
      <section class="fcol fbrands">
        <div class="fhead"><h2 class="page-title">브랜드 <span class="muted">${f.brands.length}개</span></h2></div>
        <div class="inline-row fadd">
          <input id="brandInput" placeholder="브랜드 이름 (메루카리 표기로 확인해요)">
          <input id="brandPriceInput" class="price-input" type="text" inputmode="numeric" value="30,000"><span class="unit">엔 이하</span>
          <button id="brandAddBtn" class="btn-ghost">추가</button>
        </div>
        <div id="filterMsg">${message}</div>
        <div id="brandCandidates" class="candidate-list"></div>
        <div class="fscroll"><table class="item-table"><tbody>${brandRows}</tbody></table></div>
      </section>
      <div class="fcol fside">
        <section class="fsec">
          <h2 class="page-title">공통 제외 키워드 <span class="muted">모든 브랜드</span></h2>
          <div class="chips">${chipList(f.excludeKeywords, (i) => `data-del-kw="${i}"`)}</div>
          <div class="inline-row"><input id="kwInput" placeholder="제목에 이 단어가 있으면 알림 제외"><button id="kwAddBtn" class="btn-ghost btn-sm">추가</button></div>
        </section>
        <section class="fsec fgrow">
          ${sel ? `
          <h2 class="page-title">${escapeHtml(sel)} 제외 키워드</h2>
          <div class="fscroll chips">${selWords.length ? chipList(selWords, (i) => `data-del-bkw="${escapeHtml(sel)}" data-idx="${i}"`) : `<p class="hint">이 브랜드만 따로 빼고 싶은 단어가 있으면 추가하세요</p>`}</div>
          <div class="inline-row"><input placeholder="${escapeHtml(sel)} 제외 키워드 추가" data-bkw-input="${escapeHtml(sel)}"><button class="btn-ghost btn-sm" data-add-bkw="${escapeHtml(sel)}">추가</button></div>` : `<p class="hint">브랜드를 추가하세요</p>`}
        </section>
        <button id="filterSaveBtn" class="btn-primary fsave">저장</button>
      </div>
    </div>`;
  bindFilterPage();
  page.querySelector("#filterSaveBtn").addEventListener("click", saveFilters);
}

function setFilterMsg(text, ok) {
  const el = document.getElementById("filterMsg");
  el.className = ok ? "inline-ok" : "inline-error";
  el.textContent = text;
}

function addBrand(name) {
  const price = parseNum(document.getElementById("brandPriceInput").value);
  if (!Number.isInteger(price) || price <= 0) return setFilterMsg("가격 상한을 숫자로 넣어주세요", false);
  if (filterDraft.brands.some((b) => b.name.toLowerCase() === name.toLowerCase())) return setFilterMsg(`${name}은(는) 이미 있어요`, false);
  filterDraft.brands.push({ name, priceMax: price });
  renderFilterPage(`<div class="inline-ok">${escapeHtml(name)} 추가됨 - 저장을 눌러야 반영돼요</div>`);
}

function bindFilterPage() {
  const page = document.getElementById("page-filters");
  page.querySelectorAll("[data-price]").forEach((inp) =>
    inp.addEventListener("change", () => {
      filterDraft.brands[Number(inp.dataset.price)].priceMax = parseNum(inp.value);
      inp.value = fmtNum(parseNum(inp.value));
    })
  );
  page.querySelectorAll("[data-del-brand]").forEach((b) =>
    b.addEventListener("click", () => {
      const [removed] = filterDraft.brands.splice(Number(b.dataset.delBrand), 1);
      delete filterDraft.brandExcludeKeywords[removed.name];
      renderFilterPage();
    })
  );
  document.getElementById("brandAddBtn").addEventListener("click", async () => {
    const input = document.getElementById("brandInput").value.trim();
    if (!input) return;
    const { exact, candidates } = await window.api.matchBrand(input);
    if (exact) return addBrand(exact);
    const box = document.getElementById("brandCandidates");
    if (!candidates.length) {
      box.innerHTML = "";
      return setFilterMsg(`메루카리에 '${input}' 브랜드가 없어요. 표기를 확인해주세요`, false);
    }
    setFilterMsg("정확히 같은 이름이 없어요. 아래에서 골라주세요", false);
    box.innerHTML = candidates.map((c) => `<button class="candidate" data-cand="${escapeHtml(c)}">${escapeHtml(c)}</button>`).join("");
    box.querySelectorAll("[data-cand]").forEach((c) => c.addEventListener("click", () => addBrand(c.dataset.cand)));
  });
  page.querySelectorAll("[data-del-kw]").forEach((b) =>
    b.addEventListener("click", () => {
      filterDraft.excludeKeywords.splice(Number(b.dataset.delKw), 1);
      renderFilterPage();
    })
  );
  document.getElementById("kwAddBtn").addEventListener("click", () => {
    const v = document.getElementById("kwInput").value.trim();
    if (v && !filterDraft.excludeKeywords.includes(v)) filterDraft.excludeKeywords.push(v);
    renderFilterPage();
  });
  page.querySelectorAll("[data-del-bkw]").forEach((b) =>
    b.addEventListener("click", () => {
      const brand = b.dataset.delBkw;
      filterDraft.brandExcludeKeywords[brand].splice(Number(b.dataset.idx), 1);
      renderFilterPage();
    })
  );
  page.querySelectorAll("[data-add-bkw]").forEach((b) =>
    b.addEventListener("click", () => {
      const brand = b.dataset.addBkw;
      const v = page.querySelector(`[data-bkw-input="${CSS.escape(brand)}"]`).value.trim();
      const words = (filterDraft.brandExcludeKeywords[brand] ||= []);
      if (v && !words.includes(v)) words.push(v);
      renderFilterPage();
    })
  );
  // 브랜드 줄을 누르면 오른쪽에 그 브랜드의 제외 키워드 (가격칸·삭제 버튼을 누를 때는 그대로)
  page.querySelectorAll("[data-select-brand]").forEach((tr) =>
    tr.addEventListener("click", (e) => {
      if (e.target.closest("input, button")) return;
      selectedFilterBrand = tr.dataset.selectBrand;
      renderFilterPage();
    })
  );
  // 입력칸에서 Enter = 옆의 추가 버튼
  page.querySelectorAll(".inline-row input").forEach((inp) =>
    inp.addEventListener("keydown", (e) => {
      if (e.key === "Enter") inp.parentElement.querySelector("button")?.click();
    })
  );
}

// 저장: 오른쪽 칸 맨 아래 버튼. 페이지를 다시 그릴 때마다 renderFilterPage가 연결한다.
async function saveFilters() {
    if (!filterDraft) return;
    // 키워드가 하나도 없는 브랜드별 항목은 저장하지 않는다.
    const toSave = structuredClone(filterDraft);
    for (const [brand, words] of Object.entries(toSave.brandExcludeKeywords)) {
      if (!words.length) delete toSave.brandExcludeKeywords[brand];
    }
    setFilterMsg("저장 중...", true);
    const savingJson = JSON.stringify(filterDraft);
    const r = await window.api.saveFilters(toSave);
    if (r.ok) filterSavedJson = savingJson;
    if (r.ok && r.unchanged) return setFilterMsg("바뀐 내용이 없어요", true);
    if (r.ok) return setFilterMsg("저장됐어요. 1분 안에 알림에 반영돼요", true);
  setFilterMsg(r.errors ? r.errors.join(" / ") : `저장 실패: ${r.error}`, false);
}
pageRenderers["page-filters"] = loadFilterPage;

renderDashboard();
refreshAlerts();
