// 파일 관리 창. 왼쪽 = 업로드전 제품 탭, 가운데 = 선택한 제품(폴더) 내용,
// 오른쪽 = 체크한 제품들에 쓰는 버튼(포토샵/업로드 - 다음 단계에서 연결).
// "api"는 preload가 메인 창용으로 이미 쓰는 이름이라(바꿀 수 없는 전역) 다른 이름으로 받는다.
const filesApi = window.files;
const tabListEl = document.getElementById("tabList");
const detailEl = document.getElementById("detail");
const selCountEl = document.getElementById("selCount");
const selectAllEl = document.getElementById("selectAll");

let state = { tabs: [], freeFolders: [], unsorted: [], tags: [], job: null };
const TAGS = "tags";
const UNSORTED = "unsorted";
let dismissedJobAt = null;
const JOB_MAX = 80; // 알림은 이 글자수까지만 보이고 나머지는 더보기로
let namesRequested = false;
let activeId = null;
const checked = new Set();
const PHOTO_TYPE = "application/x-collectroom-photo";

function toast(msg) {
  const t = document.getElementById("toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove("show"), 2600);
}

async function run(fn) {
  try {
    return await fn();
  } catch (e) {
    toast(String(e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ""));
    return undefined;
  }
}

let fruitsTax = null;
// 후루츠 로그인 상태: null = 확인 중, true/false. 앱(메인)이 기억하므로 처음 한 번만 실제로 확인한다.
let fruitsOk = null;
let instaOk = null;
let selfcheck = null; // 하루 한 번 업로드 자가 점검 결과
// 사이즈 버튼을 전부 펼친 탭(기본은 추천·선택된 것만 보이고 나머지는 접어 둔다).
const sizeOpen = new Set();

async function reload() {
  if (!fruitsTax) fruitsTax = await filesApi.fruitsTaxonomy();
  filesApi.fruitsStatus().then((v) => {
    if (v !== fruitsOk) {
      fruitsOk = v;
      renderLogin();
    }
  });
  filesApi.selfcheckStatus().then((v) => {
    if (JSON.stringify(v) !== JSON.stringify(selfcheck)) {
      selfcheck = v;
      if (state) renderDetail();
    }
  });
  filesApi.instaStatus().then((v) => {
    if (v !== instaOk) {
      instaOk = v;
      renderLogin();
    }
  });
  state = await filesApi.list();
  const ids = new Set(state.tabs.map((t) => t.id));
  for (const id of [...checked]) if (!ids.has(id)) checked.delete(id);
  const unsortedOpen = activeId === UNSORTED && state.unsorted.length > 0;
  if (!ids.has(activeId) && !unsortedOpen) activeId = state.tabs[0]?.id ?? null;
  document.getElementById("freeFolders").innerHTML = state.freeFolders
    .map((f) => `<option value="${f.replace(/"/g, "&quot;")}"></option>`)
    .join("");
  renderJob();
  renderTags();
  renderTabs();
  // 입력 중인 칸이 있으면 다시 그리지 않는다(Claude 진행 알림으로 새로고침될 때 입력이 날아가지 않게).
  // 단, 보고 있던 탭이 사라졌으면(업로드 완료 등) 입력 중이어도 다시 그린다 - 안 그러면 없는 제품이 남아 보인다.
  // 버튼(선택 칩 등)은 입력 중이 아니므로 다시 그린다.
  const typing = detailEl.contains(document.activeElement) && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
  if (!typing || detailEl.dataset.tabId !== String(activeId)) renderDetail();
  renderActions();
  renderLogin();
  // 제품명이 없는 탭이 새로 생기면 한 번 자동으로 Claude에게 제품명을 받는다.
  const needNames = state.tabs.some((t) => !t.folder && !t.nameTried);
  if (needNames && !namesRequested && !(state.job && state.job.running)) {
    namesRequested = true;
    filesApi.suggestNames();
  }
}

function renderJob() {
  const box = document.getElementById("job");
  const j = state.job;
  if (!j || (!j.running && j.finishedAt === dismissedJobAt)) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  box.className = "job" + (j.running ? "" : j.error || /못 올림|못 읽었|실패|없어요/.test(j.message || "") ? " err" : " ok");
  box.innerHTML = "";
  if (j.running) box.appendChild(el("span", "spin"));
  const text = String((j.running ? j.message : j.error || j.message) || "");
  const long = text.length > JOB_MAX;
  box.appendChild(el("span", "msg", long ? text.slice(0, JOB_MAX).trimEnd() + "…" : text));
  if (long && !j.running) {
    const more = el("button", "more", "더보기");
    more.addEventListener("click", () => showJobText(text, box.classList.contains("err")));
    box.appendChild(more);
  }
  if (j.running && j.cancellable) {
    const stop = el("button", "stop", "중지");
    stop.addEventListener("click", () => {
      stop.disabled = true;
      filesApi.cancelUpload();
    });
    box.appendChild(stop);
  }
  if (!j.running) {
    const x = el("button", "x", "✕");
    x.addEventListener("click", () => {
      dismissedJobAt = j.finishedAt;
      renderJob();
    });
    box.appendChild(x);
  }
}

// 알림 전체 내용을 창으로 띄운다(더보기).
function showJobText(text, isErr) {
  const dlg = document.getElementById("jobDialog");
  dlg.querySelector(".jd-title").textContent = isErr ? "오류 내용" : "작업 결과";
  dlg.querySelector(".jd-body").textContent = text.replace(/ ; /g, "\n").replace(/ 오류: /, "\n\n오류:\n");
  dlg.showModal();
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

// 사진(같은 창 안에서 끄는 것)인지, 파인더에서 끌어온 파일인지
function isPhotoDrag(e) {
  return e.dataTransfer.types.includes(PHOTO_TYPE);
}
function isFileDrag(e) {
  return e.dataTransfer.types.includes("Files");
}

function renderTabs() {
  document.getElementById("tabCount").textContent = `${state.tabs.length}개`;
  tabListEl.innerHTML = "";
  if (state.unsorted.length) tabListEl.appendChild(unsortedRow());
  if (!state.tabs.length) tabListEl.appendChild(el("div", "tabs-empty", "업로드전 제품이 없어요"));
  for (const t of state.tabs) {
    const row = el("div", "tab" + (t.id === activeId ? " active" : "") + (checked.has(t.id) ? " checked" : ""));
    // 사진 모서리 동그라미를 누르면 선택/해제(탭을 여는 클릭과 따로).
    const pic = el("div", "t-pic");
    const img = el("img");
    img.src = t.imageUrl || "";
    const check = el("span", "t-check");
    check.title = "선택";
    check.innerHTML = '<svg viewBox="0 0 12 12"><path d="M2.5 6.2 5 8.5l4.5-5"/></svg>';
    check.addEventListener("click", (e) => {
      e.stopPropagation();
      checked.has(t.id) ? checked.delete(t.id) : checked.add(t.id);
      renderTabs();
      renderActions();
    });
    pic.append(img, check);
    const text = el("div", "t-text");
    const st = tabStatus(t);
    const name = el("div", "t-name" + (t.folder ? "" : " none"));
    const dot = el("span", "t-dot " + st.cls);
    dot.title = st.label;
    name.append(dot, document.createTextNode(t.folder || "제품명 없음"));
    text.appendChild(name);
    // 2줄: 원래 메루카리 제목(상품 보드 카드처럼)
    if (t.mercariTitle) text.appendChild(el("div", "t-orig", t.mercariTitle));
    const sub = el("div", "t-sub");
    sub.appendChild(el("span", "", `사진 ${t.photos.numbered.length + t.photos.thumbs.length + t.photos.others.length}`));
    // 업로드를 마친 플랫폼만 표시한다(후루츠만 올리고 인스타가 남은 경우 등).
    if (t.fruitsUploadedAt) sub.appendChild(el("span", "done-mark", "후루츠 ✓"));
    if (t.instaUploadedAt) sub.appendChild(el("span", "done-mark", "인스타 ✓"));
    if (!t.fruitsUploadedAt && t.fruitsError && !t.fruitsError.preview) sub.appendChild(el("span", "err-mark", t.fruitsError.code));
    if (!t.instaUploadedAt && t.instaError && !t.instaError.preview) sub.appendChild(el("span", "err-mark", t.instaError.code));
    else if (!t.fruitsUploadedAt && t.folder && t.fruits && t.fruits.missing.length) sub.appendChild(el("span", "need-mark", t.fruits.missing.join("·") + " 필요"));
    for (const kind of Object.keys(t.taskErrors || {})) sub.appendChild(el("span", "err-mark", kind.replace(" 읽기", "") + " 실패"));
    text.appendChild(sub);
    row.append(pic, text);
    row.addEventListener("click", () => {
      activeId = t.id;
      renderTabs();
      renderDetail();
    });

    // 사진을 다른 탭 위에 놓으면 그 제품 폴더로 옮긴다. 파인더 파일이면 그 제품에 추가.
    row.addEventListener("dragover", (e) => {
      if (isPhotoDrag(e) || isFileDrag(e)) {
        e.preventDefault();
        row.classList.add("drop");
      }
    });
    row.addEventListener("dragleave", () => row.classList.remove("drop"));
    row.addEventListener("drop", async (e) => {
      e.preventDefault();
      row.classList.remove("drop");
      if (!t.folder) return toast("이 제품은 아직 제품명(폴더)이 없어요.");
      if (isPhotoDrag(e)) {
        const p = JSON.parse(e.dataTransfer.getData(PHOTO_TYPE));
        if (p.id === t.id) return;
        const r = await run(() => filesApi.move(p.id, p.name, t.id));
        if (p.id === TAGS && r) toast(r.reading ? `${t.folder}에 소재 라벨로 넣었어요. 소재 읽는 중…` : "넣었어요. 다른 작업이 끝나면 탭에서 '태그에서 소재 읽기'를 눌러주세요.");
        else if (r !== undefined) toast(`${t.folder}(으)로 옮겼어요.`);
      } else {
        const paths = [...e.dataTransfer.files].map((f) => filesApi.pathForFile(f));
        const added = await run(() => filesApi.add(t.id, paths));
        if (added) toast(`${t.folder}에 ${added.length}장 추가했어요.`);
      }
      reload();
    });
    tabListEl.appendChild(row);
  }
  const all = state.tabs.length > 0 && checked.size === state.tabs.length;
  selectAllEl.textContent = all ? "선택 해제" : "전체 선택";
  // 하나라도 골랐으면 모든 탭에 동그라미를 보여서 이어서 고르기 쉽게 한다.
  document.querySelector(".tabs-col").classList.toggle("selecting", checked.size > 0);
}

// 분류 못 한(또는 분류 기다리는) 사진함. 여기 사진을 다른 탭에 끌어다 놓으면 그 제품으로 간다.
function unsortedRow() {
  const row = el("div", "tab unsorted-tab" + (activeId === UNSORTED ? " active" : ""));
  const pic = el("div", "t-pic");
  pic.appendChild(el("div", "u-icon", "?"));
  const text = el("div", "t-text");
  text.appendChild(el("div", "t-name", "미분류"));
  const sub = el("div", "t-sub");
  sub.appendChild(el("span", "", `사진 ${state.unsorted.length}`));
  text.appendChild(sub);
  row.append(pic, text);
  row.addEventListener("click", () => {
    activeId = UNSORTED;
    renderTabs();
    renderDetail();
  });
  row.addEventListener("dragover", (e) => {
    if (isPhotoDrag(e)) {
      e.preventDefault();
      row.classList.add("drop");
    }
  });
  row.addEventListener("dragleave", () => row.classList.remove("drop"));
  row.addEventListener("drop", async (e) => {
    e.preventDefault();
    row.classList.remove("drop");
    if (!isPhotoDrag(e)) return;
    const p = JSON.parse(e.dataTransfer.getData(PHOTO_TYPE));
    if (p.id === UNSORTED) return;
    await run(() => filesApi.move(p.id, p.name, UNSORTED));
    reload();
  });
  return row;
}

function renderUnsorted() {
  const head = el("div", "sec-title");
  head.appendChild(el("h3", "", `미분류 사진 ${state.unsorted.length}장`));
  head.appendChild(el("span", "", "왼쪽 제품 탭에 끌어다 놓으면 그 제품으로 들어가요 · 두 번 클릭하면 크게 보기"));
  detailEl.appendChild(head);
  const again = el("button", "btn", "Claude에게 다시 정리 맡기기");
  again.disabled = !!(state.job && state.job.running);
  again.addEventListener("click", async () => {
    await run(() => filesApi.sort());
    reload();
  });
  const bar = el("div", "d-actions");
  bar.style.marginBottom = "14px";
  bar.appendChild(again);
  detailEl.appendChild(bar);
  const grid = el("div", "grid");
  const pseudo = { id: UNSORTED };
  state.unsorted.forEach((n) => grid.appendChild(photoTile(pseudo, n, "", { reorderable: false })));
  detailEl.appendChild(grid);
}

// 오른쪽 태그 사진 칸
function renderTags() {
  const grid = document.getElementById("tagsGrid");
  grid.innerHTML = "";
  for (const n of state.tags) {
    const ph = el("div", "tag-ph");
    ph.draggable = true;
    ph.title = n;
    const img = el("img");
    ph.appendChild(img);
    ph.appendChild(deleteButton(TAGS, n));
    filesApi.thumb(TAGS, n).then((src) => (img.src = src)).catch(() => {});
    ph.addEventListener("dblclick", () => filesApi.openPhoto(TAGS, n));
    ph.addEventListener("dragstart", (e) => {
      e.dataTransfer.setData(PHOTO_TYPE, JSON.stringify({ id: TAGS, name: n, reorderable: false }));
      e.dataTransfer.effectAllowed = "move";
      ph.classList.add("dragging");
      // 드래그가 시작된 뒤에 펼쳐야 끌기가 끊기지 않는다.
      setTimeout(() => openDropPanel(n), 0);
    });
    ph.addEventListener("dragend", () => {
      ph.classList.remove("dragging");
      closeDropPanel();
    });
    grid.appendChild(ph);
  }
}

// 태그를 끌기 시작하면 제품 목록을 크게 펼쳐서 바로 놓을 수 있게 한다(스크롤 필요 없음).
const dropPanel = document.getElementById("dropPanel");
function openDropPanel(tagName) {
  dropPanel.innerHTML = "";
  dropPanel.appendChild(el("h4", "", "어느 제품의 태그예요?"));
  const list = el("div", "dp-list");
  dropPanel.appendChild(list);
  const tabs = state.tabs.filter((x) => x.folder);
  // 창 높이에 다 안 들어가면 옆으로 줄을 늘리되, 창 오른쪽 밖으로는 나가지 않게 칸 폭을 줄인다.
  // 그래도 모자라면 칸 높이까지 줄여서 모든 제품이 스크롤 없이 보이게 한다.
  const availW = window.innerWidth - dropPanel.offsetLeft - 24;
  const availH = window.innerHeight - dropPanel.offsetTop - 56;
  const maxCols = Math.max(1, Math.floor((availW + 8) / 188));
  const cols = Math.min(maxCols, Math.ceil(tabs.length / Math.max(1, Math.floor(availH / 70))) || 1);
  const rows = Math.ceil(tabs.length / cols) || 1;
  const colW = Math.min(316, Math.floor((availW + 8) / cols) - 8);
  const itemH = Math.max(30, Math.min(64, Math.floor(availH / rows) - 6));
  list.style.gridTemplateColumns = `repeat(${cols}, ${colW}px)`;
  list.style.gridAutoFlow = "column";
  list.style.gridTemplateRows = `repeat(${rows}, auto)`;
  list.style.setProperty("--dp-h", `${itemH}px`);
  dropPanel.style.width = `${cols * (colW + 8) + 16}px`;
  for (const t of tabs) {
    const it = el("div", "dp-item");
    const img = el("img");
    img.src = t.imageUrl || "";
    it.append(img, el("span", "", t.folder));
    it.addEventListener("dragover", (e) => {
      if (!isPhotoDrag(e)) return;
      e.preventDefault();
      it.classList.add("drop");
    });
    it.addEventListener("dragleave", () => it.classList.remove("drop"));
    it.addEventListener("drop", async (e) => {
      e.preventDefault();
      closeDropPanel();
      const r = await run(() => filesApi.move(TAGS, tagName, t.id));
      if (r) toast(r.reading === "queued" ? `${t.folder}에 넣었어요. 앞 작업이 끝나면 소재를 읽어요.` : r.reading ? `${t.folder}에 넣었어요. 소재 읽는 중…` : "넣었어요. 탭에서 '태그에서 소재 읽기'를 눌러주세요.");
      reload();
    });
    list.appendChild(it);
  }
  dropPanel.classList.add("open");
}
function closeDropPanel() {
  dropPanel.classList.remove("open");
}

const tagsBox = document.getElementById("tagsBox");
tagsBox.addEventListener("dragover", (e) => {
  if (isFileDrag(e) || isPhotoDrag(e)) {
    e.preventDefault();
    tagsBox.classList.add("drop");
  }
});
tagsBox.addEventListener("dragleave", (e) => {
  if (!tagsBox.contains(e.relatedTarget)) tagsBox.classList.remove("drop");
});
tagsBox.addEventListener("drop", async (e) => {
  e.preventDefault();
  tagsBox.classList.remove("drop");
  if (isPhotoDrag(e)) {
    // 탭에 잘못 넣은 사진을 다시 태그 칸으로 빼기
    const p = JSON.parse(e.dataTransfer.getData(PHOTO_TYPE));
    if (p.id === TAGS) return;
    await run(() => filesApi.move(p.id, p.name, TAGS));
  } else {
    const paths = [...e.dataTransfer.files].map((f) => filesApi.pathForFile(f));
    const n = await run(() => filesApi.addTags(paths));
    if (n === 0) toast("사진 파일이 없어요.");
  }
  reload();
});

// 오른쪽 칸 아래: 후루츠·인스타 로그인 상태(제품마다가 아니라 한 번만). 안 돼 있으면 로그인 버튼.
function renderLogin() {
  const box = document.getElementById("loginBox");
  box.innerHTML = "";
  for (const [name, ok, login, okMsg, failMsg] of [
    ["후루츠", fruitsOk, () => filesApi.fruitsLogin(), "후루츠 로그인 완료", "후루츠 로그인이 확인되지 않았어요"],
    ["인스타", instaOk, () => filesApi.instaLogin(), "인스타 로그인 완료", "collectroom_ 로그인이 확인되지 않았어요"],
  ]) {
    const row = el("div", "login-row " + (ok === true ? "ok" : ok === false ? "no" : ""));
    row.appendChild(el("b", "", name));
    if (ok === false) {
      const b = el("button", "btn btn-primary btn-inline", "로그인");
      b.addEventListener("click", async () => {
        const v = await run(login);
        toast(v ? okMsg : failMsg);
        reload();
      });
      row.appendChild(b);
    } else row.appendChild(el("span", "", ok ? "로그인됨" : "확인 중…"));
    box.appendChild(row);
  }
}

function renderActions() {
  const n = checked.size;
  selCountEl.textContent = n ? `${n}개 선택됨` : "선택한 제품 없음";
  document.querySelectorAll(".act:not(.act-free)").forEach((b) => (b.disabled = n === 0));
}

function deleteButton(id, name) {
  const x = el("button", "x-del", "✕");
  x.title = "휴지통으로";
  x.draggable = false;
  x.addEventListener("mousedown", (e) => e.stopPropagation());
  x.addEventListener("dblclick", (e) => e.stopPropagation());
  x.addEventListener("click", async (e) => {
    e.stopPropagation();
    if (await run(() => filesApi.deletePhoto(id, name))) toast("휴지통으로 옮겼어요.");
    reload();
  });
  return x;
}

function photoTile(t, name, badge, { reorderable }) {
  const ph = el("div", "ph");
  ph.draggable = true;
  ph.title = name;
  ph.dataset.name = name;
  const img = el("img");
  ph.appendChild(img);
  if (badge) ph.appendChild(el("span", "badge", badge));
  ph.appendChild(deleteButton(t.id, name));
  filesApi.thumb(t.id, name).then((src) => (img.src = src)).catch(() => {});
  ph.addEventListener("dblclick", () => filesApi.openPhoto(t.id, name));
  ph.addEventListener("dragstart", (e) => {
    e.dataTransfer.setData(PHOTO_TYPE, JSON.stringify({ id: t.id, name, reorderable }));
    e.dataTransfer.effectAllowed = "move";
    ph.classList.add("dragging");
  });
  ph.addEventListener("dragend", () => ph.classList.remove("dragging"));
  return ph;
}

function miniDrop(title, hint, onFiles) {
  const box = el("div", "mini-drop");
  box.appendChild(el("b", "", title));
  box.appendChild(el("span", "", hint));
  box.addEventListener("dragover", (e) => {
    if (isFileDrag(e)) {
      e.preventDefault();
      e.stopPropagation();
      box.classList.add("drop");
    }
  });
  box.addEventListener("dragleave", () => box.classList.remove("drop"));
  box.addEventListener("drop", async (e) => {
    e.preventDefault();
    e.stopPropagation();
    box.classList.remove("drop");
    if (!isFileDrag(e)) return;
    await onFiles([...e.dataTransfer.files].map((f) => filesApi.pathForFile(f)));
    reload();
  });
  return box;
}

// ---- 가운데: 선택한 제품 ----
// 작업 순서대로 한 줄로: 머리(제품명·남은 일) → 문제(있을 때만) → 사진 → 상품 정보 → 업로드.
// 상품 정보는 한 덩어리 폼(브랜드·성별·상태·카테고리·서브·사이즈·실측·소재·하자)이고,
// 로그인·업로드 상태는 맨 아래 업로드 칸에만 둔다.

// 업로드 실패 상자(후루츠·인스타 공용): 오류 코드, 이유, 시각, 실패 화면.
function errorBox(e, what) {
  const box = el("div", "ferr");
  box.appendChild(el("b", "", `${what} ${e.preview ? "미리 채우기" : "업로드"} 실패 · ${e.code} (${e.step})`));
  box.appendChild(el("div", "", e.message));
  box.appendChild(el("div", "ferr-at", new Date(e.at).toLocaleString("ko-KR")));
  if (e.shot) {
    // 실패 순간 화면을 상자 안에 바로 보여준다. 누르면 크게.
    const img = el("img", "ferr-shot");
    img.src = "file://" + encodeURI(e.shot);
    img.title = "누르면 크게 보기";
    img.addEventListener("click", () => run(() => filesApi.openShot(e.shot)));
    box.appendChild(img);
  }
  return box;
}

// 탭 상태 점: 회색 정보 필요 / 파랑 업로드 준비됨 / 빨강 실패 / 초록 둘 다 올라감
// (계산은 main의 tabStage - 메인 창 상품 보드 카드도 같은 값을 쓴다)
function tabStatus(t) {
  return t.stage;
}

function section(hint, title) {
  const sec = el("div", "sec");
  const st = el("div", "sec-title");
  if (title) st.appendChild(el("h3", "", title));
  if (hint) st.appendChild(el("span", "", hint));
  sec.appendChild(st);
  return { sec, st };
}

function renderDetail() {
  // 같은 상품을 다시 그릴 때(칩 누름·입력 저장 등)는 오른쪽 정보 칸 스크롤 위치를 그대로 둔다
  const prevInfo = detailEl.querySelector(".pinfo");
  const same = detailEl.dataset.tabId === String(activeId);
  const keepScroll = prevInfo && same ? prevInfo.scrollTop : 0;
  const prevStrip = detailEl.querySelector(".pstrip");
  const keepStrip = prevStrip && same ? prevStrip.scrollTop : 0;
  detailEl.innerHTML = "";
  detailEl.dataset.tabId = String(activeId);
  detailEl.classList.remove("flow");
  if (activeId === UNSORTED) {
    detailEl.classList.add("flow");
    return renderUnsorted();
  }
  const t = state.tabs.find((x) => x.id === activeId);
  if (!t) {
    detailEl.classList.add("flow");
    detailEl.appendChild(el("div", "empty", "업로드전 상품이 없어요. 재고관리에서 업로드전으로 옮기면 여기에 생겨요."));
    return;
  }
  // 그레일드 상품 페이지처럼: 세로 썸네일 | 큰 사진 | 정보·올리기. 사진과 정보를 한 화면에서 같이 본다.
  const pv = el("div", "pv");
  // 사진이 하나도 없으면 왼쪽 세로 썸네일 줄을 아예 빼고 큰 사진 칸을 넓게 쓴다
  if (allPhotos(t).length) pv.appendChild(photoStrip(t));
  else pv.classList.add("no-strip");
  const viewer = photoViewer(t);
  pv.appendChild(viewer);
  // 아래 실착·실측 놓기 칸과 도구 줄은 왼쪽 썸네일 줄 밑까지 가로로 펼친다(썸네일 줄 아래 빈 여백 없이)
  const foot = el("div", "vfoot");
  viewer.querySelectorAll(":scope > .vbar, :scope > .plinks").forEach((n) => foot.appendChild(n));
  pv.appendChild(foot);
  const info = el("div", "pinfo");
  info.appendChild(headPart(t));
  const problems = problemPart(t);
  if (problems) info.appendChild(problems);
  if (t.folderExists) info.appendChild(infoPart(t));
  pv.appendChild(info);
  detailEl.appendChild(pv);
  if (keepScroll) info.scrollTop = keepScroll;
  const strip = detailEl.querySelector(".pstrip");
  if (strip && keepStrip) strip.scrollTop = keepStrip;
}

// 상품별로 지금 크게 보고 있는 사진 이름
const bigPhoto = new Map();
const allPhotos = (t) => [...t.photos.thumbs, ...t.photos.numbered, ...t.photos.others];
function currentBig(t) {
  const list = allPhotos(t);
  const cur = bigPhoto.get(t.id);
  return list.includes(cur) ? cur : list[0];
}
function showBig(t, name) {
  bigPhoto.set(t.id, name);
  // 큰 사진 한 장만 바로 바꾸고, 왼쪽 썸네일 표시를 옮긴다(화면을 다시 그리지 않음)
  const img = detailEl.querySelector(".photos img.big");
  if (!img) return renderDetail();
  loadBig(t, img, name);
  detailEl.querySelectorAll(".pstrip .ph").forEach((ph) => {
    const on = ph.dataset.name === name;
    ph.classList.toggle("on", on);
    if (on) ph.scrollIntoView({ block: "nearest" });
  });
}
const BIG_H = 1400;
function loadBig(t, img, name) {
  img.dataset.name = name;
  return filesApi
    .thumb(t.id, name, BIG_H)
    // 빠르게 여러 장을 누르면 마지막에 누른 사진만 보여준다
    .then((src) => img.dataset.name === name && (img.src = src))
    .catch(() => {});
}
// 나머지 큰 사진도 미리 만들어 둬서 누르는 즉시 바뀌게 한다. 다른 상품으로 넘어가면 멈춘다.
async function warmBig(t) {
  for (const n of allPhotos(t)) {
    if (activeId !== t.id) return;
    await filesApi.thumb(t.id, n, BIG_H).catch(() => {});
  }
}

// 오른쪽 위: 상태 태그 + 제품명(=폴더 이름) + 메루카리 제목 + 올리기·설명 글·넘기기
function headPart(t) {
  const head = el("div", "phead");
  const st = tabStatus(t);
  head.appendChild(el("span", "ptag " + st.cls, st.label));
  // 긴 제품명도 다 보이게 줄바꿈되는 칸(Enter = 저장)
  const name = el("textarea", "name-input");
  name.rows = 2;
  name.value = t.folder || "";
  name.placeholder = "제품명 (입력하면 업로드 파일에 폴더가 생겨요)";
  name.setAttribute("list", "freeFolders");
  const saveName = async () => {
    const v = name.value.trim();
    if (!v || v === t.folder) return;
    const done = await run(() => filesApi.setName(t.id, v));
    if (done) toast(t.folder ? "제품명을 바꿨어요." : "폴더를 만들었어요.");
    reload();
  };
  name.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      name.blur();
    }
  });
  name.addEventListener("blur", saveName);
  head.appendChild(name);
  if (!t.folder) {
    const sug = el("div", "suggest");
    const busy = state.job && state.job.running;
    sug.appendChild(el("span", "", busy ? "Claude가 작업 중이에요…" : t.nameTried ? "제안을 못 받았어요." : ""));
    const b = el("button", "btn", "Claude에게 제품명 받기");
    b.disabled = !!busy;
    b.addEventListener("click", async () => {
      await run(() => filesApi.suggestNames());
      reload();
    });
    sug.appendChild(b);
    head.appendChild(sug);
  }
  const merc = el("div", "merc-title", t.mercariTitle || "");
  if (t.sourceUrl) {
    const a = el("a", "", "메루카리");
    a.addEventListener("click", () => filesApi.openExternal(t.sourceUrl));
    merc.appendChild(a);
  }
  head.appendChild(merc);

  // 올리기: 이 상품만 후루츠·인스타(아직 안 올라간 쪽만). 빠진 정보가 있으면 회색으로 잠기고 이유를 보여준다.
  const pills = el("div", "pills");
  const left = [["fruits", "후루츠", t.fruitsUploadedAt], ["insta", "인스타", t.instaUploadedAt]].filter(([, , at]) => !at);
  const up = el("button", "pill k");
  const miss = (t.fruits && t.fruits.missing) || [];
  if (!left.length) {
    up.textContent = "둘 다 올라갔어요";
    up.disabled = true;
  } else if (!t.folderExists) {
    up.textContent = "제품명부터 정해 주세요";
    up.disabled = true;
  } else if (left.some(([k]) => k === "fruits") && miss.length) {
    up.textContent = `${miss.join(" · ")} 먼저 채워 주세요`;
    up.disabled = true;
  } else {
    up.textContent = `${left.map(([, n]) => n).join(" · ")} 올리기`;
    up.addEventListener("click", async () => {
      await run(() => confirmUpload([t.id], left.map(([k]) => k)));
      reload();
    });
  }
  pills.appendChild(up);
  const two = el("div", "two");
  const txtBtn = el("button", "pill", t.hasTxt ? "설명 글" : "설명 글 만들기");
  txtBtn.disabled = !t.folderExists;
  txtBtn.title = "txt를 텍스트 편집기로 열어요(없으면 양식대로 만들어서)";
  txtBtn.addEventListener("click", async () => {
    await run(() => filesApi.openTxt(t.id));
    reload();
  });
  const finishBtn = el("button", "pill");
  finishBtn.innerHTML = '넘기기<svg viewBox="0 0 16 16"><path d="M3 8h9.5M8.5 4l4 4-4 4"/></svg>';
  finishBtn.title = "업로드 완료 폴더로 옮기고 목록에서 빼요";
  finishBtn.addEventListener("click", async () => {
    if (!confirm(`"${t.folder || t.mercariTitle}" 을(를) 업로드 완료로 넘길까요?`)) return;
    await run(() => filesApi.finish(t.id));
    toast("업로드 완료로 넘겼어요.");
    reload();
  });
  two.append(txtBtn, finishBtn);
  pills.appendChild(two);
  head.appendChild(pills);
  return head;
}

