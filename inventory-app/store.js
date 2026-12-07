const fs = require("node:fs");
const path = require("node:path");

// 재고의 모든 저장은 이 파일의 함수로만 한다(앱 버튼도, Claude가 고칠 때도 - store-cli.js).
// 그래서 여기서 이력도 남긴다: 상태·가격이 바뀔 때마다 inventory-history.jsonl에 한 줄씩.
const TRACKED = ["status", "listPrice", "actualPrice", "costKrw", "jpyPrice"];

function historyFile(filePath) {
  return path.join(path.dirname(filePath), "inventory-history.jsonl");
}

function logHistory(filePath, rows) {
  if (!rows.length) return;
  fs.appendFileSync(historyFile(filePath), rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
}

function loadHistory(filePath) {
  const f = historyFile(filePath);
  if (!fs.existsSync(f)) return [];
  return fs
    .readFileSync(f, "utf-8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l));
}

function loadItems(filePath) {
  if (!fs.existsSync(filePath)) return [];
  const raw = fs.readFileSync(filePath, "utf-8");
  if (!raw.trim()) return [];
  return JSON.parse(raw);
}

// 임시 파일에 다 쓴 뒤 이름을 바꿔서, 쓰는 도중에 다른 쪽이 읽어도 반쪽짜리 파일을 보지 않게 한다.
function saveItems(filePath, items) {
  const tmp = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(items, null, 2));
  fs.renameSync(tmp, filePath);
}

function addItem(filePath, data) {
  const items = loadItems(filePath);
  const item = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    title: data.title,
    imageUrl: data.imageUrl || null,
    sourceUrl: data.sourceUrl,
    jpyPrice: data.jpyPrice,
    fxRate: data.fxRate,
    dutyRate: data.dutyRate,
    vatRate: data.vatRate,
    localShippingJpy: data.localShippingJpy || 0,
    intlShippingJpy: data.intlShippingJpy || 0,
    feeJpy: data.feeJpy || 0,
    costKrw: data.costKrw,
    targetPrice: data.targetPrice,
    // 판매가: 사용자가 직접 입력/수정하는 "지금 실제로 파는 가격". 등록 시점엔
    // 비워두고, 자동계산된 추천가(targetPrice)는 목록 화면에서 플레이스홀더로만 보여준다.
    listPrice: data.listPrice ?? null,
    // 사용자가 판매가를 직접 고친 적이 있는지 - 아직 없으면(추천가 그대로면) 화면에
    // 흐릿하게 표시해서 "이건 추천값이다"를 알려준다.
    listPriceEdited: data.listPriceEdited ?? false,
    actualPrice: null,
    // 새로 등록된 물건은 아직 한국에 안 왔으니 "배송전"부터 시작한다.
    // 배송전 -> 업로드전 -> 판매중 -> 판매완료 순으로 사용자가 직접 단계를 바꾼다.
    status: "배송전",
    createdAt: new Date().toISOString(),
    // 현재 상태로 바뀐 시각 - 목록에서 "이 상태로 며칠째인지" 표시하는 데 쓴다.
    statusChangedAt: new Date().toISOString(),
    // 판매중으로 바뀐(업로드완료) 시각 - 나중에 판매완료가 되면 "업로드 후 며칠만에
    // 팔렸는지" 계산하는 데 쓴다. statusChangedAt은 그때 다시 덮어써지므로 따로 둔다.
    listedAt: null,
    // 판매중으로 바뀐 시점의 판매가 - 할인율은 추천가가 아니라 이 값 대비로 계산한다.
    listedPrice: null,
    soldAt: null,
    memo: data.memo || "",
  };
  items.push(item);
  saveItems(filePath, items);
  logHistory(filePath, [{ at: item.createdAt, id: item.id, title: item.title, field: "status", from: null, to: item.status }]);
  return item;
}

function updateItem(filePath, id, patch) {
  const items = loadItems(filePath);
  const idx = items.findIndex((i) => i.id === id);
  if (idx === -1) return null;
  const before = items[idx];
  items[idx] = { ...before, ...patch };
  saveItems(filePath, items);
  const at = new Date().toISOString();
  logHistory(
    filePath,
    TRACKED.filter((k) => k in patch && patch[k] !== before[k]).map((k) => ({ at, id, title: before.title, field: k, from: before[k] ?? null, to: patch[k] ?? null }))
  );
  return items[idx];
}

function listItems(filePath, opts = {}) {
  const items = loadItems(filePath);
  if (!opts.status) return items;
  return items.filter((i) => i.status === opts.status);
}

function deleteItem(filePath, id) {
  const items = loadItems(filePath);
  const next = items.filter((i) => i.id !== id);
  const deleted = next.length !== items.length;
  if (deleted) {
    saveItems(filePath, next);
    const gone = items.find((i) => i.id === id);
    logHistory(filePath, [{ at: new Date().toISOString(), id, title: gone.title, field: "deleted", from: gone.status, to: null }]);
  }
  return deleted;
}

module.exports = { loadItems, saveItems, addItem, updateItem, listItems, deleteItem, loadHistory, historyFile };
