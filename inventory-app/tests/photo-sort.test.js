const test = require("node:test");
const assert = require("node:assert");
const ps = require("../photo-sort");

test("planMoves orders front, back, tag, detail per product and leaves unknowns unsorted", () => {
  const photos = ["p1.jpg", "p2.jpg", "p3.jpg", "p4.jpg", "p5.jpg", "p6.jpg"];
  const result = {
    photos: [
      { file: "p1.jpg", productId: "A", kind: "detail" },
      { file: "p2.jpg", productId: "A", kind: "front" },
      { file: "p3.jpg", productId: "A", kind: "tag" },
      { file: "p4.jpg", productId: null, kind: "front" },
      { file: "p5.jpg", productId: "ZZZ", kind: "back" },
      { file: "p6.jpg", productId: "A", kind: "measure" },
      { file: "nope.jpg", productId: "A", kind: "front" },
    ],
  };
  const { moves, unsorted } = ps.planMoves(result, { validIds: ["A"], photos });
  assert.deepStrictEqual(moves.map((m) => m.file), ["p2.jpg", "p3.jpg", "p1.jpg", "p6.jpg"]);
  assert.deepStrictEqual(unsorted, ["p4.jpg", "p5.jpg"]);
});

test("cleanNames only keeps names for products without one, stripping slashes", () => {
  const r = { names: [{ productId: "A", name: " PRADA / 자켓 " }, { productId: "B", name: "X" }] };
  assert.deepStrictEqual(ps.cleanNames(r, ["A"]), [{ productId: "A", name: "PRADA 자켓" }]);
});

test("buildPrompt lists products and photos", () => {
  const text = ps.buildPrompt({
    products: [{ id: "A", mercariTitle: "プラダ", mercImage: "merc/A.jpg", knownImage: null, folder: null }],
    photos: ["p1.jpg"],
    nameExamples: ["PRADA SPORT 고어텍스 집업 자켓"],
  });
  assert.match(text, /productId A/);
  assert.match(text, /p1\.jpg/);
  assert.match(text, /제안 필요/);
});

test("buildPrompt passes the Mercari brand tag and tells Claude to prefer it", () => {
  const text = ps.buildPrompt({
    products: [{ id: "A", mercariTitle: "KENZ *別々購入商品同梱禁止です。様専用", mercariBrand: "DIET BUTCHER SLIM SKIN", mercImage: "merc/A.jpg", knownImage: null, folder: null }],
    photos: [],
    nameExamples: [],
  });
  assert.match(text, /메루카리 브랜드: DIET BUTCHER SLIM SKIN/);
  assert.match(text, /메루카리 브랜드'가 있으면 반드시/);
  const none = ps.buildPrompt({ products: [{ id: "B", mercariTitle: "x", mercImage: "m", folder: null }], photos: [], nameExamples: [] });
  assert.doesNotMatch(none, /메루카리 브랜드:/);
});

test("cleanMaterials merges lines of the same part into one", () => {
  const r = { materials: [{ productId: "A", lines: ["· 겉감 면 97%", "겉감 폴리우레탄 3%", "안감 폴리에스터 100%"] }, { productId: "Z", lines: ["면 100%"] }] };
  assert.deepStrictEqual(ps.cleanMaterials(r, ["A"]), [{ productId: "A", lines: ["겉감 면 97% 폴리우레탄 3%", "안감 폴리에스터 100%"] }]);
  assert.deepStrictEqual(ps.cleanMaterials({ materials: [{ productId: "A", lines: ["면 97%", "폴리우레탄 3%"] }] }, ["A"])[0].lines, ["면 97%", "폴리우레탄 3%"]);
  assert.deepStrictEqual(ps.cleanMaterials({ materials: [{ productId: "A", lines: ["원단1 울 100%", "원단2 비스코스 65%", "원단2 나일론 35%"] }] }, ["A"])[0].lines, ["원단1 울 100%", "원단2 비스코스 65% 나일론 35%"]);
});

test("wornRecheck only fires when one product got several worn photos, and applies the second answer", () => {
  const w = (file, productId) => ({ file, productId, kind: "worn" });
  assert.strictEqual(ps.wornRecheck([w("a", "A"), w("b", "B")], ["A", "B", "C"]), null);
  const first = [w("a", "A"), w("b", "A"), w("c", "B"), w("d", "A"), { file: "e", productId: "A", kind: "front" }];
  const check = ps.wornRecheck(first, ["A", "B", "C"]);
  assert.deepStrictEqual(check, { photos: ["a", "b", "c", "d"], assigned: ["A", "B"] });
  const answer = [{ file: "b", productId: "C" }, { file: "c", productId: null }, { file: "d", productId: "ZZZ" }, { file: "e", productId: "B" }];
  const out = ps.applyWornRecheck(first, answer, { photos: check.photos, validIds: ["A", "B", "C"] });
  assert.deepStrictEqual(out.map((p) => p.productId), ["A", "C", null, "A", "A"]);
});
