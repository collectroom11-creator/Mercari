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

test("brandCandidates: 폴더 이름 앞 영문 단어, 긴 것부터", () => {
  assert.deepEqual(t.brandCandidates("[테스트] PRADA SPORT 투웨이 코튼 자켓"), ["PRADA SPORT", "PRADA"]);
  assert.deepEqual(t.brandCandidates("90s GIORGIO ARMANI 도킹 자켓"), ["GIORGIO ARMANI", "GIORGIO"]);
  assert.deepEqual(t.brandCandidates("AZ by junhashimoto 양가죽 자켓"), ["AZ by junhashimoto", "AZ by", "AZ"]);
  assert.deepEqual(t.brandCandidates("wjk×M 스타 포인트 후드집업"), ["wjk×M", "wjk"]);
  assert.deepEqual(t.brandCandidates("디젤 데님"), ["디젤"]);
});

test("missingFields: 빠진 칸 이름", () => {
  assert.deepEqual(t.missingFields({ gender: "남성", category: "아우터", subCategory: "코트", size: "L", condition: "아주 좋은 상태", brand: "Prada" }), []);
  assert.deepEqual(t.missingFields({ gender: "남성", category: "아우터", subCategory: "코트", size: "42S", condition: "아주 좋은 상태", brand: "" }), ["사이즈", "브랜드"]);
  assert.deepEqual(t.missingFields(null), ["성별", "카테고리", "상태", "브랜드"]);
});