// 막힌 곳 - 탭 위에, 있을 때만: 이 제품의 업로드 실패(이유 + 실패 순간 화면), 자가 점검 실패.
function problemPart(t) {
  const bad = selfcheck ? [["후루츠", selfcheck.fruits], ["인스타", selfcheck.insta]].filter(([, r]) => r && !r.ok) : [];
  const fails = [["후루츠", t.fruitsUploadedAt, t.fruitsError], ["인스타", t.instaUploadedAt, t.instaError]].filter(([, at, e]) => !at && e && !e.preview);
  const taskFails = Object.entries(t.taskErrors || {});
  if (!bad.length && !fails.length && !taskFails.length) return null;
  const wrap = el("div", "sec");
  for (const [name, , e] of fails) wrap.appendChild(errorBox(e, name));
  // 업로드 말고 다른 작업(소재·실측 읽기) 실패: 이유 + 시각, 닫기로 지운다
  for (const [kind, e] of taskFails) {
    const box = el("div", "ferr");
    const head = el("div", "ferr-head");
    head.appendChild(el("b", "", `${kind} 실패`));
    const x = el("button", "ferr-x", "닫기");
    x.addEventListener("click", () => run(() => filesApi.clearTaskError(t.id, kind)).then(reload));
    head.appendChild(x);
    box.appendChild(head);
    box.appendChild(el("div", "", e.message));
    box.appendChild(el("div", "ferr-at", new Date(e.at).toLocaleString("ko-KR")));
    wrap.appendChild(box);
  }
  for (const [name, r] of bad) {
    const box = errorBox({ ...r, at: selfcheck.at, preview: false }, name);
    box.firstChild.textContent = `자가 점검: ${name} 화면에서 막힘 · ${r.code} (${r.step}) - 진짜 올리기 전에 고쳐야 해요`;
    wrap.appendChild(box);
  }
  return wrap;
}

