import zlib from "zlib";
import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import { StoredCalculation } from "./store";
import { getTaxRules } from "./zimraEngine";

export interface QuarterExportData {
  quarter: number;
  quarterLabel: string;
  returnDate: string;
  dueDate: string;
  hasCalculation: boolean;
  calc?: StoredCalculation;
}

export function buildQuarterExportData(
  latestByQuarter: Map<number, StoredCalculation>,
  taxYear: number
): QuarterExportData[] {
  const rules = getTaxRules(taxYear);
  return [1, 2, 3, 4].map((q) => {
    const calc = latestByQuarter.get(q);
    if (!calc) {
      return {
        quarter: q,
        quarterLabel: `Q${q}`,
        returnDate: rules.qpdReturnDates[q],
        dueDate: rules.qpdPaymentDates[q],
        hasCalculation: false,
      };
    }
    return {
      quarter: q,
      quarterLabel: calc.quarter_label || `Q${q}`,
      returnDate: calc.result_json.return_due_date || rules.qpdReturnDates[q],
      dueDate: calc.result_json.due_date || rules.qpdPaymentDates[q],
      hasCalculation: true,
      calc,
    };
  });
}

function fmtMoney(val: number | null | undefined, currency: "USD" | "ZIG"): string {
  if (val === null || val === undefined) return "—";
  const formatted = val.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return currency === "USD" ? `$${formatted}` : `ZiG ${formatted}`;
}

export function buildWorkingPapersPdf(
  businessName: string,
  taxYear: number,
  quarters: QuarterExportData[]
): Uint8Array {
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  const marginX = 40;
  const pageWidth = doc.internal.pageSize.getWidth();
  const headerBand: [number, number, number] = [43, 35, 29];
  const ink: [number, number, number] = [31, 26, 23];
  const inkSoft: [number, number, number] = [107, 98, 90];
  const paper: [number, number, number] = [251, 247, 240];
  const line: [number, number, number] = [216, 207, 192];

  doc.setFillColor(...headerBand);
  doc.rect(0, 0, pageWidth, 78, "F");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(20);
  doc.setTextColor(255, 255, 255);
  doc.text("Twelve C", marginX, 34);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.setTextColor(216, 207, 192);
  doc.text(`QPD Working Papers — ${taxYear}`, marginX, 50);

  const generatedOn = new Date().toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
  doc.setFontSize(8.5);
  doc.setTextColor(255, 255, 255);
  doc.text(businessName, pageWidth - marginX, 34, { align: "right" });
  doc.setTextColor(216, 207, 192);
  doc.text(`Generated ${generatedOn}`, pageWidth - marginX, 46, { align: "right" });
  doc.text("Internal / accountant working papers", pageWidth - marginX, 58, { align: "right" });

  let y = 110;

  const rows = quarters.map((q) => {
    const r = q.calc?.result_json;
    const isNotice58 = r?.rule_mode === "notice58_fixed_quarterly";
    const basis =
      isNotice58
        ? "Notice 58 fixed"
        : r?.rule_mode === "50_50_basis"
          ? "Par. 1A 50:50"
          : r?.rule_mode === "currency_of_trade"
            ? "Par. 1B Trade"
            : r?.rule_mode === "zero_income"
              ? "Zero income"
              : "—";
    return [
      `${q.quarterLabel}${basis !== "—" ? `\n(${basis})` : ""}`,
      `Ret ${q.returnDate}\nPay ${q.dueDate}`,
      r ? (isNotice58 ? "Fixed" : `${Math.round(r.cumulative_percentage * 100)}%`) : "—",
      r
        ? isNotice58
          ? `${fmtMoney(r.total_tax_usd, "USD")} annual\n(${fmtMoney(r.schedule[0]?.usd ?? r.net_payable_usd, "USD")}/QPD)`
          : `${fmtMoney(r.total_tax_usd, "USD")} (IT ${fmtMoney(r.tax_payable_usd, "USD")})\n${fmtMoney(r.total_tax_zig, "ZIG")} (IT ${fmtMoney(r.tax_payable_zig, "ZIG")})`
        : "—",
      r
        ? isNotice58
          ? fmtMoney(r.cumulative_due_usd, "USD")
          : `${fmtMoney(r.cumulative_due_usd, "USD")}\n${fmtMoney(r.cumulative_due_zig, "ZIG")}`
        : "—",
      q.calc
        ? isNotice58
          ? fmtMoney(q.calc.payment_confirmed_at ? q.calc.actual_usd_paid : null, "USD")
          : `${fmtMoney(q.calc.payment_confirmed_at ? q.calc.actual_usd_paid : null, "USD")}\n${fmtMoney(q.calc.payment_confirmed_at ? q.calc.actual_zig_paid : null, "ZIG")}`
        : "—",
      r
        ? isNotice58
          ? fmtMoney(r.net_payable_usd, "USD")
          : `${fmtMoney(r.net_payable_usd, "USD")}\n${fmtMoney(r.net_payable_zig, "ZIG")}`
        : "—",
    ];
  });

  autoTable(doc, {
    startY: y,
    margin: { left: marginX, right: marginX },
    head: [["Quarter", "Return / Pay", "Cum %", "Est. Annual Tax", "Required Cum.", "Paid", "Net Due"]],
    body: rows,
    theme: "plain",
    styles: {
      fontSize: 8.5,
      cellPadding: 5,
      textColor: ink,
      lineColor: line,
      lineWidth: 0.4,
    },
    headStyles: {
      fontStyle: "bold",
      fillColor: headerBand,
      textColor: [255, 255, 255],
    },
    alternateRowStyles: { fillColor: paper },
    columnStyles: {
      2: { halign: "right" },
      3: { halign: "right" },
      4: { halign: "right" },
      5: { halign: "right" },
      6: { halign: "right" },
    },
  });

  // @ts-expect-error jspdf-autotable attaches lastAutoTable at runtime
  y = (doc.lastAutoTable?.finalY ?? y) + 28;
  doc.setDrawColor(...line);
  doc.line(marginX, y - 12, pageWidth - marginX, y - 12);
  doc.setFontSize(8);
  doc.setTextColor(...inkSoft);
  const note =
    "Twelve C is an independent calculation aid and is not affiliated with ZIMRA. " +
    "Verify all figures against ZIMRA's TaRMS portal before filing or making payment.";
  doc.text(doc.splitTextToSize(note, pageWidth - marginX * 2), marginX, y);

  return new Uint8Array(doc.output("arraybuffer"));
}

