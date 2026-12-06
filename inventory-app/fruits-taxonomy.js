// 후루츠 업로드 화면의 선택지(2026-12 남성 기준으로 업로드 페이지에서 그대로 뽑음).
// 파일 관리 창의 드롭다운과 업로드 스크립트가 같은 목록을 쓴다 - 여기 있는 값은 후루츠 화면의
// 라디오 값과 글자 하나까지 같아야 한다(다르면 업로드 때 F-CATEGORY 등으로 멈춘다).

const SIZES = {
  clothing: ["OS", "1", "2", "3", "4", "5", "XXS", "XS", "S", "M", "L", "XL", "XXL", "3XL", "4XL"],
  blazer: ["XS", "S", "M", "L", "XL", "XXL", "34S", "34R", "36S", "36R", "38S", "38R", "38L", "40S", "40R", "40L", "42S", "42R", "42L", "44S", "44R", "44L", "46S", "46R", "46L", "48S", "48R", "48L", "50S", "50R", "50L", "52S", "52R", "52L", "54R", "54L"],
  bottoms: ["OS", "0", "1", "2", "3", "4", "24", "25", "26", "27", "28", "29", "30", "31", "32", "33", "34", "35", "36", "37", "38", "39", "40", "XXS", "XS", "S", "M", "L", "XL", "XXL", "3XL", "4XL", "5XL"],
  shoes: ["OS", "220", "225", "230", "235", "240", "245", "250", "255", "260", "265", "270", "275", "280", "285", "290", "295", "300", "305", "310"],
  hat: ["OS", "S", "M", "L", "XL", "XXL", "3XL"],
  os: ["OS"],
};

const TOP4 = ["총장(상의)", "어깨 너비", "가슴 단면", "소매 길이"];
const TOP3 = ["총장(상의)", "어깨 너비", "가슴 단면"];
const BOTTOM = ["총장(하의)", "허리 단면", "엉덩이 단면", "허벅지 단면", "밑위", "밑단 단면(바지)"];
const JUMP = ["총장(기타)", "어깨 너비", "가슴 단면", "소매 길이", "허리 단면", "엉덩이 단면", "허벅지 단면", "밑위", "밑단 단면(바지)"];

// 카테고리 → 서브카테고리 → { sizes: SIZES 키, meas: 실측 칸 이름들 }
const sub = (names, sizes, meas = []) => Object.fromEntries(names.map((n) => [n, { sizes, meas }]));
const CATEGORIES = {
  상의: { ...sub(["반팔 티셔츠", "후드티", "니트", "맨투맨", "긴팔 티셔츠", "셔츠", "가디건"], "clothing", TOP4), ...sub(["슬리브리스"], "clothing", TOP3), ...sub(["기타(상의)"], "clothing") },
  아우터: {
    ...sub(["져지", "바람막이", "자켓", "후드집업", "봄버/블루종", "가죽자켓", "데님자켓", "코트", "플리스", "패딩"], "clothing", TOP4),
    ...sub(["블레이저"], "blazer", TOP4),
    ...sub(["베스트"], "clothing", TOP3),
    ...sub(["셋업", "기타(아우터)"], "clothing"),
  },
  하의: { ...sub(["반바지", "데님팬츠", "코튼팬츠", "트랙팬츠", "카고팬츠", "스웨트팬츠", "조거팬츠", "슬랙스"], "bottoms", BOTTOM), ...sub(["점프수트"], "bottoms", JUMP), ...sub(["기타(하의)"], "bottoms") },
  신발: sub(["스니커즈", "부츠", "구두/로퍼", "샌들/슬리퍼", "클로그/뮬", "기타(신발)"], "shoes"),
  가방: sub(["백팩", "크로스백", "숄더백", "토트백", "클러치", "기타(가방)"], "os"),
  모자: { ...sub(["캡", "버킷"], "hat", ["머리 둘레", "깊이", "챙 길이"]), ...sub(["비니"], "hat", ["머리 둘레", "깊이"]), ...sub(["기타(모자)"], "hat") },
  액세서리: sub(["안경", "지갑", "머플러/장갑/스카프", "양말", "선글라스", "벨트", "키링", "기타(액세서리)"], "os"),
};

const GENDERS = ["남성", "여성"];
const CONDITIONS = ["새상품", "아주 좋은 상태", "약간의 사용감", "사용감 있음"];
const DEFAULTS = { gender: "남성", condition: "아주 좋은 상태" };