// 왼쪽 세로 썸네일: 누르면 크게, 끌어서 순서 변경(번호 사진 위에 놓으면 그 앞으로), 왼쪽 목록에 놓으면 그 상품으로 이동
function photoStrip(t) {
  const strip = el("div", "pstrip");
  if (!t.folderExists) return strip;
  const big = currentBig(t);
  const add = (n, badge, reorderable) => {
    const tile = photoTile(t, n, badge, { reorderable });
    if (n === big) tile.classList.add("on");
    tile.addEventListener("click", () => showBig(t, n));
    strip.appendChild(tile);
    return tile;
  };
  t.photos.thumbs.forEach((n) => add(n, n.normalize("NFC").replace(/\.[^.]+$/, "").replace(/ 썸네일$/, ""), false));
  t.photos.numbered.forEach((n, i) => {
    const tile = add(n, String(i + 1), true);
    tile.addEventListener("dragover", (e) => {
      if (!isPhotoDrag(e)) return;
      e.preventDefault();
      tile.classList.add("before");
    });
    tile.addEventListener("dragleave", () => tile.classList.remove("before"));
    tile.addEventListener("drop", async (e) => {
      if (!isPhotoDrag(e)) return;
      e.preventDefault();
      e.stopPropagation();
      tile.classList.remove("before");
      const p = JSON.parse(e.dataTransfer.getData(PHOTO_TYPE));
      if (p.id !== t.id || !p.reorderable || p.name === n) return;
      const order = t.photos.numbered.filter((x) => x !== p.name);
      order.splice(order.indexOf(n), 0, p.name);
      await run(() => filesApi.reorder(t.id, order));
      reload();
    });
  });
  t.photos.others.forEach((n) => add(n, n.replace(/\.[^.]+$/, ""), false));
  return strip;
}

