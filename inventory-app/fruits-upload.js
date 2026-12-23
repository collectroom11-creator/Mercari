// 후루츠 업로드를 Claude 없이 정해진 순서로 한다. 앱 안의 숨은 창(후루츠 로그인 세션 보관)에서
// 업로드 페이지를 열고 칸마다 값을 넣은 뒤, 넣은 값이 실제로 들어갔는지 확인하고 다음 칸으로 간다.
// 어느 칸에서든 막히면 그 단계의 오류 코드와 이유, 그 순간 화면 캡처 한 장을 남기고 멈춘다.
const fs = require("node:fs");
const path = require("node:path");
const taxonomy = require("./fruits-taxonomy");

const PARTITION = "persist:fruits";
const UPLOAD_URL = "https://fruitsfamily.com/upload";
const LOGIN_URL = "https://fruitsfamily.com/login";

// 오류 코드 - 파일 관리 창에 그대로 보여준다.
const STEPS = {
  "F-INPUT": "입력 확인",
  "F-LOAD": "업로드 페이지 열기",
  "F-LOGIN": "로그인 확인",
  "F-PHOTO": "사진",
  "F-TITLE": "제목",
  "F-DESC": "설명",
  "F-GENDER": "성별",
  "F-CATEGORY": "카테고리",
  "F-SUBCAT": "서브카테고리",
  "F-SIZE": "사이즈",
  "F-COND": "상태",
  "F-MEASURE": "실측",
  "F-BRAND": "브랜드",
  "F-PRICE": "가격",
  "F-SHIP": "배송비·수수료·네고",
  "F-VERIFY": "최종 확인",
  "F-SUBMIT": "업로드 버튼",
  "F-RESULT": "업로드 결과 확인",
};

class StepError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

