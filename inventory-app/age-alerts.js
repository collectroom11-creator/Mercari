// 업로드 후 오래 안 팔린 상품 알림. 할인을 제안하지 않고 "업로드 며칠째"만 알려준다.
// 7일·14일·30일·60일·90일, 그 뒤로는 30일마다 한 번씩 뜬다. 알림창을 열었다 닫으면
// 그때 보여준 단계까지 본 것으로 저장하고(seen), 다음 단계가 되면 다시 뜬다.
const DAY_MS = 86400000;
const AGE_STEPS = [7, 14, 30, 60, 90];

function ageStep(days) {
  if (days >= 90) return 90 + Math.floor((days - 90) / 30) * 30;
  return [...AGE_STEPS].reverse().find((s) => days >= s) || 0;
}

// seen: { [itemId]: 마지막으로 본 단계(일) }
function computeAgeAlerts(items, seen = {}, { now = new Date() } = {}) {
  const alerts = [];
  for (const item of items) {
    if (item.status !== "판매중" || !item.listedAt) continue;
    const days = Math.floor((now - new Date(item.listedAt)) / DAY_MS);
    const step = ageStep(days);
    if (!step || (seen[item.id] || 0) >= step) continue;
    alerts.push({ id: item.id, title: item.title, days, step, listPrice: item.listPrice ?? item.listedPrice ?? null });
  }
  return alerts.sort((a, b) => b.days - a.days);
}

module.exports = { AGE_STEPS, ageStep, computeAgeAlerts };
