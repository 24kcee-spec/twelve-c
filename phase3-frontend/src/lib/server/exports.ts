import zlib from "zlib";
import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import { formatExchangeRateProvenance } from "../format";
import { normalizeWorkingPaperMeta, type WorkingPaperMeta } from "../workingPaperMeta";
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
        returnDate: rules.qpdReturnDates[q] ?? "—",
        dueDate: rules.qpdPaymentDates[q],
        hasCalculation: false,
      };
    }
    return {
      quarter: q,
      quarterLabel: calc.quarter_label || `Q${q}`,
      returnDate: calc.result_json.return_due_date ?? rules.qpdReturnDates[q] ?? "—",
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
  quarters: QuarterExportData[],
  workingPaperMeta?: Partial<WorkingPaperMeta>
): Uint8Array {
  const wpMeta = normalizeWorkingPaperMeta(workingPaperMeta);
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  const marginX = 40;
  const pageWidth = doc.internal.pageSize.getWidth();
  const headerBand: [number, number, number] = [43, 35, 29];
  const ink: [number, number, number] = [31, 26, 23];
  const inkSoft: [number, number, number] = [107, 98, 90];
  const paper: [number, number, number] = [251, 247, 240];
  const line: [number, number, number] = [216, 207, 192];
  const defaultRuleVersion = getTaxRules(taxYear).ruleVersion;
  const activeRuleVersion =
    quarters.find((q) => q.calc?.result_json?.rule_version)?.calc?.result_json?.rule_version ??
    defaultRuleVersion;
  const generatedIso = new Date().toISOString();

  doc.setFillColor(...headerBand);
  doc.rect(0, 0, pageWidth, 82, "F");

  const bannerInnerW = pageWidth - marginX * 2;
  const leftMaxW = bannerInnerW * 0.56;
  const rightMaxW = bannerInnerW * 0.40;
  const fitPdfText = (text: string, maxWidth: number): string => {
    if (!text || maxWidth <= 0) return "";
    if (doc.getTextWidth(text) <= maxWidth) return text;
    const ellipsis = "...";
    if (doc.getTextWidth(ellipsis) >= maxWidth) return "";
    let lo = 0;
    let hi = text.length;
    while (lo < hi) {
      const mid = Math.floor((lo + hi + 1) / 2);
      if (doc.getTextWidth(text.slice(0, mid).trimEnd() + ellipsis) <= maxWidth) {
        lo = mid;
      } else {
        hi = mid - 1;
      }
    }
    return lo > 0 ? `${text.slice(0, lo).trimEnd()}${ellipsis}` : "";
  };

  doc.setFont("helvetica", "bold");
  doc.setFontSize(wpMeta.firmName ? 15 : 20);
  doc.setTextColor(255, 255, 255);
  doc.text(fitPdfText(wpMeta.firmName || "Twelve C", leftMaxW), marginX, 34);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.setTextColor(216, 207, 192);
  doc.text(
    fitPdfText(
      `${wpMeta.firmName ? "Prepared with Twelve C · " : ""}QPD Working Papers — ${taxYear} · Rule v${activeRuleVersion}`,
      leftMaxW
    ),
    marginX,
    50
  );
  doc.setFontSize(8);
  doc.text(fitPdfText("Working paper — not an official ZIMRA ITF12C form", leftMaxW), marginX, 64);

  doc.setFontSize(8.5);
  doc.setTextColor(255, 255, 255);
  doc.text(fitPdfText(businessName, rightMaxW), pageWidth - marginX, 34, { align: "right" });
  doc.setTextColor(216, 207, 192);
  doc.text(
    fitPdfText(`Generated ${generatedIso.slice(0, 19).replace("T", " ")} UTC`, rightMaxW),
    pageWidth - marginX,
    48,
    { align: "right" }
  );
  const headerRightSub =
    wpMeta.tinNumber || wpMeta.clientRef
      ? [
          wpMeta.tinNumber ? `TIN / BP: ${wpMeta.tinNumber}` : "",
          wpMeta.clientRef ? `Ref: ${wpMeta.clientRef}` : "",
        ]
          .filter(Boolean)
          .join(" · ")
      : "Not affiliated with ZIMRA or TaRMS — verify before filing";
  doc.text(fitPdfText(headerRightSub, rightMaxW), pageWidth - marginX, 62, {
    align: "right",
  });

  let y = 94;

  const hasAny13c = quarters.some((q) => {
    const r = q.calc?.result_json;
    if (!r) return false;
    return (
      (r.sports_credit_opening_usd ?? 0) > 0 ||
      (r.sports_credit_opening_zig ?? 0) > 0 ||
      (r.sports_credit_eligible_usd ?? 0) > 0 ||
      (r.sports_credit_eligible_zig ?? 0) > 0 ||
      (r.sports_credit_applied_usd ?? 0) > 0 ||
      (r.sports_credit_applied_zig ?? 0) > 0
    );
  });
  const noticeText =
    "SELF-REPORTED & NOT ZIMRA-VERIFIED: Recorded payments and calculation inputs are user-entered records. " +
    "Twelve C does not verify payments against a bank, TaRMS, or ZIMRA" +
    (hasAny13c
      ? ", and Section 13C sports credit claims are not verified against SRC, NSSA, or ZIMRA registries. Retain supporting invoices, registration proof, and clearances."
      : ". Verify all figures on TaRMS before filing.");
  const noticeLines = doc.splitTextToSize(noticeText, pageWidth - marginX * 2 - 16);
  const noticeHeight = Math.max(26, noticeLines.length * 9.5 + 10);
  doc.setFillColor(...paper);
  doc.setDrawColor(156, 107, 46);
  doc.setLineWidth(0.7);
  doc.rect(marginX, y, pageWidth - marginX * 2, noticeHeight, "FD");
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.4);
  doc.setTextColor(...ink);
  doc.text(noticeLines, marginX + 8, y + 10);
  y += noticeHeight + 14;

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
    const rateProv = formatExchangeRateProvenance({
      source: inp?.exchange_rate_source,
      date: inp?.exchange_rate_date,
      origin: inp?.exchange_rate_origin,
    });
    const rateNote =
      inp?.exchange_rate && !isNotice58
        ? `\n1 USD = ${inp.exchange_rate} ZiG${rateProv ? `\n${rateProv}` : ""}`
        : "";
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
    const qRateProv = formatExchangeRateProvenance({
      source: inp.exchange_rate_source,
      date: inp.exchange_rate_date,
      origin: inp.exchange_rate_origin,
    });
    if (qRateProv && r.rule_mode !== "notice58_fixed_quarterly") {
      extraNotes.push(
        `${q.quarterLabel} exchange rate: 1 USD = ${inp.exchange_rate} ZiG (${qRateProv}).`
      );
    }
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
          `${inp.sports_evidence_reference ? `[Ref: ${inp.sports_evidence_reference}] ` : ""}` +
          `${inp.sports_exchange_rate_source ? `(Rate source: ${inp.sports_exchange_rate_source}) ` : ""}` +
          `— Requires supporting evidence review.`
      );
    }
    const wht = resolveWithholdingBreakdown(inp);
    if (wht.totalUsd > 0 || wht.totalZig > 0) {
      extraNotes.push(
        `${q.quarterLabel} WHT prepayments: Sec. 80 ${fmtMoney(wht.section80Usd, "USD")}/${fmtMoney(wht.section80Zig, "ZIG")}, ` +
          `Directors' fees ${fmtMoney(wht.directorsUsd, "USD")}/${fmtMoney(wht.directorsZig, "ZIG")}, ` +
          `Other ${fmtMoney(wht.otherUsd, "USD")}/${fmtMoney(wht.otherZig, "ZIG")}` +
          `${inp.withholding_credit_reference ? ` (Cert ref: ${inp.withholding_credit_reference})` : ""}.`
      );
    }
    if ((r.other_credits_applied_usd ?? 0) > 0 || (r.other_credits_applied_zig ?? 0) > 0) {
      extraNotes.push(
        `${q.quarterLabel} Other pre-levy credits/DTR: ${fmtMoney(r.other_credits_applied_usd ?? 0, "USD")}/${fmtMoney(r.other_credits_applied_zig ?? 0, "ZIG")}` +
          `${inp.other_tax_credit_reference ? ` (Ref: ${inp.other_tax_credit_reference})` : ""}.`
      );
    }
  }

  const pageHeight = doc.internal.pageSize.getHeight();

  const paymentRows: string[][] = [];
  for (const q of quarters) {
    for (const p of q.calc?.payments ?? []) {
      const signedAmt = `${p.is_reversal ? "-" : "+"}${fmtMoney(p.amount, p.currency)}`;
      const dateStr = p.is_date_inferred ? `${p.payment_date} (inferred)` : p.payment_date;
      const refParts = [p.reference, p.evidence_reference ? `Evidence: ${p.evidence_reference}` : null]
        .filter(Boolean)
        .join(" · ");
      paymentRows.push([
        q.quarterLabel,
        dateStr,
        p.is_reversal ? `Reversal (${p.currency})` : p.currency,
        signedAmt,
        refParts || "—",
      ]);
    }
  }

  if (paymentRows.length > 0) {
    if (y > pageHeight - 140) {
      doc.addPage();
      y = 48;
    }
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.setTextColor(...ink);
    doc.text("Recorded payment & reversal ledger", marginX, y);
    y += 8;

    autoTable(doc, {
      startY: y,
      margin: { left: marginX, right: marginX, bottom: 42 },
      head: [["Quarter", "Date", "Type", "Amount", "Reference / Evidence"]],
      body: paymentRows,
      theme: "plain",
      styles: {
        fontSize: 7.8,
        cellPadding: 4,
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
        3: { halign: "right" },
      },
    });

    // @ts-expect-error jspdf-autotable attaches lastAutoTable at runtime
    y = (doc.lastAutoTable?.finalY ?? y) + 18;
  }

  if (extraNotes.length > 0) {
    if (y > pageHeight - 100) {
      doc.addPage();
      y = 48;
    }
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
      if (y + wrapped.length * 10 > pageHeight - 44) {
        doc.addPage();
        y = 48;
      }
      doc.text(wrapped, marginX, y);
      y += wrapped.length * 10 + 3;
    }
    y += 6;
  }

  if (y > pageHeight - 64) {
    doc.addPage();
    y = 48;
  }
  doc.setDrawColor(...line);
  doc.line(marginX, y - 8, pageWidth - marginX, y - 8);
  doc.setFontSize(8);
  doc.setTextColor(...inkSoft);
  const note =
    "Working paper — not an official ZIMRA ITF12C form. Twelve C is an independent calculation aid and is not affiliated with ZIMRA or TaRMS. " +
    `Rule version: ${activeRuleVersion}. Generated: ${generatedIso}. Verify all figures against ZIMRA's TaRMS portal before filing or making payment.`;
  const noteLines = doc.splitTextToSize(note, pageWidth - marginX * 2);
  doc.text(noteLines, marginX, y + 2);
  y += noteLines.length * 10 + 16;

  if (y > pageHeight - 72) {
    doc.addPage();
    y = 48;
  }
  const sigDate = generatedIso.slice(0, 10);
  autoTable(doc, {
    startY: y,
    margin: { left: marginX, right: marginX },
    head: [["Prepared by", "Date", "Reviewed by", "Date"]],
    body: [[
      wpMeta.preparedBy || "______________________",
      wpMeta.preparedBy ? sigDate : "____________",
      wpMeta.reviewedBy || "______________________",
      wpMeta.reviewedBy ? sigDate : "____________",
    ]],
    theme: "plain",
    styles: { fontSize: 8, cellPadding: 4.5, textColor: ink, lineColor: line, lineWidth: { bottom: 0.5 } },
    headStyles: { fontStyle: "bold", fillColor: paper, textColor: inkSoft, fontSize: 7.5 },
  });

  const pageCount = doc.getNumberOfPages();
  const statutoryFooter =
    taxYear === 2026
      ? "ITA s72 · PN 17/36/58 of 2026 · SI 81/2025"
      : taxYear > 2026
        ? "ITA s72 · 2026.2 rules carried forward"
        : taxYear < 2025
          ? "ITA s72 · 2025.1 baseline carried forward"
          : `ITA s72 · ${taxYear} rules`;
  for (let p = 1; p <= pageCount; p += 1) {
    doc.setPage(p);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7);
    doc.setTextColor(...inkSoft);
    doc.text(
      `Twelve C Working Papers · W1–W4 · ${taxYear} · Rule v${activeRuleVersion} · ${statutoryFooter} · Self-reported, not ZIMRA-verified`,
      marginX,
      pageHeight - 20
    );
    doc.text(`Page ${p} of ${pageCount}`, pageWidth - marginX, pageHeight - 20, { align: "right" });
  }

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

