// inventory-app/ipc/upload.js - main.js에서 나눈 부분
const { app, BrowserWindow, ipcMain, shell } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const { updateItem, loadItems } = require("../store");
const { fetchMercariItem } = require("../mercari-fetch");
const { extractMercariItemUrl } = require("../pricing");
const uploadFiles = require("../upload-files");
const listingUpload = require("../listing-upload");
const fruitsUpload = require("../fruits-upload");
const fruitsTaxonomy = require("../fruits-taxonomy");
const instaUpload = require("../insta-upload");
const { execFile } = require("node:child_process");

const appState = require("../app-state");
const mainM = require("../main");
const filesM = require("./files");
const photosM = require("./photos");

// 기본값 + 폴더 이름에서 추천한 카테고리 위에, 사람이 고른 값(item.fruits)을 덮는다.
function fruitsBase(item) {
  return { ...fruitsTaxonomy.DEFAULTS, ...(fruitsTaxonomy.guessCategory(item.uploadFolder) || {}), ...(item.fruits || {}) };
}

function fruitsInfo(item, listing) {
  // 브랜드 자동값: 메루카리 브랜드 태그가 있으면 그것만, 없으면(태그 없는 상품·아직 못 읽음) 제품명 앞 영문.
  const brandAuto = item.mercariBrand ? [item.mercariBrand] : fruitsTaxonomy.brandCandidates(item.uploadFolder);
  const f = { ...fruitsBase(item), brandAuto };
  const sizeLine = listing.hasTxt ? listing.size : item.uploadSize || "";
  const info = fruitsTaxonomy.subInfo(f.category, f.subCategory);
  const sizeGuess = info ? fruitsTaxonomy.guessSize(sizeLine, fruitsTaxonomy.sizeOptions(f.category, f.subCategory)) : "";
  if (info && !f.size) f.size = sizeGuess;
  return {
    ...f,
    measurements: info ? fruitsTaxonomy.measurementsFromSize(sizeLine, info.meas) : {},
    measLabels: info ? info.meas : [],
    sizeGuess,
    missing: fruitsTaxonomy.missingFields(f),
  };
}

// 메루카리 상품 페이지의 브랜드 태그를 한 번 읽어 item.mercariBrand에 저장한다("" = 태그 없음).
// 제품명 짓기(Claude)와 후루츠 브랜드 자동값이 이걸 쓴다. 페이지를 못 읽으면 저장하지 않고 다음에 다시 읽는다.
async function ensureMercariBrand(item) {
  if (typeof item.mercariBrand === "string") return item.mercariBrand;
  const url = extractMercariItemUrl(item.sourceUrl || "");
  if (!url) return null;
  const m = await fetchMercariItem(url).catch(() => null);
  if (!m || m.deleted || typeof m.brand !== "string") return null;
  updateItem(mainM.DB_FILE, item.id, { mercariBrand: m.brand });
  item.mercariBrand = m.brand;
  return m.brand;
}

// 업로드전 상품 중 아직 브랜드를 안 읽은 것을 차례로 읽는다(앱 시작 직후·업로드전으로 넘길 때).
let brandFill = null;
function fillMercariBrands() {
  if (brandFill) return brandFill;
  brandFill = (async () => {
    const todo = loadItems(mainM.DB_FILE).filter((i) => filesM.isTabItem(i) && typeof i.mercariBrand !== "string");
    for (const i of todo) if ((await ensureMercariBrand(i)) !== null) filesM.notifyFilesWindow();
  })().finally(() => (brandFill = null));
  return brandFill;
}
app.whenReady().then(() => setTimeout(fillMercariBrands, 15000));

ipcMain.handle("files-fruits-taxonomy", () => ({
  categories: fruitsTaxonomy.CATEGORIES,
  sizes: fruitsTaxonomy.SIZES,
  genders: fruitsTaxonomy.GENDERS,
  conditions: fruitsTaxonomy.CONDITIONS,
}));

ipcMain.handle("files-save-fruits", (event, id, patch) => {
  const item = filesM.tabItem(id);
  const allowed = ["gender", "category", "subCategory", "size", "condition", "brand"];
  const prev = fruitsBase(item);
  const next = { ...prev };
  for (const k of allowed) if (k in patch) next[k] = String(patch[k] ?? "").trim();
  // 카테고리를 바꾸면 서브카테고리/사이즈는 다시 고르게 한다.
  if ("category" in patch && patch.category !== prev.category) Object.assign(next, { subCategory: "", size: "" });
  if (!fruitsTaxonomy.subInfo(next.category, next.subCategory)) next.subCategory = "";
  if ("subCategory" in patch && !fruitsTaxonomy.sizeOptions(next.category, next.subCategory).includes(next.size)) next.size = "";
  updateItem(mainM.DB_FILE, id, { fruits: next });
  return true;
});

