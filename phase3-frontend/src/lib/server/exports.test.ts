import test from "node:test";
import assert from "node:assert/strict";
import zlib from "zlib";
import {
  buildQuarterExportData,
  buildWorkingPapersPdf,
  buildWorkingPapersWorkbook,
  safeSpreadsheetText,
} from "./exports";
import type { StoredCalculation } from "./store";
import { emptyExpenses, type QpdStoredInput } from "../types";
import { calculateQpd } from "../zimraMath";

function extractZipEntries(zipBuf: Buffer): Map<string, string> {
  const entries = new Map<string, string>();
  let offset = 0;
  while (offset + 30 <= zipBuf.length) {
    const sig = zipBuf.readUInt32LE(offset);
    if (sig !== 0x04034b50) break;
    const method = zipBuf.readUInt16LE(offset + 8);
    const compressedSize = zipBuf.readUInt32LE(offset + 18);
    const nameLen = zipBuf.readUInt16LE(offset + 26);
    const extraLen = zipBuf.readUInt16LE(offset + 28);
    const name = zipBuf.subarray(offset + 30, offset + 30 + nameLen).toString("utf8");
    const dataStart = offset + 30 + nameLen + extraLen;
    const compressed = zipBuf.subarray(dataStart, dataStart + compressedSize);
    const content =
      method === 8 ? zlib.inflateRawSync(compressed).toString("utf8") : compressed.toString("utf8");
    entries.set(name, content);
    offset = dataStart + compressedSize;
  }
  return entries;
}

type TestCalcInput = Partial<QpdStoredInput> &
  Pick<
    Partial<Parameters<typeof calculateQpd>[0]>,
    "special_qpd_case" | "registered_with_zimra" | "notice58_trade_type"
  >;

function makeStoredCalc(
  quarter: number,
  inputOverrides: TestCalcInput = {},
  calcOverrides: Partial<StoredCalculation> = {}
): StoredCalculation {
  const input_json: QpdStoredInput = {
    usd_sales: 100000,
    zig_sales: 0,
    usd_expenses: { cost_of_sales: 40000, salaries: 10000, other_expenses: 10000, capital_allowances: 0 },
    zig_expenses: emptyExpenses(),
    exchange_rate: 26.8,
    tax_rate: 0.25,
    aids_levy_rate: 0.03,
    quarter,
    previous_qpds_paid_usd: 0,
    previous_qpds_paid_zig: 0,
    assessed_loss_usd: 0,
    assessed_loss_zig: 0,
    withholding_credits_usd: 0,
    withholding_credits_zig: 0,
    ...inputOverrides,
  };
  const tax_year = calcOverrides.tax_year ?? 2026;
  return {
    id: calcOverrides.id ?? `calc-q${quarter}`,
    business_id: "biz-export-1",
    tax_year,
    quarter_label: calcOverrides.quarter_label ?? `Q${quarter}`,
    quarter,
    status: calcOverrides.status ?? "active",
    superseded_by_id: calcOverrides.superseded_by_id ?? null,
    input_json,
    result_json:
      calcOverrides.result_json ??
      calculateQpd({
        ...input_json,
        ...inputOverrides,
        tax_year,
      }),
    actual_usd_paid: calcOverrides.actual_usd_paid ?? null,
    actual_zig_paid: calcOverrides.actual_zig_paid ?? null,
    payment_confirmed_at: calcOverrides.payment_confirmed_at ?? null,
    payments: calcOverrides.payments ?? [],
    created_at: calcOverrides.created_at ?? `2026-0${quarter * 3}-20T10:00:00Z`,
  };
}

