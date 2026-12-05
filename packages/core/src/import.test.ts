import { deflateRawSync } from "node:zlib";
import { describe, it, expect } from "vitest";
import ExcelJS from "exceljs";
import {
  detectHeaderRow, suggestMapping, parseImportGrid, dedupeImportRows,
  excelSerialToIso, parseImportDate, readWorkbookGrid, validateXlsxBuffer, parseCsvText, decodeCsvBuffer, type Grid,
} from "./import";

describe("header detection and mapping (F2: Arabic + English headers, header on row 3)", () => {
  it("finds an English header on row 1", () => {
    const grid: Grid = [["Name", "Phone", "Amount", "Due Date"], ["Ahmed", "01001234567", "100", "2026-11-20"]];
    const found = detectHeaderRow(grid);
    expect(found?.rowIndex).toBe(0);
    expect(found?.mapping).toMatchObject({ name: 0, phone: 1, amount: 2, dueDate: 3 });
  });
  it("finds an Arabic header on row 3 under title rows", () => {
    const grid: Grid = [
      ["كشف حسابات العملاء", null, null, null],
      ["شركة النيل", null, null, null],
      ["اسم العميل", "رقم الهاتف", "المبلغ المستحق", "تاريخ الاستحقاق"],
      ["محمد علي", "01001234567", "250.50", "2026-11-20"],
    ];
    const found = detectHeaderRow(grid);
    expect(found?.rowIndex).toBe(2);
    expect(found?.mapping.name).toBe(0);
    expect(found?.mapping.phone).toBe(1);
    expect(found?.mapping.amount).toBe(2);
    expect(found?.mapping.dueDate).toBe(3);
  });
  it("suggestMapping tolerates variants, case and extra words", () => {
    const m = suggestMapping(["Customer Name", "Mobile Number", "TOTAL (EGP)", "Invoice No", "Notes"]);
    expect(m).toMatchObject({ name: 0, phone: 1, amount: 2, reference: 3, notes: 4 });
  });
  it("normalizes Arabic Tashkeel, Tatweel, and letter variants in headers", () => {
    const m = suggestMapping([
      "الاسْــــم", // Tashkeel + Tatweel
      "رقْم الهَاتِف :", // Tashkeel + colon
      "صَافِى المَبْلَغ (ج.م)", // Tashkeel + Yaa/Alif Maqsura + parentheses
      "تَارِيخ الإِسْتِحْقَاق", // Tashkeel + Hamza variant
      "كُود الفَاتُورَة #", // Tashkeel + hash symbol
    ]);
    expect(m).toMatchObject({ name: 0, phone: 1, amount: 2, dueDate: 3, reference: 4 });
  });
  it("recognizes Egyptian merchant column aliases", () => {
    const m1 = suggestMapping(["جهة التعامل", "رقم التواصل", "الرصيد المطلوب"]);
    expect(m1).toMatchObject({ name: 0, phone: 1, amount: 2 });

    const m2 = suggestMapping(["الزبون", "المحمول", "اجمالي الفاتورة", "ملاحظات"]);
    expect(m2).toMatchObject({ name: 0, phone: 1, amount: 2, notes: 3 });

    const m3 = suggestMapping(["اسم الحساب", "واتساب", "المديونية"]);
    expect(m3).toMatchObject({ name: 0, phone: 1, amount: 2 });

    // "رقم العميل" is customer account/ID (reference), NOT phone
    const m4 = suggestMapping(["رقم العميل", "اسم العميل", "رقم التليفون", "المبلغ المستحق"]);
    expect(m4).toMatchObject({ reference: 0, name: 1, phone: 2, amount: 3 });

    // "المدين" is Debit (amount), NOT debtor name
    const m5 = suggestMapping(["اسم العميل", "رقم المحمول", "المدين"]);
    expect(m5).toMatchObject({ name: 0, phone: 1, amount: 2 });

    // "الحساب" is amount, while "صاحب الحساب" is name
    const m6 = suggestMapping(["صاحب الحساب", "الموبايل", "الحساب"]);
    expect(m6).toMatchObject({ name: 0, phone: 1, amount: 2 });
  });
  it("detects header rows with at least 2 recognized fields even if some core fields are manual", () => {
    const grid: Grid = [
      ["اسم العميل", "رقم الفاتورة", "البيان"],
      ["شركة الأهرام", "INV-101", "توريد بضاعة"],
    ];
    const found = detectHeaderRow(grid);
    expect(found?.rowIndex).toBe(0);
    expect(found?.mapping.name).toBe(0);
    expect(found?.mapping.reference).toBe(1);
    expect(found?.mapping.description).toBe(2);
  });
  it("falls back to data inspection when amount column header is non-standard", () => {
    const grid: Grid = [
      ["اسم العميل", "رقم الهاتف", "العمود الثالث الغريب"],
      ["أحمد سمير", "01001234567", 1500.5],
      ["محمود علي", "01123456789", 2500],
    ];
    const found = detectHeaderRow(grid);
    expect(found?.rowIndex).toBe(0);
    expect(found?.mapping.name).toBe(0);
    expect(found?.mapping.phone).toBe(1);
    expect(found?.mapping.amount).toBe(2);
  });
  it("returns null when no header row exists", () => {
    expect(detectHeaderRow([["a", "b"], ["c", "d"]])).toBeNull();
  });
});