// 후루츠 로그인 상태: 앱을 켠 뒤 처음 물어볼 때 한 번 확인하고 기억한다. 로그인 창에서 성공하면 true,
// 업로드가 F-LOGIN으로 실패하면 false로 바꾼다.
let fruitsLoggedIn = null;
let fruitsLoginCheck = null;
function setFruitsLogin(v) {
  fruitsLoggedIn = v;
  filesM.notifyFilesWindow();
}
ipcMain.handle("files-fruits-status", async () => {
  if (fruitsLoggedIn === null) {
    fruitsLoginCheck = fruitsLoginCheck || fruitsUpload.checkLogin(BrowserWindow);
    fruitsLoggedIn = await fruitsLoginCheck;
    fruitsLoginCheck = null;
  }
  return fruitsLoggedIn;
});
ipcMain.handle("files-fruits-login", async () => {
  const ok = await fruitsUpload.openLoginWindow(BrowserWindow);
  if (ok) setFruitsLogin(true);
  return ok;
});
ipcMain.handle("files-open-shot", (event, p) => {
  if (!p || !p.startsWith(FRUITS_ERROR_DIR)) return false;
  return shell.openPath(p);
});
const FRUITS_ERROR_DIR = path.join(app.getPath("userData"), "upload-errors");

// 후루츠 한 건 올리는 데 필요한 것: 글(첫 줄=제목, 나머지=설명), 가격, Size 줄, 사진(1920 사본)
async function fruitsListing(item, text, photoDirOut) {
  const dir = filesM.folderDir(item);
  const names = listingUpload.photoOrder(uploadFiles.listPhotos(dir), "fruits");
  fs.mkdirSync(photoDirOut, { recursive: true });
  const photoPaths = [];
  for (const [k, n] of names.slice(0, 10).entries()) {
    const out = path.join(photoDirOut, `${String(k + 1).padStart(2, "0")}.jpg`);
    await photosM.sips(path.join(dir, n), out, 1920);
    photoPaths.push(out);
  }
  const lines = text.replace(/\r/g, "").split("\n");
  const title = lines[0].trim();
  let rest = lines.slice(1);
  while (rest.length && !rest[0].trim()) rest = rest.slice(1);
  const listing = uploadFiles.readListing(dir, item.uploadFolder);
  return {
    title,
    description: rest.join("\n").trim(),
    price: listingUpload.parsePrice(text),
    sizeLine: listing.size,
    photoPaths,
    fruits: (({ measurements, measLabels, missing, sizeGuess, ...f }) => f)(fruitsInfo(item, listing)),
  };
}

// 미리 채우기: 업로드 버튼만 빼고 다 채운 창을 띄운다(올라가지 않음).
ipcMain.handle("files-fruits-preview", (event, id) => {
  const item = photosM.selectedTabs([id])[0];
  if (!item) throw new Error("제품을 찾을 수 없어요.");
  return photosM.startTask(`후루츠 미리 채우는 중: ${item.uploadFolder}`, async () => {
    const runDir = path.join(app.getPath("userData"), "upload-runs", `preview-${Date.now()}`);
    const text = fs.readFileSync(path.join(filesM.folderDir(item), `${item.uploadFolder}.txt`), "utf-8");
    const listing = await fruitsListing(item, item.listPriceEdited ? listingUpload.withPrice(text, item.listPrice) : text, runDir);
    const r = await fruitsUpload.uploadOne(listing, { BrowserWindow, errorDir: FRUITS_ERROR_DIR, label: item.uploadFolder, dryRun: true });
    recordFruitsResult(item.id, r, { preview: true });
    if (!r.ok) throw new Error(`[${r.code}] ${r.step}: ${r.message}`);
    return "후루츠 창에 다 채워 뒀어요(업로드는 안 눌렀어요). 확인하고 창을 닫아주세요.";
  });
});

function recordFruitsResult(id, r, { preview = false } = {}) {
  if (!r.ok && r.code === "F-LOGIN") setFruitsLogin(false);
  if (r.ok) {
    updateItem(mainM.DB_FILE, id, { fruitsError: null });
    return;
  }
  updateItem(mainM.DB_FILE, id, {
    fruitsError: { code: r.code, step: r.step, message: r.message, shot: r.shot, at: new Date().toISOString(), preview },
  });
}

