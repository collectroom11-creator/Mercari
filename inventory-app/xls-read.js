// 은행·카드사에서 받는 옛 엑셀(.xls, BIFF8) 표를 글자 표(행 배열)로 읽는다. 외부 라이브러리 없이
// 필요한 만큼만: 복합 문서(CFB)에서 Workbook 흐름을 꺼내고, 셀 기록(문자·숫자)만 읽는다.
// 서식·수식·날짜 형식은 다루지 않는다(숫자는 숫자 그대로, 날짜 칸은 보통 글자로 들어 있다).
const fs = require("node:fs");

const ENDOFCHAIN = 0xfffffffe;

function readCfbStream(buf, wanted) {
  if (buf.readUInt32LE(0) !== 0xe011cfd0) throw new Error("xls(옛 엑셀) 파일이 아니에요.");
  const secSize = 1 << buf.readUInt16LE(30);
  const miniSize = 1 << buf.readUInt16LE(32);
  const dirStart = buf.readUInt32LE(48);
  const miniCutoff = buf.readUInt32LE(56);
  const miniFatStart = buf.readUInt32LE(60);
  const difStart = buf.readUInt32LE(68);
  const numDif = buf.readUInt32LE(72);
  const sec = (n) => 512 + n * secSize;

  // FAT 섹터 목록(DIFAT): 머리글 109개 + 이어지는 DIFAT 섹터
  const fatSecs = [];
  for (let i = 0; i < 109; i++) {
    const v = buf.readUInt32LE(76 + i * 4);
    if (v < 0xfffffffa) fatSecs.push(v);
  }
  for (let d = difStart, k = 0; k < numDif && d < 0xfffffffa; k++) {
    for (let i = 0; i < secSize / 4 - 1; i++) {
      const v = buf.readUInt32LE(sec(d) + i * 4);
      if (v < 0xfffffffa) fatSecs.push(v);
    }
    d = buf.readUInt32LE(sec(d) + secSize - 4);
  }
  const fat = [];
  for (const s of fatSecs) for (let i = 0; i < secSize / 4; i++) fat.push(buf.readUInt32LE(sec(s) + i * 4));
  const chain = (start, table) => {
    const out = [];
    for (let s = start; s !== ENDOFCHAIN && s < table.length && out.length <= table.length; s = table[s]) out.push(s);
    return out;
  };
  const readChain = (start) => Buffer.concat(chain(start, fat).map((s) => buf.subarray(sec(s), sec(s) + secSize)));

  const dir = readChain(dirStart);
  const entries = [];
  for (let o = 0; o + 128 <= dir.length; o += 128) {
    const nameLen = dir.readUInt16LE(o + 64);
    entries.push({
      name: dir.toString("utf16le", o, o + Math.max(0, nameLen - 2)),
      type: dir[o + 66],
      start: dir.readUInt32LE(o + 116),
      size: dir.readUInt32LE(o + 120),
    });
  }
  const root = entries[0];
  const e = entries.find((x) => x.type === 2 && wanted.includes(x.name));
  if (!e) throw new Error("엑셀 안에 표(Workbook)가 없어요.");
  if (e.size >= miniCutoff) return readChain(e.start).subarray(0, e.size);
  const miniFat = [];
  const mf = readChain(miniFatStart);
  for (let i = 0; i + 4 <= mf.length; i += 4) miniFat.push(mf.readUInt32LE(i));
  const miniStream = readChain(root.start);
  return Buffer.concat(chain(e.start, miniFat).map((s) => miniStream.subarray(s * miniSize, (s + 1) * miniSize))).subarray(0, e.size);
}

// RK 숫자(엑셀의 압축 숫자)
function rk(v) {
  let n;
  if (v & 2) n = v >> 2;
  else {
    const b = Buffer.alloc(8);
    b.writeUInt32LE(v & 0xfffffffc, 4);
    n = b.readDoubleLE(0);
  }
  return v & 1 ? n / 100 : n;
}