describe("date parsing (F2 edge: Excel serials and text dates)", () => {
  it("converts Excel serials", () => {
    expect(excelSerialToIso(44927)).toBe("2023-01-01");
    expect(excelSerialToIso(46285)).toBe("2026-09-20");
  });
  it("parses text dates in common formats, Arabic digits included", () => {
    expect(parseImportDate("2026-11-20")).toBe("2026-11-20");
    expect(parseImportDate("20/11/2026")).toBe("2026-11-20");
    expect(parseImportDate("٢٠/١١/٢٠٢٦")).toBe("2026-11-20");
    expect(parseImportDate("05-03-2026")).toBe("2026-03-05");
    expect(parseImportDate(44927)).toBe("2023-01-01");
    expect(parseImportDate("not a date")).toBeNull();
    expect(parseImportDate("")).toBeNull();
    expect(parseImportDate(null)).toBeNull();
  });
});

describe("row parsing and validation (F2: invalid rows reported with row number + reason, never dropped)", () => {
  const grid: Grid = [
    ["الاسم", "الهاتف", "المبلغ", "تاريخ الاستحقاق", "المرجع"],
    ["أحمد سمير", "01001234567", "1,250.50", "2026-11-20", "INV-1"],
    ["سارة محمود", "٠١٠٠٩٨٧٦٥٤٣", "٢٬٥٠٠٫٧٥", "٢٥/١١/٢٠٢٦", "INV-2"], // Eastern digits + Arabic separators
    ["بدون هاتف", "", "100", "2026-11-20", "INV-3"], // invalid: empty phone
    ["مبلغ خاطئ", "01005554444", "abc", "2026-11-20", "INV-4"], // invalid: amount
    [null, null, null, null, null], // empty row: reported as empty, not silently skipped
    ["تاريخ سيريال", "01006667777", 750, 46304, "INV-6"], // Excel serial date cell + numeric amount
    ["", "01007778888", "100", "2026-11-20", "INV-7"], // invalid: missing name
  ];
  const rows = parseImportGrid(grid, { name: 0, phone: 1, amount: 2, dueDate: 3, reference: 4 }, 0);
  it("parses valid rows with normalized phone and integer minor units", () => {
    expect(rows[0]).toMatchObject({ rowNumber: 2, status: "valid" });
    expect(rows[0]?.data).toMatchObject({ name: "أحمد سمير", phoneE164: "+201001234567", amountMinor: "125050", dueOn: "2026-11-20", reference: "INV-1" });
    expect(rows[1]?.data).toMatchObject({ phoneE164: "+201009876543", amountMinor: "250075", dueOn: "2026-11-25" });
    expect(rows[5]?.data).toMatchObject({ amountMinor: "75000", dueOn: "2026-10-09" });
  });
  it("reports invalid rows with sheet row number and field reasons", () => {
    expect(rows[2]).toMatchObject({ rowNumber: 4, status: "invalid" });
    expect(rows[2]?.errors.map((e) => e.field)).toContain("phone");
    expect(rows[3]?.errors.map((e) => e.field)).toContain("amount");
    expect(rows[6]?.errors.map((e) => e.field)).toContain("name");
    expect(rows[4]).toMatchObject({ rowNumber: 6, status: "empty" });
    expect(rows).toHaveLength(7); // every sheet row after the header is accounted for
  });
});

