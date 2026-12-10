// inventory-app/ipc/files.js - main.js에서 나눈 부분
const { app, BrowserWindow, ipcMain, shell, nativeImage } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const { execFile } = require("node:child_process");
const { updateItem, loadItems } = require("../store");
const uploadFiles = require("../upload-files");
const photoshop = require("../photoshop");

const ROOT = path.join(__dirname, "..");
const appState = require("../app-state");
const mainM = require("../main");
const photosM = require("./photos");
const uploadM = require("./upload");

// ───────── 파일 관리 창 ─────────
// 업로드전 상품마다 탭 하나. 탭 = ~/Desktop/업로드 파일/<제품명>/ 폴더(item.uploadFolder).
// 넘기기(item.uploadFinishedAt)를 하면 폴더는 업로드 완료로 가고 탭이 사라진다.
const UPLOAD_ROOT = path.join(app.getPath("desktop"), "업로드 파일");
const UPLOAD_DONE_ROOT = path.join(app.getPath("desktop"), "업로드 완료");
let filesWindow = null;
const thumbCache = new Map();

// 일괄 작업 창과 메인 창(상품 패널·상품 보드) 둘 다에 알린다.
function notifyFilesWindow() {
  for (const w of [filesWindow, appState.mainWindow]) if (w && !w.isDestroyed()) w.webContents.send("files-changed");
}

function openFilesWindow() {
  if (filesWindow && !filesWindow.isDestroyed()) {
    filesWindow.show();
    filesWindow.focus();
    return;
  }
  filesWindow = new BrowserWindow({
    width: 1180,
    height: 780,
    minWidth: 900,
    minHeight: 560,
    title: "파일 관리",
    icon: mainM.APP_ICON_PATH,
    titleBarStyle: "hiddenInset",
    trafficLightPosition: { x: 20, y: 20 },
    backgroundColor: "#FFFFFF",
    webPreferences: { preload: path.join(ROOT, "preload.js") },
  });
  filesWindow.loadFile(path.join(__dirname, "..", "files.html"));
  filesWindow.on("closed", () => {
    filesWindow = null;
  });
}

function isTabItem(i) {
  return !i.uploadFinishedAt && (i.status === "업로드전" || i.uploadTabOpen);
}

function folderDir(item) {
  return item.uploadFolder ? path.join(UPLOAD_ROOT, item.uploadFolder) : null;
}

function tabItem(id) {
  const item = loadItems(mainM.DB_FILE).find((i) => i.id === id);
  if (!item) throw new Error("상품을 찾을 수 없어요.");
  return item;
}

// 한꺼번에 넣은 사진이 Claude 분류를 기다리거나, 분류 못 한 채 남는 보관함.
// 바탕화면을 어지럽히지 않게 앱 데이터 폴더에 둔다.
const UNSORTED_ID = "unsorted";
const UNSORTED_DIR = path.join(app.getPath("userData"), "unsorted");

// 태그 사진 보관함: 오른쪽 칸에 쌓아 두고, 사용자가 제품 탭으로 끌어다 배정한다(Claude가 찾지 않음).
const TAGS_ID = "tags";
const TAGS_DIR = path.join(app.getPath("userData"), "tags");

function photoDir(id) {
  if (id === UNSORTED_ID) {
    fs.mkdirSync(UNSORTED_DIR, { recursive: true });
    return UNSORTED_DIR;
  }
  if (id === TAGS_ID) {
    fs.mkdirSync(TAGS_DIR, { recursive: true });
    return TAGS_DIR;
  }
  return tabDir(id);
}

function tabDir(id) {
  const dir = folderDir(tabItem(id));
  if (!dir) throw new Error("먼저 제품명을 입력해서 폴더를 만들어주세요.");
  return dir;
}

function cleanName(name) {
  const n = String(name || "").normalize("NFC").replace(/[\/:]/g, " ").replace(/\s+/g, " ").trim();
  if (!n || n.startsWith(".")) throw new Error("제품명을 입력해주세요.");
  return n;
}

