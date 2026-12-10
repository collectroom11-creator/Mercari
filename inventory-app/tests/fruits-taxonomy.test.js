const test = require("node:test");
const assert = require("node:assert/strict");
const t = require("../fruits-taxonomy");

test("measurementsFromSize: txt 실측을 후루츠 칸 이름으로, 그 서브카테고리 칸만", () => {
  const labels = t.subInfo("아우터", "코트").meas;
  assert.deepEqual(t.measurementsFromSize("42 (어깨 42.5 / 가슴 50 / 소매 62 / 총장 82)", labels), {
    "어깨 너비": "42.5",
    "가슴 단면": "50",
    "소매 길이": "62",
    "총장(상의)": "82",
  });
  const pants = t.subInfo("하의", "데님팬츠").meas;
  assert.deepEqual(t.measurementsFromSize("30 (허리 40 / 허벅지 30.5 / 밑위 28 / 밑단 20 / 총장 79.5/85.5)", pants), {
    "허리 단면": "40",
    "허벅지 단면": "30.5",
    "밑위": "28",
    "밑단 단면(바지)": "20",
    "총장(하의)": "79.5",
  });
  assert.deepEqual(t.measurementsFromSize("M", labels), {});
});

test("guessSize: 목록에 그대로 있을 때만, 신발은 추천 mm", () => {
  assert.equal(t.guessSize("m (어깨 46)", t.SIZES.clothing), "M");
  assert.equal(t.guessSize("42 (어깨 42.5)", t.SIZES.clothing), "");
  assert.equal(t.guessSize("26cm (255 추천)", t.SIZES.shoes), "255");
  assert.equal(t.guessSize("30 (허리 40)", t.SIZES.bottoms), "30");
});

test("표기에 괄호가 있어도 실측 괄호를 읽는다", () => {
  const line = "2 (31추천) (허리 40 / 허벅지 28 / 총장 104.5)";
  const p = t.parseSizeLine(line);
  assert.equal(p.label, "2 (31추천)");
  assert.equal(Object.fromEntries(p.parts)["허리"], "40");
  assert.equal(t.buildSizeLine(p.label, p.parts, p.rest), line);
  assert.equal(t.measurementsFromSize(line, ["허리 단면"])["허리 단면"], "40");
  assert.equal(t.autoSize("하의", "데님팬츠", line), "31");
});

test("autoSize: 바지는 허리 실측, 안 쟀으면 빈칸, 나머지는 표기", () => {
  assert.equal(t.autoSize("하의", "데님팬츠", "2 (허리 40 / 밑위 22)"), "31");
  assert.equal(t.autoSize("하의", "데님팬츠", "S (허리 39.5)"), "31");
  assert.equal(t.autoSize("하의", "슬랙스", "(허리 41 / 총장 105)"), "32");
  assert.equal(t.autoSize("하의", "데님팬츠", "30"), "");
  assert.equal(t.autoSize("하의", "기타(하의)", "M (허리 38)"), "30");
  assert.equal(t.autoSize("상의", "니트", "M (어깨 46)"), "M");
  assert.equal(t.autoSize("신발", "부츠", "26cm (255 추천)"), "255");
});

test("brandCandidates: 폴더 이름 앞 영문 단어, 긴 것부터", () => {
  assert.deepEqual(t.brandCandidates("[테스트] PRADA SPORT 투웨이 코튼 자켓"), ["PRADA SPORT", "PRADA"]);
  assert.deepEqual(t.brandCandidates("90s GIORGIO ARMANI 도킹 자켓"), ["GIORGIO ARMANI", "GIORGIO"]);
  assert.deepEqual(t.brandCandidates("AZ by junhashimoto 양가죽 자켓"), ["AZ by junhashimoto", "AZ by", "AZ"]);
  assert.deepEqual(t.brandCandidates("wjk×M 스타 포인트 후드집업"), ["wjk×M", "wjk"]);
  assert.deepEqual(t.brandCandidates("디젤 데님"), ["디젤"]);
});

