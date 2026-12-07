// inventory-app/renderer.js
// 관세율/부가세율/국제배송비는 고정값이라 설정 화면 없이 여기 상수로만 둔다.
const DUTY_RATE = 0.13;
const VAT_RATE = 0.10;
const INTL_SHIPPING_JPY = 500;
const FEE_JPY = 300;

let currentSettings = null;

function updateFxRateChip() {
  const chip = document.getElementById("fxRateChip");
  if (currentSettings && currentSettings.fxRate) {
    chip.textContent = `100엔 ≈ ${currentSettings.fxRate}원`;
    chip.hidden = false;
  } else {
    chip.hidden = true;
  }
}

async function loadCurrentSettings() {
  currentSettings = await window.api.getSettings();
  updateFxRateChip();
}

// 켄즈포스트 로그인은 더 이상 쓰지 않는다 - 로그인이 없으면 main.js의 fetch-item이
// 메루카리 상품 페이지에서 가격/제목/사진을 대신 읽는다.
const urlInput = document.getElementById("urlInput");

async function showManualForm(prefillTitle) {
  if (!currentSettings) await loadCurrentSettings();
  document.getElementById("saveForm").hidden = false;
  document.getElementById("titleField").value = prefillTitle || "";
  document.getElementById("fxField").value = document.getElementById("fxField").value || currentSettings.fxRate;
}

// 사용자가 고른 사진 파일을 썸네일 정도 크기로 줄여서 data URL로 만든다 -
// 원본 그대로 저장하면 inventory.json이 금방 무거워진다.
function resizeImageToDataUrl(file, maxDim = 400) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        let { width, height } = img;
        if (width > height && width > maxDim) {
          height = Math.round((height * maxDim) / width);
          width = maxDim;
        } else if (height >= width && height > maxDim) {
          width = Math.round((width * maxDim) / height);
          height = maxDim;
        }
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        canvas.getContext("2d").drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL("image/jpeg", 0.85));
      };
      img.onerror = reject;
      img.src = reader.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

let manualImageDataUrl = null;
const manualImageField = document.getElementById("manualImageField");
const manualImagePreview = document.getElementById("manualImagePreview");

manualImageField.addEventListener("change", async () => {
  const file = manualImageField.files[0];
  if (!file) return;
  manualImageDataUrl = await resizeImageToDataUrl(file);
  manualImagePreview.src = manualImageDataUrl;
  manualImagePreview.hidden = false;
});

async function handleAddFromUrl() {
  const url = urlInput.value.trim();
  if (!url) return;
  const resultDiv = document.getElementById("fetchResult");
  let result;
  try {
    result = await window.api.fetchItem(url);
  } catch (err) {
    resultDiv.textContent = `링크를 불러오지 못했어요 (${err.message}). 아래 값을 직접 입력해주세요.`;
    await showManualForm();
    return;
  }
  if (result.jpyPrice == null) {
    // 메루카리가 아닌 켄즈포스트 링크(야후옥션 등)는 로그인 없이 가격을 읽을 방법이 없다.
    resultDiv.textContent = "가격을 자동으로 못 읽었어요. 아래 값을 직접 입력해주세요.";
    await showManualForm(result.title);
    return;
  }
  const fetchedFields = {
    title: result.title || "제목 없음",
    imageUrl: result.imageUrl,
    sourceUrl: url,
    jpyPrice: result.jpyPrice,
    fxRate: result.fxRate,
    dutyRate: result.dutyRate,
    vatRate: result.vatRate,
    localShippingJpy: result.localShippingJpy,
    intlShippingJpy: result.intlShippingJpy,
    feeJpy: result.feeJpy,
    costKrw: result.costKrw,
    targetPrice: result.minPrice,
  };

  // 같은 링크를 다시 붙여넣으면(예: 처음엔 제목을 못 읽어서 다시 시도하는 경우)
  // 새 항목을 또 만들지 않고, 아직 안 팔린 기존 항목을 찾아서 값만 갱신한다.
  const existingItems = await window.api.listItems();
  const existing = existingItems.find((i) => i.sourceUrl === url && i.status !== "판매완료");

  if (existing) {
    await window.api.updateItem(existing.id, {
      ...fetchedFields,
      // 사용자가 이미 직접 고쳐둔 판매가는 덮어쓰지 않는다. 아직 고친 적 없으면
      // 판매가 칸은 비워두고 추천가는 플레이스홀더로만 보여준다.
      listPrice: existing.listPriceEdited ? existing.listPrice : null,
    });
    // fetch-item은 항상 현지배송비 0 기준으로 원가를 내려주기 때문에, 이미 직접
    // 입력해둔 현지배송비가 있었다면 그게 0으로 덮어써진다 - 새로 받아온
    // 엔화가격/환율 기준으로 그 값을 다시 반영해서 원가를 제대로 재계산한다.
    const preservedLocalShipping = existing.localShippingJpy ?? 0;
    if (preservedLocalShipping) {
      await window.api.updateLocalShipping(existing.id, preservedLocalShipping);
    }
    resultDiv.textContent = "이미 있던 항목을 최신 정보(환율 포함)로 갱신했어요.";
  } else {
    // listPrice를 안 주면 비어있는 채로 등록되고, 추천가(targetPrice)는
    // 판매가 칸에 플레이스홀더로만 보인다.
    await window.api.saveItem(fetchedFields);
    resultDiv.textContent = "재고에 추가했어요!";
  }
  // 이전 시도에서 열려있던 수동입력 폼이 있었다면(자동으로 이번엔 성공했으니) 닫는다.
  document.getElementById("saveForm").hidden = true;
  urlInput.value = "";
  renderList();
}

urlInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") handleAddFromUrl();
});

// 권장 마진율 50% 통일(pricing.js의 getTieredMarginRate와
// 동일한 로직) - 렌더러는 메인 프로세스 모듈을 require할 수 없어서 그대로 복제해둔다.
function getTieredMarginRate(jpyPrice) {
  return 0.5;
}

function computeTieredSalePrice(costKrw, jpyPrice) {
  const rate = getTieredMarginRate(jpyPrice);
  return { rate, price: Math.round(costKrw / (1 - rate)) };
}

function recomputeFromFields() {
  const jpy = Number(document.getElementById("jpyField").value) || 0;
  const fx = Number(document.getElementById("fxField").value) || 0;
  const dutiableJpy = jpy + FEE_JPY + INTL_SHIPPING_JPY;
  const landed = (dutiableJpy * fx) / 100;
  const afterDuty = landed * (1 + DUTY_RATE);
  const cost = Math.round(afterDuty * (1 + VAT_RATE));
  document.getElementById("costField").value = cost;
  document.getElementById("targetField").value = computeTieredSalePrice(cost, jpy).price;
}

["jpyField", "fxField"].forEach((id) => {
  document.getElementById(id).addEventListener("input", recomputeFromFields);
});

document.getElementById("saveForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  await window.api.saveItem({
    title: document.getElementById("titleField").value,
    sourceUrl: document.getElementById("urlInput").value.trim(),
    jpyPrice: Number(document.getElementById("jpyField").value),
    fxRate: Number(document.getElementById("fxField").value),
    dutyRate: DUTY_RATE,
    vatRate: VAT_RATE,
    localShippingJpy: 0,
    intlShippingJpy: INTL_SHIPPING_JPY,
    feeJpy: FEE_JPY,
    costKrw: Number(document.getElementById("costField").value),
    targetPrice: Number(document.getElementById("targetField").value),
    imageUrl: manualImageDataUrl,
  });
  e.target.reset();
  e.target.hidden = true;
  manualImageDataUrl = null;
  manualImagePreview.hidden = true;
  manualImagePreview.src = "";
  document.getElementById("fetchResult").textContent = "재고에 추가했어요!";
  document.getElementById("urlInput").value = "";
  renderList();
});

function daysBetween(fromStr, toStr) {
  const diffMs = new Date(toStr).getTime() - new Date(fromStr).getTime();
  return Math.max(0, Math.floor(diffMs / (1000 * 60 * 60 * 24)));
}

function daysSince(dateStr) {
  return daysBetween(dateStr, new Date());
}

function effectiveListPrice(item) {
  // listPrice가 없는(과거) 항목은 추천 판매가를 대신 쓴다.
  return item.listPrice ?? item.targetPrice;
}

