// 외부 라이브러리 없이 .xlsx(엑셀) 파일을 만든다.
// xlsx = XML 몇 개를 zip으로 묶은 것. 서식은 쓰는 만큼 자동으로 등록하고(StyleBook),
// 가능하면 브라우저/Node 내장 CompressionStream으로 압축한다.

// ---------- zip ----------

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

async function deflateRaw(data: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream === 'undefined') return null;
  try {
    const stream = new Blob([data as BlobPart]).stream().pipeThrough(new CompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch {
    return null;
  }
}

export async function zip(files: { name: string; data: Uint8Array }[], compress = true): Promise<Uint8Array> {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1; // 고정값 (내용과 무관)
  for (const f of files) {
    const name = enc.encode(f.name);
    const crc = crc32(f.data);
    const packed = compress ? await deflateRaw(f.data) : null;
    const method = packed ? 8 : 0;
    const body = packed ?? f.data;
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true); // UTF-8 파일명
    local.setUint16(8, method, true);
    local.setUint16(12, DOS_DATE, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, body.length, true);
    local.setUint32(22, f.data.length, true);
    local.setUint16(26, name.length, true);
    parts.push(new Uint8Array(local.buffer), name, body);

    const cd = new DataView(new ArrayBuffer(46));
    cd.setUint32(0, 0x02014b50, true);
    cd.setUint16(4, 20, true);
    cd.setUint16(6, 20, true);
    cd.setUint16(8, 0x0800, true);
    cd.setUint16(10, method, true);
    cd.setUint16(14, DOS_DATE, true);
    cd.setUint32(16, crc, true);
    cd.setUint32(20, body.length, true);
    cd.setUint32(24, f.data.length, true);
    cd.setUint16(28, name.length, true);
    cd.setUint32(42, offset, true);
    central.push(new Uint8Array(cd.buffer), name);
    offset += 30 + name.length + body.length;
  }
  const cdSize = central.reduce((s, c) => s + c.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, cdSize, true);
  end.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((s, c) => s + c.length, 0));
  let p = 0;
  for (const c of all) {
    out.set(c, p);
    p += c.length;
  }
  return out;
}

// ---------- 서식 ----------

export const FONT = '맑은 고딕';

export interface Font {
  b?: boolean;
  i?: boolean;
  strike?: boolean;
  sz?: number;
  color?: string; // 'RRGGBB'
}
export type Side = string | { style: 'thin' | 'medium' | 'thick' | 'hair'; color: string };
export interface Borders {
  left?: Side;
  right?: Side;
  top?: Side;
  bottom?: Side;
}
export interface Align {
  h?: 'left' | 'center' | 'right';
  v?: 'top' | 'center' | 'bottom';
  wrap?: boolean;
  indent?: number;
}
export interface Style {
  font?: Font;
  fill?: string;
  border?: Borders;
  align?: Align;
  fmt?: string; // 숫자 서식 코드
}

const BUILTIN_FMT: Record<string, number> = { General: 0, '0': 1, '0%': 9 };

function fontXml(f: Font = {}): string {
  return (
    `<font>${f.b ? '<b/>' : ''}${f.i ? '<i/>' : ''}${f.strike ? '<strike/>' : ''}` +
    `<sz val="${f.sz ?? 10}"/><color rgb="FF${f.color ?? '1C2330'}"/><name val="${FONT}"/><family val="2"/><charset val="129"/></font>`
  );
}

function sideXml(tag: string, s?: Side): string {
  if (!s) return `<${tag}/>`;
  const { style, color } = typeof s === 'string' ? { style: 'thin', color: s } : s;
  return `<${tag} style="${style}"><color rgb="FF${color}"/></${tag}>`;
}

export class StyleBook {
  private fonts = [fontXml()];
  private fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>'];
  private borders = ['<border><left/><right/><top/><bottom/><diagonal/></border>'];
  private fmts = new Map<string, number>();
  private xfs = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'];
  private cache = new Map<string, number>();

  private idx(list: string[], xml: string): number {
    const i = list.indexOf(xml);
    if (i >= 0) return i;
    list.push(xml);
    return list.length - 1;
  }