test("Excel and PDF exports include confirmed payments, withholding credits, Section 13C, and valid PDF bytes", () => {
  const q1 = makeStoredCalc(
    1,
    {
      withholding_credits_usd: 50,
      withholding_credit_reference: "WHT-2026-01",
      sports_expenditure_credit_usd: 500,
      sports_activity_type: "rural_sports_academy",
      sports_programme_name: "Mazowe Sports Academy",
      sports_rural_location: "Mazowe RDC",
      sports_rural_academy_qualification_confirmed: true,
      sports_expenditure_date: "2026-02-15",
      sports_prior_year_tax_compliant: true,
      sports_nssa_compliant: true,
      sports_evidence_reference: "INV-S13C-1",
      sports_corporate_taxpayer_confirmed: true,
    },
    {
      actual_usd_paid: 480,
      actual_zig_paid: 13800,
      payment_confirmed_at: "2026-03-24T12:00:00Z",
    }
  );
  const q2 = makeStoredCalc(2, {
    previous_qpds_paid_usd: 480,
    previous_qpds_paid_zig: 13800,
  });

  const latestByQuarter = new Map<number, StoredCalculation>([
    [1, q1],
    [2, q2],
  ]);
  const quarterData = buildQuarterExportData(latestByQuarter, 2026);
  assert.equal(quarterData.length, 4);
  assert.equal(quarterData[0].hasCalculation, true);
  assert.equal(quarterData[2].hasCalculation, false);

  const xlsxBuf = buildWorkingPapersWorkbook("Harare Foods (Pvt) Ltd", 2026, quarterData);
  const entries = extractZipEntries(xlsxBuf);
  const inputsXml = entries.get("xl/worksheets/sheet2.xml") ?? "";
  const wpXml = entries.get("xl/worksheets/sheet3.xml") ?? "";

  assert.match(inputsXml, /Rule Mode/);
  assert.match(inputsXml, /Fixed QPD USD/);
  assert.match(inputsXml, /Confirmed Paid USD/);
  assert.match(inputsXml, /Confirmed Paid ZiG/);
  assert.match(inputsXml, /Payment Confirmed Date/);
  assert.match(inputsXml, /2026-03-24/);
  assert.match(inputsXml, /Unconfirmed/);
  assert.match(inputsXml, /480/);
  assert.match(inputsXml, /13800/);
  assert.match(wpXml, /Par\. 1A 50:50 basis/);

  const pdfBytes = buildWorkingPapersPdf("Harare Foods (Pvt) Ltd", 2026, quarterData);
  assert.equal(Buffer.from(pdfBytes.slice(0, 4)).toString("ascii"), "%PDF");
});

test("Excel and PDF exports evaluate Public Notice 58 fixed quarterly USD formulas accurately", () => {
  const n58Q1 = makeStoredCalc(
    1,
    {
      usd_sales: 0,
      zig_sales: 0,
      usd_expenses: emptyExpenses(),
      special_qpd_case: "notice58_unregistered_trade",
      registered_with_zimra: false,
      notice58_trade_type: "car_dealer",
    },
    {
      actual_usd_paid: 15000,
      actual_zig_paid: 0,
      payment_confirmed_at: "2026-03-25T09:00:00Z",
    }
  );
  const n58Q2 = makeStoredCalc(2, {
    usd_sales: 0,
    zig_sales: 0,
    usd_expenses: emptyExpenses(),
    previous_qpds_paid_usd: 15000,
    previous_qpds_paid_zig: 0,
    special_qpd_case: "notice58_unregistered_trade",
    registered_with_zimra: false,
    notice58_trade_type: "car_dealer",
  });

  const quarterData = buildQuarterExportData(
    new Map([
      [1, n58Q1],
      [2, n58Q2],
    ]),
    2026
  );

  const xlsxBuf = buildWorkingPapersWorkbook("Auto Imports Unregistered", 2026, quarterData);
  const entries = extractZipEntries(xlsxBuf);
  const inputsXml = entries.get("xl/worksheets/sheet2.xml") ?? "";
  const wpXml = entries.get("xl/worksheets/sheet3.xml") ?? "";

  assert.match(inputsXml, /notice58_fixed_quarterly/);
  assert.match(inputsXml, /15000/);
  assert.match(wpXml, /Notice 58 fixed/);
  assert.match(wpXml, /4\*Inputs!T2/);
  assert.match(wpXml, /1\*Inputs!T2/);
  assert.match(wpXml, /2\*Inputs!T3/);

  const pdfBytes = buildWorkingPapersPdf("Auto Imports Unregistered", 2026, quarterData);
  assert.equal(Buffer.from(pdfBytes.slice(0, 4)).toString("ascii"), "%PDF");
});