// 페이지 안에서 쓰는 도우미. React 입력칸은 value만 바꾸면 반영이 안 돼서 네이티브 setter + input 이벤트로 넣는다.
const PAGE_HELPERS = `
window.__ff = {
  wait: (ms) => new Promise((r) => setTimeout(r, ms)),
  setInput(el, v) {
    // 칸 종류(input/textarea/글쓰기 div)에 맞는 방식으로 넣는다. React가 알아채도록 원래 value setter를 쓴다.
    if (el.isContentEditable) {
      el.focus();
      document.execCommand("selectAll");
      document.execCommand("insertText", false, String(v));
      return el.innerText.trim() === String(v).trim();
    }
    let proto = Object.getPrototypeOf(el), d = null;
    while (proto && !(d = Object.getOwnPropertyDescriptor(proto, "value"))) proto = Object.getPrototypeOf(proto);
    if (d && d.set) d.set.call(el, String(v));
    else el.value = String(v);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    el.dispatchEvent(new Event("blur", { bubbles: true }));
    return el.value === String(v);
  },
  // 같은 이름 칸이 여러 개일 수 있어서(화면용/숨은 것) 화면에 보이는 칸에 넣는다.
  named(name) {
    const all = [...document.querySelectorAll('[name="' + name + '"]')].filter((e) => e.type !== "hidden");
    return all.find((e) => e.offsetParent !== null) || all[0] || null;
  },
  setNamed(name, v) {
    const el = __ff.named(name);
    if (!el) return { ok: false, why: "칸을 못 찾음(name=" + name + ")" };
    const ok = __ff.setInput(el, v);
    return ok ? { ok: true } : { ok: false, why: "값이 안 들어감(지금 값: " + el.value.slice(0, 30) + ")" };
  },
  // 다 채운 뒤 값이 남아 있는지 다시 본다(카테고리 등을 고를 때 화면이 다시 그려지며 지워지는 경우).
  check(want) {
    const bad = [];
    for (const [name, v] of Object.entries(want)) {
      const el = __ff.named(name);
      const now = el ? (el.isContentEditable ? el.innerText : el.value) : null;
      if (now === null || now.trim() !== String(v).trim())
        bad.push(name + "(" + (el ? el.tagName.toLowerCase() + ", 지금 " + now.trim().length + "자" : "칸 없음") + ", 같은 이름 칸 " + document.querySelectorAll('[name="' + name + '"]').length + "개)");
    }
    return bad;
  },
  options(name) {
    return [...document.querySelectorAll('input[name="' + name + '"]')].map((e) => e.value.trim());
  },
  async pick(name, value) {
    const find = () => [...document.querySelectorAll('input[name="' + name + '"]')].find((e) => e.value.trim() === value);
    const i = find();
    if (!i) return { ok: false, why: "'" + value + "' 선택지가 없음(있는 것: " + __ff.options(name).slice(0, 12).join(", ") + ")" };
    if (i.disabled) return { ok: false, why: "'" + value + "' 선택지가 비활성(앞 단계가 안 골라짐)" };
    if (!i.checked) (i.closest("label") || i).click();
    for (let k = 0; k < 30; k++) {
      await __ff.wait(100);
      const j = find();
      if (j && j.checked) { await __ff.wait(250); return { ok: true }; }
    }
    return { ok: false, why: "'" + value + "'을 눌렀는데 선택이 안 됨" };
  },
  measurementInputs() {
    const inputs = [...document.querySelectorAll(".ProductMeasurementInfo-input")];
    return inputs.map((el) => {
      let p = el.parentElement;
      for (let k = 0; k < 4 && !(p.innerText || "").replace(/cm|mm/g, "").trim(); k++) p = p.parentElement;
      const label = (p.innerText || "").split("\\n").map((s) => s.trim()).find((s) => s && s !== "cm" && s !== "mm") || "";
      return { el, label };
    });
  },
  setMeasurements(values) {
    const fields = __ff.measurementInputs();
    const missing = [];
    for (const [label, v] of Object.entries(values)) {
      const f = fields.find((x) => x.label === label);
      if (!f) { missing.push(label + "(칸 없음)"); continue; }
      if (!__ff.setInput(f.el, v)) missing.push(label + "(값 안 들어감)");
    }
    return missing.length ? { ok: false, why: missing.join(", ") + " / 화면 칸: " + fields.map((f) => f.label).join(", ") } : { ok: true };
  },
  async brand(name) {
    const want = name.trim().toLowerCase();
    const inp = document.querySelector('input[placeholder="브랜드를 선택해주세요"]');
    if (!inp) return { ok: false, why: "브랜드 입력칸을 못 찾음" };
    inp.focus();
    __ff.setInput(inp, name.trim());
    let items = [];
    for (let k = 0; k < 40; k++) {
      await __ff.wait(150);
      items = [...document.querySelectorAll(".ProductBrandInfo-brandResultItem")];
      if (items.length) break;
    }
    const names = items.map((e) => e.innerText.trim().replace(/\\s+/g, " "));
    // 결과는 영문 이름 줄 + 한글 이름 줄. 어느 한 줄이나, 영문·한글만 모은 이름이 정확히 같은 것만 고른다.
    // 한글 이름에도 숫자가 들어가는 브랜드(5351 Pour Les Hommes / 5351 뿌르 레 옴므)는 줄로 봐야 맞는다.
    const linesOf = (e) => e.innerText.split("\\n").map((s) => s.trim().replace(/\\s+/g, " ").toLowerCase());
    const idx = names.findIndex((n, i) => {
      if (linesOf(items[i]).includes(want)) return true;
      const parts = n.split(" ");
      const ko = parts.filter((p) => /[가-힣]/.test(p)).join(" ").toLowerCase();
      const en = parts.filter((p) => !/[가-힣]/.test(p)).join(" ").toLowerCase();
      return en === want || ko === want || n.toLowerCase() === want;
    });
    if (idx === -1) return { ok: false, why: "'" + name + "'과 같은 이름이 후루츠 목록에 없음(검색 결과: " + (names.slice(0, 8).join(", ") || "없음") + ")" };
    items[idx].click();
    for (let k = 0; k < 20; k++) {
      await __ff.wait(100);
      if (document.querySelector('[name="brand_id"]').value) return { ok: true, picked: names[idx] };
    }
    return { ok: false, why: "'" + names[idx] + "'를 눌렀는데 브랜드가 안 들어감" };
  },
  photoCount() {
    return document.querySelectorAll('[class*="ImageUpload"] img').length;
  },
};
window.__ffAlerts = [];
window.alert = (m) => { window.__ffAlerts.push(String(m)); };
true;
`;

