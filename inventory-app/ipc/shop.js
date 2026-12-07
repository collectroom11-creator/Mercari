// inventory-app/ipc/shop.js - main.js에서 나눈 부분
const { app, ipcMain, dialog, Notification } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const { listItems } = require("../store");
const { loadSettings } = require("../settings");
const { computeShopStats, computeMonthlySales } = require("../stats");
const { computeAgeAlerts } = require("../age-alerts");
const { ledgerGet, ledgerSet, importLedgerBackup, exportLedgerBackup } = require("../ledger-store");
const { parseWishlistLink, loadManual, addManual, removeManual, loadDrops, loadHidden, hideItem } = require("../wishlist-files");
const { loadBrandNames, matchBrand, validateFilters } = require("../filters");
const { computeBrandMix } = require("../brands");
const { createSigner, searchMercari, applyAlertExclusions, loadFacets, searchBrands, menCategoryTree } = require("../mercari-search");
const { readRemoteFilters, saveFilters } = require("../filters-git");

const ROOT = path.join(__dirname, "..");
const appState = require("../app-state");
const mainM = require("../main");

// ---- 샵 운영 툴: 대시보드 / 알림 / 찜 / 메루카리 필터 / 가계부 ----
const DATA_DIR = app.getPath("userData");
const LEDGER_FILE = path.join(DATA_DIR, "ledger.json");
const ALERTS_STATE_FILE = path.join(DATA_DIR, "alerts-state.json");
const WISHLIST_STATE_FILE = path.join(DATA_DIR, "wishlist-watch.json");
// 찜 가격 확인(launchd로 30분마다 도는 wishlist-watch.js)이 결과 파일을 쓰면 화면에 알려서 바로 새로 그리게 한다.
let wishlistNotifyTimer = null;
fs.watchFile(WISHLIST_STATE_FILE, { interval: 5000 }, (cur, prev) => {
  if (cur.mtimeMs === prev.mtimeMs) return;
  clearTimeout(wishlistNotifyTimer);
  wishlistNotifyTimer = setTimeout(() => appState.mainWindow && appState.mainWindow.webContents.send("wishlist-updated"), 500);
});
const WISHLIST_MANUAL_FILE = path.join(DATA_DIR, "wishlist-manual.json");
const WISHLIST_DROPS_FILE = path.join(DATA_DIR, "wishlist-drops.json");
const WISHLIST_HIDDEN_FILE = path.join(DATA_DIR, "wishlist-hidden.json");
const REPO_DIR = path.join(ROOT, "..");
const FACETS_BRANDS_FILE = path.join(REPO_DIR, "facets", "brands.json");

function loadAlertsState() {
  const empty = { seenAges: {}, ackedDrops: [] };
  if (!fs.existsSync(ALERTS_STATE_FILE)) return empty;
  return { ...empty, ...JSON.parse(fs.readFileSync(ALERTS_STATE_FILE, "utf-8")) };
}
function saveAlertsState(state) {
  fs.writeFileSync(ALERTS_STATE_FILE, JSON.stringify(state, null, 2));
}

ipcMain.handle("get-shop-stats", () => ({
  ...computeShopStats(listItems(mainM.DB_FILE)),
  stockTargetKrw: loadSettings(mainM.SETTINGS_FILE).stockTargetKrw,
}));
ipcMain.handle("get-brand-mix", () => {
  const items = listItems(mainM.DB_FILE);
  return { count: computeBrandMix(items), cost: computeBrandMix(items, { by: "cost" }) };
});
// 대시보드 그래프는 최근 6개월 고정
ipcMain.handle("get-monthly-sales", () => computeMonthlySales(listItems(mainM.DB_FILE), { lastMonths: 6 }));

ipcMain.handle("get-alerts", () => {
  const state = loadAlertsState();
  const acked = new Set(state.ackedDrops);
  const alerts = {
    ages: computeAgeAlerts(listItems(mainM.DB_FILE), state.seenAges),
    drops: loadDrops(WISHLIST_DROPS_FILE).filter((d) => !acked.has(d.dropId)).reverse(),
  };
  signalAlerts(alerts, state);
  return alerts;
});

