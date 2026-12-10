// inventory-app/ipc/photos.js - main.js에서 나눈 부분
const { app, BrowserWindow, ipcMain, shell, nativeImage } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const { updateItem, loadItems } = require("../store");
const uploadFiles = require("../upload-files");
const photoSort = require("../photo-sort");
const photoshop = require("../photoshop");
const cutoutMeasure = require("../cutout-measure");
const { runClaude } = require("../claude-runner");
const { execFile } = require("node:child_process");

const appState = require("../app-state");
const mainM = require("../main");
const filesM = require("./files");
const uploadM = require("./upload");

// ───────── 2단계: Claude가 사진 분류 / 실측 읽기 / 제품명 제안 ─────────

function setJob(patch) {
  appState.sortJob = { ...(appState.sortJob || {}), ...patch };
  filesM.notifyFilesWindow();
}

// 상품별 작업(소재·실측 읽기) 실패 이유를 상품에 남긴다. 업로드 실패처럼 오른쪽 정보 칸에 상자로 뜨고,
// 같은 작업이 성공하거나 사용자가 닫으면 지운다.
function setTaskError(id, kind, message) {
  const item = loadItems(mainM.DB_FILE).find((i) => i.id === id);
  if (!item) return;
  const errs = { ...(item.taskErrors || {}) };
  if (message) errs[kind] = { message, at: Date.now() };
  else delete errs[kind];
  updateItem(mainM.DB_FILE, id, { taskErrors: errs });
}
// 작업 본문을 감싸서: 실패(던진 오류)면 이유를 상품에 남기고, 성공하면 지난 실패를 지운다.
async function productTask(id, kind, fn) {
  try {
    const msg = await fn();
    setTaskError(id, kind, null);
    return msg;
  } catch (e) {
    setTaskError(id, kind, e.message);
    throw e;
  }
}
ipcMain.handle("files-clear-task-error", (event, id, kind) => {
  setTaskError(id, kind, null);
  filesM.notifyFilesWindow();
  return true;
});

function sips(src, out, max) {
  return new Promise((resolve, reject) =>
    execFile("/usr/bin/sips", ["-Z", String(max), "-s", "format", "jpeg", src, "--out", out], (e) => (e ? reject(e) : resolve()))
  );
}

async function download(url, out) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  fs.writeFileSync(out, Buffer.from(await r.arrayBuffer()));
}

// 실착(3:4) 사진을 흰 정사각형 가운데에 넣어 후루츠 썸네일(1:1)을 만든다 - 기존 후루츠 썸네일과 같은 방식
// (예: 3024×4032 → 4032×4032, 좌우 흰 여백). HEIC는 sips로 JPEG로 바꾼 뒤, 사진 방향(EXIF)은
// 브라우저 엔진이 바로잡게 숨은 창의 캔버스에서 그린다.
async function makeSquareThumb(src, out) {
  const tmp = path.join(app.getPath("temp"), `sq-${Date.now()}.jpg`);
  await new Promise((resolve, reject) =>
    execFile("/usr/bin/sips", ["-s", "format", "jpeg", "-s", "formatOptions", "100", src, "--out", tmp], (e) => (e ? reject(e) : resolve()))
  );
  const win = new BrowserWindow({ show: false, webPreferences: { offscreen: true } });
  try {
    await win.loadURL("data:text/html,<html></html>");
    const dataUrl = "data:image/jpeg;base64," + fs.readFileSync(tmp).toString("base64");
    const result = await win.webContents.executeJavaScript(`new Promise((ok, fail) => {
      const img = new Image();
      img.onload = () => {
        const s = Math.max(img.naturalWidth, img.naturalHeight);
        const c = document.createElement("canvas"); c.width = s; c.height = s;
        const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, s, s);
        g.drawImage(img, (s - img.naturalWidth) / 2, (s - img.naturalHeight) / 2);
        ok(c.toDataURL("image/jpeg", 0.95));
      };
      img.onerror = () => fail(new Error("사진을 읽지 못했어요"));
      img.src = ${JSON.stringify(dataUrl)};
    })`);
    fs.writeFileSync(out, Buffer.from(result.split(",")[1], "base64"));
  } finally {
    win.destroy();
    fs.rmSync(tmp, { force: true });
  }
}

// 실착 사진이 들어오면: 인스타 썸네일이 아직 없으면 그 사진을 인스타 썸네일(JPEG)로 두고,
// 후루츠 썸네일(1:1)도 같이 만든다. 이미 썸네일이 있으면 그냥 "착용.jpg"로 둔다.
async function placeWornPhoto(dir, src) {
  const has = (name) => uploadFiles.listPhotos(dir).thumbs.some((n) => n.replace(/\.[^.]+$/, "").normalize("NFC") === name);
  if (has("인스타 썸네일")) return uploadFiles.placePhoto(dir, src, "착용");
  const insta = path.join(dir, "인스타 썸네일.jpg");
  if (/\.jpe?g$/i.test(src)) fs.renameSync(src, insta);
  else {
    await new Promise((resolve, reject) =>
      execFile("/usr/bin/sips", ["-s", "format", "jpeg", "-s", "formatOptions", "high", src, "--out", insta], (e) => (e ? reject(e) : resolve()))
    );
    fs.rmSync(src, { force: true });
  }
  if (!has("후루츠 썸네일")) await makeSquareThumb(insta, path.join(dir, "후루츠 썸네일.jpg"));
  return "인스타 썸네일.jpg";
}