// ───── 인스타 (후루츠와 같은 방식) ─────
let instaLoggedIn = null;
let instaLoginCheck = null;
function setInstaLogin(v) {
  instaLoggedIn = v;
  filesM.notifyFilesWindow();
}
ipcMain.handle("files-insta-status", async () => {
  if (instaLoggedIn === null) {
    instaLoginCheck = instaLoginCheck || instaUpload.checkLogin(BrowserWindow, FRUITS_ERROR_DIR);
    instaLoggedIn = await instaLoginCheck;
    instaLoginCheck = null;
  }
  return instaLoggedIn;
});
ipcMain.handle("files-insta-login", async () => {
  const ok = await instaUpload.openLoginWindow(BrowserWindow);
  // 로그인 창이 닫혔어도 collectroom_인지는 숨은 창으로 다시 확인한다.
  instaLoggedIn = null;
  const v = ok ? await instaUpload.checkLogin(BrowserWindow, FRUITS_ERROR_DIR) : false;
  setInstaLogin(v);
  return v;
});

function imageRatio(p) {
  return new Promise((resolve) =>
    execFile("/usr/bin/photosM.sips", ["-g", "pixelWidth", "-g", "pixelHeight", p], (err, out) => {
      const w = /pixelWidth: (\d+)/.exec(out || ""), h = /pixelHeight: (\d+)/.exec(out || "");
      resolve(w && h ? Number(h[1]) / Number(w[1]) : 4 / 3);
    })
  );
}

// 인스타 한 건: 캡션 = txt 전체 그대로, 사진 = 인스타 썸네일 → 1,2,3…(1920 사본, 최대 20장)
async function instaListing(item, text, photoDirOut) {
  const dir = filesM.folderDir(item);
  const names = listingUpload.photoOrder(uploadFiles.listPhotos(dir), "insta");
  fs.mkdirSync(photoDirOut, { recursive: true });
  const photoPaths = [];
  for (const [k, n] of names.slice(0, 20).entries()) {
    const out = path.join(photoDirOut, `${String(k + 1).padStart(2, "0")}.jpg`);
    await photosM.sips(path.join(dir, n), out, 1920);
    photoPaths.push(out);
  }
  return { caption: text.replace(/\r/g, "").trim(), photoPaths, ratio: photoPaths.length ? await imageRatio(photoPaths[0]) : 4 / 3 };
}

// 개발 확인용: 공유 직전까지 채운 창을 띄운다(올라가지 않음). 화면 버튼은 없다.
ipcMain.handle("files-insta-preview", (event, id) => {
  const item = photosM.selectedTabs([id])[0];
  if (!item) throw new Error("제품을 찾을 수 없어요.");
  return photosM.startTask(`인스타 미리 채우는 중: ${item.uploadFolder}`, async () => {
    const runDir = path.join(app.getPath("userData"), "upload-runs", `insta-preview-${Date.now()}`);
    const text = fs.readFileSync(path.join(filesM.folderDir(item), `${item.uploadFolder}.txt`), "utf-8");
    const listing = await instaListing(item, item.listPriceEdited ? listingUpload.withPrice(text, item.listPrice) : text, runDir);
    const r = await instaUpload.uploadOne(listing, { BrowserWindow, errorDir: FRUITS_ERROR_DIR, label: item.uploadFolder, dryRun: true });
    recordInstaResult(item.id, r, { preview: true });
    if (!r.ok) throw new Error(`[${r.code}] ${r.step}: ${r.message}`);
    return "인스타 창에 공유 직전까지 채워 뒀어요(공유는 안 눌렀어요).";
  });
});

function recordInstaResult(id, r, { preview = false } = {}) {
  if (!r.ok && r.code === "I-LOGIN") setInstaLogin(false);
  updateItem(mainM.DB_FILE, id, {
    instaError: r.ok ? null : { code: r.code, step: r.step, message: r.message, shot: r.shot, at: new Date().toISOString(), preview },
  });
}

// ───────── 3단계: 후루츠 / 인스타 업로드 ─────────
// platforms: ["fruits"], ["insta"], ["fruits","insta"]. 제품마다 앱 안의 숨은 창에서 고정 스크립트로 올린다.
// 후루츠에 올라가면 재고앱에서 판매중으로, 두 곳 다 끝나면 폴더를 업로드 완료로 옮기고 탭을 닫는다.
const PLATFORM_LABEL = { fruits: "후루츠", insta: "인스타" };

