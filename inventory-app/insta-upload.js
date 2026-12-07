// 인스타 업로드를 Claude 없이 정해진 순서로 한다(후루츠 업로드와 같은 방식).
// 앱 안의 숨은 창(인스타 로그인 세션 보관)에서 새 게시물 → 사진 → 원본 비율 → 다음 → 다음 → 캡션 → 공유.
// 단계마다 실제로 됐는지 확인하고, 막히면 그 단계의 오류 코드·이유·화면 캡처를 남기고 멈춘다.
// 규칙(사용자가 고쳐 준 것): collectroom_ 계정만, 비율은 반드시 원본(3:4), 음악·필터 없음,
// 캡션 = txt 전체 그대로, Escape 키 금지(게시물 삭제 창이 뜸).
const fs = require("node:fs");
const path = require("node:path");
const { js, step, waitFor, persistCookies, StepError } = require("./fruits-upload")._helpers;

const PARTITION = "persist:insta";
const HOME_URL = "https://www.instagram.com/";
const LOGIN_URL = "https://www.instagram.com/accounts/login/";
const ACCOUNT = "collectroom_";
const CAPTION_MAX = 2200;

const STEPS = {
  "I-INPUT": "입력 확인",
  "I-LOAD": "인스타 열기",
  "I-LOGIN": "로그인 확인",
  "I-ACCOUNT": "계정 확인(collectroom_)",
  "I-CREATE": "새 게시물 열기",
  "I-PHOTO": "사진",
  "I-CROP": "비율(원본)",
  "I-NEXT": "다음 화면으로",
  "I-CAPTION": "캡션",
  "I-SHARE": "공유 버튼",
  "I-RESULT": "공유 결과 확인",
};

// 인스타 화면은 클래스 이름이 무작위라 글자(한국어/영어)와 aria-label로만 찾는다.
const PAGE_HELPERS = `
window.__ig = {
  wait: (ms) => new Promise((r) => setTimeout(r, ms)),
  visible(e) {
    const r = e.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  },
  dialog() {
    const ds = [...document.querySelectorAll('div[role="dialog"]')].filter(__ig.visible);
    return ds[ds.length - 1] || null;
  },
  clickTarget(e) {
    return e.closest('button, a, [role="button"], [role="link"], [role="menuitem"]') || e;
  },
  // aria-label이 목록 중 하나인 아이콘(svg)을 눌러준다.
  clickIcon(labels, root) {
    const svg = [...(root || document).querySelectorAll("svg[aria-label]")].find((s) => labels.includes(s.getAttribute("aria-label")) && __ig.visible(s));
    if (!svg) return false;
    __ig.clickTarget(svg).click();
    return true;
  },
  // 보이는 글자가 목록 중 하나와 정확히 같은 버튼을 누른다. 가장 안쪽 요소부터.
  findText(texts, root) {
    const all = [...(root || document).querySelectorAll('button, a, [role="button"], [role="link"], [role="menuitem"], div, span')];
    return all.filter((e) => __ig.visible(e) && texts.includes((e.innerText || "").trim())).pop() || null;
  },
  clickText(texts, root) {
    const e = __ig.findText(texts, root);
    if (!e) return false;
    __ig.clickTarget(e).click();
    return true;
  },
  hasText(texts) {
    const t = document.body.innerText;
    return texts.find((x) => t.includes(x)) || null;
  },
  // 자르기 화면 미리보기의 세로/가로 비율. 대화상자 안에서 가장 큰 사진(img 또는 배경 이미지) 기준.
  previewRatio() {
    const d = __ig.dialog();
    if (!d) return null;
    const cands = [...d.querySelectorAll("img, div")].filter((e) => e.tagName === "IMG" || (getComputedStyle(e).backgroundImage || "").startsWith("url("));
    let best = null, area = 0;
    for (const e of cands) {
      const r = e.getBoundingClientRect();
      if (r.width * r.height > area) { area = r.width * r.height; best = r; }
    }
    return best ? best.height / best.width : null;
  },
  captionBox() {
    const d = __ig.dialog() || document;
    return d.querySelector('div[contenteditable="true"][role="textbox"]') || d.querySelector('div[contenteditable="true"]') || d.querySelector("textarea");
  },
};
true;
`;

function makeWindow(BrowserWindow, show) {
  return new BrowserWindow({
    width: 1280,
    height: 900,
    show,
    title: "인스타 업로드",
    webPreferences: { partition: PARTITION, backgroundThrottling: false },
  });
}