function stripXmlControlChars(s: string): string {
  // XML 1.0 prohibits C0 control chars except HT (\x09), LF (\x0A), CR (\x0D), plus \uFFFE/\uFFFF.
  return s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "");
}

export function safeSpreadsheetText(value: string): string {
  const cleaned = stripXmlControlChars(value);
  if (/^[=+\-@\t\r]/.test(cleaned)) {
    return `'${cleaned}`;
  }
  return cleaned;
}

function xmlEscape(s: string): string {
  return stripXmlControlChars(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

type CellValue = string | number | { formula: string; cached?: number | string };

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
            if (!Number.isFinite(val)) {
              throw new Error(`Non-finite numeric value in worksheet cell ${ref}`);
            }
            return `<c r="${ref}"><v>${val}</v></c>`;
          }
          if (typeof val === "object" && "formula" in val) {
            const cleanFormula = val.formula.replace(/^=+/, "");
            if (typeof val.cached === "number") {
              if (!Number.isFinite(val.cached)) {
                throw new Error(`Non-finite cached formula value in worksheet cell ${ref}`);
              }
              return `<c r="${ref}"><f>${xmlEscape(cleanFormula)}</f><v>${val.cached}</v></c>`;
            }
            if (typeof val.cached === "string") {
              return `<c r="${ref}" t="str"><f>${xmlEscape(cleanFormula)}</f><v>${xmlEscape(safeSpreadsheetText(val.cached))}</v></c>`;
            }
            return `<c r="${ref}"><f>${xmlEscape(cleanFormula)}</f></c>`;
          }
          return `<c r="${ref}" t="inlineStr"><is><t>${xmlEscape(safeSpreadsheetText(val))}</t></is></c>`;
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
  quarters: QuarterExportData[],
  workingPaperMeta?: Partial<WorkingPaperMeta>
): Buffer {
  const wpMeta = normalizeWorkingPaperMeta(workingPaperMeta);
  const defaultRuleVersion = getTaxRules(taxYear).ruleVersion;
  const activeRuleVersion =
    quarters.find((q) => q.calc?.result_json?.rule_version)?.calc?.result_json?.rule_version ??
    defaultRuleVersion;
  const generatedIso = new Date().toISOString();

  const statutoryRef =
    taxYear === 2026
      ? "ITA s72 · PN 17/36/58 of 2026 · SI 81/2025"
      : taxYear > 2026
        ? "ITA s72 · 2026.2 rules carried forward"
        : taxYear < 2025
          ? "ITA s72 · 2025.1 baseline carried forward"
          : `ITA s72 · ${taxYear} rule set`;

  const readMeRows: CellValue[][] = [
    [wpMeta.firmName ? `${wpMeta.firmName} — Twelve C QPD Working Papers` : "Twelve C - ZIMRA QPD Working Papers"],
    ...(wpMeta.firmName ? [["Practice / Firm", wpMeta.firmName] as CellValue[]] : []),
    ["Business", businessName],
    ...(wpMeta.tinNumber ? [["TIN / BP Number", wpMeta.tinNumber] as CellValue[]] : []),
    ...(wpMeta.clientRef ? [["Client Reference", wpMeta.clientRef] as CellValue[]] : []),
    ["Tax Year", taxYear],
    ["Rule Version", activeRuleVersion],
    ["Statutory Basis", statutoryRef],
    ["Generated (UTC)", generatedIso],
    ["Prepared By", wpMeta.preparedBy || ""],
    ["Reviewed By", wpMeta.reviewedBy || ""],
    ["Sign-Off Date", wpMeta.preparedBy || wpMeta.reviewedBy ? generatedIso.slice(0, 10) : ""],
    [
      "Verification Status",
      "Self-reported & not ZIMRA-verified: recorded payments are not verified against a bank, TaRMS, or ZIMRA; Section 13C claims are not verified against SRC, NSSA, or ZIMRA registries.",
    ],
    [
      "Disclaimer",
      "Working paper — not an official ZIMRA ITF12C form. Independent calculation aid — not affiliated with ZIMRA or TaRMS. Verify all figures on TaRMS before filing.",
    ],
    [],
    ["Sheet / Workpaper", "Purpose"],
    ["Read Me", "Overview, ITF 12C sequencing guide, rule version, verification notice, and filing disclaimer"],
    ["Inputs", "Saved sales, expenses, pre-levy credits, separated WHT prepayments, references, rates, and confirmed payments per quarter"],
    ["Working Papers", "Live Excel formulas (with cached values) deriving ITF 12C tax due and Section 13C / 50:50 audit breakdown from Inputs"],
    ["W1 · Tax computation", "Pre-split bridge, add-backs, capital allowances, credits, 3% AIDS levy & net QPD payable"],
    ["W2 · Currency split", "Par. 1A 50:50 pool transfer vs Par. 1B Currency of Trade classification (>50% USD threshold)"],
    ["W3 · QPD schedule", "Full-year 10%/25%/30%/35% instalments (10%/35%/65%/100% cumulative) & statutory dates"],
    ["W4 · TaRMS preparation", "Copy-ready box summary for manual entry onto ZIMRA's TaRMS portal"],
  ];

  // Keep columns A..AK in exact index order so Inputs formulas remain stable.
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
      "WHT Certificate Ref", // AL
      "13C Evidence Ref", // AM
      "Other Credits Ref", // AN
      "Rule Version", // AO
      "Exchange Rate Source", // AP
      "Exchange Rate Date", // AQ
      "Exchange Rate Origin", // AR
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

    const exr = inp?.exchange_rate ?? 26.8;
    const taxRate = inp?.tax_rate ?? 0.25;
    const aidsRate = inp?.aids_levy_rate ?? 0.03;
    const lossUsd = inp?.assessed_loss_usd ?? 0;
    const lossZig = inp?.assessed_loss_zig ?? 0;
    const prevPaidUsd = inp?.previous_qpds_paid_usd ?? 0;
    const prevPaidZig = inp?.previous_qpds_paid_zig ?? 0;
    const otherCrAppliedUsd = res?.other_credits_applied_usd ?? 0;
    const otherCrAppliedZig = res?.other_credits_applied_zig ?? 0;
    const s13cAppliedUsd = res?.sports_credit_applied_usd ?? 0;
    const s13cAppliedZig = res?.sports_credit_applied_zig ?? 0;

    inputsRows.push([
      q.quarterLabel,
      q.returnDate,
      q.dueDate,
      exr,
      taxRate,
      aidsRate,
      adjIncomeUsd,
      adjIncomeZig,
      adjDedUsd,
      adjDedZig,
      lossUsd,
      lossZig,
      wht.totalUsd,
      wht.totalZig,
      prevPaidUsd,
      prevPaidZig,
      s13cAppliedUsd,
      s13cAppliedZig,
      res?.rule_mode ?? "",
      fixedQpdUsd,
      confirmedUsd,
      confirmedZig,
      confirmedDate,
      otherCrAppliedUsd,
      otherCrAppliedZig,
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
      inp?.withholding_credit_reference ?? "",
      inp?.sports_evidence_reference ?? "",
      inp?.other_tax_credit_reference ?? "",
      res?.rule_version ?? activeRuleVersion,
      inp?.exchange_rate_source ?? "",
      inp?.exchange_rate_date ?? "",
      inp?.exchange_rate_origin === "retrieved"
        ? "Retrieved"
        : inp?.exchange_rate_origin === "user_entered"
          ? "User-entered"
          : "",
    ]);

    const cumPct = isNotice58 ? 0 : (res?.cumulative_percentage ?? [0.1, 0.35, 0.65, 1.0][idx]);
    const instPct = isNotice58 ? 0.25 : (res?.quarter_percentage ?? INSTALMENT_PCTS[idx] ?? 0.25);
    const totalUsdEqExpr = `Inputs!G${rNum}+Inputs!H${rNum}/Inputs!D${rNum}`;
    const preSplitLossUsdEqExpr = `Inputs!K${rNum}+Inputs!L${rNum}/Inputs!D${rNum}`;
    const preSplitProfitUsdEqExpr = `MAX(0,(Inputs!G${rNum}-Inputs!I${rNum})+(Inputs!H${rNum}-Inputs!J${rNum})/Inputs!D${rNum}-(${preSplitLossUsdEqExpr}))`;

    // Compute deterministic cached values matching the exact spreadsheet formulas
    const cachedTotalIncomeUsdEq = adjIncomeUsd + (exr > 0 ? adjIncomeZig / exr : 0);
    const cachedUsdShare = isNotice58 ? 1 : cachedTotalIncomeUsdEq === 0 ? 0 : adjIncomeUsd / cachedTotalIncomeUsdEq;
    const cachedRuleBasis = isNotice58
      ? "Notice 58 fixed"
      : cachedTotalIncomeUsdEq === 0
        ? "zero_income"
        : cachedUsdShare > 0.5
          ? "Par. 1A 50:50 basis"
          : "Par. 1B Currency of trade";
    const cachedTaxableProfitUsd = res?.taxable_profit_usd ?? 0;
    const cachedTaxableProfitZig = res?.taxable_profit_zig ?? 0;
    const cachedItUsd = res?.tax_payable_usd ?? 0;
    const cachedAlUsd = res?.aids_levy_usd ?? 0;
    const cachedTotalTaxUsd = res?.total_tax_usd ?? 0;
    const cachedItZig = res?.tax_payable_zig ?? 0;
    const cachedAlZig = res?.aids_levy_zig ?? 0;
    const cachedTotalTaxZig = res?.total_tax_zig ?? 0;
    const cachedCumDueUsd = res?.cumulative_due_usd ?? 0;
    const cachedCumDueZig = res?.cumulative_due_zig ?? 0;
    const cachedNetDueUsd = res?.net_payable_usd ?? 0;
    const cachedNetDueZig = res?.net_payable_zig ?? 0;
    const cachedExcessUsd = res?.fifty_fifty_excess_usd_transferred ?? 0;
    const cachedGrossItUsd = res?.income_tax_before_credits_usd ?? (isNotice58 ? 0 : cachedTaxableProfitUsd * taxRate);
    const cachedGrossItZig = res?.income_tax_before_credits_zig ?? (isNotice58 ? 0 : cachedTaxableProfitZig * taxRate);

    wpRows.push([
      q.quarterLabel,
      q.returnDate,
      q.dueDate,
      cumPct,
      {
        formula: `IF(Inputs!S${rNum}="notice58_fixed_quarterly",1,IF((${totalUsdEqExpr})=0,0,Inputs!G${rNum}/(${totalUsdEqExpr})))`,
        cached: cachedUsdShare,
      },
      {
        formula: `IF(Inputs!S${rNum}="notice58_fixed_quarterly","Notice 58 fixed",IF((${totalUsdEqExpr})=0,"zero_income",IF(E${rNum}>0.5,"Par. 1A 50:50 basis","Par. 1B Currency of trade")))`,
        cached: cachedRuleBasis,
      },
      {
        formula: `IF(Inputs!S${rNum}="notice58_fixed_quarterly",0,IF((${totalUsdEqExpr})=0,0,IF(E${rNum}>0.5,0.5*(${preSplitProfitUsdEqExpr}),MAX(0,Inputs!G${rNum}-Inputs!I${rNum}-Inputs!K${rNum}))))`,
        cached: cachedTaxableProfitUsd,
      },
      {
        formula: `IF(Inputs!S${rNum}="notice58_fixed_quarterly",0,IF((${totalUsdEqExpr})=0,0,IF(E${rNum}>0.5,0.5*(${preSplitProfitUsdEqExpr})*Inputs!D${rNum},MAX(0,Inputs!H${rNum}-Inputs!J${rNum}-Inputs!L${rNum}))))`,
        cached: cachedTaxableProfitZig,
      },
      {
        formula: `IF(Inputs!S${rNum}="notice58_fixed_quarterly",0,MAX(0,G${rNum}*Inputs!E${rNum}-Inputs!X${rNum}-Inputs!Q${rNum}))`,
        cached: cachedItUsd,
      },
      {
        formula: `IF(Inputs!S${rNum}="notice58_fixed_quarterly",0,I${rNum}*Inputs!F${rNum})`,
        cached: cachedAlUsd,
      },
      {
        formula: `IF(Inputs!S${rNum}="notice58_fixed_quarterly",4*Inputs!T${rNum},I${rNum}+J${rNum})`,
        cached: cachedTotalTaxUsd,
      },
      {
        formula: `IF(Inputs!S${rNum}="notice58_fixed_quarterly",0,MAX(0,H${rNum}*Inputs!E${rNum}-Inputs!Y${rNum}-Inputs!R${rNum}))`,
        cached: cachedItZig,
      },
      {
        formula: `IF(Inputs!S${rNum}="notice58_fixed_quarterly",0,L${rNum}*Inputs!F${rNum})`,
        cached: cachedAlZig,
      },
      {
        formula: `IF(Inputs!S${rNum}="notice58_fixed_quarterly",0,L${rNum}+M${rNum})`,
        cached: cachedTotalTaxZig,
      },
      {
        formula: `IF(Inputs!S${rNum}="notice58_fixed_quarterly",${q.quarter}*Inputs!T${rNum},K${rNum}*D${rNum})`,
        cached: cachedCumDueUsd,
      },
      {
        formula: `IF(Inputs!S${rNum}="notice58_fixed_quarterly",0,N${rNum}*D${rNum})`,
        cached: cachedCumDueZig,
      },
      {
        formula: `IF(Inputs!S${rNum}="notice58_fixed_quarterly",MAX(0,O${rNum}-Inputs!O${rNum}),MAX(0,O${rNum}-Inputs!O${rNum}-Inputs!M${rNum}))`,
        cached: cachedNetDueUsd,
      },
      {
        formula: `IF(Inputs!S${rNum}="notice58_fixed_quarterly",0,MAX(0,P${rNum}-Inputs!P${rNum}-Inputs!N${rNum}))`,
        cached: cachedNetDueZig,
      },
      instPct,
      { formula: `Inputs!D${rNum}`, cached: exr },
      { formula: `Inputs!G${rNum}`, cached: adjIncomeUsd },
      { formula: `Inputs!H${rNum}`, cached: adjIncomeZig },
      {
        formula: `IF(Inputs!S${rNum}="50_50_basis",MAX(0,Inputs!G${rNum}-0.5*(${totalUsdEqExpr})),0)`,
        cached: cachedExcessUsd,
      },
      {
        formula: `IF(Inputs!S${rNum}="notice58_fixed_quarterly",0,G${rNum}*Inputs!E${rNum})`,
        cached: cachedGrossItUsd,
      },
      { formula: `Inputs!X${rNum}`, cached: otherCrAppliedUsd },
      { formula: `Inputs!Q${rNum}`, cached: s13cAppliedUsd },
      {
        formula: `IF(Inputs!S${rNum}="notice58_fixed_quarterly",0,H${rNum}*Inputs!E${rNum})`,
        cached: cachedGrossItZig,
      },
      { formula: `Inputs!Y${rNum}`, cached: otherCrAppliedZig },
      { formula: `Inputs!R${rNum}`, cached: s13cAppliedZig },
      { formula: `Inputs!Z${rNum}`, cached: wht.section80Usd },
      { formula: `Inputs!AB${rNum}`, cached: wht.directorsUsd },
      { formula: `Inputs!AD${rNum}`, cached: wht.otherUsd },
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