// 업로드 중지 버튼용. 업로드가 도는 동안만 값이 있다.
let uploadAbort = null;
ipcMain.handle("files-cancel-upload", () => {
  if (!uploadAbort) return false;
  uploadAbort.abort();
  photosM.setJob({ message: "중지하는 중…" });
  return true;
});

ipcMain.handle("files-upload", (event, ids, platforms) => {
  const items = photosM.selectedTabs(ids);
  for (const i of items) {
    const listing = uploadFiles.readListing(filesM.folderDir(i), i.uploadFolder);
    if (!listing.hasTxt) throw new Error(`설명 글(txt)이 없어요: ${i.uploadFolder}`);
  }
  if (appState.sortJob && appState.sortJob.running) throw new Error("다른 작업이 진행 중이에요. 끝나고 다시 눌러주세요.");
  const abort = new AbortController();
  uploadAbort = abort;
  photosM.setJob({ cancellable: true });
  return photosM.startTask("업로드 준비 중…", async () => {
    // 작업 목록: 제품마다 고른 플랫폼 순서대로. 이미 올린 건 뺀다.
    const fruitsTasks = [];
    const instaTasks = [];
    const skipped = [];
    const runDir = path.join(app.getPath("userData"), "upload-runs", String(Date.now()));
    fs.mkdirSync(runDir, { recursive: true });
    try {
      for (const it of items) {
        const item = filesM.tabItem(it.id);
        const dir = filesM.folderDir(item);
        const txtPath = path.join(dir, `${item.uploadFolder}.txt`);
        const original = fs.readFileSync(txtPath, "utf-8");
        // 앱에서 가격을 고쳤으면 그 가격으로 올리고, txt도 같이 고쳐둔다.
        const text = item.listPriceEdited ? listingUpload.withPrice(original, item.listPrice) : original;
        if (text !== original) fs.writeFileSync(txtPath, text);
        for (const platform of platforms) {
          const label = `${PLATFORM_LABEL[platform]} · ${item.uploadFolder}`;
          if ((platform === "fruits" && item.fruitsUploadedAt) || (platform === "insta" && item.instaUploadedAt)) {
            skipped.push(`${label}(이미 올림)`);
            continue;
          }
          // 후루츠·인스타 모두 Claude 없이 고정 스크립트로 올린다(아래에서 따로 처리).
          (platform === "fruits" ? fruitsTasks : instaTasks).push({ id: item.id, label, text });
        }
      }
      if (!fruitsTasks.length && !instaTasks.length) return skipped.join(", ") || "올릴 게 없어요.";
      if (abort.signal.aborted) throw new Error("업로드를 중지했어요. 아직 아무것도 안 올렸어요.");

      const done = [];
      const failed = [];
      // 후루츠: 한 건씩 정해진 순서로. 실패하면 오류 코드를 제품에 남기고 다음 건으로.
      for (const [k, ft] of fruitsTasks.entries()) {
        if (abort.signal.aborted) {
          failed.push(`${ft.label}: 중지해서 안 올림`);
          continue;
        }
        photosM.setJob({ message: `후루츠 ${k + 1}/${fruitsTasks.length} 올리는 중… ${ft.label}` });
        const item = filesM.tabItem(ft.id);
        const listing = await fruitsListing(item, ft.text, path.join(runDir, `fruits-${k + 1}`));
        const r = await fruitsUpload.uploadOne(listing, { BrowserWindow, errorDir: FRUITS_ERROR_DIR, label: item.uploadFolder });
        recordFruitsResult(ft.id, r);
        if (r.ok) {
          markUploaded(ft.id, "fruits", r.url || null);
          done.push(ft.label);
        } else {
          failed.push(`${ft.label} (${r.code})`);
        }
        notifyMainWindow();
      }
      // 인스타: 한 건씩. 실패하면 오류 코드를 제품에 남기고 다음 건으로.
      for (const [k, it] of instaTasks.entries()) {
        if (abort.signal.aborted) {
          failed.push(`${it.label}: 중지해서 안 올림`);
          continue;
        }
        photosM.setJob({ message: `인스타 ${k + 1}/${instaTasks.length} 올리는 중… ${it.label}` });
        const item = filesM.tabItem(it.id);
        const listing = await instaListing(item, it.text, path.join(runDir, `insta-${k + 1}`));
        const r = await instaUpload.uploadOne(listing, { BrowserWindow, errorDir: FRUITS_ERROR_DIR, label: item.uploadFolder });
        recordInstaResult(it.id, r);
        if (r.ok) {
          markUploaded(it.id, "insta", r.url || null);
          done.push(it.label);
        } else {
          failed.push(`${it.label} (${r.code})`);
        }
        notifyMainWindow();
      }
      for (const it of items) finishIfBothDone(it.id);
      notifyMainWindow();
      return [done.length ? `올림: ${done.join(", ")}` : "", failed.length ? `못 올림 ${failed.length}건: ${failed.join(", ")} - 이유는 그 상품 오른쪽 빨간 상자에` : "", skipped.length ? `건너뜀: ${skipped.join(", ")}` : ""]
        .filter(Boolean)
        .join(" · ");
    } finally {
      if (uploadAbort === abort) uploadAbort = null;
      photosM.setJob({ cancellable: false });
      fs.rmSync(runDir, { recursive: true, force: true });
    }
  });
});

