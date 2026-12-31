'use strict';

// Zero-Dependency Native Excel (.xlsx / .xls HTML / .csv / .tsv / .dat) Reader & Writer
// Uses only Node.js built-in zlib. 100% offline & isolated inside PAYROLL_ROOT.

const zlib = require('node:zlib');

// ---------- CRC32 helper (uses native zlib.crc32 on Node 22+ with fallback) ----------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  if (typeof zlib.crc32 === 'function') return zlib.crc32(buf) >>> 0;
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// ---------- XML helpers ----------
function xmlEscape(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function xmlUnescape(s) {
  return String(s || '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&amp;/g, '&');
}

function colIndexToLetter(idx) {
  let n = idx + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function colLetterToIndex(letters) {
  let idx = 0;
  const s = String(letters || '').toUpperCase();
  for (let i = 0; i < s.length; i++) {
    idx = idx * 26 + (s.charCodeAt(i) - 64);
  }
  return idx - 1;
}

// ---------- Minimal ZIP Builder (DEFLATE) for native .xlsx ----------
function buildZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const rawBuf = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(String(entry.data), 'utf8');
    const compBuf = zlib.deflateRawSync(rawBuf);
    const crc = crc32(rawBuf);

    const localHdr = Buffer.alloc(30);
    localHdr.writeUInt32LE(0x04034b50, 0);
    localHdr.writeUInt16LE(20, 4); // version needed
    localHdr.writeUInt16LE(0, 6);  // flags
    localHdr.writeUInt16LE(8, 8);  // method: deflate
    localHdr.writeUInt16LE(0, 10);
    localHdr.writeUInt16LE(0, 12);
    localHdr.writeUInt32LE(crc, 14);
    localHdr.writeUInt32LE(compBuf.length, 18);
    localHdr.writeUInt32LE(rawBuf.length, 22);
    localHdr.writeUInt16LE(nameBuf.length, 26);
    localHdr.writeUInt16LE(0, 28);
    localParts.push(localHdr, nameBuf, compBuf);

    const centralHdr = Buffer.alloc(46);
    centralHdr.writeUInt32LE(0x02014b50, 0);
    centralHdr.writeUInt16LE(20, 4);
    centralHdr.writeUInt16LE(20, 6);
    centralHdr.writeUInt16LE(0, 8);
    centralHdr.writeUInt16LE(8, 10);
    centralHdr.writeUInt16LE(0, 12);
    centralHdr.writeUInt16LE(0, 14);
    centralHdr.writeUInt32LE(crc, 16);
    centralHdr.writeUInt32LE(compBuf.length, 20);
    centralHdr.writeUInt32LE(rawBuf.length, 24);
    centralHdr.writeUInt16LE(nameBuf.length, 28);
    centralHdr.writeUInt16LE(0, 30);
    centralHdr.writeUInt16LE(0, 32);
    centralHdr.writeUInt16LE(0, 34);
    centralHdr.writeUInt16LE(0, 36);
    centralHdr.writeUInt32LE(0, 38);
    centralHdr.writeUInt32LE(offset, 42);
    centralParts.push(centralHdr, nameBuf);

    offset += localHdr.length + nameBuf.length + compBuf.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

// ---------- Minimal ZIP Reader (Stored + Deflate) for .xlsx ----------
function readZip(buf) {
  const files = new Map();
  // Locate End of Central Directory (EOCD)
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) throw new Error('Invalid XLSX/ZIP archive: EOCD signature not found');

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  let cdPos = buf.readUInt32LE(eocdOffset + 16);

  for (let i = 0; i < totalEntries; i++) {
    if (buf.readUInt32LE(cdPos) !== 0x02014b50) break;
    const method = buf.readUInt16LE(cdPos + 10);
    const compSize = buf.readUInt32LE(cdPos + 20);
    const nameLen = buf.readUInt16LE(cdPos + 28);
    const extraLen = buf.readUInt16LE(cdPos + 30);
    const commentLen = buf.readUInt16LE(cdPos + 32);
    const localHeaderOffset = buf.readUInt32LE(cdPos + 42);
    const name = buf.subarray(cdPos + 46, cdPos + 46 + nameLen).toString('utf8');

    const localNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const compData = buf.subarray(dataStart, dataStart + compSize);

    let data;
    if (method === 0) {
      data = compData;
    } else if (method === 8) {
      data = zlib.inflateRawSync(compData);
    } else {
      data = Buffer.alloc(0);
    }
    files.set(name, data);
    cdPos += 46 + nameLen + extraLen + commentLen;
  }
  return files;
}

// ---------- Excel Serial Date & Time Conversions ----------
function excelSerialToIsoDate(serial) {
  const n = Number(serial);
  if (!Number.isFinite(n) || n < 1 || n > 100000) return null;
  // Excel epoch: 1899-12-30 (accounts for Lotus 1-2-3 leap year bug)
  const utcMs = Date.UTC(1899, 11, 30) + Math.round(n * 86400000);
  const d = new Date(utcMs);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 10);
}

function excelSerialToTime(serial) {
  const n = Number(serial);
  if (!Number.isFinite(n) || n < 0) return null;
  const frac = n - Math.floor(n);
  const totalSec = Math.round(frac * 86400);
  const hh = Math.floor(totalSec / 3600) % 24;
  const mm = Math.floor((totalSec % 3600) / 60);
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function excelSerialToDateTime(serial) {
  const n = Number(serial);
  if (!Number.isFinite(n) || n < 1) return null;
  const utcMs = Date.UTC(1899, 11, 30) + Math.round(n * 86400000);
  const d = new Date(utcMs);
  if (Number.isNaN(d.getTime())) return null;
  return `${d.toISOString().slice(0, 10)} ${d.toISOString().slice(11, 16)}`;
}

// ---------- Native .xlsx Writer ----------
// sheets: [{ name: 'Employees', rows: [[header1, header2], [val1, val2], ...] }]
function writeXlsxBuffer(sheets) {
  const validSheets = (sheets || []).map((s, idx) => ({
    name: String(s.name || `Sheet${idx + 1}`).replace(/[\[\]\*\?\/\\:]/g, '_').slice(0, 31),
    rows: Array.isArray(s.rows) ? s.rows : []
  }));
  if (validSheets.length === 0) {
    validSheets.push({ name: 'Sheet1', rows: [['Empty']] });
  }

  const entries = [];
  const sheetContentTypes = [];
  const workbookSheetsXml = [];
  const workbookRelsXml = [];

  for (let i = 0; i < validSheets.length; i++) {
    const s = validSheets[i];
    const sheetId = i + 1;
    sheetContentTypes.push(`<Override PartName="/xl/worksheets/sheet${sheetId}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`);
    workbookSheetsXml.push(`<sheet name="${xmlEscape(s.name)}" sheetId="${sheetId}" r:id="rId${sheetId}"/>`);
    workbookRelsXml.push(`<Relationship Id="rId${sheetId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${sheetId}.xml"/>`);

    // Compute auto column widths
    const colWidths = [];
    for (const row of s.rows) {
      for (let c = 0; c < row.length; c++) {
        const len = String(row[c] ?? '').length;
        colWidths[c] = Math.min(48, Math.max(colWidths[c] || 10, len + 4));
      }
    }
    const colsXml = colWidths.length > 0
      ? `<cols>${colWidths.map((w, c) => `<col min="${c + 1}" max="${c + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>`
      : '';

    const rowsXml = s.rows.map((row, rIdx) => {
      const rNum = rIdx + 1;
      const isHeader = rIdx === 0;
      const cellsXml = row.map((val, cIdx) => {
        const ref = `${colIndexToLetter(cIdx)}${rNum}`;
        const styleAttr = isHeader ? ' s="1"' : '';
        if (val === null || val === undefined || val === '') {
          return `<c r="${ref}"${styleAttr} t="inlineStr"><is><t></t></is></c>`;
        }
        if (typeof val === 'number' && Number.isFinite(val)) {
          return `<c r="${ref}"${styleAttr}><v>${val}</v></c>`;
        }
        if (typeof val === 'boolean') {
          return `<c r="${ref}"${styleAttr} t="inlineStr"><is><t>${val ? 'Yes' : 'No'}</t></is></c>`;
        }
        return `<c r="${ref}"${styleAttr} t="inlineStr"><is><t xml:space="preserve">${xmlEscape(val)}</t></is></c>`;
      }).join('');
      return `<row r="${rNum}"${isHeader ? ' ht="22" customHeight="1"' : ''}>${cellsXml}</row>`;
    }).join('');

    const sheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  ${colsXml}
  <sheetData>${rowsXml}</sheetData>
</worksheet>`;
    entries.push({ name: `xl/worksheets/sheet${sheetId}.xml`, data: sheetXml });
  }

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="2">
    <font><sz val="11"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
  </fonts>
  <fills count="3">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF0F5132"/><bgColor indexed="64"/></patternFill></fill>
  </fills>
  <borders count="1">
    <border><left/><right/><top/><bottom/><diagonal/></border>
  </borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="2">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
  </cellXfs>
</styleSheet>`;

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  ${sheetContentTypes.join('\n  ')}
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>${workbookSheetsXml.join('')}</sheets>
</workbook>`;

  const workbookRelsFullXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${workbookRelsXml.join('\n  ')}
  <Relationship Id="rId${validSheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  entries.push(
    { name: '[Content_Types].xml', data: contentTypesXml },
    { name: '_rels/.rels', data: rootRelsXml },
    { name: 'xl/workbook.xml', data: workbookXml },
    { name: 'xl/_rels/workbook.xml.rels', data: workbookRelsFullXml },
    { name: 'xl/styles.xml', data: stylesXml }
  );

  return buildZip(entries);
}

// ---------- Native .xlsx Reader ----------
function parseSharedStrings(xml) {
  const out = [];
  const siRe = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
  let m;
  while ((m = siRe.exec(xml)) !== null) {
    const inner = m[1];
    const parts = [];
    const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
    let tm;
    while ((tm = tRe.exec(inner)) !== null) parts.push(xmlUnescape(tm[1]));
    out.push(parts.join(''));
  }
  return out;
}

function parseDateStyleIds(stylesXml) {
  const dateStyleIds = new Set();
  if (!stylesXml) return dateStyleIds;
  const customDateFmts = new Set();
  const numFmtRe = /<numFmt\b[^>]*numFmtId="(\d+)"[^>]*formatCode="([^"]*)"/g;
  let m;
  while ((m = numFmtRe.exec(stylesXml)) !== null) {
    const id = Number(m[1]);
    const code = m[2].toLowerCase();
    if (/[ymdhs]/.test(code) && !/0\.00/.test(code)) customDateFmts.add(id);
  }
  // Built-in Excel date/time numFmtIds: 14-22, 45-47
  const isDateFmt = (id) => (id >= 14 && id <= 22) || (id >= 45 && id <= 47) || customDateFmts.has(id);
  const cellXfsMatch = stylesXml.match(/<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/);
  if (cellXfsMatch) {
    const xfRe = /<xf\b([^>]*)\/?>/g;
    let idx = 0;
    while ((m = xfRe.exec(cellXfsMatch[1])) !== null) {
      const nf = m[1].match(/numFmtId="(\d+)"/);
      if (nf && isDateFmt(Number(nf[1]))) dateStyleIds.add(idx);
      idx += 1;
    }
  }
  return dateStyleIds;
}

function parseWorksheetXml(xml, sharedStrings, dateStyleIds) {
  const rows = [];
  const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
  let rm;
  while ((rm = rowRe.exec(xml)) !== null) {
    const rowArr = [];
    const cellRe = /<c\b([^>]*)>([\s\S]*?)<\/c>/g;
    let cm;
    let autoCol = 0;
    while ((cm = cellRe.exec(rm[1])) !== null) {
      const attrs = cm[1];
      const inner = cm[2];
      const refM = attrs.match(/\br="([A-Z]+)\d+"/i);
      const colIdx = refM ? colLetterToIndex(refM[1]) : autoCol;
      autoCol = colIdx + 1;

      const typeM = attrs.match(/\bt="([^"]+)"/);
      const styleM = attrs.match(/\bs="(\d+)"/);
      const cType = typeM ? typeM[1] : 'n';
      const styleIdx = styleM ? Number(styleM[1]) : -1;

      let val = '';
      if (cType === 's') {
        const vM = inner.match(/<v>([\s\S]*?)<\/v>/);
        const idx = vM ? Number(vM[1]) : -1;
        val = idx >= 0 && idx < sharedStrings.length ? sharedStrings[idx] : '';
      } else if (cType === 'inlineStr') {
        const parts = [];
        const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
        let tm;
        while ((tm = tRe.exec(inner)) !== null) parts.push(xmlUnescape(tm[1]));
        val = parts.join('');
      } else if (cType === 'str' || cType === 'e') {
        const vM = inner.match(/<v>([\s\S]*?)<\/v>/);
        val = vM ? xmlUnescape(vM[1]) : '';
      } else if (cType === 'b') {
        const vM = inner.match(/<v>([\s\S]*?)<\/v>/);
        val = vM && vM[1] === '1' ? 'TRUE' : 'FALSE';
      } else {
        const vM = inner.match(/<v>([\s\S]*?)<\/v>/);
        if (vM) {
          const rawNum = vM[1].trim();
          const num = Number(rawNum);
          if (dateStyleIds.has(styleIdx) && Number.isFinite(num)) {
            if (num > 0 && num < 1) val = excelSerialToTime(num) || rawNum;
            else if (num >= 1 && num % 1 !== 0) val = excelSerialToDateTime(num) || rawNum;
            else val = excelSerialToIsoDate(num) || rawNum;
          } else {
            val = Number.isFinite(num) ? rawNum : xmlUnescape(rawNum);
          }
        }
      }
      while (rowArr.length <= colIdx) rowArr.push('');
      rowArr[colIdx] = typeof val === 'string' ? val.trim() : val;
    }
    if (rowArr.some((c) => String(c || '').trim() !== '')) {
      rows.push(rowArr);
    }
  }
  return rows;
}

function readXlsxBuffer(buf) {
  const files = readZip(buf);
  const sharedStrings = files.has('xl/sharedStrings.xml')
    ? parseSharedStrings(files.get('xl/sharedStrings.xml').toString('utf8'))
    : [];
  const dateStyleIds = files.has('xl/styles.xml')
    ? parseDateStyleIds(files.get('xl/styles.xml').toString('utf8'))
    : new Set();

  // Map sheet names from workbook.xml + workbook.xml.rels
  const sheets = [];
  const wbXml = files.has('xl/workbook.xml') ? files.get('xl/workbook.xml').toString('utf8') : '';
  const relsXml = files.has('xl/_rels/workbook.xml.rels') ? files.get('xl/_rels/workbook.xml.rels').toString('utf8') : '';

  const relMap = new Map();
  const relRe = /<Relationship\b[^>]*Id="([^"]+)"[^>]*Target="([^"]+)"/g;
  let rm;
  while ((rm = relRe.exec(relsXml)) !== null) {
    relMap.set(rm[1], rm[2].replace(/^\/?xl\//, ''));
  }

  const sheetRe = /<sheet\b[^>]*name="([^"]+)"[^>]*r:id="([^"]+)"/g;
  let sm;
  while ((sm = sheetRe.exec(wbXml)) !== null) {
    const name = xmlUnescape(sm[1]);
    const target = relMap.get(sm[2]);
    const fullPath = target ? `xl/${target.replace(/^\/+/, '')}` : null;
    if (fullPath && files.has(fullPath)) {
      const rows = parseWorksheetXml(files.get(fullPath).toString('utf8'), sharedStrings, dateStyleIds);
      sheets.push({ name, rows });
    }
  }

  // Fallback: scan xl/worksheets/sheet*.xml if workbook.xml had unusual attribute order
  if (sheets.length === 0) {
    const wsKeys = [...files.keys()].filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k)).sort();
    for (let i = 0; i < wsKeys.length; i++) {
      const rows = parseWorksheetXml(files.get(wsKeys[i]).toString('utf8'), sharedStrings, dateStyleIds);
      sheets.push({ name: `Sheet${i + 1}`, rows });
    }
  }

  return { ok: true, format: 'xlsx', sheets };
}

// ---------- HTML Table / SpreadsheetML (.xls from eSSL/ZKTeco) & CSV/TSV Reader ----------
function parseCsvLine(line, delimiter = ',') {
  const out = [];
  let cur = '';
  let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQ) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') inQ = false;
      else cur += ch;
    } else {
      if (ch === '"') inQ = true;
      else if (ch === delimiter) { out.push(cur.trim()); cur = ''; }
      else cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

// ---------- Native Binary .xls (OLE2 Compound Document + BIFF8) Reader ----------
function readOle2WorkbookStream(buf) {
  if (buf.length < 512 || buf.readUInt32LE(0) !== 0xe011cfd0 || buf.readUInt32LE(4) !== 0xe11ab1a1) {
    throw new Error('Not a valid OLE2 binary .xls file');
  }
  const sectorShift = buf.readUInt16LE(30);
  const miniSectorShift = buf.readUInt16LE(32);
  const sectorSize = 1 << sectorShift;
  const miniSectorSize = 1 << miniSectorShift;
  const firstDirSector = buf.readInt32LE(48);
  const miniCutoff = buf.readUInt32LE(56);
  const firstMiniFatSector = buf.readInt32LE(60);
  const firstDifatSector = buf.readInt32LE(68);
  const numDifatSectors = buf.readUInt32LE(72);

  const readSector = (sec) => {
    const off = (sec + 1) * sectorSize;
    if (off < 0 || off + sectorSize > buf.length) return Buffer.alloc(sectorSize);
    return buf.subarray(off, off + sectorSize);
  };

  const fatSectors = [];
  for (let i = 0; i < 109; i += 1) {
    const s = buf.readInt32LE(76 + i * 4);
    if (s >= 0) fatSectors.push(s);
  }
  let difatSec = firstDifatSector;
  let difatGuard = 0;
  while (difatSec >= 0 && difatGuard < numDifatSectors + 64) {
    difatGuard += 1;
    const sBuf = readSector(difatSec);
    const entriesPerSec = (sectorSize / 4) - 1;
    for (let i = 0; i < entriesPerSec; i += 1) {
      const s = sBuf.readInt32LE(i * 4);
      if (s >= 0) fatSectors.push(s);
    }
    difatSec = sBuf.readInt32LE(entriesPerSec * 4);
  }

  const fat = [];
  for (const fsId of fatSectors) {
    const sBuf = readSector(fsId);
    for (let i = 0; i < sectorSize; i += 4) fat.push(sBuf.readInt32LE(i));
  }

  const readChain = (startSec, maxLen = Infinity) => {
    const chunks = [];
    const seen = new Set();
    let cur = startSec;
    let total = 0;
    while (cur >= 0 && cur < fat.length && !seen.has(cur) && total < maxLen) {
      seen.add(cur);
      const chunk = readSector(cur);
      chunks.push(chunk);
      total += chunk.length;
      cur = fat[cur];
    }
    const full = Buffer.concat(chunks);
    return Number.isFinite(maxLen) ? full.subarray(0, maxLen) : full;
  };

  const dirBuf = readChain(firstDirSector);
  const entries = [];
  for (let off = 0; off + 128 <= dirBuf.length; off += 128) {
    const nameLen = dirBuf.readUInt16LE(off + 64);
    const objType = dirBuf[off + 66];
    if (objType === 0 || nameLen < 2 || nameLen > 64) continue;
    const name = dirBuf.subarray(off, off + nameLen - 2).toString('utf16le');
    const startSec = dirBuf.readInt32LE(off + 116);
    const size = dirBuf.readUInt32LE(off + 120);
    entries.push({ name, lower: name.toLowerCase(), objType, startSec, size });
  }

  const root = entries.find((e) => e.objType === 5);
  const target = entries.find((e) => e.objType === 2 && (e.lower === 'workbook' || e.lower === 'book'));
  if (!target) throw new Error('Workbook stream not found inside binary .xls file');

  if (target.size < miniCutoff && root && root.startSec >= 0) {
    const miniStream = readChain(root.startSec, root.size);
    const miniFatBuf = readChain(firstMiniFatSector);
    const miniFat = [];
    for (let i = 0; i < miniFatBuf.length; i += 4) miniFat.push(miniFatBuf.readInt32LE(i));
    const chunks = [];
    const seen = new Set();
    let cur = target.startSec;
    let total = 0;
    while (cur >= 0 && cur < miniFat.length && !seen.has(cur) && total < target.size) {
      seen.add(cur);
      const mOff = cur * miniSectorSize;
      chunks.push(miniStream.subarray(mOff, mOff + miniSectorSize));
      total += miniSectorSize;
      cur = miniFat[cur];
    }
    return Buffer.concat(chunks).subarray(0, target.size);
  }
  return readChain(target.startSec, target.size);
}

function decodeBiffRk(rk) {
  const isDiv100 = (rk & 0x01) !== 0;
  const isInt = (rk & 0x02) !== 0;
  let val;
  if (isInt) {
    val = rk >> 2;
  } else {
    const b = Buffer.alloc(8);
    b.writeInt32LE(rk & 0xfffffffc, 4);
    val = b.readDoubleLE(0);
  }
  return isDiv100 ? val / 100 : val;
}

function parseBiff8Sst(fragments) {
  let fIdx = 0;
  let pos = 0;
  const readBytes = (n) => {
    const out = Buffer.alloc(n);
    let written = 0;
    while (written < n && fIdx < fragments.length) {
      const cur = fragments[fIdx];
      const avail = cur.length - pos;
      if (avail <= 0) { fIdx += 1; pos = 0; continue; }
      const take = Math.min(avail, n - written);
      cur.copy(out, written, pos, pos + take);
      pos += take;
      written += take;
    }
    return out;
  };
  const skipBytes = (n) => {
    let left = n;
    while (left > 0 && fIdx < fragments.length) {
      const cur = fragments[fIdx];
      const avail = cur.length - pos;
      if (avail <= 0) { fIdx += 1; pos = 0; continue; }
      const take = Math.min(avail, left);
      pos += take;
      left -= take;
    }
  };

  if (fragments.length === 0 || fragments[0].length < 8) return [];
  const hdr = readBytes(8);
  const uniqueCount = hdr.readUInt32LE(4);
  const strings = [];

  for (let s = 0; s < uniqueCount && fIdx < fragments.length; s += 1) {
    const cch = readBytes(2).readUInt16LE(0);
    const flags = readBytes(1)[0];
    let isUtf16 = (flags & 0x01) !== 0;
    const hasExt = (flags & 0x04) !== 0;
    const hasRich = (flags & 0x08) !== 0;
    const richRuns = hasRich ? readBytes(2).readUInt16LE(0) : 0;
    const extLen = hasExt ? readBytes(4).readUInt32LE(0) : 0;

    let charsLeft = cch;
    let str = '';
    while (charsLeft > 0 && fIdx < fragments.length) {
      const cur = fragments[fIdx];
      if (pos >= cur.length) {
        fIdx += 1;
        pos = 0;
        if (fIdx >= fragments.length) break;
        const contFlags = fragments[fIdx][pos];
        pos += 1;
        isUtf16 = (contFlags & 0x01) !== 0;
        continue;
      }
      const bytesPerChar = isUtf16 ? 2 : 1;
      const availChars = Math.floor((cur.length - pos) / bytesPerChar);
      if (availChars <= 0) { fIdx += 1; pos = 0; continue; }
      const takeChars = Math.min(charsLeft, availChars);
      const takeBytes = takeChars * bytesPerChar;
      const slice = cur.subarray(pos, pos + takeBytes);
      str += isUtf16 ? slice.toString('utf16le') : slice.toString('latin1');
      pos += takeBytes;
      charsLeft -= takeChars;
    }
    if (richRuns > 0) skipBytes(richRuns * 4);
    if (extLen > 0) skipBytes(extLen);
    strings.push(str);
  }
  return strings;
}

function readBiff8XlsBuffer(buf) {
  const wb = readOle2WorkbookStream(buf);
  const sstFragments = [];
  const boundSheets = [];
  const customDateFmts = new Set();
  const xfDateIds = new Set();
  let xfIndex = 0;

  let off = 0;
  let inSst = false;
  while (off + 4 <= wb.length) {
    const type = wb.readUInt16LE(off);
    const len = wb.readUInt16LE(off + 2);
    const data = wb.subarray(off + 4, Math.min(wb.length, off + 4 + len));
    off += 4 + len;

    if (type === 0x00fc) {
      inSst = true;
      sstFragments.push(data);
    } else if (type === 0x003c && inSst) {
      sstFragments.push(data);
    } else {
      inSst = false;
      if (type === 0x0085 && data.length >= 8) {
        const sheetOff = data.readUInt32LE(0);
        const nameLen = data[6];
        const isUtf16 = (data[7] & 0x01) !== 0;
        const name = isUtf16
          ? data.subarray(8, 8 + nameLen * 2).toString('utf16le')
          : data.subarray(8, 8 + nameLen).toString('latin1');
        boundSheets.push({ name, offset: sheetOff });
      } else if (type === 0x041e && data.length >= 5) {
        const fmtId = data.readUInt16LE(0);
        const cch = data.readUInt16LE(2);
        const isUtf16 = (data[4] & 0x01) !== 0;
        const fmtStr = (isUtf16 ? data.subarray(5, 5 + cch * 2).toString('utf16le') : data.subarray(5, 5 + cch).toString('latin1')).toLowerCase();
        if (/[ymdhs]/.test(fmtStr) && !/0\.00/.test(fmtStr)) customDateFmts.add(fmtId);
      } else if (type === 0x00e0 && data.length >= 4) {
        const numFmtId = data.readUInt16LE(2);
        if ((numFmtId >= 14 && numFmtId <= 22) || (numFmtId >= 45 && numFmtId <= 47) || customDateFmts.has(numFmtId)) {
          xfDateIds.add(xfIndex);
        }
        xfIndex += 1;
      } else if (type === 0x000a) {
        break;
      }
    }
  }

  const sst = parseBiff8Sst(sstFragments);
  const formatNumCell = (num, xf) => {
    if (xfDateIds.has(xf) && Number.isFinite(num)) {
      if (num > 0 && num < 1) return excelSerialToTime(num) || String(num);
      if (num >= 1 && num % 1 !== 0) return excelSerialToDateTime(num) || String(num);
      return excelSerialToIsoDate(num) || String(num);
    }
    return String(num);
  };

  const sheets = [];
  for (const bs of boundSheets) {
    const rowMap = new Map();
    const setCell = (r, c, val) => {
      if (!rowMap.has(r)) rowMap.set(r, []);
      const row = rowMap.get(r);
      while (row.length <= c) row.push('');
      row[c] = typeof val === 'string' ? val.trim() : String(val ?? '').trim();
    };

    let p = bs.offset;
    let lastFormulaCell = null;
    while (p + 4 <= wb.length) {
      const type = wb.readUInt16LE(p);
      const len = wb.readUInt16LE(p + 2);
      const d = wb.subarray(p + 4, Math.min(wb.length, p + 4 + len));
      p += 4 + len;

      if (type === 0x000a) break;
      if (type === 0x00fd && d.length >= 10) {
        setCell(d.readUInt16LE(0), d.readUInt16LE(2), sst[d.readUInt32LE(6)] ?? '');
      } else if ((type === 0x0204 || type === 0x00d6) && d.length >= 9) {
        const cch = d.readUInt16LE(6);
        const isUtf16 = (d[8] & 0x01) !== 0;
        const s = isUtf16 ? d.subarray(9, 9 + cch * 2).toString('utf16le') : d.subarray(9, 9 + cch).toString('latin1');
        setCell(d.readUInt16LE(0), d.readUInt16LE(2), s);
      } else if (type === 0x027e && d.length >= 10) {
        const xf = d.readUInt16LE(4);
        setCell(d.readUInt16LE(0), d.readUInt16LE(2), formatNumCell(decodeBiffRk(d.readInt32LE(6)), xf));
      } else if (type === 0x00bd && d.length >= 6) {
        const r = d.readUInt16LE(0);
        const cFirst = d.readUInt16LE(2);
        const cLast = d.readUInt16LE(d.length - 2);
        for (let c = cFirst, idx = 4; c <= cLast && idx + 6 <= d.length - 2; c += 1, idx += 6) {
          const xf = d.readUInt16LE(idx);
          setCell(r, c, formatNumCell(decodeBiffRk(d.readInt32LE(idx + 2)), xf));
        }
      } else if (type === 0x0203 && d.length >= 14) {
        const xf = d.readUInt16LE(4);
        setCell(d.readUInt16LE(0), d.readUInt16LE(2), formatNumCell(d.readDoubleLE(6), xf));
      } else if (type === 0x0006 && d.length >= 14) {
        const r = d.readUInt16LE(0);
        const c = d.readUInt16LE(2);
        const xf = d.readUInt16LE(4);
        if (d[12] === 0xff && d[13] === 0xff) {
          if (d[6] === 0) lastFormulaCell = { r, c };
          else if (d[6] === 1) setCell(r, c, d[8] ? 'TRUE' : 'FALSE');
        } else {
          setCell(r, c, formatNumCell(d.readDoubleLE(6), xf));
        }
      } else if (type === 0x0207 && lastFormulaCell && d.length >= 3) {
        const cch = d.readUInt16LE(0);
        const isUtf16 = (d[2] & 0x01) !== 0;
        const s = isUtf16 ? d.subarray(3, 3 + cch * 2).toString('utf16le') : d.subarray(3, 3 + cch).toString('latin1');
        setCell(lastFormulaCell.r, lastFormulaCell.c, s);
        lastFormulaCell = null;
      }
    }

    const sortedRowNums = [...rowMap.keys()].sort((a, b) => a - b);
    const rows = sortedRowNums.map((rn) => rowMap.get(rn)).filter((r) => r.some((c) => c !== ''));
    sheets.push({ name: bs.name || 'Sheet1', rows });
  }

  return { ok: true, format: 'xls_biff8', sheets };
}

function parseSpreadsheetBuffer(buf, filename = '') {
  const lower = String(filename || '').toLowerCase();
  // 1. Native .xlsx (ZIP magic PK\x03\x04)
  if (buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04) {
    return readXlsxBuffer(buf);
  }

  // 2. Native binary BIFF8 .xls (OLE2 D0 CF 11 E0 — Excel 97-2003 / Secureye ONtime export)
  if (buf.length >= 4 && buf[0] === 0xd0 && buf[1] === 0xcf && buf[2] === 0x11 && buf[3] === 0xe0) {
    try {
      return readBiff8XlsBuffer(buf);
    } catch (err) {
      return {
        ok: false,
        error: `Unable to parse binary .xls file (${err.message}). If the file is password-protected, unprotect or re-save it as .xlsx.`
      };
    }
  }

  const text = buf.toString('utf8').replace(/^\uFEFF/, '');

  // 3. HTML-based .xls (very common in Indian eSSL / ZKTeco / BioTime exports)
  if (/<table\b/i.test(text) && /<tr\b/i.test(text)) {
    const rows = [];
    const trRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
    let trm;
    while ((trm = trRe.exec(text)) !== null) {
      const cols = [];
      const tdRe = /<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi;
      let tdm;
      while ((tdm = tdRe.exec(trm[1])) !== null) {
        cols.push(xmlUnescape(tdm[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()));
      }
      if (cols.some(Boolean)) rows.push(cols);
    }
    return { ok: true, format: 'xls_html', sheets: [{ name: 'Sheet1', rows }] };
  }

  // 4. SpreadsheetML 2003 XML (.xls XML)
  if (/<Workbook\b/i.test(text) && /<Row\b/i.test(text)) {
    const rows = [];
    const rRe = /<Row\b[^>]*>([\s\S]*?)<\/Row>/gi;
    let rm;
    while ((rm = rRe.exec(text)) !== null) {
      const cols = [];
      const cRe = /<Cell\b[^>]*>[\s\S]*?<Data\b[^>]*>([\s\S]*?)<\/Data>[\s\S]*?<\/Cell>/gi;
      let cm;
      while ((cm = cRe.exec(rm[1])) !== null) cols.push(xmlUnescape(cm[1]).trim());
      if (cols.some(Boolean)) rows.push(cols);
    }
    return { ok: true, format: 'xls_xml', sheets: [{ name: 'Sheet1', rows }] };
  }

  // 5. Delimited text (.csv / .tsv / .dat)
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const sample = lines.slice(0, 10).join('\n');
  const delimiter = (lower.endsWith('.tsv') || lower.endsWith('.dat') || (sample.includes('\t') && !sample.includes(',')))
    ? '\t'
    : ',';
  const rows = lines.map((l) => parseCsvLine(l, delimiter));
  return { ok: true, format: delimiter === '\t' ? 'tsv_dat' : 'csv', sheets: [{ name: 'Sheet1', rows }] };
}

module.exports = {
  buildZip,
  readZip,
  writeXlsxBuffer,
  readXlsxBuffer,
  parseSpreadsheetBuffer,
  excelSerialToIsoDate,
  excelSerialToTime,
  excelSerialToDateTime
};
