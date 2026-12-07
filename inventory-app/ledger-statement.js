// 가계부 "명세서 넣기": 카드 승인내역·통장 내역(xls)과 카드 명세서(PDF)를 넣으면 Claude가
// 지금 가계부와 대조해서 빠진 것 추가 / 틀린 것 수정 / 취소된 것 삭제를 제안하고, 앱이 그대로 반영한다.
// 규칙은 2026-12 사용자와 같이 맞춘 대조 방식 그대로(취소 건은 아예 안 적음, 승인일 기준 등).
// 이 파일에는 Claude에게 줄 글·형식과 결과를 거래 목록에 적용하는 순수 함수만 둔다(파일 작업은 ipc/ledger-statement.js).

const RULES = [
  "- 사업자 카드는 KB 카드 하나뿐이다. 다른 카드로 결제한 내역은 넣지 않는다(이미 있으면 remove).",
  "- 카드 거래 날짜는 '승인일' 기준(결제일·매입일 아님).",
  "- 취소된 거래(전체취소)는 원거래까지 아예 적지 않는다. 이미 적혀 있으면 remove.",
  "- 부분취소는 원거래 금액은 그대로 두고, 취소 금액을 income / 환불 / desc '<가맹점> 승인취소'로 따로 적는다(예: '켄즈포스트 승인취소').",
  "- 분류(category)는 가계부에 이미 있는 것만 쓴다: 지출 배송·제품매입·소모품·대표자개인경비·고정비·세금·계좌이체·교통비·수선·광고 / 수입 대표자입금·정산금·환불.",
  "- 자주 쓰는 분류: 켄즈포스트=제품매입, 관세법인우신=세금, CU포스트택배=배송, 메타·페이스북 광고=광고, 카드 문자알림 수수료(400원)=고정비, Claude·구독 서비스=고정비, 다이소·쿠팡 소모품=소모품, 후루츠패밀리 입금=정산금(desc '후루츠패밀리'), 대표자 본인 이름으로 들어온 돈=대표자입금.",
  "- desc는 기존 가계부 표기와 같게 쓴다(같은 가맹점이 이미 있으면 그 이름 그대로). 해외결제는 명세서의 원화 청구 금액을 쓴다.",
  "- 같은 거래가 이미 있으면(날짜 ±1일, 금액 같음) 추가하지 않는다. 금액·날짜가 명세서와 다르면 update로 고친다.",
  "- 명세서 기간 밖의 거래는 건드리지 않는다.",
  "- 판단할 근거가 없는 것(누가 보낸 돈인지 모르는 입금, 사업용인지 모르는 결제 등)은 추가하지 말고 questions에 적는다. 근거가 있으면 묻지 말고 반영한다.",
];

function buildPrompt({ files, ledgerFile }) {
  return [
    "빈티지 의류 샵 'collect room'의 사업자 가계부를 은행·카드 자료와 대조하는 일이야.",
    "",
    "## 자료 (Read로 읽어)",
    ...files.map((f) => `- ${f.path}  (${f.kind})`),
    `- 지금 가계부: ${ledgerFile}  (거래 목록 JSON: id, date, desc, amount, category, type)`,
    "",
    "## 규칙",
    ...RULES,
    "",
    "## 답",
    "JSON으로만 답해: add(새로 넣을 거래), update(id와 바꿀 칸), remove(id), questions(사용자에게 물어볼 것), summary(한두 문장 요약).",
    "각 add/update/remove에는 reason(어느 자료 몇 번째 줄 근거인지)을 짧게 적어.",
  ].join("\n");
}

const TX = {
  type: "object",
  properties: {
    date: { type: "string" },
    desc: { type: "string" },
    amount: { type: "integer" },
    category: { type: "string" },
    type: { type: "string", enum: ["expense", "income"] },
    reason: { type: "string" },
  },
  required: ["date", "desc", "amount", "category", "type", "reason"],
};

const SCHEMA = {
  type: "object",
  properties: {
    add: { type: "array", items: TX },
    update: {
      type: "array",
      items: {
        type: "object",
        properties: { id: { type: "number" }, date: { type: "string" }, desc: { type: "string" }, amount: { type: "integer" }, category: { type: "string" }, reason: { type: "string" } },
        required: ["id", "reason"],
      },
    },
    remove: { type: "array", items: { type: "object", properties: { id: { type: "number" }, reason: { type: "string" } }, required: ["id", "reason"] } },
    questions: { type: "array", items: { type: "string" } },
    summary: { type: "string" },
  },
  required: ["add", "update", "remove", "questions", "summary"],
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// Claude 결과를 거래 목록에 적용. 형식이 틀리거나 없는 분류·id는 건너뛰고 skipped에 남긴다.
function applyChanges(transactions, changes, categories, now = Date.now()) {
  const okCat = (type, c) => (categories[type] || []).includes(c);
  const byId = new Map(transactions.map((t) => [t.id, t]));
  const skipped = [];
  const removeIds = new Set();
  for (const r of changes.remove || []) {
    if (byId.has(r.id)) removeIds.add(r.id);
    else skipped.push(`삭제할 거래 없음(id ${r.id})`);
  }
  const out = [];
  for (const t of transactions) {
    if (removeIds.has(t.id)) continue;
    const u = (changes.update || []).find((x) => x.id === t.id);
    if (!u) {
      out.push(t);
      continue;
    }
    const next = { ...t };
    if (u.date && DATE_RE.test(u.date)) next.date = u.date;
    if (u.desc) next.desc = u.desc;
    if (Number.isInteger(u.amount) && u.amount > 0) next.amount = u.amount;
    if (u.category && okCat(next.type, u.category)) next.category = u.category;
    out.push(next);
  }
  for (const u of changes.update || []) if (!byId.has(u.id)) skipped.push(`고칠 거래 없음(id ${u.id})`);
  let added = 0;
  (changes.add || []).forEach((a, k) => {
    if (!DATE_RE.test(a.date) || !Number.isInteger(a.amount) || a.amount <= 0 || !okCat(a.type, a.category)) {
      skipped.push(`형식이 맞지 않아 안 넣음: ${a.date} ${a.desc} ${a.amount} ${a.category}`);
      return;
    }
    out.push({ id: now + k, date: a.date, desc: a.desc, amount: a.amount, category: a.category, type: a.type, proof: true });
    added++;
  });
  return { transactions: out, added, updated: (changes.update || []).filter((u) => byId.has(u.id)).length, removed: removeIds.size, skipped };
}

module.exports = { RULES, SCHEMA, buildPrompt, applyChanges };