// 페이지 안에서 에러가 나면 "Script failed to execute"만 오므로, 안에서 잡아 실제 메시지를 돌려받는다.
function js(win, code) {
  const wrapped = `(async () => { try { return await (${code}); } catch (e) { return { ok: false, why: "페이지 오류: " + (e && e.message || e) }; } })()`;
  return win.webContents.executeJavaScript(wrapped, true);
}

async function step(win, code, fn) {
  let r;
  try {
    r = await fn();
  } catch (e) {
    throw new StepError(code, e.message || String(e));
  }
  if (r && r.ok === false) throw new StepError(code, r.why || "실패");
  return r;
}

function waitFor(cond, timeoutMs, intervalMs = 300) {
  return new Promise((resolve) => {
    const start = Date.now();
    const tick = async () => {
      let v = false;
      try {
        v = await cond();
      } catch {
        v = false;
      }
      if (v) return resolve(v);
      if (Date.now() - start > timeoutMs) return resolve(false);
      setTimeout(tick, intervalMs);
    };
    tick();
  });
}

async function setFiles(win, files) {
  const dbg = win.webContents.debugger;
  if (!dbg.isAttached()) dbg.attach("1.3");
  const { root } = await dbg.sendCommand("DOM.getDocument", { depth: 1 });
  const { nodeId } = await dbg.sendCommand("DOM.querySelector", { nodeId: root.nodeId, selector: 'input[type="file"]' });
  if (!nodeId) return { ok: false, why: "사진 넣는 칸을 못 찾음" };
  await dbg.sendCommand("DOM.setFileInputFiles", { nodeId, files });
  return { ok: true };
}

function makeWindow(BrowserWindow, show) {
  return new BrowserWindow({
    width: 1280,
    height: 900,
    show,
    title: "후루츠 업로드",
    webPreferences: { partition: PARTITION, backgroundThrottling: false },
  });
}

// 로그인 창: 사용자가 직접 로그인한다(비밀번호는 앱이 다루지 않는다).
// 로그인 페이지를 벗어나면(로그인 성공) 쿠키를 1년짜리로 바꿔 저장하고 창을 알아서 닫는다.
// 쿠키 중 만료일 없는 것(세션 쿠키)은 앱을 끄면 사라져서 매번 로그인해야 하므로 만료일을 붙인다.
async function persistCookies(sess) {
  const year = Math.floor(Date.now() / 1000) + 365 * 24 * 3600;
  for (const c of await sess.cookies.get({})) {
    if (!c.session && c.expirationDate) continue;
    const url = `${c.secure ? "https" : "http"}://${c.domain.replace(/^\./, "")}${c.path || "/"}`;
    await sess.cookies
      .set({ url, name: c.name, value: c.value, domain: c.hostOnly ? undefined : c.domain, path: c.path, secure: c.secure, httpOnly: c.httpOnly, sameSite: c.sameSite, expirationDate: year })
      .catch(() => {});
  }
  await sess.cookies.flushStore();
}

function openLoginWindow(BrowserWindow) {
  const win = makeWindow(BrowserWindow, true);
  win.setTitle("후루츠 로그인 - 로그인하면 창이 알아서 닫혀요");
  win.loadURL(LOGIN_URL);
  return new Promise((resolve) => {
    let loggedIn = false;
    const check = async (event, url) => {
      if (loggedIn || !/fruitsfamily\.com/.test(url) || /\/(login|signUp|oauth|auth)/i.test(url)) return;
      loggedIn = true;
      await persistCookies(win.webContents.session).catch(() => {});
      if (!win.isDestroyed()) win.close();
    };
    win.webContents.on("did-navigate", check);
    win.webContents.on("did-navigate-in-page", check);
    win.on("closed", () => resolve(loggedIn));
  });
}

// 로그인돼 있는지: 숨은 창으로 업로드 페이지를 열어 로그인 페이지로 튕기는지 본다(2~3초).
async function checkLogin(BrowserWindow) {
  const win = makeWindow(BrowserWindow, false);
  try {
    await win.loadURL(UPLOAD_URL);
    const r = await waitFor(async () => {
      const href = await js(win, "location.href");
      if (href.includes("/login")) return "out";
      return (await js(win, "!!document.querySelector('[name=title]')")) ? "in" : false;
    }, 15000);
    if (r === "in") await persistCookies(win.webContents.session).catch(() => {});
    return r === "in";
  } catch {
    return false;
  } finally {
    if (!win.isDestroyed()) win.destroy();
  }
}

