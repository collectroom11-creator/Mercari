// 맥 메뉴바 상주 앱. 웹 대시보드와 같은 백엔드(/api/alerts, /api/toggle)를
// 그대로 재사용한다 - 디스코드를 다시 읽는 로직을 여기 따로 만들 필요가 없다.
// 뱃지 숫자 = "읽지 않은" 알림 개수(서버의 read 상태 기준). 팝업 패널을
// 닫으면(blur) 그 시점에 보여주고 있던 알림들을 전부 읽음 처리한다.
const { app, Tray, BrowserWindow, shell, ipcMain, nativeImage, screen } = require("electron");
const fs = require("fs");
const path = require("path");
const https = require("https");

// Vercel의 Deployment Protection(로그인한 사람만 접속 가능)이 켜져 있어서,
// 브라우저가 아닌 이 앱에서 API를 호출하려면 우회 시크릿이 필요하다.
// .env는 커밋되지 않으므로 여기서 직접 파싱해서 읽는다(외부 패키지 불필요).
function loadEnv() {
  const envPath = path.join(__dirname, ".env");
  const env = {};
  if (fs.existsSync(envPath)) {
    for (const line of fs.readFileSync(envPath, "utf-8").split("\n")) {
      const match = line.match(/^([A-Z_]+)=(.*)$/);
      if (match) env[match[1]] = match[2].trim();
    }
  }
  return env;
}
const ENV = loadEnv();

const API_BASE = "https://mercari-pi.vercel.app";
const POLL_INTERVAL_MS = 10000;
// 밤 11시~아침 8시는 폴링을 쉰다. Redis 무료 한도를 아끼는 목적도 있고,
// 자는 동안 배지가 계속 바뀌는 걸 막는 목적도 있다. 8시가 되면 그냥 다시
// 폴링이 시작되면서 그 사이 쌓인 걸 한 번에 가져오게 되므로, 따로
// "모아서 보내기" 로직은 필요 없다.
const QUIET_HOURS_START = 23;
const QUIET_HOURS_END = 8;

function isQuietHours() {
  const hour = new Date().getHours();
  return hour >= QUIET_HOURS_START || hour < QUIET_HOURS_END;
}
const WINDOW_WIDTH = 400;
const WINDOW_HEIGHT = 560;
const CALC_WINDOW_WIDTH = 300;
const CALC_WINDOW_HEIGHT = 400;
// 트레이 아이콘을 다시 클릭해서 닫으려 할 때, 포커스를 잃어서 자동으로 닫히는
// blur 이벤트와 그 클릭 자체의 click 이벤트가 겹쳐서 "닫혔다가 바로 다시 열리는"
// 문제가 있다. blur로 닫힌 직후 짧은 시간 안에 들어온 클릭은 무시해서 막는다.
const REOPEN_GUARD_MS = 250;
// 상품 링크를 클릭하면 외부 브라우저가 열리면서 패널이 포커스를 잃어 blur가
// 뜨는데, 이때는 닫지 않고 포커스를 즉시 되찾아온다(아래 blur 핸들러) - 그래야
// 그 다음에 진짜로 배경(패널 바깥)을 클릭했을 때만 정상적으로 닫힌다. 그냥
// blur를 무시하기만 하면 패널이 포커스 없는 상태로 남아서, 이후 배경을
// 클릭해도 "포커스를 잃는" 이벤트 자체가 다시 안 떠 안 닫히는 문제가 있었다.
// blur가 안 오는 경우를 대비해 일정 시간 뒤 플래그를 초기화한다.
const LINK_CLICK_BLUR_GUARD_MS = 3000;

let tray = null;
let win = null;
let badgeWin = null;
let badgeReady = false;
let alerts = [];
let shownUnreadIds = [];
let lastHiddenAt = 0;
let suppressNextBlur = false;

// 마진 계산기용 - 알림창과 완전히 독립된 트레이 아이콘/창. 서로 상태를 공유하지 않는다.
let calcTray = null;
let calcWin = null;
let calcLastHiddenAt = 0;

