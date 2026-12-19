import { strToU8, zipSync } from 'fflate';
import type { Order } from '../types';

const spreadsheet = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const relationships = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const packageRelationships = 'http://schemas.openxmlformats.org/package/2006/relationships';

// Inline strings keep even names beginning with "=" literal. Escape Excel's own
// _xHHHH_ sequences before encoding XML so coffee names survive a round trip.
function textCell(address: string, value: string, style: number) {
  const text = value.replace(/_(?=x[\da-f]{4}_)/gi, '_x005F_')
    .replace(/[^\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return `<c r="${address}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${text}</t></is></c>`;
}

function numberCell(address: string, value: number, style: number, formula?: string) {
  if (!Number.isFinite(value)) throw new Error('Check the coffee prices and quantities before exporting.');
  return `<c r="${address}" s="${style}">${formula ? `<f>${formula}</f>` : ''}<v>${value}</v></c>`;
}

const styles = `<styleSheet xmlns="${spreadsheet}">
  <fonts count="2">
    <font><sz val="11"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
  </fonts>
  <fills count="3">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF1B5E40"/><bgColor indexed="64"/></patternFill></fill>
  </fills>
  <borders count="1"><border/></borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="5">
    <xf xfId="0" numFmtId="0" fontId="0" fillId="0" borderId="0"/>
    <xf xfId="0" numFmtId="0" fontId="1" fillId="2" borderId="0" applyAlignment="1"><alignment vertical="center"/></xf>
    <xf xfId="0" numFmtId="0" fontId="0" fillId="0" borderId="0" applyAlignment="1"><alignment wrapText="1"/></xf>
    <xf xfId="0" numFmtId="4" fontId="0" fillId="0" borderId="0" applyNumberFormat="1"/>
    <xf xfId="0" numFmtId="4" fontId="1" fillId="2" borderId="0" applyNumberFormat="1" applyAlignment="1"><alignment vertical="center"/></xf>
  </cellXfs>
  <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

export function roasterWorkbook({ lots, listCurrency }: Pick<Order, 'lots' | 'listCurrency'>) {
  if (!lots.length) throw new Error('Add a coffee before exporting.');
  const code = listCurrency?.trim().toUpperCase();
  const currency = code && /^[A-Z]{3}$/.test(code) ? ` (${code})` : '';
  const headers = ['Coffee', 'Bag size (g)', 'Quantity', `Price per bag${currency}`, `Total${currency}`];
  const rows = [`<row r="1" ht="24" customHeight="1">${headers.map((h, i) => textCell('ABCDE'[i] + '1', h, 1)).join('')}</row>`];
  let bags = 0;
  let total = 0;
  for (const lot of lots) {
    const quantity = lot.bags?.length || lot.quantity;
    const price = lot.foreignPricePerBag;
    if (!lot.name.trim() || lot.name.length > 32767 || !Number.isSafeInteger(quantity) || quantity < 1 ||
        !Number.isSafeInteger(lot.gramsPerBag) || lot.gramsPerBag < 1 || !Number.isFinite(price) || price <= 0) {
      throw new Error('Check the name, bag size, quantity and price of each coffee before exporting.');
    }
    const r = rows.length + 1;
    bags += quantity;
    total += price * quantity;
    rows.push(`<row r="${r}">${textCell('A' + r, lot.name, 2)}${numberCell('B' + r, lot.gramsPerBag, 0)}
      ${numberCell('C' + r, quantity, 0)}${numberCell('D' + r, price, 3)}
      ${numberCell('E' + r, price * quantity, 3, `C${r}*D${r}`)}</row>`);
  }
  const last = rows.length;
  const end = last + 1;
  rows.push(`<row r="${end}" ht="24" customHeight="1">${textCell('A' + end, 'Total', 1)}<c r="B${end}" s="1"/>
    ${numberCell('C' + end, bags, 1, `SUM(C2:C${last})`)}<c r="D${end}" s="1"/>
    ${numberCell('E' + end, total, 4, `SUM(E2:E${last})`)}</row>`);

  const sheet = `<worksheet xmlns="${spreadsheet}">
    <sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>
    <sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
    <cols>${[64, 16, 13, 24, 20].map((width, i) => `<col min="${i+1}" max="${i+1}" width="${width}" customWidth="1"/>`).join('')}</cols>
    <sheetData>${rows.join('')}</sheetData>
    <pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/>
  </worksheet>`;

  return zipSync({
    '[Content_Types].xml': strToU8(`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
      <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
      <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
    </Types>`),
    '_rels/.rels': strToU8(`<Relationships xmlns="${packageRelationships}">
      <Relationship Id="rId1" Type="${relationships}/officeDocument" Target="xl/workbook.xml"/>
    </Relationships>`),
    'xl/workbook.xml': strToU8(`<workbook xmlns="${spreadsheet}" xmlns:r="${relationships}">
      <sheets><sheet name="Coffee order" sheetId="1" r:id="rId1"/></sheets>
    </workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8(`<Relationships xmlns="${packageRelationships}">
      <Relationship Id="rId1" Type="${relationships}/worksheet" Target="worksheets/sheet1.xml"/>
      <Relationship Id="rId2" Type="${relationships}/styles" Target="styles.xml"/>
    </Relationships>`),
    'xl/styles.xml': strToU8(styles),
    'xl/worksheets/sheet1.xml': strToU8(sheet),
  });
}