test("Excel and PDF exports reflect separated WHT prepayments, other credits, QPD3 instalment %, and 13C review status", () => {
  const q3 = makeStoredCalc(3, {
    other_tax_credits_usd: 250,
    other_tax_credit_reference: "DTR-Q3",
    withholding_section80_usd: 150,
    withholding_directors_fees_usd: 50,
    withholding_other_usd: 25,
    withholding_credit_reference: "WHT-Q3",
    sports_expenditure_credit_zig: 26800,
    sports_exchange_rate_source: "RBZ Interbank 2026-09-10",
    sports_activity_type: "rural_sports_academy",
    sports_programme_name: "Goromonzi Sports Academy",
    sports_rural_location: "Goromonzi RDC",
    sports_rural_academy_qualification_confirmed: true,
    sports_expenditure_date: "2026-09-10",
    sports_prior_year_tax_compliant: true,
    sports_nssa_compliant: true,
    sports_evidence_reference: "INV-13C-Q3",
    sports_corporate_taxpayer_confirmed: true,
  });
  const quarterData = buildQuarterExportData(new Map([[3, q3]]), 2026);
  const xlsxBuf = buildWorkingPapersWorkbook("Mashonaland Logistics", 2026, quarterData);
  const entries = extractZipEntries(xlsxBuf);
  const inputsXml = entries.get("xl/worksheets/sheet2.xml") ?? "";
  const wpXml = entries.get("xl/worksheets/sheet3.xml") ?? "";

  assert.match(inputsXml, /WHT Sec 80 USD/);
  assert.match(inputsXml, /Other Credits Applied USD/);
  assert.match(inputsXml, /RBZ Interbank 2026-09-10/);
  assert.match(inputsXml, /Requires supporting evidence review/);
  assert.match(inputsXml, /WHT-Q3/);
  assert.match(inputsXml, /INV-13C-Q3/);
  assert.match(inputsXml, /DTR-Q3/);
  assert.match(wpXml, /50:50 Excess USD Transferred/);
  assert.match(wpXml, /0\.3/);

  const pdfBytes = buildWorkingPapersPdf("Mashonaland Logistics", 2026, quarterData);
  assert.equal(Buffer.from(pdfBytes.slice(0, 4)).toString("ascii"), "%PDF");
});

test("OOXML workbook never emits leading '=', includes cached values on formulas, strips control chars, and stamps rule_version + disclaimer", () => {
  const q1 = makeStoredCalc(1, {
    withholding_credits_usd: 100,
    withholding_credit_reference: "WHT\u0007-CTRL-01",
    sports_expenditure_credit_usd: 250,
    sports_activity_type: "rural_sports_academy",
    sports_programme_name: "Academy \u0001 One",
    sports_rural_location: "Goromonzi RDC",
    sports_rural_academy_qualification_confirmed: true,
    sports_expenditure_date: "2026-02-10",
    sports_prior_year_tax_compliant: true,
    sports_nssa_compliant: true,
    sports_evidence_reference: "EVD-01",
    sports_corporate_taxpayer_confirmed: true,
  });
  const quarterData = buildQuarterExportData(new Map([[1, q1]]), 2026);
  const xlsxBuf = buildWorkingPapersWorkbook("Clean\u0000Corp", 2026, quarterData);
  const entries = extractZipEntries(xlsxBuf);
  const readMeXml = entries.get("xl/worksheets/sheet1.xml") ?? "";
  const inputsXml = entries.get("xl/worksheets/sheet2.xml") ?? "";
  const wpXml = entries.get("xl/worksheets/sheet3.xml") ?? "";

  // Never emit leading '=' inside OOXML <f> tags
  assert.equal(/<f>=/.test(wpXml), false, "OOXML <f> must not start with '='");
  assert.equal(/<f>=/.test(inputsXml), false, "Inputs <f> must not start with '='");

  // Every <f> must have an adjacent cached <v> element
  const formulaTags = wpXml.match(/<f>[^<]*<\/f>/g) ?? [];
  const formulaWithCachedTags = wpXml.match(/<f>[^<]*<\/f><v>[^<]*<\/v>/g) ?? [];
  assert.ok(formulaTags.length > 0, "Expected live formulas in Working Papers");
  assert.equal(
    formulaWithCachedTags.length,
    formulaTags.length,
    "Every formula cell should carry a cached <v> value"
  );

  // Control characters stripped
  assert.equal(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(readMeXml + inputsXml + wpXml), false);
  assert.match(readMeXml, /CleanCorp/);
  assert.match(readMeXml, /Rule Version/);
  assert.match(readMeXml, /2026\.2/);
  assert.match(readMeXml, /Working paper — not an official ZIMRA ITF12C form/);

  // Non-finite numeric input rejects cleanly instead of coercing to 0
  const badCalc = makeStoredCalc(1);
  badCalc.input_json.exchange_rate = Number.NaN;
  const badData = buildQuarterExportData(new Map([[1, badCalc]]), 2026);
  assert.throws(
    () => buildWorkingPapersWorkbook("Bad Num Corp", 2026, badData),
    /Non-finite/
  );
});