describe("dedupe (F2: against existing debtors by normalized phone, and within the file)", () => {
  it("marks existing-phone rows and in-file repeats as duplicates", () => {
    const grid: Grid = [
      ["Name", "Phone", "Amount"],
      ["Existing", "01001234567", "100"],
      ["New One", "01009998888", "200"],
      ["Repeat", "+201009998888", "300"],
    ];
    const parsed = parseImportGrid(grid, { name: 0, phone: 1, amount: 2 }, 0);
    const deduped = dedupeImportRows(parsed, new Map([["+201001234567", "debtor-existing"]]));
    expect(deduped[0]).toMatchObject({ status: "duplicate", duplicateDebtorId: "debtor-existing" });
    expect(deduped[1]).toMatchObject({ status: "valid" });
    expect(deduped[2]).toMatchObject({ status: "duplicate", duplicateOfRow: 3 });
  });
});

describe("workbook reading (F2 edge: merged cells)", () => {
  it("reads an xlsx buffer and forward-fills merged cells", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Sheet1");
    ws.addRows([
      ["Name", "Phone", "Amount"],
      ["Merged Name", "01001234567", "100"],
      [null, "01009998888", "200"],
    ]);
    ws.mergeCells("A2:A3");
    const buf = await wb.xlsx.writeBuffer();
    const { grid } = await readWorkbookGrid(new Uint8Array(buf));
    expect(grid[2]?.[0]).toBe("Merged Name");
    expect(grid[1]?.[1]).toBe("01001234567");
  });
  it("parses CSV text including quoted commas and unquoted mid-field quotes", () => {
    const grid = parseCsvText('Name,Phone,Amount\n"Ali, Ahmed",01001234567,"1,250.50"\n5" pipe,01001234567,100\n');
    expect(grid[1]).toEqual(["Ali, Ahmed", "01001234567", "1,250.50"]);
    expect(grid[2]).toEqual(['5" pipe', "01001234567", "100"]);
  });
  it("auto-detects semicolon CSV delimiter from Egyptian Windows Excel exports", () => {
    const csv = "اسم العميل;رقم الهاتف;المبلغ;تاريخ الاستحقاق\nأحمد علي;01001234567;1500;2026-12-01\n";
    const grid = parseCsvText(csv);
    expect(grid[0]).toEqual(["اسم العميل", "رقم الهاتف", "المبلغ", "تاريخ الاستحقاق"]);
    expect(grid[1]).toEqual(["أحمد علي", "01001234567", "1500", "2026-12-01"]);
    const detected = detectHeaderRow(grid);
    expect(detected?.rowIndex).toBe(0);
    expect(detected?.mapping).toMatchObject({ name: 0, phone: 1, amount: 2, dueDate: 3 });
  });
  it("auto-detects semicolon delimiter even when numbers contain unquoted commas", () => {
    const csv = "الاسم;الموبايل;المبلغ\nأحمد;01001234567;1,500\nمحمود;01123456789;2,750\nسارة;01234567890;3,900\n";
    const grid = parseCsvText(csv);
    expect(grid[0]).toEqual(["الاسم", "الموبايل", "المبلغ"]);
    expect(grid[1]).toEqual(["أحمد", "01001234567", "1,500"]);
    const detected = detectHeaderRow(grid);
    expect(detected?.rowIndex).toBe(0);
    expect(detected?.mapping).toMatchObject({ name: 0, phone: 1, amount: 2 });
  });
  it("auto-detects tab delimiter (TSV)", () => {
    const tsv = "Name\tPhone\tAmount\nSara\t01009876543\t2000\n";
    const grid = parseCsvText(tsv);
    expect(grid[0]).toEqual(["Name", "Phone", "Amount"]);
    expect(grid[1]).toEqual(["Sara", "01009876543", "2000"]);
  });
  it("decodes Windows-1256 encoded Arabic CSV from Egyptian Windows Excel exports", () => {
    // Windows-1256 byte sequence for "الاسم,الموبايل,المبلغ\nأحمد,01001234567,500\n"
    // Encode text as windows-1256 using TextEncoder or custom buffer
    // In windows-1256: 'ا'=0xC7, 'ل'=0xE1, 'ا'=0xC7, 'س'=0xD3, 'م'=0xE3
    const win1256Bytes = Buffer.from([
      0xC7, 0xE1, 0xC7, 0xD3, 0xE3, 0x2C, // الاسم,
      0xC7, 0xE1, 0xE3, 0xE6, 0xC8, 0xC7, 0xED, 0xE1, 0x2C, // الموبايل,
      0xC7, 0xE1, 0xE3, 0xC8, 0xE1, 0xDB, 0x0A, // المبلغ\n
      0xC3, 0xCD, 0xE3, 0xCF, 0x2C, // أحمد,
      0x30, 0x31, 0x30, 0x30, 0x31, 0x32, 0x33, 0x34, 0x35, 0x36, 0x37, 0x2C, // 01001234567,
      0x35, 0x30, 0x30, 0x0A, // 500\n
    ]);
    const decoded = decodeCsvBuffer(win1256Bytes);
    const grid = parseCsvText(decoded);
    expect(grid[0]).toEqual(["الاسم", "الموبايل", "المبلغ"]);
    expect(grid[1]).toEqual(["أحمد", "01001234567", "500"]);
    const detected = detectHeaderRow(grid);
    expect(detected).not.toBeNull();
    expect(detected?.mapping).toMatchObject({ name: 0, phone: 1, amount: 2 });
  });
  it("decodes UTF-16LE CSV with BOM from Excel Unicode export", () => {
    const text = "Name\tPhone\tAmount\nOmar\t01111223344\t1200\n";
    const utf16le = Buffer.from("\uFEFF" + text, "utf16le");
    const decoded = decodeCsvBuffer(utf16le);
    const grid = parseCsvText(decoded);
    expect(grid[0]).toEqual(["Name", "Phone", "Amount"]);
    expect(grid[1]).toEqual(["Omar", "01111223344", "1200"]);
  });
  it("reads multi-sheet Excel workbooks and selects the data sheet over a blank cover sheet", async () => {
    const wb = new ExcelJS.Workbook();
    const coverSheet = wb.addWorksheet("Cover");
    coverSheet.addRows([["Company Name: Al-Amal"], ["Notes: Important data"]]);
    const dataSheet = wb.addWorksheet("Invoices");
    dataSheet.addRows([
      ["الطرف المدين", "رقم التواصل", "المبلغ المطلوب سداده"],
      ["محمود سامي", "01223344556", "3500"],
      ["نادية حسن", "01556677889", "4200"],
    ]);
    const buf = await wb.xlsx.writeBuffer();

    const result = await readWorkbookGrid(new Uint8Array(buf));
    expect(result.sheetName).toBe("Invoices");
    expect(result.grid[0]).toEqual(["الطرف المدين", "رقم التواصل", "المبلغ المطلوب سداده"]);
    const detected = detectHeaderRow(result.grid);
    expect(detected?.mapping).toMatchObject({ name: 0, phone: 1, amount: 2 });
  });
  it("detects header rows buried under multiple title/header metadata rows (up to 25 rows)", () => {
    const grid: Grid = [];
    for (let r = 0; r < 14; r++) {
      grid.push([`Meta Row ${r}`, null, null]);
    }
    grid.push(["جهة التعامل", "موبايل التواصل", "صافي المبلغ المطلوب"]);
    grid.push(["كريم سمير", "01011223344", "850"]);
    const detected = detectHeaderRow(grid);
    expect(detected?.rowIndex).toBe(14);
    expect(detected?.mapping).toMatchObject({ name: 0, phone: 1, amount: 2 });
  });
  it("handles a 5,000-row file completely (chunked processing)", () => {
    const grid: Grid = [["Name", "Phone", "Amount"]];
    for (let i = 0; i < 5000; i++) grid.push([`Customer ${i}`, `0100${String(1000000 + i)}`, "10.00"]);
    const rows = parseImportGrid(grid, { name: 0, phone: 1, amount: 2 }, 0);
    expect(rows).toHaveLength(5000);
    expect(rows.every((r) => r.status === "valid")).toBe(true);
    expect(rows[4999]?.rowNumber).toBe(5001);
  });
  it("scales numeric and string amounts using ISO 4217 exponents for KWD (3) and JPY (0)", () => {
    const kwdGrid: Grid = [
      ["Name", "Phone", "Amount"],
      ["Kuwait Co", "01001234567", 12.345],
      ["Kuwait Str", "01001234568", "45.500 د.ك"],
      ["Kuwait Bad", "01001234569", 1.2345],
    ];
    const kwdRows = parseImportGrid(kwdGrid, { name: 0, phone: 1, amount: 2 }, 0, "KWD");
    expect(kwdRows[0]?.data?.amountMinor).toBe("12345");
    expect(kwdRows[1]?.data?.amountMinor).toBe("45500");
    expect(kwdRows[2]?.status).toBe("invalid");

    const jpyGrid: Grid = [
      ["Name", "Phone", "Amount"],
      ["Tokyo Co", "01002234567", 5000],
      ["Tokyo Str", "01002234568", "¥12,500"],
      ["Tokyo Bad", "01002234569", 500.5],
    ];
    const jpyRows = parseImportGrid(jpyGrid, { name: 0, phone: 1, amount: 2 }, 0, "JPY");
    expect(jpyRows[0]?.data?.amountMinor).toBe("5000");
    expect(jpyRows[1]?.data?.amountMinor).toBe("12500");
    expect(jpyRows[2]?.status).toBe("invalid");
  });
});