test("guessCategory: 폴더 이름의 옷 종류 단어", () => {
  const g = (n) => (t.guessCategory(n) || {}).subCategory || null;
  assert.equal(g("90s GIORGIO ARMANI 도킹 자켓"), "자켓");
  assert.equal(g("HELMUT LANG 본인기 버튼플라이 데님팬츠"), "데님팬츠");
  assert.equal(g("junhashimoto 레더 베스트"), "베스트");
  assert.equal(g("PRADA SPORT 스퀘어토 레더 더비 슈즈"), "구두/로퍼");
  assert.equal(g("PRADA SPORT 아메리카컵 에나멜 하이탑 스니커즈"), "스니커즈");
  assert.equal(g("junhashimoto 나일론 후드 자켓"), "자켓");
  assert.equal(g("wjk×M 스타 포인트 컷오프 디테일 후드집업"), "후드집업");
  assert.equal(g("wjk 레드 배색 블루종"), "봄버/블루종");
  assert.equal(g("TORNADO MART 크로커다일 피쉬테일 파카"), "코트");
  assert.equal(g("LAD MUSICIAN 리 오마주 더블버튼 데님자켓"), "데님자켓");
  assert.equal(g("AZ by junhashimoto 양가죽 자켓"), "가죽자켓");
  assert.equal(g("DOLCE&GABBANA 버건디 사이드집 레더 부츠"), "부츠");
  assert.equal(g("HYSTERIC GLAMOUR 코튼 트랙 자켓"), "져지");
  assert.equal(g("디젤 데님"), "데님팬츠");
  assert.equal(g("라드뮤지션 가디건"), "가디건");
  assert.equal(g("DIESEL 스트라이프 니트"), "니트");
  assert.equal(g("준하시모토 다크브라운"), null);
  for (const n of ["자켓", "데님팬츠", "부츠", "니트"]) {
    const r = t.guessCategory(n);
    assert.ok(t.subInfo(r.category, r.subCategory), n);
  }
});

test("Size 줄 ↔ 칸", () => {
  assert.deepEqual(t.measureFields("아우터", "자켓"), ["어깨", "가슴", "소매", "총장"]);
  assert.deepEqual(t.measureFields("하의", "데님팬츠"), ["허리", "엉덩이", "허벅지", "밑위", "밑단", "총장"]);
  assert.deepEqual(t.measureFields("신발", "부츠"), []);
  const p = t.parseSizeLine("M (어깨 46.5 / 가슴 55 / 소매 66.5 / 총장 68)");
  assert.equal(p.label, "M");
  assert.deepEqual(p.parts, [["어깨", "46.5"], ["가슴", "55"], ["소매", "66.5"], ["총장", "68"]]);
  assert.equal(t.buildSizeLine(p.label, p.parts), "M (어깨 46.5 / 가슴 55 / 소매 66.5 / 총장 68)");
  assert.equal(t.buildSizeLine("30", [["허리", "40"], ["엉덩이", ""], ["총장", "79.5/85.5"]]), "30 (허리 40 / 총장 79.5/85.5)");
  const shoe = t.parseSizeLine("26cm (255 추천)");
  assert.equal(t.buildSizeLine(shoe.label, shoe.parts), "26cm (255 추천)");
  assert.equal(t.buildSizeLine("L", []), "L");
});

test("missingFields: 빠진 칸 이름", () => {
  assert.deepEqual(t.missingFields({ gender: "남성", category: "아우터", subCategory: "코트", size: "L", condition: "아주 좋은 상태", brand: "Prada" }), []);
  assert.deepEqual(t.missingFields({ gender: "남성", category: "아우터", subCategory: "코트", size: "42S", condition: "아주 좋은 상태", brand: "" }), ["사이즈", "브랜드"]);
  assert.deepEqual(t.missingFields(null), ["성별", "카테고리", "상태", "브랜드"]);
});