// 재고 입력 탭: 상태별 박스 4개를 가로로 놓고 박스 안에서만 스크롤한다.
// "재고"는 단계 구분이 생기기 전에 등록된 항목의 상태값이라 판매중과 같이 취급한다.
// 개인구매는 사업 재고가 아니라서 보드에 올리지 않는다.
const BOARD_COLUMNS = [
  { title: "배송전", statuses: ["배송전"] },
  { title: "업로드전", statuses: ["업로드전"] },
  { title: "판매중", statuses: ["판매중", "재고"] },
  { title: "판매완료", statuses: ["판매완료"] },
];

// › 버튼을 누르면 한 단계씩만 앞으로 진행한다.
async function advanceStatus(item) {
  const now = new Date().toISOString();
  if (item.status === "배송전") {
    await window.api.updateItem(item.id, { status: "업로드전", statusChangedAt: now });
  } else if (item.status === "업로드전") {
    // listedAt은 "업로드 후 며칠째/며칠만에 판매" 계산용, listedPrice는 이후 할인율의 기준가.
    await window.api.updateItem(item.id, {
      status: "판매중",
      statusChangedAt: now,
      listedAt: now,
      listedPrice: effectiveListPrice(item),
    });
  } else if (item.status === "판매중" || item.status === "재고") {
    // 지금 판매가 칸의 값을 그대로 실제판매가로 기록한다.
    // 판매가 0원은 폐기: 원가가 그대로 손실로 잡히고 마진율 평균에서는 빠진다(stats.js).
    const actual = effectiveListPrice(item);
    if (actual == null) return;
    if (actual === 0 && !confirm(`"${item.title}" 을(를) 0원(폐기)으로 처리할까요? 원가 ${item.costKrw.toLocaleString()}원이 손실로 잡혀요.`)) return;
    await window.api.updateItem(item.id, { status: "판매완료", actualPrice: actual, soldAt: now, statusChangedAt: now });
  }
  renderList();
}

// ‹ 버튼: 한 단계 뒤로. 앞으로 갈 때 기록한 값(업로드일·판매가·판매일)은 지운다.
async function revertStatus(item) {
  const now = new Date().toISOString();
  if (item.status === "업로드전") {
    await window.api.updateItem(item.id, { status: "배송전", statusChangedAt: now });
  } else if (item.status === "판매중" || item.status === "재고") {
    await window.api.updateItem(item.id, { status: "업로드전", statusChangedAt: now, listedAt: null, listedPrice: null });
  } else if (item.status === "판매완료") {
    if (!confirm(`"${item.title}" 판매 기록을 취소하고 판매중으로 돌릴까요?`)) return;
    await window.api.updateItem(item.id, { status: "판매중", statusChangedAt: now, actualPrice: null, soldAt: null });
  }
  renderList();
}

function daysLabel(item) {
  if (item.status === "판매완료") {
    // 좁은 카드에 맞게 짧게 "N일"(업로드 후 며칠 만에 팔렸는지)
    if (!item.listedAt || !item.soldAt) return null;
    const d = daysBetween(item.listedAt, item.soldAt);
    return { text: d === 0 ? "당일" : `${d}일`, warn: false };
  }
  const since = item.listedAt ?? item.statusChangedAt ?? item.createdAt;
  const days = daysSince(since);
  // "0일째"는 어색해서 오늘 들어온 건 "오늘". 판매중으로 2주 넘게 머물면 눈에 띄게 표시한다.
  return { text: days === 0 ? "오늘" : `${days}일째`, warn: !!item.listedAt && days >= 14 };
}