  id(s?: Style): number {
    if (!s) return 0;
    const key = JSON.stringify(s);
    const hit = this.cache.get(key);
    if (hit !== undefined) return hit;
    const fontId = this.idx(this.fonts, fontXml(s.font));
    const fillId = s.fill ? this.idx(this.fills, `<fill><patternFill patternType="solid"><fgColor rgb="FF${s.fill}"/><bgColor indexed="64"/></patternFill></fill>`) : 0;
    const b = s.border ?? {};
    const borderId = s.border ? this.idx(this.borders, `<border>${sideXml('left', b.left)}${sideXml('right', b.right)}${sideXml('top', b.top)}${sideXml('bottom', b.bottom)}<diagonal/></border>`) : 0;
    let numFmtId = 0;
    if (s.fmt) {
      numFmtId = BUILTIN_FMT[s.fmt] ?? this.fmts.get(s.fmt) ?? 164 + this.fmts.size;
      if (BUILTIN_FMT[s.fmt] === undefined) this.fmts.set(s.fmt, numFmtId);
    }
    const a = s.align ?? {};
    const align =
      `<alignment${a.h ? ` horizontal="${a.h}"` : ''} vertical="${a.v ?? 'center'}"` +
      `${a.wrap ? ' wrapText="1"' : ''}${a.indent ? ` indent="${a.indent}"` : ''}/>`;
    const xf =
      `<xf numFmtId="${numFmtId}" fontId="${fontId}" fillId="${fillId}" borderId="${borderId}" xfId="0"` +
      ` applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">${align}</xf>`;
    this.xfs.push(xf);
    const id = this.xfs.length - 1;
    this.cache.set(key, id);
    return id;
  }