test("Excel formula-injection strings are prefixed with apostrophe and PDF embeds payment/reversal ledger + Page X of Y", () => {
  assert.equal(safeSpreadsheetText("=HYPERLINK(\"http://evil\")"), "'=HYPERLINK(\"http://evil\")");
  assert.equal(safeSpreadsheetText("+cmd|' /C calc'!A0"), "'+cmd|' /C calc'!A0");
  assert.equal(safeSpreadsheetText("-1+1"), "'-1+1");
  assert.equal(safeSpreadsheetText("@SUM(1+1)"), "'@SUM(1+1)");
  assert.equal(safeSpreadsheetText("Harare Foods"), "Harare Foods");

  const q1 = makeStoredCalc(
    1,
    {
      other_tax_credit_reference: "=HYPERLINK(\"http://bad.example\")",
      withholding_credit_reference: "+WHT01",
      sports_expenditure_credit_usd: 250,
      sports_activity_type: "rural_sports_academy",
      sports_programme_name: "+Academy",
      sports_rural_location: "Goromonzi",
      sports_rural_academy_qualification_confirmed: true,
      sports_expenditure_date: "2026-02-15",
      sports_prior_year_tax_compliant: true,
      sports_nssa_compliant: true,
      sports_evidence_reference: "-INV01",
      sports_corporate_taxpayer_confirmed: true,
      exchange_rate_source: "RBZ interbank rate",
      exchange_rate_date: "2026-03-25",
      exchange_rate_origin: "retrieved",
    },
    {
      actual_usd_paid: 400,
      actual_zig_paid: 0,
      payment_confirmed_at: "2026-03-24T10:00:00Z",
      payments: [
        {
          id: "pay-1",
          calculation_id: "calc-q1",
          business_id: "biz-export-1",
          payment_date: "2026-03-20",
          currency: "USD",
          amount: 500,
          reference: "PRN-100",
          evidence_reference: "RCPT-100",
          is_reversal: false,
          is_date_inferred: true,
          created_at: "2026-03-20T10:00:00Z",
        },
        {
          id: "pay-2",
          calculation_id: "calc-q1",
          business_id: "biz-export-1",
          payment_date: "2026-03-24",
          currency: "USD",
          amount: 100,
          reference: "REV-100",
          evidence_reference: null,
          is_reversal: true,
          is_date_inferred: false,
          created_at: "2026-03-24T10:00:00Z",
        },
      ],
    }
  );
  const quarterData = buildQuarterExportData(new Map([[1, q1]]), 2026);
  const xlsxBuf = buildWorkingPapersWorkbook("=EvilCorp", 2026, quarterData);
  const entries = extractZipEntries(xlsxBuf);
  const readMeXml = entries.get("xl/worksheets/sheet1.xml") ?? "";
  const inputsXml = entries.get("xl/worksheets/sheet2.xml") ?? "";
  assert.match(readMeXml, /(&apos;|')=EvilCorp/);
  assert.match(readMeXml, /Verification Status/);
  assert.match(readMeXml, /Self-reported &amp; not ZIMRA-verified/);
  assert.match(readMeXml, /W1 · Tax computation/);
  assert.match(readMeXml, /W4 · TaRMS preparation/);
  assert.match(inputsXml, /(&apos;|')\+WHT01/);
  assert.match(inputsXml, /(&apos;|')-INV01/);
  assert.match(inputsXml, /(&apos;|')=HYPERLINK/);
  assert.match(inputsXml, /Exchange Rate Source/);
  assert.match(inputsXml, /RBZ interbank rate/);
  assert.match(inputsXml, /2026-03-25/);
  assert.match(inputsXml, /Retrieved/);

  const pdfBytes = buildWorkingPapersPdf("Ledger Corp", 2026, quarterData);
  const pdfText = Buffer.from(pdfBytes).toString("latin1");
  assert.match(pdfText, /SELF-REPORTED & NOT ZIMRA-VERIFIED/);
  assert.match(pdfText, /SRC, NSSA[\s\S]{0,60}ZIMRA/);
  assert.match(pdfText, /RBZ interbank rate/);
  assert.match(pdfText, /2026-03-25/);
  assert.match(pdfText, /Retrieved/);
  assert.match(pdfText, /W1.*W4/);
  assert.match(pdfText, /ITA s72/);
  assert.match(pdfText, /Recorded payment & reversal ledger/i);
  assert.match(pdfText, /PRN-100/);
  assert.match(pdfText, /\\?\(inferred\\?\)/);
  assert.match(pdfText, /Page 1 of /);
});

test("Optional firm letterhead, TIN/BP, client ref, and sign-off block render safely on PDF and Excel exports", () => {
  const q1 = makeStoredCalc(1);
  const quarterData = buildQuarterExportData(new Map([[1, q1]]), 2026);
  const meta = {
    firmName: "=Moyo & Ncube CA",
    tinNumber: "2001234567",
    clientRef: "BYO-042",
    preparedBy: "+T. Dube",
    reviewedBy: "R. Sibanda",
  };

  const xlsxBuf = buildWorkingPapersWorkbook("Khami Distributors", 2026, quarterData, meta);
  const entries = extractZipEntries(xlsxBuf);
  const readMeXml = entries.get("xl/worksheets/sheet1.xml") ?? "";
  assert.match(readMeXml, /Practice \/ Firm/);
  assert.match(readMeXml, /(&apos;|')=Moyo &amp; Ncube CA/);
  assert.match(readMeXml, /2001234567/);
  assert.match(readMeXml, /BYO-042/);
  assert.match(readMeXml, /(&apos;|')\+T\. Dube/);
  assert.match(readMeXml, /R\. Sibanda/);
  assert.match(readMeXml, /Sign-Off Date/);

  const pdfBytes = buildWorkingPapersPdf("Khami Distributors", 2026, quarterData, {
    ...meta,
    firmName: "Moyo & Ncube CA",
    preparedBy: "T. Dube",
  });
  const pdfText = Buffer.from(pdfBytes).toString("latin1");
  assert.match(pdfText, /Moyo & Ncube CA/);
  assert.match(pdfText, /2001234567/);
  assert.match(pdfText, /BYO-042/);
  assert.match(pdfText, /Prepared by/);
  assert.match(pdfText, /Reviewed by/);
  assert.match(pdfText, /T\. Dube/);
  assert.match(pdfText, /R\. Sibanda/);
});

test("Server PDF truncates long banner names to prevent overlap and preserves Generated timestamp", () => {
  const q1 = makeStoredCalc(1);
  const quarterData = buildQuarterExportData(new Map([[1, q1]]), 2026);
  const longFirm = "Bulawayo Chartered Accountants and Corporate Tax Advisory Services Partnership LLP Zimbabwe";
  const longBiz = "Southern Region Industrial Logistics & Manufacturing Holdings (Private) Limited";

  const pdfBytes = buildWorkingPapersPdf(longBiz, 2026, quarterData, {
    firmName: longFirm,
    tinNumber: "2001234567",
    clientRef: "BYO-LONG-001",
    preparedBy: "T. Dube",
    reviewedBy: "R. Sibanda",
  });
  const pdfText = Buffer.from(pdfBytes).toString("latin1");
  assert.equal(pdfText.includes(longFirm), false);
  assert.equal(pdfText.includes(longBiz), false);
  assert.match(pdfText, /\.\.\./);
  assert.match(pdfText, /Generated \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} UTC/);
  assert.match(pdfText, /2001234567/);
  assert.match(pdfText, /BYO-LONG-001/);
});