// 쌓인 알림 수를 Dock 아이콘 빨간 숫자로, 처음 보는 알림은 맥 알림 센터로 보낸다.
// 한 번 보낸 알림은 alerts-state.json의 notified에 적어 두고 다시 보내지 않는다(앱을 껐다 켜도).
// 맥 알림을 누르면 재고 앱 창을 앞으로 가져온다.
function signalAlerts({ ages, drops }, state) {
  const count = ages.length + drops.length;
  if (app.dock) app.dock.setBadge(count ? String(count) : "");
  const yen = (n) => `¥${Number(n).toLocaleString()}`;
  const notified = new Set(state.notified || []);
  const fresh = [
    ...ages.map((a) => ({ key: `age:${a.id}:${a.step}`, title: `업로드 ${a.days}일째 안 팔렸어요`, body: a.title })),
    ...drops.map((d) => ({ key: `drop:${d.dropId}`, title: `찜 상품 가격 인하 ${yen(d.oldPrice)} → ${yen(d.newPrice)}`, body: d.title })),
  ].filter((x) => !notified.has(x.key));
  if (!fresh.length) return;
  if (Notification.isSupported()) {
    // 한꺼번에 많이 생기면 하나로 묶어서 보낸다.
    const list = fresh.length > 3 ? [{ title: `새 알림 ${fresh.length}개`, body: fresh.map((x) => x.body).slice(0, 4).join(" · ") }] : fresh;
    for (const { title, body } of list) {
      const n = new Notification({ title, body });
      n.on("click", () => {
        const w = appState.mainWindow;
        if (w) { if (w.isMinimized()) w.restore(); w.show(); w.focus(); }
      });
      n.show();
    }
  }
  state.notified = [...notified, ...fresh.map((x) => x.key)].slice(-500);
  saveAlertsState(state);
}
// 알림창을 닫으면 그때 보여준 "업로드 며칠째" 알림을 본 것으로 저장한다.
ipcMain.handle("seen-ages", (event, list) => {
  const state = loadAlertsState();
  for (const { id, step } of list || []) state.seenAges[id] = Math.max(state.seenAges[id] || 0, step);
  saveAlertsState(state);
});
ipcMain.handle("ack-drop", (event, dropId) => {
  const state = loadAlertsState();
  if (!state.ackedDrops.includes(dropId)) state.ackedDrops.push(dropId);
  saveAlertsState(state);
});

ipcMain.handle("get-wishlist", () => {
  const state = fs.existsSync(WISHLIST_STATE_FILE)
    ? JSON.parse(fs.readFileSync(WISHLIST_STATE_FILE, "utf-8"))
    : { items: {} };
  const manualList = loadManual(WISHLIST_MANUAL_FILE);
  const manual = new Set(manualList.map((m) => m.id));
  const manualImage = new Map(manualList.filter((m) => m.imageUrl).map((m) => [m.id, m.imageUrl]));
  const hidden = new Set(loadHidden(WISHLIST_HIDDEN_FILE));
  const rows = Object.entries(state.items)
    .filter(([id]) => !hidden.has(id))
    .map(([id, it]) => ({ id, ...it, imageUrl: it.imageUrl || manualImage.get(id) || null, manual: manual.has(id) }));
  // 직접 추가했지만 감시 스크립트가 아직 한 번도 안 돈 상품도 보여준다.
  for (const id of manual) {
    if (!state.items[id] && !hidden.has(id)) rows.push({ id, title: id, lastPrice: null, soldOut: false, checkedAt: null, imageUrl: manualImage.get(id) || null, manual: true });
  }
  return { items: rows, lastRunAt: state.lastRunAt || null, lastListSyncAt: state.lastListSyncAt || null };
});
ipcMain.handle("add-wishlist-link", (event, url, imageUrl) => {
  const id = parseWishlistLink(url);
  if (!id) return { ok: false, error: "메루카리 상품 링크가 아니에요(켄즈포스트 메루카리 링크나 jp.mercari.com 링크를 넣어주세요)" };
  addManual(WISHLIST_MANUAL_FILE, id, { imageUrl });
  // 예전에 삭제했던 상품을 다시 추가하면 숨김을 푼다
  const hiddenList = loadHidden(WISHLIST_HIDDEN_FILE).filter((h) => h !== id);
  fs.writeFileSync(WISHLIST_HIDDEN_FILE, JSON.stringify(hiddenList, null, 2));
  // 30분 주기를 기다리지 않고 가격 확인을 바로 한 번 돌린다 - 새로 넣은 상품의 가격·사진(Shops 상품은
  // 사진 주소를 확인해야 알 수 있다)이 1분 안에 채워지고, 끝나면 찜 화면이 알아서 새로 그려진다.
  require("child_process").execFile("launchctl", ["kickstart", `gui/${process.getuid()}/com.collectroom.wishlist-watch`], () => {});
  return { ok: true, id };
});
// 찜 삭제: 직접 추가한 건 목록에서 빼고, 켄즈포스트에서 온 건 다시 동기화돼도 안 보이게 숨긴다.
ipcMain.handle("remove-wishlist-link", (event, id) => {
  removeManual(WISHLIST_MANUAL_FILE, id);
  hideItem(WISHLIST_HIDDEN_FILE, id);
});