// 가운데 큰 사진 한 장: 왼쪽 썸네일을 누르면 바로 바뀌고, 두 번 클릭하면 미리보기로 크게. 파인더 사진을 놓으면 다음 번호로 추가.
function photoViewer(t) {
  const v = el("div", "viewer");
  const crumb = el("div", "vcrumb");
  const big = currentBig(t);
  crumb.append(el("span", "u", "업로드 파일"), el("i", "", "›"), el("span", t.folder ? "u" : "", t.folder || "제품명 없음"));
  if (t.folderExists) crumb.firstChild.addEventListener("click", () => filesApi.openFolder(t.id));
  v.appendChild(crumb);

  const photos = el("div", "photos");
  if (!t.folderExists) {
    photos.appendChild(el("div", "no-folder", "오른쪽에 제품명을 입력하면 폴더가 생기고, 그다음 사진을 여기로 끌어다 놓을 수 있어요."));
    v.appendChild(photos);
    return v;
  }
  if (big) {
    const img = el("img", "big");
    img.title = "두 번 클릭하면 크게 보기";
    img.addEventListener("dblclick", () => filesApi.openPhoto(t.id, img.dataset.name));
    photos.appendChild(img);
    loadBig(t, img, big).then(() => warmBig(t));
  } else {
    const empty = el("div", "empty-photos");
    empty.appendChild(el("b", "", "사진 없음"));
    empty.appendChild(el("span", "", "파인더에서 사진을 여기로 끌어다 놓으면 추가돼요"));
    photos.appendChild(empty);
  }
  photos.addEventListener("dragover", (e) => {
    if (isFileDrag(e) || isPhotoDrag(e)) {
      e.preventDefault();
      if (isFileDrag(e)) photos.classList.add("drop");
    }
  });
  photos.addEventListener("dragleave", (e) => {
    if (!photos.contains(e.relatedTarget)) photos.classList.remove("drop");
  });
  photos.addEventListener("drop", async (e) => {
    e.preventDefault();
    photos.classList.remove("drop");
    if (isPhotoDrag(e)) {
      // 번호 사진을 큰 사진 칸에 놓으면 맨 뒤로
      const p = JSON.parse(e.dataTransfer.getData(PHOTO_TYPE));
      if (p.id !== t.id || !p.reorderable) return;
      const order = t.photos.numbered.filter((x) => x !== p.name).concat(p.name);
      await run(() => filesApi.reorder(t.id, order));
    } else {
      const paths = [...e.dataTransfer.files].map((f) => filesApi.pathForFile(f));
      const added = await run(() => filesApi.add(t.id, paths));
      if (added) toast(`${added.length}장 추가했어요.`);
    }
    reload();
  });
  v.appendChild(photos);

  // 아래: 이 상품 전용 놓기 칸 + 사진 도구
  const bar = el("div", "vbar");
  bar.appendChild(
    miniDrop("실착 사진", "인스타·후루츠(1:1) 썸네일을 바로 만들어요", async (paths) => {
      const has = t.photos.thumbs.length > 0;
      const replace = has && confirm("이미 썸네일이 있어요. 새 실착 사진으로 바꿀까요?\n(취소하면 착용 사진으로만 추가해요)");
      const r = await run(() => filesApi.addWorn(t.id, paths, replace));
      if (r) toast(r.includes("인스타 썸네일.jpg") ? "썸네일을 만들었어요." : "착용 사진으로 추가했어요.");
    })
  );
  // 신발은 잴 칸이 없어서 실측 사진을 받지 않는다
  if (!isShoes(t)) {
    bar.appendChild(
      miniDrop("실측 사진", "Claude가 이 사진만 보고 실측 칸을 채워요", async (paths) => {
        if (await run(() => filesApi.addMeasure(t.id, paths))) toast("실측 읽는 중…");
      })
    );
  }
  v.appendChild(bar);
  const tools = el("div", "plinks");
  const openBtn = el("button", "", "폴더 열기");
  openBtn.addEventListener("click", () => filesApi.openFolder(t.id));
  tools.appendChild(openBtn);
  // 인스타 썸네일(실착 3:4)은 있는데 후루츠 썸네일(1:1)이 없으면 만들어 주는 버튼
  const thumbNames = t.photos.thumbs.map((n) => n.replace(/\.[^.]+$/, "").normalize("NFC"));
  if (thumbNames.includes("인스타 썸네일") && !thumbNames.includes("후루츠 썸네일")) {
    const sq = el("button", "", "후루츠 썸네일 만들기");
    sq.title = "인스타 썸네일을 흰 정사각형(1:1)에 넣어 후루츠 썸네일을 만들어요";
    sq.addEventListener("click", async () => {
      if (await run(() => filesApi.makeFruitsThumb(t.id))) toast("후루츠 썸네일을 만들었어요.");
      reload();
    });
    tools.appendChild(sq);
  }
  tools.appendChild(el("span", "drop-hint", "썸네일을 끌어 순서 변경 · 왼쪽 목록에 놓으면 그 상품으로 이동"));
  v.appendChild(tools);
  return v;
}