// --- Minimal pure-Node OOXML .xlsx builder (ZIP + XML, zero extra packages) ---

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function createZip(entries: { name: string; data: Buffer }[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, "utf8");
    const compressed = zlib.deflateRawSync(entry.data);
    const crc = crc32(entry.data);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0, 6);
    localHeader.writeUInt16LE(8, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(entry.data.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, compressed);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0, 8);
    centralHeader.writeUInt16LE(8, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(entry.data.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

function xmlEscape(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

type CellValue = string | number | { formula: string };

function colLetter(colIdx: number): string {
  let s = "";
  let n = colIdx + 1;
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function buildSheetXml(rows: CellValue[][]): string {
  const rowXml = rows
    .map((row, rIdx) => {
      const cells = row
        .map((val, cIdx) => {
          const ref = `${colLetter(cIdx)}${rIdx + 1}`;
          if (typeof val === "number") {
            return `<c r="${ref}"><v>${Number.isFinite(val) ? val : 0}</v></c>`;
          }
          if (typeof val === "object" && "formula" in val) {
            return `<c r="${ref}"><f>${xmlEscape(val.formula)}</f></c>`;
          }
          return `<c r="${ref}" t="inlineStr"><is><t>${xmlEscape(val)}</t></is></c>`;
        })
        .join("");
      return `<row r="${rIdx + 1}">${cells}</row>`;
    })
    .join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rowXml}</sheetData></worksheet>`;
}

export function buildWorkingPapersWorkbook(
  businessName: string,
  taxYear: number,
  quarters: QuarterExportData[]
): Buffer {
  const readMeRows: CellValue[][] = [
    ["Twelve C - ZIMRA QPD Working Papers"],
    ["Business", businessName],
    ["Tax Year", taxYear],
    ["Generated", new Date().toISOString().slice(0, 10)],
    [],
    ["Sheet", "Purpose"],
    ["Read Me", "Overview and filing disclaimer"],
    ["Inputs", "Saved sales, expenses, rates, and confirmed payments per quarter"],
    ["Working Papers", "Live Excel formulas deriving QPD tax due from Inputs"],
  ];

  const inputsRows: CellValue[][] = [
    [
      "Quarter",
      "Return Due",
      "Payment Due",
      "Exchange Rate",
      "Tax Rate",
      "AIDS Levy Rate",
      "Adj. USD Income",
      "Adj. ZiG Income",
      "Adj. USD Deductions",
      "Adj. ZiG Deductions",
      "Assessed Loss USD",
      "Assessed Loss ZiG",
      "Withholding USD",
      "Withholding ZiG",
      "Prior Confirmed USD",
      "Prior Confirmed ZiG",
      "Section 13C Applied USD",
      "Section 13C Applied ZiG",
      "Rule Mode",
      "Fixed QPD USD",
      "Confirmed Paid USD",
      "Confirmed Paid ZiG",
      "Payment Confirmed Date",
    ],
  ];
  const wpRows: CellValue[][] = [
    [
      "Quarter",
      "Return Due",
      "Payment Due",
      "Cum %",
      "USD Share",
      "Rule Basis",
      "Taxable Profit USD",
      "Taxable Profit ZiG",
      "Income Tax USD",
      "AIDS Levy USD",
      "Total Tax USD",
      "Income Tax ZiG",
      "AIDS Levy ZiG",
      "Total Tax ZiG",
      "Cum. Due USD",
      "Cum. Due ZiG",
      "Net Due USD",
      "Net Due ZiG",
    ],
  ];

  quarters.forEach((q, idx) => {
    const rNum = idx + 2;
    const inp = q.calc?.input_json;
    const res = q.calc?.result_json;
    const uAdj = inp?.usd_adjustments;
    const zAdj = inp?.zig_adjustments;
    const adjIncomeUsd = inp
      ? Math.max(0, inp.usd_sales - (uAdj?.exempt_income ?? 0) + (uAdj?.recoupments ?? 0))
      : 0;
    const adjIncomeZig = inp
      ? Math.max(0, inp.zig_sales - (zAdj?.exempt_income ?? 0) + (zAdj?.recoupments ?? 0))
      : 0;
    const usdAddbacks = uAdj
      ? uAdj.depreciation + uAdj.unapproved_donations + uAdj.entertainment + uAdj.fines_penalties
      : 0;
    const zigAddbacks = zAdj
      ? zAdj.depreciation + zAdj.unapproved_donations + zAdj.entertainment + zAdj.fines_penalties
      : 0;
    const adjDedUsd = inp
      ? Math.max(0, inp.usd_expenses.cost_of_sales) +
        Math.max(0, inp.usd_expenses.salaries) +
        Math.max(0, inp.usd_expenses.other_expenses - usdAddbacks) +
        Math.max(0, uAdj?.finance_costs ?? 0) +
        Math.max(0, uAdj?.scrapping_allowance ?? 0) +
        Math.max(0, inp.usd_expenses.capital_allowances)
      : 0;
    const adjDedZig = inp
      ? Math.max(0, inp.zig_expenses.cost_of_sales) +
        Math.max(0, inp.zig_expenses.salaries) +
        Math.max(0, inp.zig_expenses.other_expenses - zigAddbacks) +
        Math.max(0, zAdj?.finance_costs ?? 0) +
        Math.max(0, zAdj?.scrapping_allowance ?? 0) +
        Math.max(0, inp.zig_expenses.capital_allowances)
      : 0;

    const isNotice58 = res?.rule_mode === "notice58_fixed_quarterly";
    const fixedQpdUsd = isNotice58
      ? (res?.schedule?.[0]?.usd ?? res?.net_payable_usd ?? 0)
      : 0;
    const confirmedUsd = q.calc?.payment_confirmed_at ? (q.calc.actual_usd_paid ?? 0) : 0;
    const confirmedZig = q.calc?.payment_confirmed_at ? (q.calc.actual_zig_paid ?? 0) : 0;
    const confirmedDate = q.calc?.payment_confirmed_at
      ? q.calc.payment_confirmed_at.slice(0, 10)
      : q.hasCalculation
        ? "Unconfirmed"
        : "";

    inputsRows.push([
      q.quarterLabel,
      q.returnDate,
      q.dueDate,
      inp?.exchange_rate ?? 26.8,
      inp?.tax_rate ?? 0.25,
      inp?.aids_levy_rate ?? 0.03,
      adjIncomeUsd,
      adjIncomeZig,
      adjDedUsd,
      adjDedZig,
      inp?.assessed_loss_usd ?? 0,
      inp?.assessed_loss_zig ?? 0,
      inp?.withholding_credits_usd ?? 0,
      inp?.withholding_credits_zig ?? 0,
      inp?.previous_qpds_paid_usd ?? 0,
      inp?.previous_qpds_paid_zig ?? 0,
      res?.sports_credit_applied_usd ?? 0,
      res?.sports_credit_applied_zig ?? 0,
      res?.rule_mode ?? "",
      fixedQpdUsd,
      confirmedUsd,
      confirmedZig,
      confirmedDate,
    ]);

    const cumPct = isNotice58 ? 0 : (res?.cumulative_percentage ?? [0.1, 0.35, 0.65, 1.0][idx]);
    const totalUsdEq = `Inputs!G${rNum}+Inputs!H${rNum}/Inputs!D${rNum}`;
    const preSplitLossUsdEq = `Inputs!K${rNum}+Inputs!L${rNum}/Inputs!D${rNum}`;
    const preSplitProfitUsdEq = `MAX(0,(Inputs!G${rNum}-Inputs!I${rNum})+(Inputs!H${rNum}-Inputs!J${rNum})/Inputs!D${rNum}-(${preSplitLossUsdEq}))`;

    wpRows.push([
      q.quarterLabel,
      q.returnDate,
      q.dueDate,
      cumPct,
      {
        formula: `IF(Inputs!S${rNum}="notice58_fixed_quarterly",1,IF((${totalUsdEq})=0,0,Inputs!G${rNum}/(${totalUsdEq})))`,
      },
      {
        formula: `IF(Inputs!S${rNum}="notice58_fixed_quarterly","Notice 58 fixed",IF((${totalUsdEq})=0,"zero_income",IF(E${rNum}>0.5,"Par. 1A 50:50 basis","Par. 1B Currency of trade")))`,
      },
      {
        formula: `IF(Inputs!S${rNum}="notice58_fixed_quarterly",0,IF((${totalUsdEq})=0,0,IF(E${rNum}>0.5,0.5*(${preSplitProfitUsdEq}),MAX(0,Inputs!G${rNum}-Inputs!I${rNum}-Inputs!K${rNum}))))`,
      },
      {
        formula: `IF(Inputs!S${rNum}="notice58_fixed_quarterly",0,IF((${totalUsdEq})=0,0,IF(E${rNum}>0.5,0.5*(${preSplitProfitUsdEq})*Inputs!D${rNum},MAX(0,Inputs!H${rNum}-Inputs!J${rNum}-Inputs!L${rNum}))))`,
      },
      {
        formula: `IF(Inputs!S${rNum}="notice58_fixed_quarterly",0,MAX(0,G${rNum}*Inputs!E${rNum}-Inputs!Q${rNum}))`,
      },
      {
        formula: `IF(Inputs!S${rNum}="notice58_fixed_quarterly",0,I${rNum}*Inputs!F${rNum})`,
      },
      {
        formula: `IF(Inputs!S${rNum}="notice58_fixed_quarterly",4*Inputs!T${rNum},I${rNum}+J${rNum})`,
      },
      {
        formula: `IF(Inputs!S${rNum}="notice58_fixed_quarterly",0,MAX(0,H${rNum}*Inputs!E${rNum}-Inputs!R${rNum}))`,
      },
      {
        formula: `IF(Inputs!S${rNum}="notice58_fixed_quarterly",0,L${rNum}*Inputs!F${rNum})`,
      },
      {
        formula: `IF(Inputs!S${rNum}="notice58_fixed_quarterly",0,L${rNum}+M${rNum})`,
      },
      {
        formula: `IF(Inputs!S${rNum}="notice58_fixed_quarterly",${q.quarter}*Inputs!T${rNum},K${rNum}*D${rNum})`,
      },
      {
        formula: `IF(Inputs!S${rNum}="notice58_fixed_quarterly",0,N${rNum}*D${rNum})`,
      },
      {
        formula: `IF(Inputs!S${rNum}="notice58_fixed_quarterly",MAX(0,O${rNum}-Inputs!O${rNum}),MAX(0,O${rNum}-Inputs!O${rNum}-Inputs!M${rNum}))`,
      },
      {
        formula: `IF(Inputs!S${rNum}="notice58_fixed_quarterly",0,MAX(0,P${rNum}-Inputs!P${rNum}-Inputs!N${rNum}))`,
      },
    ]);
  });

  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/worksheets/sheet3.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>`;

  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="Read Me" sheetId="1" r:id="rId1"/>
    <sheet name="Inputs" sheetId="2" r:id="rId2"/>
    <sheet name="Working Papers" sheetId="3" r:id="rId3"/>
  </sheets>
</workbook>`;

  const workbookRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet3.xml"/>
</Relationships>`;

  return createZip([
    { name: "[Content_Types].xml", data: Buffer.from(contentTypes, "utf8") },
    { name: "_rels/.rels", data: Buffer.from(rootRels, "utf8") },
    { name: "xl/workbook.xml", data: Buffer.from(workbookXml, "utf8") },
    { name: "xl/_rels/workbook.xml.rels", data: Buffer.from(workbookRels, "utf8") },
    { name: "xl/worksheets/sheet1.xml", data: Buffer.from(buildSheetXml(readMeRows), "utf8") },
    { name: "xl/worksheets/sheet2.xml", data: Buffer.from(buildSheetXml(inputsRows), "utf8") },
    { name: "xl/worksheets/sheet3.xml", data: Buffer.from(buildSheetXml(wpRows), "utf8") },
  ]);
}
