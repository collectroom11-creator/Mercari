const test = require("node:test");
const assert = require("node:assert/strict");
const { applyChanges } = require("../ledger-statement");

const cats = { expense: ["제품매입", "배송"], income: ["정산금", "환불"] };
const base = [
  { id: 1, date: "2026-11-01", desc: "켄즈포스트", amount: 50000, category: "제품매입", type: "expense", proof: true },
  { id: 2, date: "2026-11-02", desc: "CU포스트택배", amount: 3400, category: "배송", type: "expense", proof: true },
];

test("applyChanges: 추가·수정·삭제, 틀린 형식은 건너뜀", () => {
  const r = applyChanges(
    base,
    {
      add: [
        { date: "2026-11-05", desc: "후루츠패밀리", amount: 89000, category: "정산금", type: "income", reason: "통장 3줄" },
        { date: "11/6", desc: "이상한 날짜", amount: 1000, category: "배송", type: "expense", reason: "" },
        { date: "2026-11-07", desc: "없는 분류", amount: 1000, category: "간식", type: "expense", reason: "" },
      ],
      update: [{ id: 1, amount: 52000, reason: "명세서" }, { id: 99, amount: 1, reason: "" }],
      remove: [{ id: 2, reason: "전체취소" }],
    },
    cats,
    1000
  );
  assert.equal(r.added, 1);
  assert.equal(r.updated, 1);
  assert.equal(r.removed, 1);
  assert.equal(r.skipped.length, 3);
  assert.deepEqual(
    r.transactions.map((t) => [t.id, t.amount]),
    [[1, 52000], [1000, 89000]]
  );
});