// 업로드 진행 단계: need 정보 필요 / ready 업로드 준비됨 / err 실패 / done 둘 다 올라감.
// 일괄 작업 창의 탭 점과 메인 창 상품 보드의 카드 표시가 같이 쓴다.
function tabStage(t) {
  const fErr = !t.fruitsUploadedAt && t.fruitsError && !t.fruitsError.preview;
  const iErr = !t.instaUploadedAt && t.instaError && !t.instaError.preview;
  if (t.fruitsUploadedAt && t.instaUploadedAt) return { cls: "done", label: "둘 다 올라감" };
  if (fErr || iErr) return { cls: "err", label: fErr ? "후루츠 실패" : "인스타 실패" };
  // 무엇이 빠졌는지까지 적는다(예: "사이즈 필요", "카테고리·사이즈 필요").
  if (!t.folder) return { cls: "need", label: "제품명 필요" };
  if (!t.folderExists) return { cls: "need", label: "폴더 없음" };
  if (!t.fruitsUploadedAt && t.fruits && t.fruits.missing.length) return { cls: "need", label: `${t.fruits.missing.join("·")} 필요` };
  return { cls: "ready", label: "준비 완료" };
}

ipcMain.handle("open-files-window", () => openFilesWindow());

ipcMain.handle("files-list", () => {
  const items = loadItems(mainM.DB_FILE);
  const tabs = items
    .filter(isTabItem)
    .sort((a, b) => (a.statusChangedAt || a.createdAt).localeCompare(b.statusChangedAt || b.createdAt))
    .map((i) => {
      const dir = folderDir(i);
      const exists = !!dir && fs.existsSync(dir);
      const listing = exists ? uploadFiles.readListing(dir, i.uploadFolder) : { hasTxt: false, size: "", defects: [] };
      return {
        id: i.id,
        mercariTitle: i.title,
        imageUrl: i.imageUrl,
        sourceUrl: i.sourceUrl,
        status: i.status,
        folder: i.uploadFolder || null,
        folderExists: exists,
        photos: exists ? uploadFiles.listPhotos(dir) : { thumbs: [], numbered: [], others: [] },
        hasTxt: listing.hasTxt,
        size: listing.hasTxt ? listing.size : i.uploadSize || "",
        defects: listing.hasTxt ? listing.defects : i.uploadDefects || [],
        materials: listing.hasTxt ? listing.materials : i.uploadMaterials || [],
        fruitsUploadedAt: i.fruitsUploadedAt || null,
        instaUploadedAt: i.instaUploadedAt || null,
        fruits: uploadM.fruitsInfo(i, listing),
        sizeForm: uploadM.sizeForm(i, listing),
        fruitsError: i.fruitsError || null,
        instaError: i.instaError || null,
        taskErrors: i.taskErrors || null,
        nameTried: !!i.uploadNameTriedAt,
      };
    })
    .map((t) => ({ ...t, stage: tabStage(t) }));
  const linked = new Set(items.filter((i) => !i.uploadFinishedAt).map((i) => i.uploadFolder).filter(Boolean));
  const freeFolders = fs.existsSync(UPLOAD_ROOT)
    ? fs
        .readdirSync(UPLOAD_ROOT, { withFileTypes: true })
        .map((d) => ({ dir: d.isDirectory(), name: d.name.normalize("NFC") }))
        .filter((d) => d.dir && !d.name.startsWith(".") && !linked.has(d.name))
        .map((d) => d.name)
    : [];
  const unsorted = fs.existsSync(UNSORTED_DIR) ? fs.readdirSync(UNSORTED_DIR).filter(uploadFiles.isImage).sort() : [];
  const tags = fs.existsSync(TAGS_DIR) ? fs.readdirSync(TAGS_DIR).filter(uploadFiles.isImage).sort() : [];
  return { tabs, freeFolders, unsorted, tags, job: appState.sortJob };
});

