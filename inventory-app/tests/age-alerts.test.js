const test = require("node:test");
const assert = require("node:assert/strict");
const { ageStep, computeAgeAlerts } = require("../age-alerts");

const now = new Date(2026, 11, 5, 12);
const daysAgo = (n) => new Date(now.getTime() - n * 86400000).toISOString();
const listed = (id, days, extra = {}) => ({ id, title: `상품${id}`, status: "판매중", listPrice: 100000, listedAt: daysAgo(days), ...extra });

test("ageStep: 7/14/30/60/90, 그 뒤 30일마다", () => {
  assert.equal(ageStep(6), 0);
  assert.equal(ageStep(7), 7);
  assert.equal(ageStep(13), 7);
  assert.equal(ageStep(29), 14);
  assert.equal(ageStep(45), 30);
  assert.equal(ageStep(89), 60);
  assert.equal(ageStep(119), 90);
  assert.equal(ageStep(150), 150);
});

test("6일째는 알림 없음, 10일째는 며칠째인지 알려준다", () => {
  assert.deepEqual(computeAgeAlerts([listed("a", 6)], {}, { now }), []);
  const [a] = computeAgeAlerts([listed("a", 10)], {}, { now });
  assert.equal(a.days, 10);
  assert.equal(a.step, 7);
});

test("본 단계는 다시 안 뜨고, 다음 단계가 되면 다시 뜬다", () => {
  assert.deepEqual(computeAgeAlerts([listed("a", 10)], { a: 7 }, { now }), []);
  assert.equal(computeAgeAlerts([listed("a", 15)], { a: 7 }, { now }).length, 1);
});

test("판매중이 아니면 알림 없음, 오래된 순으로 정렬", () => {
  assert.deepEqual(computeAgeAlerts([listed("a", 30, { status: "판매완료" })], {}, { now }), []);
  const r = computeAgeAlerts([listed("a", 8), listed("b", 40)], {}, { now });
  assert.deepEqual(r.map((x) => x.id), ["b", "a"]);
});