function markUploaded(id, platform, url) {
  const item = filesM.tabItem(id);
  const now = new Date().toISOString();
  if (platform === "insta") {
    updateItem(mainM.DB_FILE, id, { instaUploadedAt: now, instaUrl: url });
    return;
  }
  // 후루츠에 올라가는 순간 판매중. 판매가는 설명 글의 Price.
  const price = listingUpload.parsePrice(fs.readFileSync(path.join(filesM.folderDir(item), `${item.uploadFolder}.txt`), "utf-8"));
  const patch = { fruitsUploadedAt: now, fruitsUrl: url, uploadTabOpen: true };
  if (item.status === "업로드전") {
    Object.assign(patch, { status: "판매중", statusChangedAt: now, listedAt: now });
    const listed = price ?? item.listPrice ?? item.targetPrice;
    patch.listedPrice = listed;
    if (price) Object.assign(patch, { listPrice: price, listPriceEdited: true });
  }
  updateItem(mainM.DB_FILE, id, patch);
}

function finishIfBothDone(id) {
  const item = filesM.tabItem(id);
  if (!item.fruitsUploadedAt || !item.instaUploadedAt || item.uploadFinishedAt) return;
  uploadFiles.finishProduct(filesM.UPLOAD_ROOT, filesM.UPLOAD_DONE_ROOT, item.uploadFolder);
  updateItem(mainM.DB_FILE, id, { uploadFinishedAt: new Date().toISOString() });
}

function notifyMainWindow() {
  if (appState.mainWindow && !appState.mainWindow.isDestroyed()) appState.mainWindow.webContents.send("items-changed");
}

// 실측 칸: Size 줄을 "사이즈 표기 + 카테고리별 실측 칸"으로 나눠 보여준다.
// 실측 칸이 없는 종류(신발 등)나 카테고리를 아직 안 골랐으면 free = true(한 줄로 입력).
function sizeForm(item, listing) {
  const line = listing.hasTxt ? listing.size : item.uploadSize || "";
  const f = fruitsBase(item);
  const names = fruitsTaxonomy.measureFields(f.category, f.subCategory);
  const p = fruitsTaxonomy.parseSizeLine(line);
  if (!names.length) return { free: true, line };
  const val = Object.fromEntries(p.parts);
  const extra = p.parts.filter(([n]) => !names.includes(n));
  return { free: false, line, label: p.label, fields: names.map((n) => ({ name: n, value: val[n] || "" })), extra, rest: p.rest };
}

// 칸에서 고친 값으로 Size 줄을 다시 만들어 저장한다(모르는 조각은 뒤에 그대로).
ipcMain.handle("files-save-size", (event, id, { label, values }) => {
  const item = filesM.tabItem(id);
  const listing = uploadFiles.readListing(filesM.folderDir(item), item.uploadFolder);
  const form = sizeForm(item, listing);
  if (form.free) throw new Error("이 종류는 실측 칸이 없어요. 한 줄로 적어주세요.");
  const parts = [...form.fields.map((x) => [x.name, values[x.name] ?? x.value]), ...form.extra];
  return filesM.saveListing(id, { size: fruitsTaxonomy.buildSizeLine(label ?? form.label, parts, form.rest) });
});

Object.assign(module.exports, { ensureMercariBrand, fillMercariBrands, fruitsInfo, sizeForm, imageRatio });