// 재고 카드(그레일드 상품 카드처럼): 위에 세로 사진(왼쪽 위 상태 태그), 아래로
// 원가 · 경과일(작은 회색) / 상품명(굵게) / 원래 메루카리 제목(회색) / 판매가(바로 수정) · 마진 · › 버튼.
function buildCard(item) {
  const sold = item.status === "판매완료";
  const card = document.createElement("div");
  card.className = "kcard" + (sold ? " sold" : "");
  card.title = item.title;

  const photo = document.createElement("div");
  photo.className = "kphoto";
  if (item.imageUrl) photo.style.backgroundImage = `url("${item.imageUrl}")`;
  if (item.sourceUrl) {
    photo.classList.add("clickable");
    photo.addEventListener("click", () => window.api.openExternal(item.sourceUrl));
  }
  card.appendChild(photo);

  const price = sold ? item.actualPrice : effectiveListPrice(item);
  const marginOf = (p) => (p === 0 ? "폐기" : p && item.costKrw ? `${Math.round(((p - item.costKrw) / p) * 100)}%` : "-");
  const margin = document.createElement("span");
  margin.className = "kmargin";
  const setMargin = (p) => {
    margin.textContent = marginOf(p);
  };
  setMargin(price);

  // 사진 왼쪽 위 태그: 업로드전은 준비 여부 점만(무엇이 빠졌는지는 '일괄 작업' 창에서), 판매완료는 SOLD
  const tab = uploadTabs.get(item.id);
  const ready = tab && tab.stage && (tab.stage.cls === "ready" || tab.stage.cls === "done");
  if (sold) {
    const tag = document.createElement("span");
    tag.className = "ktag sold";
    tag.textContent = "SOLD";
    photo.appendChild(tag);
  }

  const body = document.createElement("div");
  body.className = "kbody";

  // 1줄(작은 회색): 원가(눌러서 현지배송비) · 오른쪽 경과일
  const meta = document.createElement("div");
  meta.className = "kmeta";
  const cost = document.createElement("span");
  cost.className = "kcost";
  cost.textContent = `원가 ${item.costKrw.toLocaleString()}`;
  meta.appendChild(cost);
  if (item.localShippingJpy) {
    const ship = document.createElement("span");
    ship.className = "kship";
    ship.textContent = `현지 ¥${item.localShippingJpy.toLocaleString()}`;
    meta.appendChild(ship);
  }
  const label = daysLabel(item);
  if (label) {
    const days = document.createElement("span");
    days.className = `kdays${label.warn ? " warn" : ""}`;
    days.textContent = sold ? `${label.text} 만에` : label.text;
    meta.appendChild(days);
  }
  body.appendChild(meta);

  // 2·3줄: 상품명(업로드 폴더 이름이 있으면 그걸, 없으면 메루카리 제목) / 원래 메루카리 제목
  const name = document.createElement("div");
  name.className = "kname";
  name.textContent = item.uploadFolder || item.title;
  // 업로드전: 상품명 앞 작은 점(노션 상태 점처럼) - 초록 = 준비 완료, 빨강 = 아직
  if (!sold && tab && tab.stage) {
    const dot = document.createElement("span");
    dot.className = "kdot " + (ready ? "ready" : "need");
    dot.title = ready ? "업로드 준비 완료" : "업로드 준비 안 됨";
    name.prepend(dot);
  }
  const orig = document.createElement("div");
  orig.className = "korig";
  orig.textContent = item.uploadFolder ? item.title : " ";
  body.append(name, orig);

  // 4줄: 판매가 · 마진 · (오른쪽) ‹ › 버튼
  const top = document.createElement("div");
  top.className = "ktop";
  if (sold) {
    const p = document.createElement("span");
    p.className = "kprice-text";
    p.textContent = price != null ? price.toLocaleString() : "-";
    const wrap = document.createElement("span");
    wrap.className = "kprice-wrap";
    wrap.append(p);
    top.appendChild(wrap);
  } else {
    const wrap = document.createElement("label");
    wrap.className = "kprice-wrap";
    const input = document.createElement("input");
    // 평소엔 글자처럼 보이고, 마우스를 올리거나 누르면 입력칸이 된다.
    input.type = "text";
    input.inputMode = "numeric";
    input.className = "kprice";
    input.value = fmtNum(item.listPrice);
    // 값을 지워도 추천가가 플레이스홀더로 남는다.
    input.placeholder = fmtNum(item.targetPrice);
    input.title = "판매가 (눌러서 수정)";
    // 칸 폭은 CSS(field-sizing: content)가 글자 길이에 맞춘다
    // 0은 폐기 처리용이라 그대로 받는다. 칸을 비웠을 때만 추천가로 본다.
    input.addEventListener("input", () => setMargin(input.value.trim() ? parseNum(input.value) : item.targetPrice));
    input.addEventListener("focus", () => input.select());
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") input.blur(); });
    input.addEventListener("change", async () => {
      if (!input.value.trim()) return;
      const value = parseNum(input.value);
      await window.api.updateItem(item.id, { listPrice: value, listPriceEdited: true });
      // 판매가만 바뀐 거라 보드를 다시 그리지 않는다(다시 그리면 스크롤이 맨 위로 가고,
      // 이어서 누른 다른 판매가 칸의 포커스도 사라진다). 숫자 모양만 정리하고 대시보드만 갱신.
      item.listPrice = value;
      item.listPriceEdited = true;
      input.value = fmtNum(value);
      setMargin(value);
      refreshShopPanels();
    });
    wrap.append(input);
    top.appendChild(wrap);
  }
  top.appendChild(margin);
  if (sold && price && item.costKrw) margin.classList.add("up");

  // ‹ 이전 단계(마우스를 올렸을 때만) · › 다음 단계(늘 보임)
  const actions = document.createElement("div");
  actions.className = "kactions";
  if (item.status !== "배송전") {
    const back = document.createElement("button");
    back.className = "kback";
    back.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3.5 5.5 8 10 12.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    back.title = "이전 단계로";
    back.addEventListener("click", (e) => {
      e.stopPropagation();
      revertStatus(item);
    });
    actions.appendChild(back);
  }
  if (!sold) {
    const adv = document.createElement("button");
    adv.className = "kadv";
    // 글자 "›"는 기준선 때문에 원 안에서 가운데가 안 맞아서 SVG 화살표를 쓴다.
    adv.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3.5 10.5 8 6 12.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    adv.title = "다음 단계로";
    adv.addEventListener("click", (e) => {
      e.stopPropagation();
      advanceStatus(item);
    });
    actions.appendChild(adv);
  }
  top.appendChild(actions);
  body.appendChild(top);
  card.appendChild(body);

  // 사진 오른쪽 위 ✕ (삭제): 마우스를 올렸을 때만
  const del = document.createElement("button");
  del.className = "kdel";
  // 글자 ✕는 글꼴마다 위아래로 치우쳐서, 정가운데 오도록 선 두 개짜리 그림으로 그린다
  del.innerHTML = '<svg viewBox="0 0 10 10"><path d="M2 2l6 6M8 2l-6 6"/></svg>';
  del.title = "삭제";
  del.addEventListener("click", async (e) => {
    e.stopPropagation();
    if (!confirm(`"${item.title}" 항목을 삭제할까요?`)) return;
    await window.api.deleteItem(item.id);
    renderList();
  });
  photo.appendChild(del);

  // 현지배송비는 드물게만 쓰여서 평소엔 숨기고, 원가를 누르면 입력칸을 연다.
  if (!sold) {
    cost.classList.add("clickable");
    cost.title = "눌러서 현지배송비 입력";
    const pop = document.createElement("div");
    pop.className = "kshippop";
    pop.hidden = true;
    pop.innerHTML = `현지배송비 ¥<input type="text" inputmode="numeric" value="${fmtNum(item.localShippingJpy ?? 0)}">`;
    const shipInput = pop.querySelector("input");
    shipInput.addEventListener("change", async () => {
      await window.api.updateLocalShipping(item.id, parseNum(shipInput.value));
      renderList();
    });
    cost.addEventListener("click", () => {
      pop.hidden = !pop.hidden;
      if (!pop.hidden) shipInput.focus();
    });
    body.appendChild(pop);
  }
  return card;
}

