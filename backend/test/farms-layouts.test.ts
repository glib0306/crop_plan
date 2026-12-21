import { zip, toXlsx } from '../src/lib/xlsx';
import { excelDate, readXlsx, sheetToObjects } from '../src/lib/xlsxRead';
import { distanceToGeometry, pointInGeometry, vertexCentroid } from '../src/lib/geo';

describe('xlsx import', () => {
  test('round trip of the system writer: header, numbers, text with entities, blanks', () => {
    const buf = toXlsx([{ name: 'Obs', rows: [{ observed_on: '2024-03-01', tmin_c: 4.5, note: 'a < b & "c"' }, { observed_on: '2024-03-02', tmin_c: -1 }] }]);
    const [sheet] = readXlsx(buf);
    expect(sheet.name).toBe('Obs');
    const { header, rows } = sheetToObjects(sheet);
    expect(header).toEqual(['observed_on', 'tmin_c', 'note']);
    expect(rows).toEqual([{ observed_on: '2024-03-01', tmin_c: 4.5, note: 'a < b & "c"' }, { observed_on: '2024-03-02', tmin_c: -1 }]);
  });

  test('shared strings, date-formatted serials, booleans, sparse cells', () => {
    const files: Record<string, string> = {
      'xl/workbook.xml': '<workbook xmlns:r="r"><sheets><sheet name="Data" sheetId="1" r:id="rId1"/></sheets></workbook>',
      'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
      'xl/sharedStrings.xml': '<sst><si><t>date</t></si><si><t>rain_mm</t></si><si><r><t>wet</t></r><r><t xml:space="preserve"> day</t></r></si></sst>',
      'xl/styles.xml': '<styleSheet><numFmts><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/></cellXfs></styleSheet>',
      'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="D1" t="inlineStr"><is><t>ok</t></is></c></row>'
        + '<row r="3"><c r="A3" s="1"><v>45292</v></c><c r="B3"><v>12.5</v></c><c r="C3" t="s"><v>2</v></c><c r="D3" t="b"><v>1</v></c></row>'
        + '<row r="4"><c r="A4" s="2"><v>45293.5</v></c><c r="B4" t="e"><v>#DIV/0!</v></c></row></sheetData></worksheet>',
    };
    const buf = zip(Object.entries(files).map(([name, d]) => ({ name, data: Buffer.from(d) })));
    const { header, rows } = sheetToObjects(readXlsx(buf)[0]);
    expect(header).toEqual(['date', 'rain_mm', '', 'ok']);
    expect(rows).toEqual([{ date: '2024-01-01', rain_mm: 12.5, ok: true }, { date: '2024-01-02 12:00' }]);
  });

  test('1904 workbooks and non-workbooks are rejected', () => {
    const wb1904 = zip([{ name: 'xl/workbook.xml', data: Buffer.from('<workbook><workbookPr date1904="1"/><sheets/></workbook>') }]);
    expect(() => readXlsx(wb1904)).toThrow(/1904/);
    expect(() => readXlsx(zip([{ name: 'a.txt', data: Buffer.from('x') }]))).toThrow(/xlsx/);
    expect(excelDate(1)).toBe('1899-12-31'); // Excel's day 1 is 1900-01-01 only because of the 1900 leap-year bug
    expect(excelDate(61)).toBe('1900-03-01');
  });
});

describe('spatial analysis helpers', () => {
  const square = { type: 'Polygon', coordinates: [[[0, 0], [0.001, 0], [0.001, 0.001], [0, 0.001], [0, 0]], [[0.0004, 0.0004], [0.0006, 0.0004], [0.0006, 0.0006], [0.0004, 0.0006], [0.0004, 0.0004]]] };
  test('point in polygon honours holes', () => {
    expect(pointInGeometry([0.0002, 0.0002], square)).toBe(true);
    expect(pointInGeometry([0.0005, 0.0005], square)).toBe(false); // in the hole
    expect(pointInGeometry([0.002, 0.0005], square)).toBe(false);
  });
  test('distance to line and polygon edge', () => {
    // 0.001° of latitude ≈ 111.2 m
    const line = { type: 'LineString', coordinates: [[0, 0.001], [0.001, 0.001]] };
    expect(distanceToGeometry([0.0005, 0], line)).toBeCloseTo(111.2, 0);
    expect(distanceToGeometry([0.0002, 0.0002], square)).toBe(0);
    expect(distanceToGeometry([0.0005, -0.0001], square)).toBeCloseTo(11.1, 0);
    expect(distanceToGeometry([0, 0], { type: 'Point', coordinates: [0, 0.0001] })).toBeCloseTo(11.1, 0);
  });
  test('vertex centroid ignores the repeated closing vertex', () => {
    const c = vertexCentroid({ type: 'Polygon', coordinates: [[[0, 0], [2, 0], [2, 2], [0, 2], [0, 0]]] });
    expect(c[0]).toBeCloseTo(1); expect(c[1]).toBeCloseTo(1);
  });
});