let brandNamesCache = null;
function brandNames() {
  if (!brandNamesCache) brandNamesCache = loadBrandNames(FACETS_BRANDS_FILE);
  return brandNamesCache;
}
ipcMain.handle("get-filters", () => {
  try {
    return { ok: true, filters: readRemoteFilters(REPO_DIR) };
  } catch (e) {
    return { ok: false, error: String(e.stderr || e.message) };
  }
});
ipcMain.handle("match-brand", (event, input) => matchBrand(input, brandNames()));

// ---- 매입 검색 (메루카리 검색 API를 앱에서 직접) ----
let searchSigner = null;
let searchFacets = null;
const facets = () => (searchFacets ||= loadFacets(path.join(REPO_DIR, "facets")));
// 알림 필터의 제외 키워드. 검색마다 git fetch를 하면 느려서 한 번 읽어 두고, 필터를 저장하면 다시 읽는다.
let searchFilters = null;
function alertFiltersForSearch() {
  if (searchFilters) return searchFilters;
  try {
    searchFilters = readRemoteFilters(REPO_DIR);
  } catch {
    // 오프라인 등으로 원격을 못 읽으면 로컬 파일을 이번 검색에만 쓴다
    return JSON.parse(fs.readFileSync(path.join(REPO_DIR, "filters.json"), "utf-8"));
  }
  return searchFilters;
}
ipcMain.handle("mercari-search", async (event, conditions) => {
  searchSigner ||= createSigner();
  try {
    const r = await searchMercari(searchSigner, conditions);
    return { ok: true, ...r, items: applyAlertExclusions(r.items, alertFiltersForSearch(), conditions.brandNames) };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});
ipcMain.handle("search-brands", (event, query) => searchBrands(facets().brands, query));
// 알림 필터의 브랜드 이름들을 한 번에 메루카리 브랜드(id)로
ipcMain.handle("resolve-brands", (event, names) => {
  const byName = new Map(facets().brands.map((b) => [b.name.toLowerCase(), b]));
  return names.map((n) => byName.get(String(n).toLowerCase())).filter(Boolean).map(({ id, name }) => ({ id, name }));
});
ipcMain.handle("men-categories", () => menCategoryTree(facets().categories));
ipcMain.handle("save-filters", (event, filters) => {
  const errors = validateFilters(filters, brandNames());
  if (errors.length) return { ok: false, errors };
  searchFilters = null;
  return saveFilters(REPO_DIR, filters);
});

ipcMain.on("ledger-get", (event, key) => {
  try {
    event.returnValue = { ok: true, result: ledgerGet(LEDGER_FILE, key) };
  } catch (e) {
    event.returnValue = { ok: false, error: e.message };
  }
});
ipcMain.on("ledger-set", (event, key, value) => {
  ledgerSet(LEDGER_FILE, key, value);
  event.returnValue = true;
});
ipcMain.handle("ledger-import", async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog(appState.mainWindow, {
    title: "가계부 백업 파일 선택",
    defaultPath: app.getPath("downloads"),
    filters: [{ name: "가계부 백업", extensions: ["json"] }],
    properties: ["openFile"],
  });
  if (canceled || !filePaths[0]) return { ok: false, canceled: true };
  try {
    const backup = JSON.parse(fs.readFileSync(filePaths[0], "utf-8"));
    return { ok: true, ...importLedgerBackup(LEDGER_FILE, backup) };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

ipcMain.handle("ledger-export", async () => {
  const d = new Date();
  const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const { canceled, filePath } = await dialog.showSaveDialog(appState.mainWindow, {
    title: "가계부 백업 내보내기",
    defaultPath: path.join(app.getPath("downloads"), `가계부_백업_${today}.json`),
    filters: [{ name: "가계부 백업", extensions: ["json"] }],
  });
  if (canceled || !filePath) return { ok: false, canceled: true };
  try {
    const backup = exportLedgerBackup(LEDGER_FILE);
    fs.writeFileSync(filePath, JSON.stringify(backup, null, 2));
    return { ok: true, transactionCount: backup.transactions.length, fileName: path.basename(filePath) };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});
