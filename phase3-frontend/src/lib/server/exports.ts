import zlib from "zlib";
import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import { StoredCalculation } from "./store";
import { getTaxRules, resolveWithholdingBreakdown } from "./zimraEngine";

const INSTALMENT_PCTS = [0.1, 0.25, 0.3, 0.35];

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
  doc.text(`QPD Working Papers (ITF 12C Sequence) — ${taxYear}`, marginX, 50);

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
  doc.text("Not a ZIMRA / TaRMS filing document — internal/accountant use", pageWidth - marginX, 58, {
    align: "right",
  });

  let y = 108;

  const rows = quarters.map((q) => {
    const r = q.calc?.result_json;
    const inp = q.calc?.input_json;
    const isNotice58 = r?.rule_mode === "notice58_fixed_quarterly";
    const quarterPct = r?.quarter_percentage ?? INSTALMENT_PCTS[q.quarter - 1] ?? 0.25;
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
    const rateNote = inp?.exchange_rate && !isNotice58 ? `\n1 USD = ${inp.exchange_rate} ZiG` : "";
    const creditsAppliedUsd = (r?.other_credits_applied_usd ?? 0) + (r?.sports_credit_applied_usd ?? 0);
    const creditsAppliedZig = (r?.other_credits_applied_zig ?? 0) + (r?.sports_credit_applied_zig ?? 0);
    const creditNote =
      !isNotice58 && (creditsAppliedUsd > 0 || creditsAppliedZig > 0)
        ? `\nPre-levy cr: ${fmtMoney(creditsAppliedUsd, "USD")} / ${fmtMoney(creditsAppliedZig, "ZIG")}`
        : "";
    const wht = inp ? resolveWithholdingBreakdown(inp) : null;
    const whtNote =
      !isNotice58 && wht && (wht.totalUsd > 0 || wht.totalZig > 0)
        ? `\nWHT: ${fmtMoney(wht.totalUsd, "USD")} / ${fmtMoney(wht.totalZig, "ZIG")}`
        : "";
    const isNilDue = Boolean(r && r.net_payable_usd <= 0.01 && r.net_payable_zig <= 0.01);

    return [
      `${q.quarterLabel}${basis !== "—" ? `\n(${basis})` : ""}${rateNote}`,
      `Ret ${q.returnDate}\nPay ${q.dueDate}`,
      r
        ? isNotice58
          ? "Fixed\n(25%/Q)"
          : `${Math.round(r.cumulative_percentage * 100)}% cum.\n(${Math.round(quarterPct * 100)}% inst.)`
        : "—",
      r
        ? isNotice58
          ? `${fmtMoney(r.total_tax_usd, "USD")} annual\n(${fmtMoney(r.schedule[0]?.usd ?? r.net_payable_usd, "USD")}/QPD)`
          : `${fmtMoney(r.total_tax_usd, "USD")} (IT ${fmtMoney(r.tax_payable_usd, "USD")})\n${fmtMoney(r.total_tax_zig, "ZIG")} (IT ${fmtMoney(r.tax_payable_zig, "ZIG")})${creditNote}`
        : "—",
      r
        ? isNotice58
          ? fmtMoney(r.cumulative_due_usd, "USD")
          : `${fmtMoney(r.cumulative_due_usd, "USD")}\n${fmtMoney(r.cumulative_due_zig, "ZIG")}${whtNote}`
        : "—",
      q.calc
        ? isNotice58
          ? fmtMoney(q.calc.payment_confirmed_at ? q.calc.actual_usd_paid : null, "USD")
          : isNilDue && !q.calc.payment_confirmed_at
            ? "Nil ($0.00)"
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
    head: [["Quarter & Rate", "Return / Pay", "Share", "Est. Annual Tax", "Required Cum.", "Paid", "Net Due"]],
    body: rows,
    theme: "plain",
    styles: {
      fontSize: 8,
      cellPadding: 4.5,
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
  y = (doc.lastAutoTable?.finalY ?? y) + 22;

  const extraNotes: string[] = [];
  for (const q of quarters) {
    const r = q.calc?.result_json;
    const inp = q.calc?.input_json;
    if (!r || !inp) continue;
    if (r.rule_mode === "50_50_basis" && (r.fifty_fifty_excess_usd_transferred ?? 0) > 0.01) {
      extraNotes.push(
        `${q.quarterLabel}: Par. 1A 50:50 transferred ${fmtMoney(r.fifty_fifty_excess_usd_transferred, "USD")} excess USD income into ZiG at ${inp.exchange_rate} ZiG/USD.`
      );
    }
    const has13c =
      (r.sports_credit_opening_usd ?? 0) > 0 ||
      (r.sports_credit_opening_zig ?? 0) > 0 ||
      (r.sports_credit_eligible_usd ?? 0) > 0 ||
      (r.sports_credit_eligible_zig ?? 0) > 0 ||
      (r.sports_credit_applied_usd ?? 0) > 0 ||
      (r.sports_credit_applied_zig ?? 0) > 0;
    if (has13c) {
      extraNotes.push(
        `${q.quarterLabel} Section 13C: Opening ${fmtMoney(r.sports_credit_opening_usd ?? 0, "USD")}/${fmtMoney(r.sports_credit_opening_zig ?? 0, "ZIG")} | ` +
          `Eligible ${fmtMoney(r.sports_credit_eligible_usd ?? 0, "USD")}/${fmtMoney(r.sports_credit_eligible_zig ?? 0, "ZIG")} | ` +
          `Applied ${fmtMoney(r.sports_credit_applied_usd ?? 0, "USD")}/${fmtMoney(r.sports_credit_applied_zig ?? 0, "ZIG")} | ` +
          `Closing c/f ${fmtMoney(r.sports_credit_carried_forward_usd ?? 0, "USD")}/${fmtMoney(r.sports_credit_carried_forward_zig ?? 0, "ZIG")} ` +
          `${inp.sports_exchange_rate_source ? `(Rate source: ${inp.sports_exchange_rate_source}) ` : ""}` +
          `— Requires supporting evidence review.`
      );
    }
    const wht = resolveWithholdingBreakdown(inp);
    if (wht.section80Usd > 0 || wht.section80Zig > 0 || wht.directorsUsd > 0 || wht.directorsZig > 0) {
      extraNotes.push(
        `${q.quarterLabel} WHT prepayments: Sec. 80 ${fmtMoney(wht.section80Usd, "USD")}/${fmtMoney(wht.section80Zig, "ZIG")}, ` +
          `Directors' fees ${fmtMoney(wht.directorsUsd, "USD")}/${fmtMoney(wht.directorsZig, "ZIG")}, ` +
          `Other ${fmtMoney(wht.otherUsd, "USD")}/${fmtMoney(wht.otherZig, "ZIG")}.`
      );
    }
  }

  if (extraNotes.length > 0) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.5);
    doc.setTextColor(...ink);
    doc.text("Computation bridge & compliance notes", marginX, y);
    y += 12;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.8);
    doc.setTextColor(...inkSoft);
    for (const lineText of extraNotes) {
      const wrapped = doc.splitTextToSize(lineText, pageWidth - marginX * 2);
      doc.text(wrapped, marginX, y);
      y += wrapped.length * 10 + 3;
    }
    y += 6;
  }

  doc.setDrawColor(...line);
  doc.line(marginX, y - 8, pageWidth - marginX, y - 8);
  doc.setFontSize(8);
  doc.setTextColor(...inkSoft);
  const note =
    "Twelve C is an independent calculation aid and is not affiliated with ZIMRA or TaRMS. " +
    "Verify all figures against ZIMRA's TaRMS portal before filing or making payment.";
  doc.text(doc.splitTextToSize(note, pageWidth - marginX * 2), marginX, y + 2);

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
    ["Disclaimer", "Independent calculation aid — not affiliated with ZIMRA or TaRMS. Verify all figures on TaRMS before filing."],
    [],
    ["Sheet", "Purpose"],
    ["Read Me", "Overview, ITF 12C sequencing guide, and filing disclaimer"],
    ["Inputs", "Saved sales, expenses, pre-levy credits, separated WHT prepayments, rates, and confirmed payments per quarter"],
    ["Working Papers", "Live Excel formulas deriving ITF 12C tax due and Section 13C / 50:50 audit breakdown from Inputs"],
  ];

  // Keep columns A..W in exact index order so Inputs!T{r} and Inputs!Q{r}/R{r} remain stable.
  const inputsRows: CellValue[][] = [
    [
      "Quarter", // A
      "Return Due", // B
      "Payment Due", // C
      "Exchange Rate", // D
      "Tax Rate", // E
      "AIDS Levy Rate", // F
      "Adj. USD Income", // G
      "Adj. ZiG Income", // H
      "Adj. USD Deductions", // I
      "Adj. ZiG Deductions", // J
      "Assessed Loss USD", // K
      "Assessed Loss ZiG", // L
      "Withholding USD", // M
      "Withholding ZiG", // N
      "Prior Confirmed USD", // O
      "Prior Confirmed ZiG", // P
      "Section 13C Applied USD", // Q
      "Section 13C Applied ZiG", // R
      "Rule Mode", // S
      "Fixed QPD USD", // T
      "Confirmed Paid USD", // U
      "Confirmed Paid ZiG", // V
      "Payment Confirmed Date", // W
      "Other Credits Applied USD", // X
      "Other Credits Applied ZiG", // Y
      "WHT Sec 80 USD", // Z
      "WHT Sec 80 ZiG", // AA
      "WHT Directors USD", // AB
      "WHT Directors ZiG", // AC
      "WHT Other USD", // AD
      "WHT Other ZiG", // AE
      "13C Opening USD", // AF
      "13C Opening ZiG", // AG
      "13C Eligible USD", // AH
      "13C Eligible ZiG", // AI
      "13C Rate Source", // AJ
      "13C Review Status", // AK
    ],
  ];

  const wpRows: CellValue[][] = [
    [
      "Quarter", // A
      "Return Due", // B
      "Payment Due", // C
      "Cum %", // D
      "USD Share", // E
      "Rule Basis", // F
      "Taxable Profit USD", // G
      "Taxable Profit ZiG", // H
      "Income Tax USD", // I
      "AIDS Levy USD", // J
      "Total Tax USD", // K
      "Income Tax ZiG", // L
      "AIDS Levy ZiG", // M
      "Total Tax ZiG", // N
      "Cum. Due USD", // O
      "Cum. Due ZiG", // P
      "Net Due USD", // Q
      "Net Due ZiG", // R
      "Inst %", // S
      "Exchange Rate", // T
      "Orig Income USD", // U
      "Orig Income ZiG", // V
      "50:50 Excess USD Transferred", // W
      "Gross IT USD", // X
      "Other Credits USD", // Y
      "Sec 13C Applied USD", // Z
      "Gross IT ZiG", // AA
      "Other Credits ZiG", // AB
      "Sec 13C Applied ZiG", // AC
      "WHT Sec 80 USD", // AD
      "WHT Directors USD", // AE
      "WHT Other USD", // AF
      "13C Closing C/F USD", // AG
      "13C Added Loss USD", // AH
      "13C Review Note", // AI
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
    const isNilDue = Boolean(res && res.net_payable_usd <= 0.01 && res.net_payable_zig <= 0.01);
    const confirmedUsd = q.calc?.payment_confirmed_at ? (q.calc.actual_usd_paid ?? 0) : 0;
    const confirmedZig = q.calc?.payment_confirmed_at ? (q.calc.actual_zig_paid ?? 0) : 0;
    const confirmedDate = q.calc?.payment_confirmed_at
      ? q.calc.payment_confirmed_at.slice(0, 10)
      : q.hasCalculation
        ? isNilDue
          ? "Nil settled"
          : "Unconfirmed"
        : "";

    const wht = inp
      ? resolveWithholdingBreakdown(inp)
      : { section80Usd: 0, section80Zig: 0, directorsUsd: 0, directorsZig: 0, otherUsd: 0, otherZig: 0, totalUsd: 0, totalZig: 0 };

    const has13cActivity = Boolean(
      res &&
        ((res.sports_credit_opening_usd ?? 0) > 0 ||
          (res.sports_credit_opening_zig ?? 0) > 0 ||
          (res.sports_credit_eligible_usd ?? 0) > 0 ||
          (res.sports_credit_eligible_zig ?? 0) > 0 ||
          (res.sports_credit_applied_usd ?? 0) > 0 ||
          (res.sports_credit_applied_zig ?? 0) > 0)
    );
    const reviewStatus = has13cActivity ? "Requires supporting evidence review" : "";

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
      wht.totalUsd,
      wht.totalZig,
      inp?.previous_qpds_paid_usd ?? 0,
      inp?.previous_qpds_paid_zig ?? 0,
      res?.sports_credit_applied_usd ?? 0,
      res?.sports_credit_applied_zig ?? 0,
      res?.rule_mode ?? "",
      fixedQpdUsd,
      confirmedUsd,
      confirmedZig,
      confirmedDate,
      res?.other_credits_applied_usd ?? 0,
      res?.other_credits_applied_zig ?? 0,
      wht.section80Usd,
      wht.section80Zig,
      wht.directorsUsd,
      wht.directorsZig,
      wht.otherUsd,
      wht.otherZig,
      res?.sports_credit_opening_usd ?? 0,
      res?.sports_credit_opening_zig ?? 0,
      res?.sports_credit_eligible_usd ?? 0,
      res?.sports_credit_eligible_zig ?? 0,
      inp?.sports_exchange_rate_source ?? "",
      reviewStatus,
    ]);

    const cumPct = isNotice58 ? 0 : (res?.cumulative_percentage ?? [0.1, 0.35, 0.65, 1.0][idx]);
    const instPct = isNotice58 ? 0.25 : (res?.quarter_percentage ?? INSTALMENT_PCTS[idx] ?? 0.25);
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
        formula: `IF(Inputs!S${rNum}="notice58_fixed_quarterly",0,MAX(0,G${rNum}*Inputs!E${rNum}-Inputs!X${rNum}-Inputs!Q${rNum}))`,
      },
      {
        formula: `IF(Inputs!S${rNum}="notice58_fixed_quarterly",0,I${rNum}*Inputs!F${rNum})`,
      },
      {
        formula: `IF(Inputs!S${rNum}="notice58_fixed_quarterly",4*Inputs!T${rNum},I${rNum}+J${rNum})`,
      },
      {
        formula: `IF(Inputs!S${rNum}="notice58_fixed_quarterly",0,MAX(0,H${rNum}*Inputs!E${rNum}-Inputs!Y${rNum}-Inputs!R${rNum}))`,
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
      instPct,
      { formula: `=Inputs!D${rNum}` },
      { formula: `=Inputs!G${rNum}` },
      { formula: `=Inputs!H${rNum}` },
      {
        formula: `IF(Inputs!S${rNum}="50_50_basis",MAX(0,Inputs!G${rNum}-0.5*(${totalUsdEq})),0)`,
      },
      {
        formula: `IF(Inputs!S${rNum}="notice58_fixed_quarterly",0,G${rNum}*Inputs!E${rNum})`,
      },
      { formula: `=Inputs!X${rNum}` },
      { formula: `=Inputs!Q${rNum}` },
      {
        formula: `IF(Inputs!S${rNum}="notice58_fixed_quarterly",0,H${rNum}*Inputs!E${rNum})`,
      },
      { formula: `=Inputs!Y${rNum}` },
      { formula: `=Inputs!R${rNum}` },
      { formula: `=Inputs!Z${rNum}` },
      { formula: `=Inputs!AB${rNum}` },
      { formula: `=Inputs!AD${rNum}` },
      res?.sports_credit_carried_forward_usd ?? 0,
      res?.sports_credit_added_to_assessed_loss_usd ?? 0,
      reviewStatus,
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