// listing: { title, description, price, photoPaths, fruits: {gender, category, subCategory, size, condition, brand}, sizeLine }
// opts: { BrowserWindow, errorDir, label, dryRun, signal }
// 성공: { ok: true, url } / dryRun이면 칸을 다 채운 창을 보여주고 { ok: true, dryRun: true }
// 실패: { ok: false, code, step, message, shot }
async function uploadOne(listing, opts) {
  const { BrowserWindow, errorDir, label, dryRun } = opts;
  const f = listing.fruits || {};
  const missing = taxonomy.missingFields(f);
  if (missing.length) return fail("F-INPUT", `파일 관리 창의 후루츠 정보에서 ${missing.join(", ")}을(를) 골라주세요`);
  if (!listing.photoPaths.length) return fail("F-INPUT", "올릴 사진이 없어요");
  if (!listing.price) return fail("F-INPUT", "설명 글에 가격(- Price : …원)이 없어요");

  const win = makeWindow(BrowserWindow, false);
  let keepOpen = false;
  try {
    await step(win, "F-LOAD", async () => {
      await win.loadURL(UPLOAD_URL);
      return { ok: true };
    });
    // 로그인이 풀려 있으면 /login으로 넘어간다.
    const ready = await waitFor(async () => {
      const href = await js(win, "location.href");
      if (href.includes("/login")) return "login";
      return (await js(win, "!!document.querySelector('[name=title]')")) ? "form" : false;
    }, 20000);
    if (ready === "login") throw new StepError("F-LOGIN", "후루츠 로그인이 풀려 있어요. '후루츠 로그인' 버튼으로 다시 로그인해주세요.");
    if (ready !== "form") throw new StepError("F-LOAD", "업로드 화면이 20초 안에 안 떴어요");
    await win.webContents.executeJavaScript(PAGE_HELPERS, true);

    await step(win, "F-PHOTO", async () => {
      const r = await setFiles(win, listing.photoPaths);
      if (!r.ok) return r;
      const n = listing.photoPaths.length;
      const shown = await waitFor(async () => (await js(win, "__ff.photoCount()")) >= n, 30000);
      return shown ? { ok: true } : { ok: false, why: `사진 ${n}장을 넣었는데 화면에 ${await js(win, "__ff.photoCount()")}장만 보임` };
    });
    await step(win, "F-GENDER", () => js(win, `__ff.pick("gender", ${JSON.stringify(f.gender)})`));
    await step(win, "F-CATEGORY", () => js(win, `__ff.pick("category", ${JSON.stringify(f.category)})`));
    await step(win, "F-SUBCAT", () => js(win, `__ff.pick("subCategory", ${JSON.stringify(f.subCategory)})`));
    await step(win, "F-SIZE", () => js(win, `__ff.pick("size", ${JSON.stringify(f.size)})`));
    await step(win, "F-COND", () => js(win, `__ff.pick("condition", ${JSON.stringify(f.condition)})`));
    const labels = taxonomy.subInfo(f.category, f.subCategory).meas;
    const meas = taxonomy.measurementsFromSize(listing.sizeLine, labels);
    if (Object.keys(meas).length) await step(win, "F-MEASURE", () => js(win, `__ff.setMeasurements(${JSON.stringify(meas)})`));
    // 브랜드: 직접 적은 게 있으면 그것만, 없으면 폴더 이름에서 뽑은 후보를 긴 것부터 시도.
    await step(win, "F-BRAND", async () => {
      const tries = f.brand ? [f.brand] : f.brandAuto || [];
      const whys = [];
      for (const b of tries) {
        const r = await js(win, `__ff.brand(${JSON.stringify(b)})`);
        if (r.ok) return r;
        whys.push(r.why);
      }
      return { ok: false, why: (whys.join(" / ") || "브랜드 후보 없음") + " → 앱에서 브랜드를 직접 적어 주세요" };
    });
    await step(win, "F-PRICE", () => js(win, `__ff.setNamed("price", ${JSON.stringify(String(listing.price))})`));
    await step(win, "F-SHIP", async () => {
      for (const [n, v] of [["shipping_fee", "3000"], ["shipping_fee_island", "6000"]]) {
        const r = await js(win, `__ff.setNamed(${JSON.stringify(n)}, ${JSON.stringify(v)})`);
        if (!r.ok) return { ok: false, why: `${n}: ${r.why}` };
      }
      const fee = await js(win, `__ff.pick("fee_assigned", "BUYER")`);
      if (!fee.ok) return { ok: false, why: `수수료 구매자 부담: ${fee.why}` };
      // 네고 OFF: 체크돼 있으면 끈다.
      const nego = await js(win, `(async () => { const c = document.querySelector('[name=isNegotiable]'); if (!c) return { ok: false, why: "네고 칸 없음" }; if (c.checked) (c.closest("label") || c).click(); await __ff.wait(300); return c.checked ? { ok: false, why: "네고가 안 꺼짐" } : { ok: true }; })()`);
      return nego;
    });
    // 제목·설명은 카테고리 등을 다 고른 뒤에 넣는다(고를 때 화면이 다시 그려지며 지워질 수 있어서).
    await step(win, "F-TITLE", () => js(win, `__ff.setNamed("title", ${JSON.stringify(listing.title)})`));
    await step(win, "F-DESC", () => js(win, `__ff.setNamed("description", ${JSON.stringify(listing.description)})`));
    // 마지막 확인: 잠깐 기다렸다가 글자 칸들이 그대로인지 본다. 지워졌으면 한 번 다시 넣고 또 본다.
    await step(win, "F-VERIFY", async () => {
      const want = { title: listing.title, description: listing.description, price: String(listing.price) };
      await new Promise((r) => setTimeout(r, 800));
      let bad = await js(win, `__ff.check(${JSON.stringify(want)})`);
      if (!Array.isArray(bad)) return bad;
      if (!bad.length) return { ok: true };
      for (const [n, v] of Object.entries(want)) await js(win, `__ff.setNamed(${JSON.stringify(n)}, ${JSON.stringify(v)})`);
      await new Promise((r) => setTimeout(r, 800));
      bad = await js(win, `__ff.check(${JSON.stringify(want)})`);
      if (!Array.isArray(bad)) return bad;
      return bad.length ? { ok: false, why: "넣은 값이 사라짐: " + bad.join(", ") } : { ok: true };
    });

    // 자가 점검: 끝까지 채워지는지만 보고 창을 닫는다(올리지 않음).
    if (opts.check) return { ok: true, check: true };
    if (dryRun) {
      keepOpen = true;
      win.setTitle(`후루츠 미리 채우기 - ${label} (업로드 안 함, 확인 후 창을 닫으세요)`);
      win.show();
      return { ok: true, dryRun: true };
    }

    const before = await js(win, "location.href");
    await step(win, "F-SUBMIT", async () => {
      const clicked = await js(win, `(() => { const b = document.querySelector(".UploadHeader-upload-button"); if (!b) return false; b.click(); return true; })()`);
      return clicked ? { ok: true } : { ok: false, why: "업로드 버튼을 못 찾음" };
    });
    const moved = await waitFor(async () => {
      const href = await js(win, "location.href");
      return href !== before && !href.includes("/upload") ? href : false;
    }, 90000, 500);
    if (!moved) {
      const alerts = await js(win, "(window.__ffAlerts || []).join(' / ')").catch(() => "");
      const errText = await js(
        win,
        `[...document.querySelectorAll('[class*=error],[class*=Error],[role=alert]')].map(e => e.innerText.trim()).filter(Boolean).slice(0, 3).join(' / ')`
      ).catch(() => "");
      throw new StepError("F-RESULT", `업로드를 눌렀는데 상품 페이지로 안 넘어감${alerts ? ` (알림: ${alerts})` : ""}${errText ? ` (화면 오류: ${errText})` : ""}`);
    }
    return { ok: true, url: moved };
  } catch (e) {
    const code = e.code || "F-LOAD";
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

module.exports = { uploadOne, openLoginWindow, checkLogin, STEPS, PARTITION, _helpers: { js, step, waitFor, persistCookies, StepError } };