// 업로드 단계 상품 id → 파일 관리 정보(진행 단계 등). 카드에 정보 필요/준비 완료/실패를 붙이는 데 쓴다.
let uploadTabs = new Map();

// 사진·업로드가 바뀌면(일괄 작업 창·Claude 작업·업로드) 카드의 진행 단계를 다시 그린다. 연달아 와도 한 번만.
let filesChangedTimer = null;
window.files.onChanged(() => {
  clearTimeout(filesChangedTimer);
  filesChangedTimer = setTimeout(renderList, 400);
});

async function renderList() {
  // 상단 환율 표시는 목록을 다시 그릴 때마다 새로고침한다(링크를 불러오면 캐시된 환율이 바뀐다).
  loadCurrentSettings();
  refreshShopPanels();
  const [items, files] = await Promise.all([window.api.listItems(), window.files.list().catch(() => null)]);
  uploadTabs = new Map((files ? files.tabs : []).map((t) => [t.id, t]));
  const board = document.getElementById("kanban");
  // 다시 그려도 열마다 보던 스크롤 위치는 그대로 둔다
  const scrollTops = [...board.querySelectorAll(".klist")].map((l) => l.scrollTop);
  board.innerHTML = "";

  for (const col of BOARD_COLUMNS) {
    const colItems = items
      .filter((i) => col.statuses.includes(i.status))
      // 판매완료는 최근 판매순, 나머지는 최근 등록순
      .sort((a, b) =>
        col.title === "판매완료"
          ? new Date(b.soldAt || 0) - new Date(a.soldAt || 0)
          : new Date(b.createdAt) - new Date(a.createdAt)
      );
    const colEl = document.createElement("section");
    colEl.className = "kcol";
    // 열 제목 오른쪽: 판매완료는 판매액 합, 나머지는 원가 합(만 원 단위)
    const sum = colItems.reduce((s, i) => s + ((col.title === "판매완료" ? i.actualPrice : i.costKrw) || 0), 0);
    const man = sum / 10000;
    const sumText = colItems.length ? `${col.title === "판매완료" ? "판매" : "원가"} ${man >= 100 ? Math.round(man) : Math.round(man * 10) / 10}만` : "";
    // 열 제목은 노션 보드처럼 색 태그(배송전 회색 · 업로드전 주황 · 판매중 파랑 · 판매완료 초록)
    const tone = { 배송전: "gray", 업로드전: "orange", 판매중: "blue", 판매완료: "green" }[col.title] || "gray";
    colEl.innerHTML = `<div class="kcol-head"><b class="ntag ${tone}">${col.title}</b><span class="kcount">${colItems.length}</span><span class="ksum">${sumText}</span></div>`;
    // 업로드전 열: 여러 상품을 한꺼번에 다루는 일(사진 한꺼번에 넣기·여러 개 골라 올리기)은 일괄 작업 창에서.
    if (col.title === "업로드전") {
      const bulkBtn = document.createElement("button");
      bulkBtn.className = "kcol-btn";
      bulkBtn.textContent = "일괄 작업 →";
      bulkBtn.title = "사진 한꺼번에 넣기, 여러 제품 골라 올리기";
      bulkBtn.addEventListener("click", () => window.api.openFilesWindow());
      colEl.querySelector(".kcol-head").insertBefore(bulkBtn, colEl.querySelector(".ksum"));
    }
    const list = document.createElement("div");
    list.className = "klist";
    if (colItems.length === 0) list.innerHTML = `<div class="kempty">${col.title}인 제품이 없습니다</div>`;
    for (const item of colItems) list.appendChild(buildCard(item));
    colEl.appendChild(list);
    board.appendChild(colEl);
  }
  board.querySelectorAll(".klist").forEach((l, i) => (l.scrollTop = scrollTops[i] || 0));
}