function dbg(win) {
  const d = win.webContents.debugger;
  if (!d.isAttached()) d.attach("1.3");
  return d;
}

async function setFiles(win, files) {
  const d = dbg(win);
  const { root } = await d.sendCommand("DOM.getDocument", { depth: -1, pierce: true });
  let { nodeId } = await d.sendCommand("DOM.querySelector", { nodeId: root.nodeId, selector: 'div[role="dialog"] input[type="file"]' });
  if (!nodeId) ({ nodeId } = await d.sendCommand("DOM.querySelector", { nodeId: root.nodeId, selector: 'input[type="file"]' }));
  if (!nodeId) return { ok: false, why: "사진 넣는 칸을 못 찾음" };
  await d.sendCommand("DOM.setFileInputFiles", { nodeId, files });
  return { ok: true };
}

// 캡션은 진짜 키보드 입력처럼 넣는다(인스타 글상자는 값만 바꾸면 무시한다). 줄바꿈은 Enter.
async function typeCaption(win, text) {
  const d = dbg(win);
  const lines = text.replace(/\r/g, "").split("\n");
  for (const [k, line] of lines.entries()) {
    if (k > 0) {
      await d.sendCommand("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" });
      await d.sendCommand("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
    }
    if (line) await d.sendCommand("Input.insertText", { text: line });
  }
  // 캡션이 @계정이나 #태그로 끝나면 추천 목록이 열린 채로 남는다 - 띄어쓰기 하나로 닫는다(인스타가 끝 공백은 지움).
  if (/[@#][^\s]*$/.test(text.trim())) await d.sendCommand("Input.insertText", { text: " " });
}

const squash = (s) => String(s || "").replace(/\s+/g, "");

// 로그인 창: 사용자가 직접 로그인한다. 인스타는 로그인 전에도 주소가 이리저리 바뀌어서 주소로는 판단하지 않고,
// 로그인 쿠키(sessionid)가 생기면 그때 저장하고 창을 알아서 닫는다.
const hasSession = async (sess) => (await sess.cookies.get({ domain: "instagram.com", name: "sessionid" })).some((c) => c.value);

function openLoginWindow(BrowserWindow) {
  const win = makeWindow(BrowserWindow, true);
  win.setTitle("인스타 로그인(collectroom_) - 로그인하면 창이 알아서 닫혀요");
  win.loadURL(LOGIN_URL);
  return new Promise((resolve) => {
    let loggedIn = false;
    const timer = setInterval(async () => {
      if (loggedIn || win.isDestroyed()) return;
      const sess = win.webContents.session;
      if (!(await hasSession(sess).catch(() => false))) return;
      if (/\/challenge|\/two_factor/i.test(win.webContents.getURL())) return;
      loggedIn = true;
      await new Promise((r) => setTimeout(r, 1500));
      await persistCookies(sess).catch(() => {});
      if (!win.isDestroyed()) win.close();
    }, 1000);
    win.on("closed", () => {
      clearInterval(timer);
      resolve(loggedIn);
    });
  });
}

// 로그인돼 있는지: 숨은 창으로 홈을 열어 로그인 칸이 뜨는지, 내 프로필 링크가 있는지 본다.
async function loginState(win) {
  return waitFor(async () => {
    const r = await js(
      win,
      `(() => {
        if (/\\/accounts\\/login/.test(location.pathname) || document.querySelector('input[name="username"], input[type="password"]')) return "out";
        if (document.querySelector('a[href="/${ACCOUNT}/"]')) return "in";
        if (document.querySelector('svg[aria-label="새로운 게시물"], svg[aria-label="New post"], svg[aria-label="만들기"], svg[aria-label="Create"]')) return "other";
        return false;
      })()`
    );
    return r || false;
  }, 20000);
}

async function checkLogin(BrowserWindow, diagDir) {
  const win = makeWindow(BrowserWindow, false);
  try {
    await win.loadURL(HOME_URL);
    const st = await loginState(win);
    if (st !== "in" && diagDir) {
      // 왜 로그인으로 안 보는지 남긴다(화면 + 페이지 정보).
      fs.mkdirSync(diagDir, { recursive: true });
      fs.writeFileSync(path.join(diagDir, "insta-login-check.png"), (await win.webContents.capturePage()).toPNG());
      const info = await js(win, `({ href: location.href, title: document.title, username: !!document.querySelector('input[name="username"]'),
        svgs: [...document.querySelectorAll("svg[aria-label]")].map((s) => s.getAttribute("aria-label")).slice(0, 40),
        links: [...document.querySelectorAll("a[href]")].map((a) => a.getAttribute("href")).slice(0, 60) })`);
      fs.writeFileSync(path.join(diagDir, "insta-login-check.json"), JSON.stringify({ st, ...info }, null, 2));
    }
    return st === "in";
  } catch {
    return false;
  } finally {
    if (!win.isDestroyed()) win.destroy();
  }
}

// listing: { caption, photoPaths, ratio(첫 사진 세로/가로) }
// opts: { BrowserWindow, errorDir, label, dryRun }
// 성공: { ok: true, url } / dryRun이면 공유 직전까지 채운 창을 보여주고 { ok: true, dryRun: true }
// 실패: { ok: false, code, step, message, shot }
async function uploadOne(listing, opts) {
  const { BrowserWindow, errorDir, label, dryRun } = opts;
  if (!listing.photoPaths.length) return fail("I-INPUT", "올릴 사진이 없어요");
  if (listing.photoPaths.length > 20) return fail("I-INPUT", `사진이 ${listing.photoPaths.length}장이에요. 인스타는 한 게시물에 20장까지예요`);
  if (!listing.caption.trim()) return fail("I-INPUT", "캡션(설명 글)이 비어 있어요");
  if (listing.caption.length > CAPTION_MAX) return fail("I-INPUT", `캡션이 ${listing.caption.length}자예요. 인스타는 ${CAPTION_MAX}자까지예요`);

  const win = makeWindow(BrowserWindow, false);
  let keepOpen = false;
  try {
    await step(win, "I-LOAD", async () => {
      await win.loadURL(HOME_URL);
      await win.webContents.executeJavaScript(PAGE_HELPERS, true);
      return { ok: true };
    });
    const state = await loginState(win);
    if (state === "out") throw new StepError("I-LOGIN", "인스타 로그인이 풀려 있어요. 파일 관리 창에서 '인스타 로그인'을 눌러주세요");
    if (state === "other") throw new StepError("I-ACCOUNT", `${ACCOUNT}이 아닌 다른 계정으로 로그인돼 있어요`);
    if (!state) throw new StepError("I-LOAD", "인스타 홈 화면이 20초 안에 안 떴어요");

    await step(win, "I-CREATE", async () => {
      const opened = await js(win, `__ig.clickIcon(["새로운 게시물", "New post", "만들기", "Create"])`);
      if (!opened) return { ok: false, why: "왼쪽 메뉴의 '만들기(+)' 버튼을 못 찾음" };
      // 만들기를 누르면 '게시물 / 릴스' 같은 작은 메뉴가 뜨기도 한다.
      const ready = await waitFor(async () => {
        if (await js(win, `!!document.querySelector('div[role="dialog"] input[type="file"]')`)) return true;
        await js(win, `__ig.clickText(["게시물", "Post"])`);
        return false;
      }, 15000, 600);
      return ready ? { ok: true } : { ok: false, why: "새 게시물 창(사진 고르기)이 안 열림" };
    });

    await step(win, "I-PHOTO", async () => {
      const r = await setFiles(win, listing.photoPaths);
      if (!r.ok) return r;
      const cropScreen = await waitFor(() => js(win, `!!__ig.findText(["다음", "Next"], __ig.dialog())`), 30000);
      if (!cropScreen) return { ok: false, why: "사진을 넣었는데 자르기 화면으로 안 넘어감" + ((await js(win, `__ig.hasText(["지원되지 않", "not supported", "업로드할 수 없", "couldn't"])`)) ? " (인스타가 파일을 거부함)" : "") };
      return { ok: true };
    });

    await step(win, "I-CROP", async () => {
      const want = listing.ratio;
      for (let attempt = 0; attempt < 2; attempt++) {
        const menu = await js(win, `__ig.clickIcon(["자르기 선택", "Select crop", "Select Crop"], __ig.dialog())`);
        if (!menu) return { ok: false, why: "자르기 화면 왼쪽 아래 자르기 아이콘을 못 찾음" };
        await new Promise((r) => setTimeout(r, 500));
        const orig = await js(win, `__ig.clickText(["원본", "Original"], __ig.dialog())`);
        if (!orig) return { ok: false, why: "자르기 메뉴에서 '원본'을 못 찾음" };
        const ok = await waitFor(async () => {
          const r = await js(win, "__ig.previewRatio()");
          return r && Math.abs(r - want) < 0.06 ? r : false;
        }, 3000);
        if (ok) return { ok: true, ratio: ok };
      }
      const now = await js(win, "__ig.previewRatio()");
      return { ok: false, why: `'원본'을 눌렀는데 미리보기 비율이 ${now ? now.toFixed(2) : "?"}이에요(사진은 ${want.toFixed(2)}). 1:1로 잘려 올라갈 수 있어서 멈췄어요` };
    });

    // 자르기 → 편집(필터, 그대로 둠) → 캡션 화면
    await step(win, "I-NEXT", async () => {
      for (let k = 0; k < 2; k++) {
        const clicked = await js(win, `__ig.clickText(["다음", "Next"], __ig.dialog())`);
        if (!clicked) return { ok: false, why: `${k + 1}번째 '다음' 버튼을 못 찾음` };
        await new Promise((r) => setTimeout(r, 1200));
      }
      const box = await waitFor(() => js(win, "!!__ig.captionBox()"), 10000);
      return box ? { ok: true } : { ok: false, why: "캡션 입력 칸이 안 나옴" };
    });

    await step(win, "I-CAPTION", async () => {
      await js(win, "(() => { const b = __ig.captionBox(); b.focus(); b.click(); return true; })()");
      await typeCaption(win, listing.caption);
      await new Promise((r) => setTimeout(r, 500));
      const now = await js(win, "(() => { const b = __ig.captionBox(); return b.value !== undefined && b.tagName === 'TEXTAREA' ? b.value : b.innerText; })()");
      if (squash(now) !== squash(listing.caption)) return { ok: false, why: `캡션이 다르게 들어감(넣은 ${squash(listing.caption).length}자, 들어간 ${squash(now).length}자)` };
      return { ok: true };
    });

    // 자가 점검: 공유 직전까지 되는지만 보고 창을 닫는다(공유하지 않음).
    if (opts.check) return { ok: true, check: true };
    if (dryRun) {
      keepOpen = true;
      win.setTitle(`인스타 미리 채우기 - ${label} (공유 안 함, 확인 후 창을 닫으세요)`);
      win.show();
      return { ok: true, dryRun: true };
    }

    await step(win, "I-SHARE", async () => {
      const clicked = await js(win, `__ig.clickText(["공유하기", "Share"], __ig.dialog())`);
      return clicked ? { ok: true } : { ok: false, why: "'공유하기' 버튼을 못 찾음" };
    });
    const shared = await waitFor(async () => {
      const t = await js(win, `__ig.hasText(["게시물이 공유되었습니다", "Your post has been shared", "게시물을 공유할 수 없", "couldn't be shared", "Post couldn't"])`);
      return t || false;
    }, 180000, 1000);
    if (!shared) throw new StepError("I-RESULT", "공유를 눌렀는데 3분 안에 '공유되었습니다'가 안 뜸. 인스타에서 올라갔는지 확인해 주세요");
    if (!/공유되었습니다|has been shared/.test(shared)) throw new StepError("I-RESULT", `인스타가 공유를 거부함: ${shared}`);

    // 게시물 주소: 내 프로필 첫 게시물(못 찾으면 null - 업로드 자체는 성공).
    let url = null;
    try {
      await win.loadURL(`${HOME_URL}${ACCOUNT}/`);
      url = await waitFor(() => js(win, `(() => { const a = document.querySelector('main a[href*="/p/"]'); return a ? a.href : false; })()`), 15000);
    } catch {
      url = null;
    }
    return { ok: true, url: url || null };
  } catch (e) {
    const code = e.code || "I-LOAD";
    let shot = null;
    try {
      fs.mkdirSync(errorDir, { recursive: true });
      shot = path.join(errorDir, `${Date.now()}-${code}.png`);
      fs.writeFileSync(shot, (await win.webContents.capturePage()).toPNG());
    } catch {
      shot = null;
    }
    return fail(code, e.message, shot);
  } finally {
    if (!keepOpen && !win.isDestroyed()) win.destroy();
  }

  function fail(code, message, shot = null) {
    return { ok: false, code, step: STEPS[code] || code, message, shot };
  }
}

module.exports = { uploadOne, openLoginWindow, checkLogin, STEPS, PARTITION };