function isShoes(t) {
  return !!t.fruits && t.fruits.category === "신발";
}

// 상품 정보: 후루츠 고르는 칸 + 설명 글(txt)에 들어가는 실측·소재·하자를 한 폼으로.
// 후루츠 칸은 여기서 고른 그대로 업로드 스크립트가 누른다(Claude가 추측하지 않음). 로그인과 상관없이 늘 고를 수 있다.
// 고치면 바로 저장된다(후루츠 칸은 앱에, 실측·소재·하자는 txt에).
function infoPart(t) {
  const f = t.fruits || {};
  const miss = f.missing || [];
  const { sec, st } = section(miss.length ? `${miss.join(", ")}만 고르면 돼요` : "다 채워졌어요", "상품 정보");
  const saved = el("span", "saved", "저장됨");
  st.appendChild(saved);
  const flash = () => {
    saved.classList.add("show");
    setTimeout(() => saved.classList.remove("show"), 1200);
  };
  const form = el("div", "fform");
  const row = (label, content, needed, cls) => {
    const r = el("div", "frow" + (needed ? " need" : "") + (cls ? " " + cls : ""));
    r.appendChild(el("span", "flabel", label));
    r.appendChild(content);
    return r;
  };
  const save = async (patch) => {
    await run(() => filesApi.saveFruits(t.id, patch));
    reload();
  };
  // 선택지가 많으면(사이즈) 선택된 것·추천 것과 자주 쓰는 사이즈(XS~XL, 바지 28~34, 신발 250~280)만 보이고 나머지는 '더보기'로 접는다.
  const CORE = ["XS", "S", "M", "L", "XL", "28", "29", "30", "31", "32", "33", "34", "250", "255", "260", "265", "270", "275", "280"];
  const chips = (value, options, key, hint, collapse) => {
    const box = el("div", "chips");
    if (!options.length) box.appendChild(el("span", "chip-hint", hint));
    const keep = collapse && options.length > 8 && !sizeOpen.has(t.id) ? options.filter((o) => o === value || o === collapse.guess || CORE.includes(o)) : null;
    for (const o of keep && keep.length ? keep : options) {
      const c = el("button", "chip" + (o === value ? " on" : ""), o + (collapse && o === collapse.guess ? " · 추천" : ""));
      c.addEventListener("click", () => o !== value && save({ [key]: o }));
      box.appendChild(c);
    }
    if (keep && keep.length && keep.length < options.length) {
      const more = el("button", "chip chip-more", `더보기 (${options.length - keep.length})`);
      more.addEventListener("click", () => {
        sizeOpen.add(t.id);
        renderDetail();
      });
      box.appendChild(more);
    }
    return box;
  };
  const cats = fruitsTax.categories;
  const subs = cats[f.category] ? Object.keys(cats[f.category]) : [];
  const info = cats[f.category] && cats[f.category][f.subCategory];
  const sizes = info ? fruitsTax.sizes[info.sizes] : [];
  const need = (k) => miss.includes(k);

  const brand = el("input", "field");
  brand.value = f.brand || "";
  brand.placeholder = (f.brandAuto || []).length ? `비우면 자동: ${f.brandAuto.join(" → ")} 순서로 찾아요` : "브랜드를 못 뽑았어요. 직접 적어 주세요";
  brand.addEventListener("keydown", (e) => e.key === "Enter" && brand.blur());
  brand.addEventListener("change", () => save({ brand: brand.value }));

  form.append(
    row("브랜드", brand, need("브랜드")),
    row("성별", chips(f.gender, fruitsTax.genders, "gender"), need("성별")),
    row("상태", chips(f.condition, fruitsTax.conditions, "condition"), need("상태")),
    row("카테고리", chips(f.category, Object.keys(cats), "category"), need("카테고리")),
    row("서브", chips(f.subCategory, subs, "subCategory", "카테고리를 먼저 골라요"), need("서브카테고리")),
    row("사이즈", chips(f.size, sizes, "size", "서브카테고리를 먼저 골라요", { guess: f.sizeGuess }), need("사이즈")),
    row(isShoes(t) ? "사이즈 표기" : "실측", measureBox(t, flash), false, t.sizeForm && !t.sizeForm.free ? "meas" : ""),
    row("소재", listBox(t, "materials", "예: 면 100%", /^·\s*/, flash)),
    row("하자", listBox(t, "defects", "예: 좌측 소매 이염 (마지막 사진 참조)", /^※\s*/, flash))
  );
  // 태그(소재 라벨) 사진이 있으면 소재 줄 옆에서 바로 읽게 한다.
  if (t.photos.others.some((n) => n.normalize("NFC").startsWith("소재"))) {
    const rb = el("button", "btn btn-inline", "태그에서 소재 읽기");
    rb.disabled = !!(state.job && state.job.running);
    rb.addEventListener("click", async () => {
      await run(() => filesApi.readMaterials(t.id));
      reload();
    });
    form.children[7].appendChild(rb);
  }
  sec.appendChild(form);
  return sec;
}

