// 가계부 "명세서 넣기": 고른 파일(xls·pdf·csv)을 작업 폴더로 복사하고(xls는 글자 표 csv로 바꿈),
// Claude가 지금 가계부와 대조한 결과를 백업 뒤 그대로 반영한다. 규칙·적용은 ledger-statement.js.
const { app, ipcMain, dialog } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const { ledgerGet, ledgerSet } = require("../ledger-store");
const { runClaude } = require("../claude-runner");
const { readXls, toCsv } = require("../xls-read");
const ledgerStatement = require("../ledger-statement");
const appState = require("../app-state");

const DATA_DIR = app.getPath("userData");
const LEDGER_FILE = path.join(DATA_DIR, "ledger.json");
const BACKUP_DIR = path.join(DATA_DIR, "ledger-backups");
let running = false;

function readJsonKey(key, fallback) {
  try {
    const v = ledgerGet(LEDGER_FILE, key).value;
    return typeof v === "string" ? JSON.parse(v) : v;
  } catch {
    return fallback;
  }
}

// paths를 주면 파일 고르기 창 없이 그 파일로, dryRun이면 반영하지 않고 제안만 돌려준다(확인용).
ipcMain.handle("ledger-statement", async (event, paths = null, { dryRun = false } = {}) => {
  if (running) return { ok: false, error: "이미 대조하는 중이에요." };
  const { canceled, filePaths } = paths
    ? { canceled: false, filePaths: paths }
    : await dialog.showOpenDialog(appState.mainWindow, {
        title: "명세서 넣기 - 카드 승인내역·통장 내역(xls), 카드 명세서(pdf)",
        defaultPath: app.getPath("downloads"),
        filters: [{ name: "명세서", extensions: ["xls", "pdf", "csv"] }],
        properties: ["openFile", "multiSelections"],
      });
  if (canceled || !filePaths.length) return { ok: false, canceled: true };
  running = true;
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const runDir = path.join(DATA_DIR, "ledger-runs", stamp);
  try {
    fs.mkdirSync(runDir, { recursive: true });
    const files = [];
    for (const [k, src] of filePaths.entries()) {
      const ext = path.extname(src).toLowerCase();
      const base = `${k + 1}-${path.basename(src, path.extname(src))}`;
      if (ext === ".xls") {
        const sheets = readXls(src);
        sheets.forEach((s, i) => {
          const p = path.join(runDir, `${base}${sheets.length > 1 ? `-${i + 1}` : ""}.csv`);
          fs.writeFileSync(p, toCsv(s.rows));
          files.push({ path: p, kind: `엑셀 표 ${path.basename(src)}` });
        });
      } else if (ext === ".pdf") {
        const head = fs.readFileSync(src).toString("latin1");
        if (head.includes("/Encrypt")) throw new Error(`잠긴 PDF예요: ${path.basename(src)}. 미리보기에서 '파일 → PDF로 내보내기'로 잠금 없이 저장해서 넣어주세요.`);
        const p = path.join(runDir, `${base}.pdf`);
        fs.copyFileSync(src, p);
        files.push({ path: p, kind: `카드 명세서 PDF ${path.basename(src)}` });
      } else {
        const p = path.join(runDir, `${base}.csv`);
        fs.copyFileSync(src, p);
        files.push({ path: p, kind: `표 ${path.basename(src)}` });
      }
    }
    const transactions = readJsonKey("ledger:transactions", []);
    const categories = readJsonKey("ledger:categories", { expense: [], income: [] });
    const ledgerFile = path.join(runDir, "ledger-current.json");
    fs.writeFileSync(ledgerFile, JSON.stringify(transactions.map(({ id, date, desc, amount, category, type }) => ({ id, date, desc, amount, category, type })), null, 1));

    const { output } = await runClaude({
      prompt: ledgerStatement.buildPrompt({ files, ledgerFile }),
      cwd: runDir,
      schema: ledgerStatement.SCHEMA,
      model: "opus",
      timeoutMs: 20 * 60 * 1000,
    });
    const r = ledgerStatement.applyChanges(transactions, output, categories);
    if (dryRun) return { ok: true, dryRun: true, output, added: r.added, updated: r.updated, removed: r.removed, skipped: r.skipped, questions: output.questions || [], summary: output.summary || "" };
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
    fs.copyFileSync(LEDGER_FILE, path.join(BACKUP_DIR, `ledger-${stamp}.json`));
    if (r.added || r.updated || r.removed) ledgerSet(LEDGER_FILE, "ledger:transactions", JSON.stringify(r.transactions));
    // 무엇을 왜 바꿨는지 기록(백업 파일 옆).
    fs.writeFileSync(path.join(BACKUP_DIR, `report-${stamp}.json`), JSON.stringify({ files: filePaths, output, skipped: r.skipped }, null, 2));
    return { ok: true, added: r.added, updated: r.updated, removed: r.removed, skipped: r.skipped, questions: output.questions || [], summary: output.summary || "" };
  } catch (e) {
    return { ok: false, error: e.message };
  } finally {
    running = false;
    fs.rmSync(runDir, { recursive: true, force: true });
  }
});
