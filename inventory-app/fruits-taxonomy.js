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

// Size 줄에서 실측이 든 괄호. "2 (31추천) (허리 40 / …)"처럼 표기에 괄호가 또 있어도 실측 쪽을 고른다.
// 실측 괄호가 없으면 첫 괄호("26cm (255 추천)"), 괄호가 아예 없으면 null.
const MEAS_WORD = /(^|\/)\s*(어깨|가슴|소매|허리|엉덩이|힙|허벅지|밑위|밑단|머리|깊이|챙|총장)/;
function measGroup(line) {
  const groups = [...String(line || "").matchAll(/\(([^)]*)\)/g)];
  return groups.find((g) => MEAS_WORD.test(g[1])) || groups[0] || null;
}

// "- Size : 42 (어깨 42.5 / 가슴 50 / 소매 62 / 총장 82)" → { "어깨 너비": "42.5", ... } (이 서브카테고리 칸만)
// "79.5/85.5"처럼 두 값이면 앞 값.
function measurementsFromSize(sizeLine, labels) {
  const out = {};
  const inner = measGroup(sizeLine);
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

// 바지는 표기 사이즈 대신 허리 단면(cm) 실측으로 후루츠 사이즈를 정한다(사용자 규칙).
// 단면×2를 인치로 바꿔 반올림: 40 → 31.5 → 31. 표기 사이즈는 설명 글 Size 줄과 제목에만 쓴다.
// 허리를 안 쟀으면 "" - 표기로 대신 채우지 않고 사이즈 칸을 비워 둔다.
function waistSize(sizeLine, options) {
  const waist = Number(measurementsFromSize(sizeLine, ["허리 단면"])["허리 단면"]);
  if (!waist) return "";
  const inch = String(Math.round((waist * 2) / 2.54));
  return options.includes(inch) ? inch : "";
}

// 카테고리에 맞는 후루츠 사이즈 자동값. 하의(점프수트 빼고)는 허리 실측, 나머지는 Size 줄 표기.
function autoSize(category, subCategory, sizeLine) {
  const options = sizeOptions(category, subCategory);
  return category === "하의" && subCategory !== "점프수트" ? waistSize(sizeLine, options) : guessSize(sizeLine, options);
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

// 설명 글 Size 줄 ↔ 칸. "M (어깨 46.5 / 가슴 55 / 소매 66.5 / 총장 68)"
// txt에 쓰는 짧은 이름과 순서(사용자 양식): 상의 어깨·가슴·소매·총장, 하의 허리·허벅지·밑위·밑단·총장.
const TXT_NAME = {
  "어깨 너비": "어깨", "가슴 단면": "가슴", "소매 길이": "소매", "허리 단면": "허리", "엉덩이 단면": "엉덩이",
  "허벅지 단면": "허벅지", "밑위": "밑위", "밑단 단면(바지)": "밑단", "머리 둘레": "머리둘레", "깊이": "깊이", "챙 길이": "챙",
  "총장(상의)": "총장", "총장(하의)": "총장", "총장(기타)": "총장",
};
const TXT_ORDER = ["어깨", "허리", "가슴", "엉덩이", "허벅지", "밑위", "소매", "밑단", "머리둘레", "깊이", "챙", "총장"];

// 이 서브카테고리에서 쓰는 실측 칸(txt 이름, 양식 순서). 실측 칸이 없는 종류(신발·가방 등)는 [].
function measureFields(category, subCategory) {
  const info = subInfo(category, subCategory);
  const names = [...new Set((info ? info.meas : []).map((l) => TXT_NAME[l]).filter(Boolean))];
  return names.sort((a, b) => TXT_ORDER.indexOf(a) - TXT_ORDER.indexOf(b));
}

function parseSizeLine(line) {
  const s = String(line || "").trim();
  const m = measGroup(s);
  if (!m) return { label: s, parts: [], rest: "" };
  const parts = m[1].split(" / ").map((p) => {
    const x = /^\s*([^\d\s]+)\s*(.*?)\s*$/.exec(p);
    return x ? [x[1], x[2]] : [p.trim(), ""];
  });
  return { label: s.slice(0, m.index).trim(), parts, rest: s.slice(m.index + m[0].length).trim() };
}

function buildSizeLine(label, parts, rest = "") {
  // 실측 칸 이름인데 값이 비었으면 뺀다. 모르는 조각("255 추천" 등)은 그대로 둔다.
  const filled = parts.filter(([n, v]) => String(v || "").trim() || (n && !TXT_ORDER.includes(n)));
  const body = filled.map(([n, v]) => [n, String(v || "").trim()].filter(Boolean).join(" ")).join(" / ");
  return [label.trim(), body ? `(${body})` : "", rest].filter(Boolean).join(" ");
}

// 카테고리 자동 추천: 폴더 이름의 옷 종류 단어로 고른다. 위에서부터 먼저 맞는 것
// (구체적인 이름 → 일반 이름 순서: "데님자켓"이 "자켓"보다, "후드집업"이 "후드"보다 먼저).
// 띄어쓰기는 무시한다("데님 자켓" = "데님자켓"). 모르면 null - 사람이 고른다.
const CATEGORY_WORDS = [
  [/부츠/, "신발", "부츠"],
  [/스니커즈|하이탑|로우탑|운동화/, "신발", "스니커즈"],
  [/구두|로퍼|더비|옥스포드|슈즈/, "신발", "구두/로퍼"],
  [/샌들|슬리퍼/, "신발", "샌들/슬리퍼"],
  [/백팩|리ュック/, "가방", "백팩"],
  [/크로스백|메신저백/, "가방", "크로스백"],
  [/숄더백/, "가방", "숄더백"],
  [/토트/, "가방", "토트백"],
  [/비니/, "모자", "비니"],
  [/버킷/, "모자", "버킷"],
  [/캡$|볼캡/, "모자", "캡"],
  [/데님자켓|트러커/, "아우터", "데님자켓"],
  [/(가죽|레더|레ザー)자켓|라이더/, "아우터", "가죽자켓"],
  [/트랙자켓|트랙탑|져지|저지/, "아우터", "져지"],
  [/후드집업|집업후드/, "아우터", "후드집업"],
  [/블루종|봄버|MA-?1/i, "아우터", "봄버/블루종"],
  [/바람막이|윈드브레이커|아노락/, "아우터", "바람막이"],
  [/패딩|다운자켓/, "아우터", "패딩"],
  [/플리스/, "아우터", "플리스"],
  [/코트|트렌치|파카/, "아우터", "코트"],
  [/블레이저|테일러드/, "아우터", "블레이저"],
  [/베스트|조끼/, "아우터", "베스트"],
  [/자켓|재킷/, "아우터", "자켓"],
  [/데님팬츠|청바지|데님$|진$/, "하의", "데님팬츠"],
  [/트랙팬츠/, "하의", "트랙팬츠"],
  [/카고/, "하의", "카고팬츠"],
  [/스웨트팬츠/, "하의", "스웨트팬츠"],
  [/조거/, "하의", "조거팬츠"],
  [/슬랙스/, "하의", "슬랙스"],
  [/반바지|쇼츠/, "하의", "반바지"],
  [/팬츠|치노|바지/, "하의", "코튼팬츠"],
  [/가디건/, "상의", "가디건"],
  [/니트|스웨터/, "상의", "니트"],
  [/후드티|후디/, "상의", "후드티"],
  [/맨투맨|스웨트셔츠/, "상의", "맨투맨"],
  [/셔츠/, "상의", "셔츠"],
  [/반팔/, "상의", "반팔 티셔츠"],
  [/긴팔|롱슬리브|티셔츠/, "상의", "긴팔 티셔츠"],
];

function guessCategory(name) {
  const s = String(name || "").replace(/\s+/g, "");
  for (const [re, category, subCategory] of CATEGORY_WORDS) if (re.test(s)) return { category, subCategory };
  return null;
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

module.exports = { SIZES, CATEGORIES, GENDERS, CONDITIONS, DEFAULTS, subInfo, sizeOptions, measurementsFromSize, guessSize, autoSize, guessCategory, brandCandidates, missingFields, measureFields, parseSizeLine, buildSizeLine };
