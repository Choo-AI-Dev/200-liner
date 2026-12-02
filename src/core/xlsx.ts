// 외부 라이브러리 없이 .xlsx(엑셀) 파일을 만든다.
// xlsx는 XML 파일 몇 개를 zip으로 묶은 것이라, 무압축(store) zip과 최소한의 SpreadsheetML만 쓴다.

// ---------- zip (store, 무압축) ----------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function zipStore(files: { name: string; data: Uint8Array }[]): Uint8Array {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  const DOS_TIME = 0;
  const DOS_DATE = (2026 - 1980) << 9 | 1 << 5 | 1; // 2026-01-01 (내용과 무관한 고정값)
  for (const f of files) {
    const name = enc.encode(f.name);
    const crc = crc32(f.data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true); // UTF-8 파일명
    local.setUint16(8, 0, true); // store
    local.setUint16(10, DOS_TIME, true);
    local.setUint16(12, DOS_DATE, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, f.data.length, true);
    local.setUint32(22, f.data.length, true);
    local.setUint16(26, name.length, true);
    local.setUint16(28, 0, true);
    chunks.push(new Uint8Array(local.buffer), name, f.data);

    const cd = new DataView(new ArrayBuffer(46));
    cd.setUint32(0, 0x02014b50, true);
    cd.setUint16(4, 20, true);
    cd.setUint16(6, 20, true);
    cd.setUint16(8, 0x0800, true);
    cd.setUint16(10, 0, true);
    cd.setUint16(12, DOS_TIME, true);
    cd.setUint16(14, DOS_DATE, true);
    cd.setUint32(16, crc, true);
    cd.setUint32(20, f.data.length, true);
    cd.setUint32(24, f.data.length, true);
    cd.setUint16(28, name.length, true);
    cd.setUint32(42, offset, true);
    central.push(new Uint8Array(cd.buffer), name);
    offset += 30 + name.length + f.data.length;
  }
  const cdSize = central.reduce((s, c) => s + c.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, cdSize, true);
  end.setUint32(16, offset, true);
  const all = [...chunks, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((s, c) => s + c.length, 0));
  let p = 0;
  for (const c of all) {
    out.set(c, p);
    p += c.length;
  }
  return out;
}

// ---------- 스프레드시트 ----------

/** 셀 서식 번호 (styles.xml의 cellXfs 순서와 같아야 함) */
export const S = {
  normal: 13,
  header: 1,
  date: 2,
  percent: 3,
  wrap: 4,
  title: 5,
  late: 6,
  risk: 7,
  done: 8,
  muted: 9,
  center: 10,
  bold: 11,
  mutedDate: 12,
  plain: 0,
} as const;
export type StyleId = (typeof S)[keyof typeof S];

export type CellValue = string | number | null | undefined;
export interface Cell {
  v: CellValue;
  s?: StyleId;
  /** v가 'YYYY-MM-DD'이면 엑셀 날짜로 저장 */
  date?: boolean;
}
export type Row = { cells: (Cell | CellValue)[]; outline?: number };

export interface Sheet {
  name: string;
  widths: number[];
  title?: string;
  subtitle?: string;
  header: string[];
  rows: Row[];
  freezeCols?: number;
}

const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