// 실측: 설명 글(txt)의 Size 줄. 카테고리에 맞는 칸(총장·어깨…)으로, 칸이 없는 종류는 한 줄로.
function measureBox(t, flash) {
  const sf = t.sizeForm || { free: true, line: t.size };
  const box = el("div", "mbox");
  if (sf.free) {
    const size = el("input", "field");
    size.value = sf.line;
    size.placeholder = "예: 26cm (255 추천)";
    size.addEventListener("change", async () => {
      if (await run(() => filesApi.saveListing(t.id, { size: size.value.trim() }))) flash();
    });
    box.appendChild(size);
    return box;
  }
  const grid = el("div", "mgrid");
  const cell = (label, value, ph, onSave) => {
    const w = el("label", "mcell");
    w.appendChild(el("span", "", label));
    const inp = el("input", "field");
    inp.value = value;
    inp.placeholder = ph;
    inp.addEventListener("keydown", (e) => e.key === "Enter" && inp.blur());
    inp.addEventListener("change", async () => {
      if (await run(() => onSave(inp.value.trim()))) {
        flash();
        reload();
      }
    });
    w.appendChild(inp);
    return w;
  };
  grid.appendChild(cell("표기", sf.label, "예: M", (v) => filesApi.saveSize(t.id, { label: v, values: {} })));
  for (const x of sf.fields) grid.appendChild(cell(x.name, x.value, "cm", (v) => filesApi.saveSize(t.id, { values: { [x.name]: v } })));
  box.appendChild(grid);
  box.appendChild(el("div", "fmeas", `설명 글에는: - Size : ${sf.line || "(비어 있음)"}`));
  return box;
}

