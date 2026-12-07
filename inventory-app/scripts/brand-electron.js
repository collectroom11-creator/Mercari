// 개발용 Electron.app(npm start용)의 이름·번들 ID·아이콘을 재고 앱 것으로 바꾼다. 평소엔 Dock의 ~/Applications/재고관리.app(scripts/build-app.js)을 쓴다.
// 맥 알림 센터와 Dock은 실행 파일이 든 앱 번들(Info.plist)에서 이름과 아이콘을 읽기 때문에,
// 그냥 두면 알림이 "Electron"에서 온 것으로 보인다. npm install이 원래대로 되돌리므로
// npm start 직전(prestart)과 설치 직후(postinstall)에 매번 확인해서 다시 바꾼다.
// 실행 파일 이름(Contents/MacOS/Electron)은 그대로 둔다 - launchd 찜 확인 작업이 그 경로를 쓴다.
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const NAME = "COLLECTROOM dev";
const BUNDLE_ID = "com.collectroom.inventory.dev"; // Dock에 고정한 진짜 앱(scripts/build-app.js)과 겹치지 않게
const ROOT = path.join(__dirname, "..");
const APP = path.join(ROOT, "node_modules/electron/dist/Electron.app");
const PLIST = path.join(APP, "Contents/Info.plist");
const ICNS = path.join(APP, "Contents/Resources/electron.icns");
const ICON = path.join(ROOT, "icon.png");
const MARK = path.join(ROOT, "node_modules/electron/.inventory-brand"); // 번들 밖에 둬야 서명이 안 깨진다

if (process.platform !== "darwin" || !fs.existsSync(PLIST)) process.exit(0);
const pb = (cmd) => execFileSync("/usr/libexec/PlistBuddy", ["-c", cmd, PLIST], { encoding: "utf-8" }).trim();
const iconStamp = String(fs.statSync(ICON).mtimeMs);
const done = pb("Print :CFBundleName") === NAME && fs.existsSync(MARK) && fs.readFileSync(MARK, "utf-8") === iconStamp;
if (done) process.exit(0);

pb(`Set :CFBundleName ${NAME}`);
try { pb(`Set :CFBundleDisplayName ${NAME}`); } catch { pb(`Add :CFBundleDisplayName string ${NAME}`); }
pb(`Set :CFBundleIdentifier ${BUNDLE_ID}`);

// icon.png(1024px) → .icns
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "inv-icon-"));
const set = path.join(tmp, "icon.iconset");
fs.mkdirSync(set);
for (const s of [16, 32, 128, 256, 512]) {
  execFileSync("sips", ["-z", String(s), String(s), ICON, "--out", path.join(set, `icon_${s}x${s}.png`)], { stdio: "ignore" });
  execFileSync("sips", ["-z", String(s * 2), String(s * 2), ICON, "--out", path.join(set, `icon_${s}x${s}@2x.png`)], { stdio: "ignore" });
}
execFileSync("iconutil", ["-c", "icns", set, "-o", ICNS]);
fs.rmSync(tmp, { recursive: true, force: true });

// Info.plist를 바꾸면 서명이 깨지므로 임시(ad-hoc) 서명을 다시 하고, 맥에 바뀐 이름을 알린다.
execFileSync("codesign", ["--force", "--deep", "--sign", "-", APP], { stdio: "ignore" });
execFileSync("/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister", ["-f", APP], { stdio: "ignore" });
fs.writeFileSync(MARK, iconStamp);
console.log(`Electron.app → ${NAME} (${BUNDLE_ID})`);