export function esc(s: string): string {
  return s
    // XML 1.0에서 허용되지 않는 제어 문자 제거
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function colName(i: number): string {
  let s = '';
  let n = i + 1;
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/** 'YYYY-MM-DD' → 엑셀 날짜 일련번호 (1900 날짜 체계) */
export function excelDate(d: string): number {
  const [y, m, day] = d.split('-').map(Number);
  return Math.round((Date.UTC(y, m - 1, day) - Date.UTC(1899, 11, 30)) / 86_400_000);
}

const MAX_CELL = 32_000; // 엑셀 셀 최대 32,767자

function cellXml(ref: string, c: Cell): string {
  const s = c.s ? ` s="${c.s}"` : '';
  if (c.v === null || c.v === undefined || c.v === '') return c.s ? `<c r="${ref}"${s}/>` : '';
  if (c.date && typeof c.v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(c.v)) return `<c r="${ref}"${s}><v>${excelDate(c.v)}</v></c>`;
  if (typeof c.v === 'number' && Number.isFinite(c.v)) return `<c r="${ref}"${s}><v>${c.v}</v></c>`;
  let text = String(c.v);
  if (text.length > MAX_CELL) text = `${text.slice(0, MAX_CELL)}…(이하 생략)`;
  return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${esc(text)}</t></is></c>`;
}

function sheetXml(sh: Sheet): string {
  const top = (sh.title ? 1 : 0) + (sh.subtitle ? 1 : 0);
  const headerRow = top + (top ? 2 : 1); // 제목이 있으면 한 줄 띄움
  const lastCol = colName(sh.header.length - 1);
  const rowsXml: string[] = [];
  let r = 1;
  if (sh.title) rowsXml.push(`<row r="${r}" ht="22" customHeight="1">${cellXml(`A${r++}`, { v: sh.title, s: S.title })}</row>`);
  if (sh.subtitle) rowsXml.push(`<row r="${r}">${cellXml(`A${r++}`, { v: sh.subtitle, s: S.muted })}</row>`);
  if (top) r++;
  rowsXml.push(`<row r="${r}">${sh.header.map((h, i) => cellXml(`${colName(i)}${r}`, { v: h, s: S.header })).join('')}</row>`);
  r++;
  let maxOutline = 0;
  for (const row of sh.rows) {
    const cells = row.cells
      .map((c, i) => {
        const cell: Cell = c !== null && typeof c === 'object' ? c : { v: c };
        return cellXml(`${colName(i)}${r}`, cell);
      })
      .join('');
    const ol = row.outline ? Math.min(7, row.outline) : 0;
    maxOutline = Math.max(maxOutline, ol);
    rowsXml.push(`<row r="${r}"${ol ? ` outlineLevel="${ol}"` : ''}>${cells}</row>`);
    r++;
  }
  const lastRow = Math.max(headerRow, r - 1);
  const freezeCol = sh.freezeCols ? colName(sh.freezeCols) : 'A';
  const pane = sh.freezeCols
    ? `<pane xSplit="${sh.freezeCols}" ySplit="${headerRow}" topLeftCell="${freezeCol}${headerRow + 1}" activePane="bottomRight" state="frozen"/>`
    : `<pane ySplit="${headerRow}" topLeftCell="A${headerRow + 1}" activePane="bottomLeft" state="frozen"/>`;
  return (
    XML_HEAD +
    `<worksheet xmlns="${NS}" xmlns:r="${NS_R}">` +
    `<sheetPr><outlinePr summaryBelow="0"/><pageSetUpPr fitToPage="1"/></sheetPr>` +
    `<dimension ref="A1:${lastCol}${lastRow}"/>` +
    `<sheetViews><sheetView workbookViewId="0">${pane}</sheetView></sheetViews>` +
    `<sheetFormatPr defaultRowHeight="16.5"${maxOutline ? ` outlineLevelRow="${maxOutline}"` : ''}/>` +
    `<cols>${sh.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>` +
    `<sheetData>${rowsXml.join('')}</sheetData>` +
    `<autoFilter ref="A${headerRow}:${lastCol}${lastRow}"/>` +
    `<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/>` +
    `<pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/>` +
    `</worksheet>`
  );
}

function headerRowIndex(sh: Sheet): number {
  const top = (sh.title ? 1 : 0) + (sh.subtitle ? 1 : 0);
  return top + (top ? 2 : 1);
}

const STYLES =
  XML_HEAD +
  `<styleSheet xmlns="${NS}">` +
  `<numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy-mm-dd"/></numFmts>` +
  `<fonts count="7">` +
  `<font><sz val="10"/><name val="맑은 고딕"/><family val="2"/></font>` + // 0 기본
  `<font><b/><sz val="10"/><name val="맑은 고딕"/><family val="2"/></font>` + // 1 굵게
  `<font><b/><sz val="14"/><name val="맑은 고딕"/><family val="2"/></font>` + // 2 제목
  `<font><b/><sz val="10"/><color rgb="FFB42318"/><name val="맑은 고딕"/><family val="2"/></font>` + // 3 지연
  `<font><b/><sz val="10"/><color rgb="FF9A5B00"/><name val="맑은 고딕"/><family val="2"/></font>` + // 4 주의
  `<font><sz val="10"/><color rgb="FF1E7A4A"/><name val="맑은 고딕"/><family val="2"/></font>` + // 5 완료
  `<font><sz val="10"/><color rgb="FF8A92A3"/><name val="맑은 고딕"/><family val="2"/></font>` + // 6 흐리게
  `</fonts>` +
  `<fills count="6">` +
  `<fill><patternFill patternType="none"/></fill>` +
  `<fill><patternFill patternType="gray125"/></fill>` +
  `<fill><patternFill patternType="solid"><fgColor rgb="FFEEF1F5"/><bgColor indexed="64"/></patternFill></fill>` + // 2 머리글
  `<fill><patternFill patternType="solid"><fgColor rgb="FFFDE2E2"/><bgColor indexed="64"/></patternFill></fill>` + // 3 지연
  `<fill><patternFill patternType="solid"><fgColor rgb="FFFFF1D6"/><bgColor indexed="64"/></patternFill></fill>` + // 4 주의
  `<fill><patternFill patternType="solid"><fgColor rgb="FFE3F4EA"/><bgColor indexed="64"/></patternFill></fill>` + // 5 완료
  `</fills>` +
  `<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border>` +
  `<border><left/><right/><top/><bottom style="thin"><color rgb="FFB8C0CC"/></bottom><diagonal/></border></borders>` +
  `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
  `<cellXfs count="14">` +
  `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="center"/></xf>` + // 0 normal
  `<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>` + // 1 header
  `<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>` + // 2 date
  `<xf numFmtId="9" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>` + // 3 percent
  `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>` + // 4 wrap
  `<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>` + // 5 title
  `<xf numFmtId="0" fontId="3" fillId="3" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>` + // 6 late
  `<xf numFmtId="0" fontId="4" fillId="4" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>` + // 7 risk
  `<xf numFmtId="0" fontId="5" fillId="5" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>` + // 8 done
  `<xf numFmtId="0" fontId="6" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="center"/></xf>` + // 9 muted
  `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>` + // 10 center
  `<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="center"/></xf>` + // 11 bold
  `<xf numFmtId="164" fontId="6" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>` + // 12 muted date
  `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="center"/></xf>` + // 13 normal (세로 가운데)
  `</cellXfs>` +
  `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>` +
  `</styleSheet>`;

function quoteSheet(name: string): string {
  return `'${name.replace(/'/g, "''")}'`;
}

export function safeSheetName(name: string): string {
  return name.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'Sheet';
}

export function buildXlsx(sheets: Sheet[]): Uint8Array {
  const enc = new TextEncoder();
  const names = sheets.map((s) => safeSheetName(s.name));
  const workbook =
    XML_HEAD +
    `<workbook xmlns="${NS}" xmlns:r="${NS_R}">` +
    `<bookViews><workbookView activeTab="0"/></bookViews>` +
    `<sheets>${names.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>` +
    `<definedNames>${sheets
      .map((sh, i) => {
        const h = headerRowIndex(sh);
        const last = h + sh.rows.length;
        return `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">${esc(quoteSheet(names[i]))}!$A$${h}:$${colName(sh.header.length - 1)}$${last}</definedName>`;
      })
      .join('')}</definedNames>` +
    `</workbook>`;
  const wbRels =
    XML_HEAD +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    names.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('') +
    `<Relationship Id="rId${names.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
    `</Relationships>`;
  const rootRels =
    XML_HEAD +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
    `</Relationships>`;
  const types =
    XML_HEAD +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
    names.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') +
    `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
    `</Types>`;

  return zipStore([
    { name: '[Content_Types].xml', data: enc.encode(types) },
    { name: '_rels/.rels', data: enc.encode(rootRels) },
    { name: 'xl/workbook.xml', data: enc.encode(workbook) },
    { name: 'xl/_rels/workbook.xml.rels', data: enc.encode(wbRels) },
    { name: 'xl/styles.xml', data: enc.encode(STYLES) },
    ...sheets.map((sh, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: enc.encode(sheetXml(sh)) })),
  ]);
}