  xml(): string {
    const fmts = [...this.fmts].map(([code, id]) => `<numFmt numFmtId="${id}" formatCode="${esc(code)}"/>`).join('');
    return (
      XML_HEAD +
      `<styleSheet xmlns="${NS}">` +
      (this.fmts.size ? `<numFmts count="${this.fmts.size}">${fmts}</numFmts>` : '') +
      `<fonts count="${this.fonts.length}">${this.fonts.join('')}</fonts>` +
      `<fills count="${this.fills.length}">${this.fills.join('')}</fills>` +
      `<borders count="${this.borders.length}">${this.borders.join('')}</borders>` +
      `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
      `<cellXfs count="${this.xfs.length}">${this.xfs.join('')}</cellXfs>` +
      `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>` +
      `</styleSheet>`
    );
  }
}

// ---------- 시트 ----------

export type CellValue = string | number | null | undefined;
export interface Run {
  t: string;
  b?: boolean;
  color?: string;
  sz?: number;
}
export interface XCell {
  v?: CellValue;
  rich?: Run[]; // 한 셀 안에서 글자마다 다른 색·굵기
  s?: Style;
  date?: boolean; // v가 'YYYY-MM-DD'면 엑셀 날짜로 저장
}

export interface DataBar {
  ref: string;
  color: string;
}

/** 셀을 (행, 열) 좌표로 채우는 시트. 행·열은 1부터. */
export class SheetBuilder {
  cells = new Map<number, Map<number, XCell>>();
  rowOpts = new Map<number, { ht?: number; outline?: number }>();
  merges: string[] = [];
  dataBars: DataBar[] = [];
  widths: number[] = [];
  freeze?: { rows: number; cols: number };
  filter?: string;
  printTitleRows?: [number, number];
  tab?: string;
  grid = false;
  zoom = 100;

  constructor(public name: string) {}

  set(r: number, c: number, cell: XCell): this {
    let row = this.cells.get(r);
    if (!row) this.cells.set(r, (row = new Map()));
    row.set(c, { ...(row.get(c) ?? {}), ...cell });
    return this;
  }

  /** 범위 전체에 같은 서식(값 없이)을 칠한다. 값이 이미 있는 셀은 서식만 바꾼다. */
  fill(r1: number, c1: number, r2: number, c2: number, s: Style): this {
    for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) this.set(r, c, { s });
    return this;
  }

  /** 병합: 왼쪽 위 셀에 값, 범위 전체에 서식 */
  merge(r1: number, c1: number, r2: number, c2: number, cell: XCell): this {
    this.fill(r1, c1, r2, c2, cell.s ?? {});
    this.set(r1, c1, cell);
    if (r1 !== r2 || c1 !== c2) this.merges.push(`${ref(r1, c1)}:${ref(r2, c2)}`);
    return this;
  }

  row(r: number, opts: { ht?: number; outline?: number }): this {
    this.rowOpts.set(r, { ...(this.rowOpts.get(r) ?? {}), ...opts });
    return this;
  }

  get maxRow(): number {
    return Math.max(1, ...this.cells.keys(), ...this.rowOpts.keys());
  }
  get maxCol(): number {
    let m = this.widths.length || 1;
    for (const row of this.cells.values()) for (const c of row.keys()) m = Math.max(m, c);
    return m;
  }
}

const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

export function esc(s: string): string {
  return (
    s
      // XML 1.0에서 허용되지 않는 제어 문자 제거
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
  );
}

export function colName(i: number): string {
  // i: 0부터 (0 → A)
  let s = '';
  let n = i + 1;
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/** (행, 열) 1부터 → 'B3' */
export function ref(r: number, c: number): string {
  return `${colName(c - 1)}${r}`;
}

/** 'YYYY-MM-DD' → 엑셀 날짜 일련번호 (1900 날짜 체계) */
export function excelDate(d: string): number {
  const [y, m, day] = d.split('-').map(Number);
  return Math.round((Date.UTC(y, m - 1, day) - Date.UTC(1899, 11, 30)) / 86_400_000);
}

const MAX_CELL = 32_000; // 엑셀 셀 최대 32,767자

function clip(t: string): string {
  return t.length > MAX_CELL ? `${t.slice(0, MAX_CELL)}…(이하 생략)` : t;
}

function cellXml(r: number, c: number, cell: XCell, book: StyleBook): string {
  const at = ref(r, c);
  const sid = book.id(cell.s);
  const s = sid ? ` s="${sid}"` : '';
  if (cell.rich?.length) {
    const runs = cell.rich
      .map(
        (run) =>
          `<r><rPr>${run.b ? '<b/>' : ''}<sz val="${run.sz ?? cell.s?.font?.sz ?? 10}"/><color rgb="FF${run.color ?? cell.s?.font?.color ?? '1C2330'}"/><rFont val="${FONT}"/><family val="2"/><charset val="129"/></rPr>` +
          `<t xml:space="preserve">${esc(clip(run.t))}</t></r>`,
      )
      .join('');
    return `<c r="${at}"${s} t="inlineStr"><is>${runs}</is></c>`;
  }
  const v = cell.v;
  if (v === null || v === undefined || v === '') return sid ? `<c r="${at}"${s}/>` : '';
  if (cell.date && typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return `<c r="${at}"${s}><v>${excelDate(v)}</v></c>`;
  if (typeof v === 'number' && Number.isFinite(v)) return `<c r="${at}"${s}><v>${v}</v></c>`;
  return `<c r="${at}"${s} t="inlineStr"><is><t xml:space="preserve">${esc(clip(String(v)))}</t></is></c>`;
}

function sheetXml(sh: SheetBuilder, book: StyleBook, first: boolean): string {
  const maxRow = sh.maxRow;
  const maxCol = sh.maxCol;
  let maxOutline = 0;
  const rows: string[] = [];
  const rowKeys = [...new Set([...sh.cells.keys(), ...sh.rowOpts.keys()])].sort((a, b) => a - b);
  for (const r of rowKeys) {
    const opts = sh.rowOpts.get(r) ?? {};
    const cells = [...(sh.cells.get(r) ?? new Map()).entries()].sort((a, b) => a[0] - b[0]).map(([c, cell]) => cellXml(r, c, cell, book)).join('');
    const ol = opts.outline ? Math.min(7, opts.outline) : 0;
    maxOutline = Math.max(maxOutline, ol);
    rows.push(`<row r="${r}"${opts.ht ? ` ht="${opts.ht}" customHeight="1"` : ''}${ol ? ` outlineLevel="${ol}"` : ''}>${cells}</row>`);
  }
  const f = sh.freeze;
  const pane = f && (f.rows || f.cols)
    ? `<pane${f.cols ? ` xSplit="${f.cols}"` : ''}${f.rows ? ` ySplit="${f.rows}"` : ''} topLeftCell="${ref(f.rows + 1, f.cols + 1)}" activePane="${f.rows && f.cols ? 'bottomRight' : f.rows ? 'bottomLeft' : 'topRight'}" state="frozen"/>`
    : '';
  const cf = sh.dataBars
    .map(
      (d, i) =>
        `<conditionalFormatting sqref="${d.ref}"><cfRule type="dataBar" priority="${i + 1}"><dataBar><cfvo type="num" val="0"/><cfvo type="num" val="1"/><color rgb="FF${d.color}"/></dataBar></cfRule></conditionalFormatting>`,
    )
    .join('');
  return (
    XML_HEAD +
    `<worksheet xmlns="${NS}" xmlns:r="${NS_R}">` +
    `<sheetPr>${sh.tab ? `<tabColor rgb="FF${sh.tab}"/>` : ''}<outlinePr summaryBelow="0"/><pageSetUpPr fitToPage="1"/></sheetPr>` +
    `<dimension ref="A1:${ref(maxRow, maxCol)}"/>` +
    `<sheetViews><sheetView${sh.grid ? '' : ' showGridLines="0"'}${first ? ' tabSelected="1"' : ''}${sh.zoom !== 100 ? ` zoomScale="${sh.zoom}" zoomScaleNormal="${sh.zoom}"` : ''} workbookViewId="0">${pane}</sheetView></sheetViews>` +
    `<sheetFormatPr defaultRowHeight="16.5"${maxOutline ? ` outlineLevelRow="${maxOutline}"` : ''}/>` +
    (sh.widths.length ? `<cols>${sh.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>` : '') +
    `<sheetData>${rows.join('')}</sheetData>` +
    (sh.filter ? `<autoFilter ref="${sh.filter}"/>` : '') +
    (sh.merges.length ? `<mergeCells count="${sh.merges.length}">${sh.merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : '') +
    cf +
    `<printOptions horizontalCentered="1"/>` +
    `<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.6" header="0.3" footer="0.3"/>` +
    `<pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/>` +
    `<headerFooter><oddFooter>&amp;L&amp;8 200 라이너 · &amp;A&amp;R&amp;8 &amp;P / &amp;N</oddFooter></headerFooter>` +
    `</worksheet>`
  );
}

export function safeSheetName(name: string): string {
  return name.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'Sheet';
}

function quoteSheet(name: string): string {
  return `'${name.replace(/'/g, "''")}'`;
}

export async function buildXlsx(sheets: SheetBuilder[], opts: { compress?: boolean } = {}): Promise<Uint8Array> {
  const enc = new TextEncoder();
  const book = new StyleBook();
  const names = sheets.map((s) => safeSheetName(s.name));
  const sheetFiles = sheets.map((sh, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: enc.encode(sheetXml(sh, book, i === 0)) }));

  const defined: string[] = [];
  sheets.forEach((sh, i) => {
    if (sh.filter) {
      const [a, b] = sh.filter.split(':');
      const abs = (x: string) => x.replace(/^([A-Z]+)(\d+)$/, '$$$1$$$2');
      defined.push(`<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">${esc(quoteSheet(names[i]))}!${abs(a)}:${abs(b)}</definedName>`);
    }
    if (sh.printTitleRows) defined.push(`<definedName name="_xlnm.Print_Titles" localSheetId="${i}">${esc(quoteSheet(names[i]))}!$${sh.printTitleRows[0]}:$${sh.printTitleRows[1]}</definedName>`);
  });

  const workbook =
    XML_HEAD +
    `<workbook xmlns="${NS}" xmlns:r="${NS_R}">` +
    `<bookViews><workbookView activeTab="0"/></bookViews>` +
    `<sheets>${names.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>` +
    (defined.length ? `<definedNames>${defined.join('')}</definedNames>` : '') +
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

  return zip(
    [
      { name: '[Content_Types].xml', data: enc.encode(types) },
      { name: '_rels/.rels', data: enc.encode(rootRels) },
      { name: 'xl/workbook.xml', data: enc.encode(workbook) },
      { name: 'xl/_rels/workbook.xml.rels', data: enc.encode(wbRels) },
      { name: 'xl/styles.xml', data: enc.encode(book.xml()) },
      ...sheetFiles,
    ],
    opts.compress ?? true,
  );
}