function fetchJson(url, options = {}) {
  return new Promise((resolve, reject) => {
    const headers = { ...(options.headers || {}) };
    if (ENV.VERCEL_BYPASS_SECRET) {
      headers["x-vercel-protection-bypass"] = ENV.VERCEL_BYPASS_SECRET;
    }
    const req = https.request(
      url,
      { method: options.method || "GET", headers },
      (res) => {
        let data = "";
        res.on("data", (c) => (data += c));
        res.on("end", () => {
          try {
            resolve(JSON.parse(data));
          } catch (e) {
            reject(e);
          }
        });
      }
    );
    req.on("error", reject);
    if (options.body) req.write(options.body);
    req.end();
  });
}

function unreadAlerts() {
  return alerts
    .filter((a) => !a.read)
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
}

function updateBadge() {
  const count = unreadAlerts().length;
  if (badgeReady && badgeWin) {
    badgeWin.webContents.send("draw-badge", count);
  }
}

async function pollAlerts() {
  try {
    const data = await fetchJson(`${API_BASE}/api/alerts`);
    alerts = data.alerts || [];
    updateBadge();
    if (win && win.isVisible()) {
      // 패널이 열려있는 동안 새 알림이 폴링으로 들어오면 화면엔 반영되지만,
      // showWindow()때 찍어둔 shownUnreadIds엔 없어서 닫아도 안 읽음 처리가
      // 안 됐다 - 열려있는 동안엔 매번 "지금 보여주는 목록"으로 갱신한다.
      shownUnreadIds = unreadAlerts().map((a) => a.messageId);
      win.webContents.send("alerts", unreadAlerts());
    }
  } catch (e) {
    console.error("poll failed", e);
  }
}

// 읽음 처리. 예전엔 알림 수만큼(메시지 하나에 상품이 여러 개라 같은 id가 중복으로)
// 수백 개 요청을 한꺼번에 보내고 실패는 조용히 무시해서, 일부가 안 읽음으로 남아
// "다 봤는데 또 200개, 또 13개"가 떴다. 이제 id를 중복 없이 몇 개씩 나눠 보내고,
// 실패한 건 다시 보낸다.
const MARK_READ_CONCURRENCY = 5;
const MARK_READ_RETRIES = 3;

function markOneRead(id) {
  return fetchJson(`${API_BASE}/api/toggle`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ messageId: id, kind: "read", on: true }),
  }).then(
    (r) => !!(r && r.ok),
    () => false
  );
}

async function markManyRead(ids) {
  let pending = [...new Set(ids)];
  for (let attempt = 0; attempt < MARK_READ_RETRIES && pending.length; attempt++) {
    const failed = [];
    for (let i = 0; i < pending.length; i += MARK_READ_CONCURRENCY) {
      const chunk = pending.slice(i, i + MARK_READ_CONCURRENCY);
      const results = await Promise.all(chunk.map(markOneRead));
      chunk.forEach((id, k) => {
        if (!results[k]) failed.push(id);
      });
    }
    pending = failed;
    if (pending.length) await new Promise((r) => setTimeout(r, 1000));
  }
  if (pending.length) console.error(`읽음 처리 실패 ${pending.length}개`);
}

function createBadgeRenderer() {
  badgeWin = new BrowserWindow({
    show: false,
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false,
    },
  });
  badgeWin.loadFile("badge-renderer.html");

  ipcMain.once("badge-ready", () => {
    badgeReady = true;
    updateBadge();
  });

  ipcMain.on("badge-image", (event, dataUrl) => {
    if (tray) tray.setImage(nativeImage.createFromDataURL(dataUrl));
  });
}