// 소재·하자: 한 줄에 하나씩. 앞의 · / ※ 는 자동으로 붙는다.
function listBox(t, key, ph, prefix, flash) {
  const ta = el("textarea", "field");
  ta.value = (t[key] || []).join("\n");
  ta.placeholder = ph;
  ta.addEventListener("change", async () => {
    const list = ta.value.split("\n").map((l) => l.replace(prefix, "").trim()).filter(Boolean);
    if (await run(() => filesApi.saveListing(t.id, { [key]: list }))) flash();
    t[key] = list;
  });
  return ta;
}


selectAllEl.addEventListener("click", () => {
  const all = checked.size === state.tabs.length;
  checked.clear();
  if (!all) state.tabs.forEach((t) => checked.add(t.id));
  renderTabs();
  renderActions();
});

const ACTIONS = {
  "photoshop-bg": () => filesApi.psBackground(),
  resize: () => filesApi.psFit(),
  saveall: () => filesApi.psSaveAll(),
  fruits: (ids) => confirmUpload(ids, ["fruits"]),
  insta: (ids) => confirmUpload(ids, ["insta"]),
  both: (ids) => confirmUpload(ids, ["fruits", "insta"]),
};

// 실제로 공개 게시되는 일이라 누르기 전에 한 번 묻는다.
function confirmUpload(ids, platforms) {
  const names = state.tabs.filter((t) => ids.includes(t.id)).map((t) => `· ${t.folder || t.mercariTitle}`);
  const where = platforms.map((p) => (p === "fruits" ? "후루츠" : "인스타")).join(" + ");
  const missing = platforms.includes("fruits")
    ? state.tabs.filter((t) => ids.includes(t.id) && !t.fruitsUploadedAt && t.fruits && t.fruits.missing.length).map((t) => `· ${t.folder}: ${t.fruits.missing.join(", ")}`)
    : [];
  if (missing.length) {
    alert(`후루츠 정보가 빠진 제품이 있어요. 탭에서 골라주세요.\n\n${missing.join("\n")}`);
    return null;
  }
  const how = platforms.includes("insta") ? "후루츠는 건당 30초, 인스타는 건당 1분 안팎이에요(크롬 필요 없음)." : "건당 30초 안팎이에요.";
  if (!confirm(`${where}에 올릴까요?\n\n${names.join("\n")}\n\n${how}`)) return null;
  return filesApi.upload(ids, platforms);
}
document.querySelectorAll(".act").forEach((b) =>
  b.addEventListener("click", async () => {
    const fn = ACTIONS[b.dataset.act];
    if (!fn) return toast(`"${b.textContent}"은 아직 연결 전이에요.`);
    await run(() => fn([...checked]));
    reload();
  })
);

// 창 밖(파인더)에서 놓친 파일이 창에 떨어져도 파일을 열어버리지 않게 막는다.
window.addEventListener("dragover", (e) => e.preventDefault());
window.addEventListener("drop", (e) => e.preventDefault());

const bulk = document.getElementById("bulk");
bulk.addEventListener("dragover", (e) => {
  if (isFileDrag(e)) {
    e.preventDefault();
    bulk.classList.add("drop");
  }
});
bulk.addEventListener("dragleave", () => bulk.classList.remove("drop"));
bulk.addEventListener("drop", async (e) => {
  e.preventDefault();
  bulk.classList.remove("drop");
  if (!isFileDrag(e)) return;
  const paths = [...e.dataTransfer.files].map((f) => filesApi.pathForFile(f));
  const n = await run(() => filesApi.addUnsorted(paths));
  if (n) toast(`${n}장 받았어요. Claude가 정리 중이에요.`);
  else if (n === 0) toast("사진 파일이 없어요.");
  reload();
});

filesApi.onChanged(reload);
// 파인더에서 직접 폴더를 고쳤을 수도 있으니 창에 돌아올 때마다 다시 읽는다.
window.addEventListener("focus", reload);
reload();