// 후루츠 업로드 정보: 저장된 값 + 기본값(성별/상태, Size 줄에서 추정한 사이즈) + Size 줄에서 읽은 실측 미리보기
// 원본 사진이 2~12MB라 그대로 띄우면 무겁다 - 줄인 사본을 만들어 쓴다.
// sips가 만든 JPEG를 그대로 화면에 준다: 아이폰 사진의 방향 정보(EXIF)가 남아 있어서 화면이 똑바로 세워 그린다.
// (nativeImage로 열면 방향 정보를 버려서 세로 사진이 옆으로 누워 보였다.)
// 한 번에 4장까지만 만들고, 큰 사진은 줄 맨 앞으로 보낸다.
const THUMB_PARALLEL = 4;
const thumbQueue = [];
let thumbRunning = 0;
let thumbSeq = 0;
function pumpThumbs() {
  while (thumbRunning < THUMB_PARALLEL && thumbQueue.length) {
    const { p, h, resolve } = thumbQueue.shift();
    const out = path.join(app.getPath("temp"), `thumb-${process.pid}-${++thumbSeq}.jpg`);
    thumbRunning++;
    execFile("/usr/bin/sips", ["-Z", String(h), "-s", "format", "jpeg", "-s", "formatOptions", "82", p, "--out", out], (e) => {
      let url = null;
      try {
        if (!e) url = "data:image/jpeg;base64," + fs.readFileSync(out).toString("base64");
      } catch (err) {}
      fs.rm(out, { force: true }, () => {});
      thumbRunning--;
      resolve(url);
      pumpThumbs();
    });
  }
}
function sipsThumb(p, h) {
  return new Promise((resolve) => {
    thumbQueue[h > 400 ? "unshift" : "push"]({ p, h, resolve });
    pumpThumbs();
  });
}
ipcMain.handle("files-thumb", async (event, id, name, height) => {
  const p = path.join(photoDir(id), path.basename(name));
  const stat = fs.statSync(p);
  // 높이: 썸네일은 400, 일괄 작업 창의 큰 사진은 더 크게 요청한다
  const h = Math.min(1600, Math.max(100, Number(height) || 400));
  const key = `${p}|${stat.mtimeMs}|${stat.size}|${h}`;
  // 처음 한 번만 만들고 이후엔 캐시. 같은 사진을 동시에 두 번 부르면 한 번만 만든다.
  if (!thumbCache.has(key)) {
    const job = (async () => {
      const url = await sipsThumb(p, h);
      return url || (await nativeImage.createThumbnailFromPath(p, { width: h, height: h })).toDataURL();
    })();
    thumbCache.set(key, job);
    job.catch(() => thumbCache.delete(key));
  }
  return thumbCache.get(key);
});

ipcMain.handle("files-set-name", (event, id, rawName) => assignName(id, rawName));

function assignName(id, rawName) {
  const name = cleanName(rawName);
  const item = tabItem(id);
  const taken = loadItems(mainM.DB_FILE).some((i) => i.id !== id && i.uploadFolder === name && !i.uploadFinishedAt);
  if (taken) throw new Error(`"${name}" 폴더는 다른 상품이 쓰고 있어요.`);
  const target = path.join(UPLOAD_ROOT, name);
  const current = folderDir(item);
  if (current && fs.existsSync(current) && item.uploadFolder !== name) {
    uploadFiles.renameProduct(UPLOAD_ROOT, item.uploadFolder, name);
  } else if (!fs.existsSync(target)) {
    fs.mkdirSync(target, { recursive: true });
  }
  updateItem(mainM.DB_FILE, id, { uploadFolder: name });
  return name;
}

ipcMain.handle("files-save-listing", (event, id, edits) => {
  // 사용자가 소재 칸을 직접 고치면 이후 자동 읽기가 덮어쓰지 않게 표시한다.
  if (edits.materials != null) updateItem(mainM.DB_FILE, id, { uploadMaterialsAuto: false });
  return saveListing(id, edits);
});

// 실측/소재/하자 저장. 앱에도 저장하고, 폴더가 있으면 txt에 반영한다. txt가 아직 없으면
// 지금까지 입력된 값으로 사용자 양식의 txt를 새로 만든다(가격은 재고앱 판매가).
function saveListing(id, edits) {
  const patch = {};
  if (edits.size != null) patch.uploadSize = edits.size;
  if (edits.defects != null) patch.uploadDefects = edits.defects;
  if (edits.materials != null) patch.uploadMaterials = edits.materials;
  const item = updateItem(mainM.DB_FILE, id, patch);
  const dir = folderDir(item);
  if (!dir || !fs.existsSync(dir)) return true;
  if (!uploadFiles.writeListing(dir, item.uploadFolder, edits)) ensureListing(item);
  return true;
}