function createWindow() {
  win = new BrowserWindow({
    width: WINDOW_WIDTH,
    height: WINDOW_HEIGHT,
    show: false,
    frame: false,
    resizable: false,
    alwaysOnTop: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
    },
  });
  win.loadFile("panel.html");

  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: "deny" };
  });

  win.on("blur", () => {
    if (suppressNextBlur) {
      suppressNextBlur = false;
      win.focus(); // 링크 클릭으로 뺏긴 포커스를 바로 되찾아온다
      return;
    }
    hideWindow();
  });
}

ipcMain.on("link-opened", () => {
  suppressNextBlur = true;
  setTimeout(() => {
    suppressNextBlur = false;
  }, LINK_CLICK_BLUR_GUARD_MS);
});

function positionWindowNear(trayRef, winRef) {
  const trayBounds = trayRef.getBounds();
  const windowBounds = winRef.getBounds();
  // 아이콘 중앙에 맞추면(가운데 정렬) 아이콘이 화면 오른쪽 끝에 가까울 때
  // 창의 오른쪽 절반이 화면 밖으로 잘린다. 대신 창의 오른쪽 끝을 아이콘의
  // 오른쪽 끝에 맞춰서, 창이 아이콘으로부터 왼쪽으로 펼쳐지게 한다.
  let x = Math.round(trayBounds.x + trayBounds.width - windowBounds.width);
  const y = Math.round(trayBounds.y + trayBounds.height);

  const display = screen.getDisplayNearestPoint({ x: trayBounds.x, y: trayBounds.y });
  const minX = display.workArea.x + 8;
  const maxX = display.workArea.x + display.workArea.width - windowBounds.width - 8;
  x = Math.min(Math.max(x, minX), maxX);

  winRef.setPosition(x, y, false);
}

function showWindow() {
  positionWindowNear(tray, win);
  shownUnreadIds = unreadAlerts().map((a) => a.messageId);
  win.webContents.send("alerts", unreadAlerts());
  win.show();
  win.focus();
}

async function hideWindow() {
  if (!win.isVisible()) return;
  win.hide();
  lastHiddenAt = Date.now();
  const idsToMark = shownUnreadIds;
  shownUnreadIds = [];
  if (idsToMark.length > 0) {
    await markManyRead(idsToMark);
    await pollAlerts();
  }
}

function toggleWindow() {
  if (Date.now() - lastHiddenAt < REOPEN_GUARD_MS) return;
  if (win.isVisible()) {
    hideWindow();
  } else {
    showWindow();
  }
}

function createCalcWindow() {
  calcWin = new BrowserWindow({
    width: CALC_WINDOW_WIDTH,
    height: CALC_WINDOW_HEIGHT,
    show: false,
    frame: false,
    resizable: false,
    alwaysOnTop: true,
  });
  calcWin.loadFile("calc.html");

  calcWin.on("blur", () => {
    hideCalcWindow();
  });
}

function hideCalcWindow() {
  if (!calcWin.isVisible()) return;
  calcWin.hide();
  calcLastHiddenAt = Date.now();
}

function toggleCalcWindow() {
  if (Date.now() - calcLastHiddenAt < REOPEN_GUARD_MS) return;
  if (calcWin.isVisible()) {
    hideCalcWindow();
  } else {
    positionWindowNear(calcTray, calcWin);
    calcWin.show();
    calcWin.focus();
  }
}

app.whenReady().then(() => {
  if (process.platform === "darwin") app.dock.hide();

  tray = new Tray(path.join(__dirname, "iconTemplate.png"));
  tray.setToolTip("알림");
  tray.on("click", toggleWindow);

  calcTray = new Tray(path.join(__dirname, "calcIconTemplate.png"));
  calcTray.setToolTip("마진 계산기");
  calcTray.on("click", toggleCalcWindow);

  createBadgeRenderer();
  createWindow();
  createCalcWindow();
  pollAlerts();
  setInterval(() => {
    if (!isQuietHours()) pollAlerts();
  }, POLL_INTERVAL_MS);
});

app.on("window-all-closed", (e) => {
  e.preventDefault(); // 메뉴바 상주 앱은 창을 닫아도 계속 떠 있어야 한다.
});