function buildSyntheticZip(entries: { name: string; data: Buffer; compress?: boolean }[]): Uint8Array {
  const localParts: Buffer[] = [];
  const cdParts: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, "utf8");
    const method = e.compress === false ? 0 : 8;
    const payload = method === 8 ? deflateRawSync(e.data) : e.data;
    const lh = Buffer.alloc(30 + nameBuf.length);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(method, 8);
    lh.writeUInt32LE(payload.length, 18);
    lh.writeUInt32LE(e.data.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    nameBuf.copy(lh, 30);
    localParts.push(lh, payload);

    const cd = Buffer.alloc(46 + nameBuf.length);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt32LE(payload.length, 20);
    cd.writeUInt32LE(e.data.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(offset, 42);
    nameBuf.copy(cd, 46);
    cdParts.push(cd);

    offset += lh.length + payload.length;
  }
  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...localParts, cdBuf, eocd]));
}

describe("validateXlsxBuffer (CVE-2026-128341 & ZIP bomb pre-validator)", () => {
  it("accepts a normal worksheet with small dataValidation sqref", () => {
    const zip = buildSyntheticZip([
      {
        name: "xl/worksheets/sheet1.xml",
        data: Buffer.from('<worksheet><dataValidations count="1"><dataValidation sqref="A1:A100"/></dataValidations></worksheet>'),
      },
    ]);
    expect(() => validateXlsxBuffer(zip)).not.toThrow();
  });

  it("rejects oversized dataValidation sqref (CVE-2026-128341: A1:XFD1048576) before ExcelJS loads it", async () => {
    const malicious = buildSyntheticZip([
      {
        name: "xl/worksheets/sheet1.xml",
        data: Buffer.from('<worksheet><dataValidations count="1"><dataValidation type="list" sqref="A1:XFD1048576"/></dataValidations></worksheet>'),
      },
    ]);
    expect(() => validateXlsxBuffer(malicious)).toThrow(/dataValidation cell span/i);
    await expect(readWorkbookGrid(malicious)).rejects.toThrow(/dataValidation cell span/i);
  });

  it("rejects ZIP archives exceeding max entry count", () => {
    const entries = Array.from({ length: 501 }, (_, i) => ({ name: `f${i}.txt`, data: Buffer.from("x"), compress: false }));
    expect(() => validateXlsxBuffer(buildSyntheticZip(entries))).toThrow(/maximum entry count/i);
  });

  it("rejects ZIP bombs exceeding 32 MB uncompressed size", () => {
    const bomb = buildSyntheticZip([
      { name: "xl/worksheets/sheet1.xml", data: Buffer.alloc(33 * 1024 * 1024, 0x41), compress: true },
    ]);
    expect(() => validateXlsxBuffer(bomb)).toThrow(/maximum uncompressed size/i);
  });

  it("rejects non-ZIP buffers cleanly", () => {
    expect(() => validateXlsxBuffer(new Uint8Array(Buffer.from("not a zip file at all 1234567890")))).toThrow(/missing ZIP/i);
  });
});
