// Dock에 고정해 쓰는 진짜 앱 번들(~/Applications/재고관리.app, 보이는 이름 COLLECTROOM)을 만든다.
// 개발용 Electron.app을 복사(APFS 복제라 디스크를 거의 안 씀)하고, 그 안의 Resources/app에
// 이 폴더의 main.js를 불러오는 작은 시작 파일을 넣는다. 그래서 Dock 아이콘 = 실제로 도는 앱이 되어
// 알림 숫자(Dock 배지)와 맥 알림이 고정해 둔 그 아이콘에 붙는다.
// 코드는 계속 이 폴더에서 읽으므로 코드를 고쳐도 다시 만들 필요 없다. Electron 버전이나 icon.png가 바뀌면 다시 만든다.
//   node scripts/build-app.js   (npm start / npm install 때도 자동으로 확인)
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const NAME = "COLLECTROOM";
const BUNDLE_ID = "com.collectroom.inventory";
const ROOT = path.join(__dirname, "..");
const SRC = path.join(ROOT, "node_modules/electron/dist/Electron.app");
const DEST = path.join(os.homedir(), "Applications", "재고관리.app");
const ICON = path.join(ROOT, "icon.png");
const STAMP = path.join(os.homedir(), "Library/Application Support/inventory-app/app-build.json");

if (process.platform !== "darwin" || !fs.existsSync(SRC)) process.exit(0);
const version = require(path.join(ROOT, "node_modules/electron/package.json")).version;
const want = { version, icon: fs.statSync(ICON).mtimeMs, root: ROOT };
const have = fs.existsSync(STAMP) ? JSON.parse(fs.readFileSync(STAMP, "utf-8")) : {};
const built = fs.existsSync(path.join(DEST, "Contents/Resources/app/package.json"));
if (built && JSON.stringify(have) === JSON.stringify(want) && !process.argv.includes("--force")) process.exit(0);

// 예전 실행기(쉘 스크립트로 Electron을 여는 작은 앱)나 이전 빌드는 지우고 새로 복제
fs.rmSync(DEST, { recursive: true, force: true });
execFileSync("cp", ["-c", "-R", SRC, DEST]);
const res = path.join(DEST, "Contents/Resources");
fs.rmSync(path.join(res, "default_app.asar"), { force: true });
fs.mkdirSync(path.join(res, "app"));
// name이 inventory-app이어야 데이터 폴더(~/Library/Application Support/inventory-app)가 그대로다
fs.writeFileSync(path.join(res, "app/package.json"), JSON.stringify({ name: "inventory-app", main: "index.js" }, null, 2));
fs.writeFileSync(path.join(res, "app/index.js"), `require(${JSON.stringify(path.join(ROOT, "main.js"))});\n`);

const plist = path.join(DEST, "Contents/Info.plist");
const pb = (cmd) => execFileSync("/usr/libexec/PlistBuddy", ["-c", cmd, plist], { encoding: "utf-8" });
pb(`Set :CFBundleName ${NAME}`);
try { pb(`Set :CFBundleDisplayName ${NAME}`); } catch { pb(`Add :CFBundleDisplayName string ${NAME}`); }
pb(`Set :CFBundleIdentifier ${BUNDLE_ID}`);

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "inv-icon-"));
const set = path.join(tmp, "icon.iconset");
fs.mkdirSync(set);
for (const s of [16, 32, 128, 256, 512]) {
  execFileSync("sips", ["-z", String(s), String(s), ICON, "--out", path.join(set, `icon_${s}x${s}.png`)], { stdio: "ignore" });
  execFileSync("sips", ["-z", String(s * 2), String(s * 2), ICON, "--out", path.join(set, `icon_${s}x${s}@2x.png`)], { stdio: "ignore" });
}
execFileSync("iconutil", ["-c", "icns", set, "-o", path.join(res, "electron.icns")]);
fs.rmSync(tmp, { recursive: true, force: true });

execFileSync("codesign", ["--force", "--deep", "--sign", "-", DEST], { stdio: "ignore" });
execFileSync("/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister", ["-f", DEST], { stdio: "ignore" });
fs.mkdirSync(path.dirname(STAMP), { recursive: true });
fs.writeFileSync(STAMP, JSON.stringify(want));
console.log(`${DEST} → ${NAME} (${BUNDLE_ID}, Electron ${version})`);