function subInfo(category, subCategory) {
  return (CATEGORIES[category] || {})[subCategory] || null;
}

function sizeOptions(category, subCategory) {
  const info = subInfo(category, subCategory);
  return info ? SIZES[info.sizes] : [];
}

// txt의 실측 이름 → 후루츠 칸 이름. "총장"은 칸 이름이 카테고리마다 달라서(총장(상의)/(하의)/(기타)) 따로 처리.
const MEAS_ALIASES = [
  [/^어깨/, "어깨 너비"],
  [/^가슴/, "가슴 단면"],
  [/^소매/, "소매 길이"],
  [/^허리/, "허리 단면"],
  [/^(엉덩이|힙)/, "엉덩이 단면"],
  [/^허벅지/, "허벅지 단면"],
  [/^밑위/, "밑위"],
  [/^밑단/, "밑단 단면(바지)"],
  [/^머리/, "머리 둘레"],
  [/^깊이/, "깊이"],
  [/^챙/, "챙 길이"],
];

// "- Size : 42 (어깨 42.5 / 가슴 50 / 소매 62 / 총장 82)" → { "어깨 너비": "42.5", ... } (이 서브카테고리 칸만)
// "79.5/85.5"처럼 두 값이면 앞 값.
function measurementsFromSize(sizeLine, labels) {
  const out = {};
  const inner = /\(([^)]*)\)/.exec(sizeLine || "");
  if (!inner) return out;
  for (const part of inner[1].split("/")) {
    const m = /^\s*([^\d\s]+)\s*([\d.]+)/.exec(part);
    if (!m) continue;
    const name = m[1].trim();
    const label = /^총장/.test(name) ? labels.find((l) => l.startsWith("총장")) : (MEAS_ALIASES.find(([re]) => re.test(name)) || [])[1];
    if (label && labels.includes(label) && !(label in out)) out[label] = m[2];
  }
  return out;
}

// Size 줄 맨 앞 표기가 후루츠 사이즈 목록에 그대로 있으면 그걸 기본값으로. 신발은 "(255 추천)"의 mm.
function guessSize(sizeLine, options) {
  const rec = /(\d{3})\s*추천/.exec(sizeLine || "");
  if (rec && options.includes(rec[1])) return rec[1];
  const first = String(sizeLine || "").trim().split(/[\s(]/)[0].toUpperCase();
  return options.find((o) => o.toUpperCase() === first) || "";
}

// 브랜드 자동: 폴더 이름 앞쪽 영문 단어로 후루츠 브랜드를 찾는다. 긴 것부터 시도
// ("PRADA SPORT" 없으면 "PRADA"). 영문이 없으면 첫 한글 단어("디젤 데님" → "디젤").
// "[테스트]"·"90s" 같은 앞머리는 건너뛰고, "wjk×M"은 "wjk"도 시도한다.
function brandCandidates(name) {
  const words = String(name || "").replace(/^\s*\[[^\]]*\]\s*/, "").trim().split(/\s+/).filter(Boolean);
  while (words.length && /^\d{2,4}s$/i.test(words[0])) words.shift();
  const lead = [];
  for (const w of words) {
    if (/[가-힣]/.test(w)) break;
    lead.push(w);
  }
  if (!lead.length) return words.length ? [words[0]] : [];
  const out = [];
  for (let n = Math.min(lead.length, 3); n >= 1; n--) out.push(lead.slice(0, n).join(" "));
  const head = lead[0].split(/[×x]/i)[0];
  if (head && head !== lead[0] && /×/.test(lead[0])) out.push(head);
  return out;
}

// 업로드 전에 빠진 칸 확인. 빠진 게 있으면 사람이 읽을 이유 목록.
function missingFields(f) {
  const miss = [];
  if (!f || !GENDERS.includes(f.gender)) miss.push("성별");
  if (!f || !CATEGORIES[f.category]) miss.push("카테고리");
  else if (!subInfo(f.category, f.subCategory)) miss.push("서브카테고리");
  else if (!sizeOptions(f.category, f.subCategory).includes(f.size)) miss.push("사이즈");
  if (!f || !CONDITIONS.includes(f.condition)) miss.push("상태");
  if (!f || (!String(f.brand || "").trim() && !(f.brandAuto || []).length)) miss.push("브랜드");
  return miss;
}

module.exports = { SIZES, CATEGORIES, GENDERS, CONDITIONS, DEFAULTS, subInfo, sizeOptions, measurementsFromSize, guessSize, brandCandidates, missingFields };