function ensureListing(item) {
  const dir = folderDir(item);
  if (!dir || !fs.existsSync(dir)) return false;
  if (uploadFiles.readListing(dir, item.uploadFolder).hasTxt) return false;
  const text = uploadFiles.buildListing({
    productName: item.uploadFolder,
    size: item.uploadSize || "",
    materials: item.uploadMaterials || [],
    defects: item.uploadDefects || [],
    price: item.listPrice ?? item.targetPrice ?? null,
    isShoes: photoshop.fitKind(item.uploadFolder) === "shoes",
  });
  fs.writeFileSync(path.join(dir, `${item.uploadFolder}.txt`), text);
  return true;
}

ipcMain.handle("files-open-txt", (event, id) => {
  const item = tabItem(id);
  const dir = tabDir(id);
  ensureListing(item);
  return shell.openPath(uploadFiles.txtPath(dir, item.uploadFolder));
});

ipcMain.handle("files-reorder", (event, id, names) => {
  uploadFiles.reorderPhotos(tabDir(id), names.map((n) => path.basename(n)));
  return true;
});

ipcMain.handle("files-move", (event, fromId, name, toId) => {
  // 태그 보관함 → 제품 탭: 소재 라벨로 저장하고, 그 제품의 소재를 읽는다.
  if (fromId === TAGS_ID && toId !== TAGS_ID && toId !== UNSORTED_ID) {
    const saved = uploadFiles.placePhoto(tabDir(toId), path.join(TAGS_DIR, path.basename(name)), "소재");
    // 다른 작업 중이면 줄 세워 뒀다가 끝나는 대로 읽는다("queued")
    let reading = true;
    try {
      reading = photosM.startMaterialRead(toId) === "queued" ? "queued" : true;
    } catch (e) {
      reading = false;
    }
    return { saved, reading };
  }
  // 미분류에서 꺼낸 사진은 원래 파일 이름(IMG_1234 등)이라 받는 쪽 다음 번호로 붙인다.
  if (fromId === UNSORTED_ID) return uploadFiles.placePhoto(tabDir(toId), path.join(UNSORTED_DIR, path.basename(name)));
  // 실착 사진(착용·인스타 썸네일)은 받는 상품에 썸네일이 없으면 바로 그 상품의 인스타·후루츠 썸네일이 된다.
  if (toId !== UNSORTED_ID && toId !== TAGS_ID && uploadFiles.isWorn(name)) {
    return photosM.moveWornPhoto(tabDir(fromId), path.basename(name), tabDir(toId));
  }
  return uploadFiles.movePhoto(tabDir(fromId), path.basename(name), photoDir(toId));
});

ipcMain.handle("files-add", (event, id, paths) => uploadFiles.addPhotos(tabDir(id), paths));

// 사진 블럭의 ✕: 바로 지우지 않고 휴지통으로 보낸다(되살릴 수 있게). 번호 사진이면 남은 번호를 다시 매긴다.
ipcMain.handle("files-delete-photo", async (event, id, name) => {
  const dir = photoDir(id);
  const p = path.join(dir, path.basename(name));
  if (!fs.existsSync(p)) return false;
  await shell.trashItem(p);
  if (id !== UNSORTED_ID && id !== TAGS_ID && /^\d+\.[^.]+$/.test(path.basename(name))) uploadFiles.compactNumbers(dir);
  return true;
});

ipcMain.handle("files-open-photo", (event, id, name) => shell.openPath(path.join(photoDir(id), path.basename(name))));

ipcMain.handle("files-open-folder", (event, id) => shell.openPath(tabDir(id)));

ipcMain.handle("files-finish", (event, id) => {
  const item = tabItem(id);
  if (item.uploadFolder) uploadFiles.finishProduct(UPLOAD_ROOT, UPLOAD_DONE_ROOT, item.uploadFolder);
  updateItem(mainM.DB_FILE, id, { uploadFinishedAt: new Date().toISOString() });
  return true;
});

Object.assign(module.exports, { TAGS_DIR, UNSORTED_DIR, UPLOAD_DONE_ROOT, UPLOAD_ROOT, assignName, folderDir, isTabItem, notifyFilesWindow, saveListing, tabDir, tabItem });