const monthlyViewBtn = document.getElementById("monthlyViewBtn");
const monthlyModal = document.getElementById("monthlyModal");
const closeMonthlyModal = document.getElementById("closeMonthlyModal");
const monthlyTableBody = document.getElementById("monthlyTableBody");

monthlyViewBtn.addEventListener("click", async () => {
  const months = await window.api.getMonthlyBreakdown();
  monthlyTableBody.innerHTML = months.length === 0
    ? `<tr><td colspan="4" class="empty">아직 정리할 데이터가 없어요.</td></tr>`
    : months
        .map((m) => {
          const profitClass = m.monthProfit >= 0 ? "positive" : "negative";
          return `
            <tr>
              <td>${m.month}</td>
              <td class="col-num ${profitClass}">${m.monthProfit.toLocaleString()}원</td>
              <td class="col-num">${m.monthRevenue.toLocaleString()}원</td>
              <td class="col-num">${m.monthCogs.toLocaleString()}원</td>
            </tr>
          `;
        })
        .join("");
  monthlyModal.classList.add("open");
});

closeMonthlyModal.addEventListener("click", () => {
  monthlyModal.classList.remove("open");
});

// 카드 바깥(어두운 배경) 클릭으로도 닫히게 한다.
monthlyModal.addEventListener("click", (e) => {
  if (e.target === monthlyModal) monthlyModal.classList.remove("open");
});

loadCurrentSettings();
renderList();

// 파일 관리 창에서 후루츠 업로드가 끝나 상태가 판매중으로 바뀌면 보드를 다시 그린다.
window.api.onItemsChanged(() => renderList());