// 실착 사진을 다른 상품으로 옮긴다. 받는 쪽은 썸네일이 없으면 썸네일이 된다.
// 보내는 쪽에서 인스타 썸네일이 빠졌으면, 그 사진으로 만든 후루츠 썸네일은 휴지통으로 보내고
// 남은 착용 사진이 있으면 그걸로 썸네일을 다시 만든다.
async function moveWornPhoto(fromDir, name, toDir) {
  if (fromDir === toDir) return name;
  const base = (n) => path.parse(n).name.normalize("NFC");
  const wasThumb = base(name) === "인스타 썸네일";
  const saved = await placeWornPhoto(toDir, path.join(fromDir, name));
  if (wasThumb) {
    const { thumbs, others } = uploadFiles.listPhotos(fromDir);
    for (const n of thumbs) if (base(n) === "후루츠 썸네일") await shell.trashItem(path.join(fromDir, n));
    const next = others.find(uploadFiles.isWorn);
    if (next) await placeWornPhoto(fromDir, path.join(fromDir, next));
  }
  return saved;
}

// 탭의 '실착' 칸: 그 제품의 실착 사진으로 바로 인스타 썸네일 + 후루츠 썸네일(1:1)을 만든다(Claude 없음).
// replace면 기존 썸네일 두 장은 휴지통으로 보내고 새로 만든다. 두 번째 사진부터는 착용.jpg.
ipcMain.handle("files-add-worn", async (event, id, paths, replace) => {
  const dir = filesM.tabDir(id);
  const imgs = paths.filter((p) => uploadFiles.isImage(path.basename(p)));
  if (!imgs.length) throw new Error("사진 파일이 없어요.");
  if (replace) {
    for (const n of uploadFiles.listPhotos(dir).thumbs) await shell.trashItem(path.join(dir, n));
  }
  const tmpDir = fs.mkdtempSync(path.join(app.getPath("temp"), "worn-"));
  try {
    const out = [];
    for (const src of imgs) {
      const copy = path.join(tmpDir, path.basename(src));
      fs.copyFileSync(src, copy);
      out.push(await placeWornPhoto(dir, copy));
    }
    return out;
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// 탭의 '실측' 칸: 사진을 실측.jpg로 넣고, Claude가 그 사진만 보고 사이즈 줄을 만든다.
const MEASURE_SCHEMA = {
  type: "object",
  properties: { size: { type: ["string", "null"] }, problem: { type: ["string", "null"] } },
  required: ["size", "problem"],
};

ipcMain.handle("files-add-measure", (event, id, paths) => {
  const dir = filesM.tabDir(id);
  const imgs = paths.filter((p) => uploadFiles.isImage(path.basename(p)));
  if (!imgs.length) throw new Error("사진 파일이 없어요.");
  const placed = imgs.map((src) => {
    const tmp = path.join(app.getPath("temp"), `m-${Date.now()}-${path.basename(src)}`);
    fs.copyFileSync(src, tmp);
    return uploadFiles.placePhoto(dir, tmp, "실측");
  });
  const item = filesM.tabItem(id);
  return startTask(`${item.uploadFolder} 실측 읽는 중…`, () => productTask(id, "실측 읽기", async () => {
    const runDir = path.join(app.getPath("userData"), "measure-runs", String(Date.now()));
    fs.mkdirSync(runDir, { recursive: true });
    try {
      const files = [];
      for (const [k, n] of placed.entries()) {
        const f = `m${k + 1}.jpg`;
        await sips(path.join(dir, n), path.join(runDir, f), 2000);
        files.push(f);
      }
      const current = uploadFiles.readListing(dir, item.uploadFolder);
      const prompt = [
        `옷 실측 사진 ${files.join(", ")} 을 Read로 보고(여러 장이면 동시에 열어) 사이즈 줄 하나를 만들어. 결과는 JSON으로만.`,
        "실측 사진은 줄자를 대고 찍었거나 치수를 손글씨/메모로 적은 사진이야. 보이는 숫자만 쓰고, 안 읽히는 건 지어내지 마.",
        "형식: 상의 `M (어깨 46.5 / 가슴 55 / 소매 66.5 / 총장 68)`, 바지 `30 (허리 40.5 / 밑위 24 / 허벅지 27 / 총장 100 / 밑단 17.5)`. 래글런 소매면 `소매 74.5(래글런)`.",
        "손글씨 메모에 항목 이름 없이 숫자만 세로로 적혀 있으면 적은 순서는 상의 어깨→소매→가슴→총장(→밑단), 바지 허리→밑위→허벅지→총장→밑단이야. (상의는 소매가 가슴보다 먼저! 양식 순서와 다르니 이름을 맞춰서 옮겨.) 어깨가 없는 옷(래글런 등)은 앞의 어깨만 빠져.",
        `맨 앞 사이즈 표기는 사진에 있으면 그걸, 없으면 지금 사이즈 줄(${current.size || "없음"})이나 메루카리 제목(${item.title})에서 가져와. 그래도 없으면 숫자 괄호 부분만.`,
        "숫자를 하나도 못 읽으면 size는 null, problem에 이유.",
      ].join("\n");
      const { output } = await runClaude({ prompt, cwd: runDir, schema: MEASURE_SCHEMA });
      // 숫자가 하나도 없는 답(예: "M"만)은 실측을 못 읽은 것으로 보고 저장하지 않는다.
      if (!output.size || !/\d/.test(output.size.replace(/^\S+\s*/, ""))) {
        throw new Error(`${item.uploadFolder}: 실측 숫자를 못 읽었어요${output.problem ? ` (${output.problem})` : ""}. 다시 넣어보거나 직접 입력해주세요.`);
      }
      filesM.saveListing(id, { size: output.size });
      return `${item.uploadFolder} 실측: ${output.size}`;
    } finally {
      fs.rmSync(runDir, { recursive: true, force: true });
    }
  }));
});

ipcMain.handle("files-make-fruits-thumb", async (event, id) => {
  const dir = filesM.tabDir(id);
  const insta = uploadFiles.listPhotos(dir).thumbs.find((n) => n.replace(/\.[^.]+$/, "").normalize("NFC") === "인스타 썸네일");
  if (!insta) throw new Error("인스타 썸네일(실착 사진)이 없어요.");
  await makeSquareThumb(path.join(dir, insta), path.join(dir, "후루츠 썸네일.jpg"));
  return true;
});

// 태그 사진 칸에 떨군 사진: 원본은 두고 보관함에 복사만 한다.
ipcMain.handle("files-add-tags", (event, paths) => {
  fs.mkdirSync(filesM.TAGS_DIR, { recursive: true });
  let n = 0;
  for (const src of paths) {
    if (!uploadFiles.isImage(path.basename(src))) continue;
    let target = path.join(filesM.TAGS_DIR, path.basename(src));
    for (let i = 2; fs.existsSync(target); i++) {
      const { name, ext } = path.parse(src);
      target = path.join(filesM.TAGS_DIR, `${name} ${i}${ext}`);
    }
    fs.copyFileSync(src, target);
    n++;
  }
  filesM.notifyFilesWindow();
  return n;
});

ipcMain.handle("files-read-materials", (event, id) => startMaterialRead(id));

// 제품 폴더의 소재 라벨 사진(소재.jpg, 소재 2.jpg …)을 Claude가 읽어 소재 칸을 채운다.
// 사용자가 직접 고친 소재(uploadMaterialsAuto가 false)는 덮어쓰지 않는다.
const MATERIAL_SCHEMA = {
  type: "object",
  properties: { lines: { type: "array", items: { type: "string" } }, problem: { type: ["string", "null"] } },
  required: ["lines", "problem"],
};

// 다른 작업 중에 태그를 넣으면 버리지 않고 줄 세워 뒀다가, 앞 작업이 끝나는 대로 차례로 읽는다.
const materialQueue = [];
function drainMaterialQueue() {
  while (materialQueue.length && !(appState.sortJob && appState.sortJob.running)) {
    const next = materialQueue.shift();
    try {
      startMaterialRead(next);
    } catch (e) {
      // 그 사이 라벨 사진이 지워졌거나 제품이 빠진 경우 - 다음 것으로
    }
  }
}

function startMaterialRead(id) {
  const item = filesM.tabItem(id);
  const dir = filesM.tabDir(id);
  const labels = fs.readdirSync(dir).filter((n) => uploadFiles.isImage(n) && n.normalize("NFC").startsWith("소재"));
  if (!labels.length) throw new Error("이 제품에 소재 라벨 사진이 없어요.");
  if (appState.sortJob && appState.sortJob.running) {
    if (!materialQueue.includes(id)) materialQueue.push(id);
    return "queued";
  }
  return startTask(`${item.uploadFolder} 소재 읽는 중…`, () => productTask(id, "소재 읽기", async () => {
    const runDir = path.join(app.getPath("userData"), "material-runs", String(Date.now()));
    fs.mkdirSync(runDir, { recursive: true });
    try {
      const files = [];
      for (const [k, n] of labels.entries()) {
        const f = `t${k + 1}.jpg`;
        await sips(path.join(dir, n), path.join(runDir, f), 2000);
        files.push(f);
      }
      const prompt = [
        `옷의 세탁·소재 라벨 사진 ${files.join(", ")} 을 Read로 보고 소재(혼용률) 줄을 만들어. 결과는 JSON으로만.`,
        "lines: 앞의 '·' 없이 한 줄씩. 일본어·영어 소재명은 한국어로(表地=겉감, 裏地=안감, 綿=면, ポリエステル=폴리에스터, ポリウレタン=폴리우레탄, ナイロン=나일론, 毛=울, 牛革=소가죽, レーヨン=레이온, アクリル=아크릴, リブ部分=립, 別生地=배색 등). 부위 이름은 '립', '배색'처럼 짧게(립 부분 X).",
        "부위가 나뉘면(겉감/안감/립/배색 등) 부위마다 한 줄에 성분을 이어서: `겉감 면 97% 폴리우레탄 3%`.",
        "부위 이름 없이 번호로만 나뉘면(FABRIC 1/2, TESSUTO 1/2, 素材1/2, 面料1/2) 번호마다 한 줄: `원단1 울 100%`, `원단2 비스코스 65% 나일론 35%`. 어느 부위인지 추측하지 마. 합이 100%인 묶음이 둘 이상이면 절대 한 목록으로 섞지 마.",
        "부위가 안 나뉘면 성분마다 한 줄, 부위 이름 없이: `면 97%`, `폴리우레탄 3%`. 성분 이름은 줄이지 마.",
        "소재 표시가 안 보이거나 숫자가 안 읽히면 지어내지 말고 lines는 빈 배열, problem에 이유.",
      ].join("\n");
      const { output } = await runClaude({ prompt, cwd: runDir, schema: MATERIAL_SCHEMA });
      const cleaned = photoSort.cleanMaterials({ materials: [{ productId: id, lines: output.lines || [] }] }, [id]);
      if (!cleaned.length) throw new Error(`${item.uploadFolder}: 소재를 못 읽었어요${output.problem ? ` (${output.problem})` : ""}. 라벨을 다시 찍어 넣거나 직접 입력해주세요.`);
      const fresh = filesM.tabItem(id);
      const current = uploadFiles.readListing(dir, fresh.uploadFolder);
      const existing = current.hasTxt ? current.materials : fresh.uploadMaterials || [];
      if (existing.length && fresh.uploadMaterialsAuto === false) {
        return `${fresh.uploadFolder}: 직접 쓴 소재가 있어서 안 바꿨어요. 읽은 값: ${cleaned[0].lines.join(" / ")}`;
      }
      filesM.saveListing(id, { materials: cleaned[0].lines });
      updateItem(mainM.DB_FILE, id, { uploadMaterialsAuto: true });
      return `${fresh.uploadFolder} 소재: ${cleaned[0].lines.join(" / ")}`;
    } finally {
      fs.rmSync(runDir, { recursive: true, force: true });
    }
  }));
}

// 파인더에서 "한꺼번에 넣기" 칸에 떨군 사진: 원본은 그대로 두고 미분류 보관함에 복사한 뒤 분류를 시작한다.
ipcMain.handle("files-add-unsorted", (event, paths) => {
  fs.mkdirSync(filesM.UNSORTED_DIR, { recursive: true });
  let n = 0;
  for (const src of paths) {
    if (!uploadFiles.isImage(path.basename(src))) continue;
    let target = path.join(filesM.UNSORTED_DIR, path.basename(src));
    for (let i = 2; fs.existsSync(target); i++) {
      const { name, ext } = path.parse(src);
      target = path.join(filesM.UNSORTED_DIR, `${name} ${i}${ext}`);
    }
    fs.copyFileSync(src, target);
    n++;
  }
  filesM.notifyFilesWindow();
  if (n) startSortJob();
  return n;
});

ipcMain.handle("files-sort", () => startSortJob());
ipcMain.handle("files-suggest-names", () => startSortJob({ namesOnly: true }));

// Claude/포토샵 작업은 한 번에 하나만. 진행 상황은 파일 관리 창 왼쪽에 뜬다.
function startTask(message, fn) {
  if (appState.sortJob && appState.sortJob.running) throw new Error("다른 작업이 진행 중이에요. 끝나고 다시 눌러주세요.");
  setJob({ running: true, message, startedAt: Date.now(), error: null });
  fn()
    .then((msg) => setJob({ running: false, message: msg, finishedAt: Date.now() }))
    .catch((e) => setJob({ running: false, error: e.message, message: null, finishedAt: Date.now() }))
    .finally(() => setImmediate(drainMaterialQueue));
  return true;
}

function selectedTabs(ids) {
  const items = loadItems(mainM.DB_FILE).filter((i) => ids.includes(i.id) && filesM.isTabItem(i));
  const noFolder = items.filter((i) => !filesM.folderDir(i) || !fs.existsSync(filesM.folderDir(i)));
  if (noFolder.length) throw new Error(`제품명(폴더)이 없는 제품이 있어요: ${noFolder.map((i) => i.title).join(", ").slice(0, 60)}`);
  return items;
}

// 포토샵 배경 제작(선택 없음): 지금 포토샵에 열린 사진 전부에 배경 레이어를 깐다.
ipcMain.handle("files-ps-background", () => {
  return startTask("포토샵 사진에 배경 까는 중…", async () => {
    const [made, skipped, errs] = (await photoshop.runJsx(photoshop.backgroundOpenJsx())).split("|");
    if (!Number(made) && !Number(skipped) && !errs) return "포토샵에 열린 사진이 없어요.";
    return `배경 ${made}장 깔았어요${Number(skipped) ? ` (이미 있던 ${skipped}장 건너뜀)` : ""}. 앞·뒤 누끼를 따고 '크기 조정'을 눌러주세요.${errs ? ` 오류: ${errs}` : ""}`;
  });
});

// 일괄 저장: 포토샵에 열린 문서를 전부 JPEG(품질 12)로 저장한다.
//  - 제품 폴더에서 연 사진은 그 폴더에 그대로(N.jpg, 번호 없던 건 다음 번호) 저장
//  - 그 밖의 사진(에어드롭 등)은 미분류에 저장하고 닫은 뒤, Claude가 제품별로 나눈다
ipcMain.handle("files-ps-saveall", async () => {
  const docs = await photoshop.openDocPaths();
  if (!docs.length) throw new Error("포토샵에 열린 사진이 없어요.");
  const items = loadItems(mainM.DB_FILE).filter((i) => filesM.isTabItem(i) && filesM.folderDir(i) && fs.existsSync(filesM.folderDir(i)));
  fs.mkdirSync(filesM.UNSORTED_DIR, { recursive: true });
  const jobs = [];
  const nextNo = new Map();
  const takenUnsorted = new Set();
  for (const src of docs) {
    const d = path.dirname(src);
    const owner = items.find((i) => d === filesM.folderDir(i) || d === path.join(filesM.folderDir(i), "원본"));
    if (owner) {
      const dir = filesM.folderDir(owner);
      const m = /^(\d+)\.[^.]+$/.exec(path.basename(src));
      let n;
      if (m) n = Number(m[1]);
      else {
        if (!nextNo.has(dir)) {
          const nums = uploadFiles.listPhotos(dir).numbered.map((x) => parseInt(x, 10));
          nextNo.set(dir, (nums.length ? Math.max(...nums) : 0) + 1);
        }
        n = nextNo.get(dir);
        nextNo.set(dir, n + 1);
      }
      jobs.push({ src, out: path.join(dir, `${n}.jpg`), fit: null, dir });
    } else {
      let base = path.parse(src).name;
      let out = path.join(filesM.UNSORTED_DIR, `${base}.jpg`);
      for (let k = 2; fs.existsSync(out) || takenUnsorted.has(out); k++) out = path.join(filesM.UNSORTED_DIR, `${base} ${k}.jpg`);
      takenUnsorted.add(out);
      jobs.push({ src, out, fit: null, close: true });
    }
  }
  return startTask(`포토샵 사진 ${jobs.length}장 저장하는 중…`, async () => {
    for (const j of jobs) {
      if (j.dir && j.src === j.out) {
        const keep = path.join(j.dir, "원본", path.basename(j.src));
        fs.mkdirSync(path.dirname(keep), { recursive: true });
        if (!fs.existsSync(keep)) fs.copyFileSync(j.src, keep);
      }
    }
    const [saved, errs] = (await photoshop.runJsx(photoshop.fitAndSaveJsx(jobs.map(({ src, out, fit, close }) => ({ src, out, fit, close }))))).split("|");
    for (const j of jobs) {
      if (j.dir && j.src !== j.out && path.dirname(j.src) === j.dir && fs.existsSync(j.out) && fs.existsSync(j.src)) {
        fs.mkdirSync(path.join(j.dir, "원본"), { recursive: true });
        fs.renameSync(j.src, path.join(j.dir, "원본", path.basename(j.src)));
      }
    }
    const inFolder = jobs.filter((j) => j.dir).length;
    const toSort = jobs.filter((j) => !j.dir && fs.existsSync(j.out)).length;
    let msg = `저장 ${saved ? saved.split(",").length : 0}장 (제품 폴더 ${inFolder}, 미분류 ${toSort})${errs ? ` · 오류: ${errs}` : ""}`;
    if (toSort) {
      setJob({ message: `저장 끝. 미분류 ${toSort}장 Claude가 나누는 중…` });
      msg += ` · ${await runSortJob({ namesOnly: false })}`;
    }
    return msg;
  });
});

// 크기 조정(선택 없음): 포토샵에 열린 사진 중 누끼(레이어 마스크, 또는 지우고 남은 투명 부분)를 딴 것만 종류별 비율로 가운데 맞춘다.
// 종류는 제품 폴더에서 연 사진이면 제품명으로, 아니면 Claude가 사진을 보고 정한다. 저장은 '일괄 저장'.
const KIND_SCHEMA = {
  type: "object",
  properties: {
    kinds: {
      type: "array",
      items: {
        type: "object",
        properties: { file: { type: "string" }, kind: { type: "string", enum: ["jacket", "hooded", "coat", "pants", "shoes"] } },
        required: ["file", "kind"],
      },
    },
  },
  required: ["kinds"],
};

ipcMain.handle("files-ps-fit", () => {
  return startTask("누끼 딴 사진 찾는 중…", async () => {
    const info = await photoshop.runJsx(photoshop.docsInfoJsx());
    const docs = info
      ? info.split("\n").map((l) => {
          const [index, p, mask, name, w, h] = l.split("\t");
          return { index: Number(index), path: (p || "").normalize("NFC"), masked: mask === "1", name, W: Number(w), H: Number(h) };
        })
      : [];
    if (!docs.length) return "포토샵에 열린 사진이 없어요.";
    const masked = docs.filter((d) => d.masked);
    if (!masked.length) return "누끼 딴 사진이 없어요. 레이어 1에서 배경을 지우거나 마스크를 씌운 사진만 맞춰요.";

    const items = loadItems(mainM.DB_FILE).filter((i) => filesM.isTabItem(i) && filesM.folderDir(i));
    const unknown = [];
    for (const d of masked) {
      const dir = d.path ? path.dirname(d.path) : "";
      const owner = items.find((i) => dir === filesM.folderDir(i) || dir === path.join(filesM.folderDir(i), "원본"));
      if (owner) d.kind = photoshop.fitKind(owner.uploadFolder);
      else unknown.push(d);
    }
    if (unknown.length) {
      setJob({ message: `사진 ${unknown.length}장 옷 종류 보는 중…` });
      const runDir = path.join(app.getPath("userData"), "fit-runs", String(Date.now()));
      fs.mkdirSync(runDir, { recursive: true });
      try {
        await photoshop.runJsx(photoshop.previewJsx(unknown.map((d, k) => ({ index: d.index, out: path.join(runDir, `d${k + 1}.jpg`) }))));
        const files = unknown.map((d, k) => `d${k + 1}.jpg`);
        const { output } = await runClaude({
          prompt: `옷 사진 ${files.join(", ")} 을 Read로 보고 각각 종류를 골라. jacket=자켓·블루종·베스트·셔츠 등 상의, hooded=후드 달린 상의, coat=엉덩이 아래로 내려오는 코트·파카·트렌치, pants=바지, shoes=신발. JSON으로만 답해.`,
          cwd: runDir,
          schema: KIND_SCHEMA,
          model: "haiku",
        });
        for (const [k, d] of unknown.entries()) {
          const r = (output.kinds || []).find((x) => x.file === files[k]);
          d.kind = r ? r.kind : "jacket";
        }
      } finally {
        fs.rmSync(runDir, { recursive: true, force: true });
      }
    }
    // 누끼를 투명 PNG로 뽑아 실제 픽셀로 재고(끈 빼기, 후드는 어깨선부터), 그 범위로 맞춘다.
    setJob({ message: `사진 ${masked.length}장 크기 재는 중…` });
    const alphaDir = path.join(app.getPath("userData"), "fit-runs", `a${Date.now()}`);
    fs.mkdirSync(alphaDir, { recursive: true });
    let ok, errs;
    const detail = [];
    try {
      await photoshop.runJsx(photoshop.alphaExportJsx(masked.map((d, k) => ({ index: d.index, out: path.join(alphaDir, `a${k}.png`) }))));
      const jobs = [];
      for (const [k, d] of masked.entries()) {
        const img = nativeImage.createFromPath(path.join(alphaDir, `a${k}.png`));
        const { width, height } = img.getSize();
        const bgra = img.toBitmap();
        const alpha = new Uint8Array(width * height);
        for (let p = 0; p < width * height; p++) alpha[p] = bgra[p * 4 + 3];
        const r = cutoutMeasure.analyzeAlpha(alpha, width, height);
        if (!r) continue;
        if (cutoutMeasure.isDetailShot(r)) {
          detail.push(d.name.replace(/\.[^.]+$/, ""));
          continue;
        }
        const scale = cutoutMeasure.areaScale(d.kind, r);
        jobs.push({ index: d.index, region: [r.x0, r.y0, r.x1, r.y1], scale });
      }
      setJob({ message: `사진 ${jobs.length}장 크기 맞추는 중…` });
      if (jobs.length) [ok, errs] = (await photoshop.runJsx(photoshop.fitRegionJsx(jobs))).split("|");
      else [ok, errs] = [0, ""];
    } finally {
      fs.rmSync(alphaDir, { recursive: true, force: true });
    }
    const kinds = masked
      .filter((d) => !detail.includes(d.name.replace(/\.[^.]+$/, "")))
      .map((d) => `${d.name.replace(/\.[^.]+$/, "")}=${photoshop.FIT_LABEL[d.kind]}`)
      .join(", ");
    const skipped = detail.length ? ` 디테일컷 ${detail.length}장은 건너뜀 (${detail.join(", ")}).` : "";
    return `${ok}장 맞췄어요${kinds ? ` (${kinds})` : ""}.${skipped} 확인하고 '일괄 저장'을 눌러주세요.${errs ? ` 오류: ${errs}` : ""}`;
  });
});

function startSortJob(opts = {}) {
  if (appState.sortJob && appState.sortJob.running) return false;
  setJob({ running: true, namesOnly: !!opts.namesOnly, message: opts.namesOnly ? "제품명 짓는 중…" : "사진 정리 준비 중…", startedAt: Date.now(), error: null });
  runSortJob(opts)
    .then((message) => setJob({ running: false, message, finishedAt: Date.now() }))
    .catch((e) => setJob({ running: false, error: e.message, message: null, finishedAt: Date.now() }));
  return true;
}

const SORT_BATCH = 20;

// 실착 사진들과 옷 상품들의 앞면을 크게(1600) 놓고 상품 배정을 다시 정해 output.photos를 고친다. 든 비용을 돌려준다.
async function recheckWorn({ wornCheck, output, shown, photoMap, runDir }) {
  const hasThumb = (dir) => uploadFiles.listPhotos(dir).thumbs.some((n) => path.parse(n).name.normalize("NFC") === "인스타 썸네일");
  const products = [];
  for (const i of shown) {
    const dir = filesM.folderDir(i);
    if (!dir || !fs.existsSync(dir)) continue;
    // 신발은 후보에서 뺀다. 단 제품명이 잘못 지어졌을 수 있어서, 옷 실측(허리·가슴 등)이 있으면 옷으로 본다.
    const size = `${i.uploadSize || ""} ${output.measurements.filter((m) => m.productId === i.id).map((m) => m.size).join(" ")}`;
    if (photoshop.fitKind(i.uploadFolder) === "shoes" && !/허리|가슴|어깨|총장/.test(size)) continue;
    // 이미 썸네일이 있는 상품은 이번에 실착 사진이 배정된 경우에만 후보에 넣는다.
    if (hasThumb(dir) && !wornCheck.assigned.includes(i.id)) continue;
    const front = uploadFiles.listPhotos(dir).numbered[0];
    const p = { id: i.id, folder: i.uploadFolder, image: null };
    if (front) {
      p.image = `front-${i.id}.jpg`;
      await sips(path.join(dir, front), path.join(runDir, p.image), 1600);
    } else if (fs.existsSync(path.join(runDir, "merc", `${i.id}.jpg`))) p.image = `merc/${i.id}.jpg`;
    if (p.image) products.push(p);
  }
  if (products.length < 2) return 0;
  const photos = [];
  for (const f of wornCheck.photos) {
    await sips(path.join(filesM.UNSORTED_DIR, photoMap.get(f)), path.join(runDir, `worn-${f}`), 1600);
    photos.push(`worn-${f}`);
  }
  const r = await runClaude({ prompt: photoSort.buildWornPrompt({ products, photos }), cwd: runDir, schema: photoSort.WORN_SCHEMA });
  const answer = ((r.output && r.output.photos) || []).map((x) => ({ ...x, file: String(x.file).replace(/^worn-/, "") }));
  output.photos = photoSort.applyWornRecheck(output.photos, answer, { photos: wornCheck.photos, validIds: products.map((p) => p.id) });
  return r.costUsd || 0;
}

async function runSortJob({ namesOnly }) {
  const items = loadItems(mainM.DB_FILE).filter(filesM.isTabItem);
  if (!items.length) return "업로드전 상품이 없어요.";
  const unsortedFiles = namesOnly ? [] : (fs.existsSync(filesM.UNSORTED_DIR) ? fs.readdirSync(filesM.UNSORTED_DIR).filter(uploadFiles.isImage).sort() : []);
  const noName = items.filter((i) => !i.uploadFolder);
  if (namesOnly && !noName.length) return "제품명이 없는 상품이 없어요.";
  if (!namesOnly && !unsortedFiles.length) return "정리할 사진이 없어요.";

  // Claude에게 보여줄 작은 사본들(원본 2~12MB를 그대로 읽히면 느리고 비싸다)
  const runDir = path.join(app.getPath("userData"), "sort-runs", String(Date.now()));
  fs.mkdirSync(path.join(runDir, "merc"), { recursive: true });
  fs.mkdirSync(path.join(runDir, "known"), { recursive: true });
  // 제품명만 지을 땐 이름 없는 상품만 보여준다.
  const shown = namesOnly ? noName : items;
  // 참고 사진(메루카리 사진·이미 정리된 앞면)은 작게 줄여 캐시해 두고 동시에 준비한다 - 매번 받고
  // 줄이느라 걸리던 시간을 없앤다. 메루카리 사진은 안 바뀌고, 앞면은 파일이 바뀌면 다시 만든다.
  const REF = path.join(app.getPath("userData"), "ref-cache");
  fs.mkdirSync(REF, { recursive: true });
  // 제품명 브랜드는 메루카리 브랜드 태그를 따른다 - 안 읽은 상품은 먼저 읽는다.
  if (shown.some((i) => !i.uploadFolder && typeof i.mercariBrand !== "string")) {
    setJob({ message: "메루카리 브랜드 확인 중…" });
    for (const i of shown) if (!i.uploadFolder) await uploadM.ensureMercariBrand(i);
  }
  const products = await Promise.all(
    shown.map(async (i) => {
      const p = { id: i.id, mercariTitle: i.title, mercariBrand: i.mercariBrand || "", folder: i.uploadFolder || null, mercImage: "(없음)", knownImage: null };
      const mercCache = path.join(REF, `${i.id}-merc.jpg`);
      try {
        if (!fs.existsSync(mercCache)) {
          const raw = path.join(REF, `${i.id}-merc-raw`);
          await download(i.imageUrl, raw);
          await sips(raw, mercCache, 512);
          fs.rmSync(raw, { force: true });
        }
        fs.copyFileSync(mercCache, path.join(runDir, "merc", `${i.id}.jpg`));
        p.mercImage = `merc/${i.id}.jpg`;
      } catch (e) {}
      const dir = filesM.folderDir(i);
      const front = dir && fs.existsSync(dir) ? uploadFiles.listPhotos(dir).numbered[0] : null;
      if (front) {
        const st = fs.statSync(path.join(dir, front));
        const knownCache = path.join(REF, `${i.id}-front-${Math.round(st.mtimeMs)}-${st.size}.jpg`);
        try {
          if (!fs.existsSync(knownCache)) await sips(path.join(dir, front), knownCache, 512);
          fs.copyFileSync(knownCache, path.join(runDir, "known", `${i.id}.jpg`));
          p.knownImage = `known/${i.id}.jpg`;
        } catch (e) {}
      }
      return p;
    })
  );
  setJob({ message: namesOnly ? "제품명 짓는 중…" : `사진 ${unsortedFiles.length}장 보는 중…` });
  const photoMap = new Map(); // p001.jpg -> 원본 파일 이름
  unsortedFiles.forEach((f, idx) => photoMap.set(`p${String(idx + 1).padStart(3, "0")}.jpg`, f));
  await Promise.all([...photoMap].map(([short, f]) => sips(path.join(filesM.UNSORTED_DIR, f), path.join(runDir, short), 768)));
  const nameExamples = [
    ...loadItems(mainM.DB_FILE).map((i) => i.uploadFolder).filter(Boolean),
    ...(fs.existsSync(filesM.UPLOAD_DONE_ROOT) ? fs.readdirSync(filesM.UPLOAD_DONE_ROOT).map((n) => n.normalize("NFC")) : []),
  ].filter((n, k, a) => !n.startsWith(".") && a.indexOf(n) === k);

  // 사진이 많으면 한 번에 다 보내지 않고 SORT_BATCH장씩 나눠 묻는다(104장을 한 번에 보내니 실패했다).
  const shorts = [...photoMap.keys()];
  const batches = [];
  for (let k = 0; k < Math.max(shorts.length, 1); k += SORT_BATCH) batches.push(shorts.slice(k, k + SORT_BATCH));
  const output = { names: [], photos: [], measurements: [], materials: [] };
  let costUsd = 0;
  const batchErrs = [];
  for (const [b, chunk] of batches.entries()) {
    if (batches.length > 1) setJob({ message: `사진 ${shorts.length}장 보는 중… (${b + 1}/${batches.length})` });
    try {
      const prompt = photoSort.buildPrompt({ products, photos: chunk, nameExamples });
      const r = await runClaude({ prompt, cwd: runDir, schema: photoSort.SCHEMA });
      for (const key of Object.keys(output)) {
        const list = (r.output && r.output[key]) || [];
        // 제품명은 먼저 나온 것만 쓴다(묶음마다 다르게 지어올 수 있어서).
        if (key === "names") list.forEach((n) => output.names.some((x) => x.productId === n.productId) || output.names.push(n));
        else output[key].push(...list);
      }
      costUsd += r.costUsd || 0;
    } catch (e) {
      batchErrs.push(`${b + 1}번째 묶음(${chunk.length}장): ${e.message}`);
    }
  }
  if (batchErrs.length === batches.length) throw new Error(batchErrs.join(" ; "));
  // 실착 사진이 한 상품에 여러 장 몰렸으면(비슷한 청바지끼리 헷갈린 것) 크게 다시 보여주고 한 번 더 대조한다.
  const wornCheck = photoSort.wornRecheck(output.photos, shown.map((i) => i.id));
  if (wornCheck) {
    setJob({ message: `실착 사진 ${wornCheck.photos.length}장 다시 대조하는 중…` });
    try {
      costUsd += await recheckWorn({ wornCheck, output, shown, photoMap, runDir });
    } catch (e) {
      batchErrs.push(`실착 사진 다시 대조: ${e.message}`);
    }
  }
  // 나중에 잘못 나눈 걸 되짚을 수 있게 Claude 결과를 기록해 둔다.
  try {
    fs.appendFileSync(
      path.join(app.getPath("userData"), "sort-log.jsonl"),
      JSON.stringify({ at: new Date().toISOString(), photos: Object.fromEntries(photoMap), output, costUsd }) + "\n"
    );
  } catch (e) {}

  // 1) 이름 없는 상품에 폴더 만들기(사진을 넣으려면 폴더가 먼저 있어야 한다)
  const names = photoSort.cleanNames(output, noName.map((i) => i.id));
  for (const n of names) {
    try {
      filesM.assignName(n.productId, n.name);
    } catch (e) {
      // 이름이 겹치면 건너뛴다 - 사용자가 직접 입력
    }
  }
  for (const i of noName) updateItem(mainM.DB_FILE, i.id, { uploadNameTriedAt: new Date().toISOString() });

  // 2) 사진 옮기기
  const { moves } = photoSort.planMoves(output, { validIds: items.map((i) => i.id), photos: [...photoMap.keys()] });
  let moved = 0;
  let toTags = 0;
  for (const m of moves) {
    const item = filesM.tabItem(m.productId);
    const dir = filesM.folderDir(item);
    if (!dir) continue;
    const src = path.join(filesM.UNSORTED_DIR, photoMap.get(m.file));
    if (!fs.existsSync(src)) continue;
    // 소재 라벨은 제품에 자동으로 넣지 않고 오른쪽 태그 사진 칸으로 보낸다 - 사용자가 직접 배정.
    if (m.kind === "care") {
      fs.mkdirSync(filesM.TAGS_DIR, { recursive: true });
      let t = path.join(filesM.TAGS_DIR, path.basename(src));
      for (let k = 2; fs.existsSync(t); k++) t = path.join(filesM.TAGS_DIR, `${path.parse(src).name} ${k}${path.extname(src)}`);
      fs.renameSync(src, t);
      toTags++;
      continue;
    }
    if (m.kind === "worn") await placeWornPhoto(dir, src);
    else uploadFiles.placePhoto(dir, src, photoSort.EXTRA_NAMES[m.kind]);
    moved++;
  }

  // 3) 실측 채우기 (txt가 없으면 이때 양식대로 만들어진다)
  const measured = photoSort.cleanMeasurements(output, items.map((i) => i.id));
  for (const m of measured) filesM.saveListing(m.productId, { size: m.size });

  fs.rmSync(runDir, { recursive: true, force: true });

  const left = unsortedFiles.length - moved - toTags;
  const parts = [];
  if (unsortedFiles.length) parts.push(`사진 ${moved}장 정리`);
  if (left > 0) parts.push(`${left}장은 미분류에 남김`);
  if (names.length) parts.push(`제품명 ${names.length}개 제안`);
  if (measured.length) parts.push(`실측 ${measured.length}개 입력`);
  if (toTags) parts.push(`소재 라벨 ${toTags}장은 태그 사진 칸으로`);
  if (batchErrs.length) parts.push(`실패: ${batchErrs.join(" ; ")}`);
  return parts.join(" · ") || "바뀐 게 없어요.";
}

Object.assign(module.exports, { moveWornPhoto, selectedTabs, setJob, sips, startMaterialRead, startTask });