// 공유 문자열 표(SST). 문자열이 CONTINUE 기록으로 쪼개지면 이어 붙이고, 쪼개진 곳마다
// 1바이트/2바이트 글자 표시가 새로 붙는다.
function readSst(parts) {
  const strings = [];
  let pi = 0;
  let buf = parts[0];
  let o = 8; // 전체 개수(4) + 고유 개수(4)
  const total = buf.readUInt32LE(4);
  const need = (n) => {
    if (o + n <= buf.length) return;
    if (o === buf.length && pi + 1 < parts.length) {
      buf = parts[++pi];
      o = 0;
    }
  };
  while (strings.length < total) {
    need(3);
    if (o >= buf.length) break;
    const len = buf.readUInt16LE(o);
    let flags = buf[o + 2];
    o += 3;
    let rich = 0;
    let ext = 0;
    if (flags & 8) {
      rich = buf.readUInt16LE(o);
      o += 2;
    }
    if (flags & 4) {
      ext = buf.readUInt32LE(o);
      o += 4;
    }
    let s = "";
    let left = len;
    while (left > 0) {
      if (o >= buf.length) {
        buf = parts[++pi];
        flags = buf[0];
        o = 1;
      }
      const wide = flags & 1;
      const can = Math.min(left, Math.floor((buf.length - o) / (wide ? 2 : 1)));
      s += wide ? buf.toString("utf16le", o, o + can * 2) : buf.toString("latin1", o, o + can);
      o += can * (wide ? 2 : 1);
      left -= can;
    }
    let skip = rich * 4 + ext;
    while (skip > 0) {
      if (o >= buf.length) {
        buf = parts[++pi];
        o = 0;
      }
      const n = Math.min(skip, buf.length - o);
      o += n;
      skip -= n;
    }
    strings.push(s);
  }
  return strings;
}

// 시트마다 { name, rows: [[칸, ...], ...] }
function readXls(file) {
  const wb = readCfbStream(fs.readFileSync(file), ["Workbook", "Book"]);
  const recs = [];
  for (let o = 0; o + 4 <= wb.length; ) {
    const id = wb.readUInt16LE(o);
    const len = wb.readUInt16LE(o + 2);
    recs.push({ id, pos: o, data: wb.subarray(o + 4, o + 4 + len) });
    o += 4 + len;
  }
  let sst = [];
  const sheets = [];
  const byPos = new Map();
  for (let i = 0; i < recs.length; i++) {
    const r = recs[i];
    if (r.id === 0x00fc) {
      const parts = [r.data];
      while (recs[i + 1] && recs[i + 1].id === 0x003c) parts.push(recs[++i].data);
      sst = readSst(parts);
    } else if (r.id === 0x0085) {
      const pos = r.data.readUInt32LE(0);
      const n = r.data[6];
      const wide = r.data[7] & 1;
      const name = wide ? r.data.toString("utf16le", 8, 8 + n * 2) : r.data.toString("latin1", 8, 8 + n);
      const sh = { name, rows: [] };
      sheets.push(sh);
      byPos.set(pos, sh);
    }
  }
  let cur = null;
  const put = (row, col, v) => {
    if (!cur) return;
    while (cur.rows.length <= row) cur.rows.push([]);
    const r = cur.rows[row];
    while (r.length < col) r.push("");
    r[col] = v;
  };
  for (const r of recs) {
    const d = r.data;
    if (r.id === 0x0809 && byPos.has(r.pos)) cur = byPos.get(r.pos);
    else if (r.id === 0x000a) cur = null;
    else if (r.id === 0x00fd) put(d.readUInt16LE(0), d.readUInt16LE(2), sst[d.readUInt32LE(6)] ?? "");
    else if (r.id === 0x0203) put(d.readUInt16LE(0), d.readUInt16LE(2), d.readDoubleLE(6));
    else if (r.id === 0x027e) put(d.readUInt16LE(0), d.readUInt16LE(2), rk(d.readInt32LE(6)));
    else if (r.id === 0x00bd) {
      const row = d.readUInt16LE(0);
      const first = d.readUInt16LE(2);
      for (let k = 0; 4 + k * 6 + 6 <= d.length - 2; k++) put(row, first + k, rk(d.readInt32LE(4 + k * 6 + 2)));
    } else if (r.id === 0x0204) {
      const n = d.readUInt16LE(6);
      const wide = d[8] & 1;
      put(d.readUInt16LE(0), d.readUInt16LE(2), wide ? d.toString("utf16le", 9, 9 + n * 2) : d.toString("latin1", 9, 9 + n));
    }
  }
  return sheets;
}

function toCsv(rows) {
  return rows.map((r) => r.map((v) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v))).join(",")).join("\n");
}

module.exports = { readXls, toCsv };
