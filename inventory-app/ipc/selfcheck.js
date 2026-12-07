// 업로드 화면 자가 점검: 하루 한 번, 이미 올린 상품 하나로 후루츠·인스타를 "올리기 직전까지"
// 채워 보고 닫는다(실제로 올리지 않음). 사이트 화면이 바뀌어 막히면 맥 알림을 띄우고
// 파일 관리 창 위쪽에 어느 단계에서 막혔는지 보여준다 - 진짜 올릴 때가 아니라 미리 알 수 있게.
const { app, BrowserWindow, ipcMain, Notification } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const { loadItems } = require("../store");
const uploadFiles = require("../upload-files");
const listingUpload = require("../listing-upload");
const fruitsUpload = require("../fruits-upload");
const instaUpload = require("../insta-upload");
const appState = require("../app-state");
const mainM = require("../main");
const filesM = require("./files");
const photosM = require("./photos");
const uploadM = require("./upload");

const STATE_FILE = path.join(app.getPath("userData"), "upload-selfcheck.json");
const ERROR_DIR = path.join(app.getPath("userData"), "upload-errors");
const EVERY_MS = 20 * 3600 * 1000;
let running = false;

function loadState() {
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE, "utf-8"));
  } catch {
    return null;
  }
}

// 점검용 상품: 업로드 완료 폴더에 남아 있는 가장 최근 상품.
function sampleProduct() {
  const items = loadItems(mainM.DB_FILE)
    .filter((i) => i.uploadFinishedAt && i.uploadFolder && fs.existsSync(path.join(filesM.UPLOAD_DONE_ROOT, i.uploadFolder, `${i.uploadFolder}.txt`)))
    .sort((a, b) => b.uploadFinishedAt.localeCompare(a.uploadFinishedAt));
  return items[0] || null;
}

async function photos(dir, platform, outDir, n) {
  fs.mkdirSync(outDir, { recursive: true });
  const names = listingUpload.photoOrder(uploadFiles.listPhotos(dir), platform).slice(0, n);
  const out = [];
  for (const [k, name] of names.entries()) {
    const p = path.join(outDir, `${platform}-${k + 1}.jpg`);
    await photosM.sips(path.join(dir, name), p, 1280);
    out.push(p);
  }
  return out;
}

async function runSelfCheck() {
  if (running || (appState.sortJob && appState.sortJob.running)) return null;
  const item = sampleProduct();
  if (!item) return null;
  running = true;
  const runDir = path.join(app.getPath("userData"), "upload-runs", `selfcheck-${Date.now()}`);
  try {
    const dir = path.join(filesM.UPLOAD_DONE_ROOT, item.uploadFolder);
    const text = fs.readFileSync(path.join(dir, `${item.uploadFolder}.txt`), "utf-8");
    const listing = uploadFiles.readListing(dir, item.uploadFolder);
    const lines = text.replace(/\r/g, "").split("\n");
    const opts = { BrowserWindow, errorDir: ERROR_DIR, label: `점검 · ${item.uploadFolder}`, check: true };
    const fruits = await fruitsUpload.uploadOne(
      {
        title: lines[0].trim(),
        description: lines.slice(1).join("\n").trim(),
        price: listingUpload.parsePrice(text) || 10000,
        sizeLine: listing.size,
        photoPaths: await photos(dir, "fruits", runDir, 2),
        fruits: (({ measurements, measLabels, missing, sizeGuess, ...f }) => f)(uploadM.fruitsInfo(item, listing)),
      },
      opts
    );
    const instaPhotos = await photos(dir, "insta", runDir, 2);
    const insta = await instaUpload.uploadOne({ caption: text.trim(), photoPaths: instaPhotos, ratio: await uploadM.imageRatio(instaPhotos[0]) }, opts);
    const pick = (r) => (r.ok ? { ok: true } : { ok: false, code: r.code, step: r.step, message: r.message, shot: r.shot });
    const state = { at: new Date().toISOString(), product: item.uploadFolder, fruits: pick(fruits), insta: pick(insta) };
    fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
    const bad = [["후루츠", state.fruits], ["인스타", state.insta]].filter(([, r]) => !r.ok);
    if (bad.length && Notification.isSupported()) {
      new Notification({
        title: "업로드 자가 점검: 막힌 곳이 있어요",
        body: bad.map(([n, r]) => `${n} ${r.code} (${r.step})`).join(" · ") + " - 파일 관리 창에서 확인",
      }).show();
    }
    filesM.notifyFilesWindow();
    return state;
  } finally {
    running = false;
    fs.rmSync(runDir, { recursive: true, force: true });
  }
}

// 앱을 켜고 3분 뒤, 그 뒤로 1시간마다 "마지막 점검이 20시간 넘었으면" 점검한다.
function tick() {
  const s = loadState();
  if (s && Date.now() - Date.parse(s.at) < EVERY_MS) return;
  runSelfCheck().catch(() => {});
}
app.whenReady().then(() => {
  setTimeout(tick, 3 * 60 * 1000);
  setInterval(tick, 3600 * 1000);
});

ipcMain.handle("files-selfcheck-status", () => loadState());
ipcMain.handle("files-selfcheck-run", () => runSelfCheck());
