import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import { Business, QpdCalculationOut } from "@/lib/types";
import { formatExchangeRateProvenance, money, percent } from "@/lib/format";
import { normalizeWorkingPaperMeta, type WorkingPaperMeta } from "@/lib/workingPaperMeta";
import { getTaxRules, resolveWithholdingBreakdown } from "@/lib/zimraMath";

const RETURN_DATES = ["20 March", "20 June", "20 September", "15 December"];
const DUE_DATES = ["25 March", "25 June", "25 September", "20 December"];
const INSTALMENT_PCTS = [0.1, 0.25, 0.3, 0.35];
const IS_USD = "USD" as const;
const IS_ZIG = "ZIG" as const;

const INK: [number, number, number] = [31, 26, 23]; // #1F1A17
const INK_SOFT: [number, number, number] = [107, 98, 90]; // #6B625A
const SEAL: [number, number, number] = [156, 107, 46]; // #9C6B2E - ochre gold
const LINE: [number, number, number] = [216, 207, 192]; // #D8CFC0
const PAPER: [number, number, number] = [251, 247, 240]; // #FBF7F0
const HEADER_BAND: [number, number, number] = [43, 35, 29]; // #2B231D
const GOLD_FILL: [number, number, number] = [243, 230, 204]; // #F3E6CC
const BAND_SUBTEXT: [number, number, number] = [216, 207, 192]; // #D8CFC0

function safeFileSegment(value: string): string {
  return value
    .replace(/[\\/:*?"<>|]/g, "")
    .trim()
    .replace(/\s+/g, "-");
}

export function downloadTaxSummaryPdf(
  business: Business,
  calculation: QpdCalculationOut,
  workingPaperMeta?: Partial<WorkingPaperMeta>
) {
  const wpMeta = normalizeWorkingPaperMeta(workingPaperMeta);
  const r = calculation.result_json;
  const input = calculation.input_json;
  const exchangeRate = input.exchange_rate;
  const taxRate = input.tax_rate;
  const aidsLevyRate = input.aids_levy_rate;
  const idx = Math.max(0, Math.min(3, r.quarter - 1));
  const quarterPct = r.quarter_percentage ?? INSTALMENT_PCTS[idx] ?? 0.25;

  const doc = new jsPDF({ unit: "pt", format: "a4" });
  const marginX = 40;
  const pageWidth = doc.internal.pageSize.getWidth();
  const bandHeight = 78;
  let y: number;

  // --- Header band ---
  doc.setFillColor(...HEADER_BAND);
  doc.rect(0, 0, pageWidth, bandHeight, "F");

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

  const ruleVersion = r.rule_version ?? getTaxRules(calculation.tax_year).ruleVersion;
  const generatedIso = new Date().toISOString();

  doc.setFontSize(9.5);
  doc.setFont("helvetica", "normal");
  doc.setTextColor(...BAND_SUBTEXT);
  doc.text(
    fitPdfText(
      `${wpMeta.firmName ? "Prepared with Twelve C · " : ""}QPD Provisional Tax Summary · Rule v${ruleVersion}`,
      leftMaxW
    ),
    marginX,
    50
  );

  doc.setFontSize(8.5);
  doc.setTextColor(255, 255, 255);
  doc.text(fitPdfText(business.name, rightMaxW), pageWidth - marginX, 34, { align: "right" });
  doc.setTextColor(...BAND_SUBTEXT);
  doc.text(
    fitPdfText(`Generated ${generatedIso.slice(0, 19).replace("T", " ")} UTC`, rightMaxW),
    pageWidth - marginX,
    46,
    { align: "right" }
  );
  doc.text(
    fitPdfText("Working paper — not an official ZIMRA ITF12C form", rightMaxW),
    pageWidth - marginX,
    58,
    { align: "right" }
  );

  y = bandHeight + 30;

  // --- Business / period ---
  doc.setFontSize(8.5);
  doc.setTextColor(...INK_SOFT);
  doc.setFont("helvetica", "normal");
  doc.text("Business", marginX, y);
  doc.text("Tax year / period", pageWidth / 2, y);
  doc.setFontSize(12.5);
  doc.setFont("helvetica", "bold");
  doc.setTextColor(...INK);
  doc.text(fitPdfText(business.name, pageWidth / 2 - marginX - 16), marginX, y + 15);
  doc.text(`${calculation.tax_year} · ${calculation.quarter_label}`, pageWidth / 2, y + 15);
  doc.setFont("helvetica", "normal");
  const clientMetaParts: string[] = [];
  if (wpMeta.tinNumber) clientMetaParts.push(`TIN / BP: ${wpMeta.tinNumber}`);
  if (wpMeta.clientRef) clientMetaParts.push(`Client ref: ${wpMeta.clientRef}`);
  if (clientMetaParts.length > 0) {
    doc.setFontSize(8.5);
    doc.setTextColor(...INK_SOFT);
    doc.text(clientMetaParts.join("  ·  "), marginX, y + 28);
    y += 42;
  } else {
    y += 32;
  }

  const hasAnySportsClaim =
    (r.sports_credit_opening_usd ?? input.sports_credit_brought_forward_usd ?? 0) > 0 ||
    (r.sports_credit_opening_zig ?? input.sports_credit_brought_forward_zig ?? 0) > 0 ||
    (r.sports_credit_eligible_usd ?? 0) > 0 ||
    (r.sports_credit_eligible_zig ?? 0) > 0 ||
    (r.sports_credit_applied_usd ?? 0) > 0 ||
    (r.sports_credit_applied_zig ?? 0) > 0;
  const selfReportedText =
    "SELF-REPORTED & NOT ZIMRA-VERIFIED: Recorded payments and calculation inputs are user-entered records. " +
    "Twelve C does not verify payments against a bank, TaRMS, or ZIMRA" +
    (hasAnySportsClaim
      ? ", and Section 13C sports credit claims are not verified against SRC, NSSA, or ZIMRA registries. Retain invoices, registration proof, and clearances."
      : ". Verify all figures on TaRMS before filing.");
  const bannerLines = doc.splitTextToSize(selfReportedText, pageWidth - marginX * 2 - 16);
  const bannerHeight = Math.max(28, bannerLines.length * 10 + 12);
  doc.setFillColor(...PAPER);
  doc.setDrawColor(...SEAL);
  doc.setLineWidth(0.7);
  doc.rect(marginX, y, pageWidth - marginX * 2, bannerHeight, "FD");
  doc.setFontSize(7.5);
  doc.setTextColor(...INK);
  doc.text(bannerLines, marginX + 8, y + 11);
  y += bannerHeight + 14;

  const sectionHeadStyles = {
    fontStyle: "bold" as const,
    fillColor: HEADER_BAND,
    textColor: [255, 255, 255] as [number, number, number],
    lineWidth: 0,
  };
  const bodyStyles = { fontSize: 9.5, cellPadding: 5, textColor: INK, lineColor: LINE, lineWidth: 0.4 };
  const alternateRowStyles = { fillColor: PAPER };

  const ruleModeLabel =
    r.rule_mode === "notice58_fixed_quarterly"
      ? "Public Notice 58 fixed quarterly USD (unregistered)"
      : r.rule_mode === "50_50_basis"
        ? "Par. 1A (50:50 basis · PN 17/36/58 of 2026)"
        : r.rule_mode === "currency_of_trade"
          ? "Par. 1B (Currency of trade · PN 17/36/58 of 2026)"
          : "Zero income (separated by currency)";

  const isNotice58 = r.rule_mode === "notice58_fixed_quarterly";
  const notice58PerQuarterUsd = r.schedule[0]?.usd ?? r.net_payable_usd;
  const wht = resolveWithholdingBreakdown(input);
  const rateProvenance = formatExchangeRateProvenance({
    source: input.exchange_rate_source,
    date: input.exchange_rate_date,
    origin: input.exchange_rate_origin,
  });
  const activeRateLabel = `1 USD = ${exchangeRate} ZiG${rateProvenance ? ` (${rateProvenance})` : ""}`;

  // --- Rates & Exchange Rate Header ---
  autoTable(doc, {
    startY: y,
    margin: { left: marginX, right: marginX },
    head: [["Rates, exchange rate & QPD target", "Value"]],
    body: isNotice58
      ? [
          ["Assessment basis", ruleModeLabel],
          ["Rule version", `v${ruleVersion}`],
          ["Fixed quarterly charge", money(notice58PerQuarterUsd, IS_USD)],
          ["Exchange rate (reference)", activeRateLabel],
        ]
      : [
          ["Assessment basis", ruleModeLabel],
          ["Rule version", `v${ruleVersion}`],
          ["Active exchange rate", activeRateLabel],
          ["QPD instalment & cumulative target", `QPD${r.quarter}: ${percent(quarterPct)} instalment · ${percent(r.cumulative_percentage)} cumulative`],
          ["Income tax rate", percent(taxRate, 2)],
          ["AIDS levy (on tax after credits)", percent(aidsLevyRate, 2)],
        ],
    theme: "plain",
    styles: bodyStyles,
    headStyles: sectionHeadStyles,
    alternateRowStyles,
    columnStyles: { 1: { halign: "right" } },
    didDrawPage: (data) => {
      y = data.cursor?.y ?? y;
    },
  });
  // @ts-expect-error - jspdf-autotable attaches this at runtime
  y = doc.lastAutoTable.finalY + 22;

  // --- ITF 12C Tax Computation Bridge ---
  const otherCreditsAppliedUsd = r.other_credits_applied_usd ?? 0;
  const otherCreditsAppliedZig = r.other_credits_applied_zig ?? 0;
  const sportsOpeningUsd = r.sports_credit_opening_usd ?? input.sports_credit_brought_forward_usd ?? 0;
  const sportsOpeningZig = r.sports_credit_opening_zig ?? input.sports_credit_brought_forward_zig ?? 0;
  const sportsEligibleUsd = r.sports_credit_eligible_usd ?? 0;
  const sportsEligibleZig = r.sports_credit_eligible_zig ?? 0;
  const sportsAppliedUsd = r.sports_credit_applied_usd ?? 0;
  const sportsAppliedZig = r.sports_credit_applied_zig ?? 0;
  const sportsCarriedForwardUsd = r.sports_credit_carried_forward_usd ?? 0;
  const sportsCarriedForwardZig = r.sports_credit_carried_forward_zig ?? 0;
  const sportsAddedLossUsd = r.sports_credit_added_to_assessed_loss_usd ?? 0;
  const sportsAddedLossZig = r.sports_credit_added_to_assessed_loss_zig ?? 0;

  const grossItUsd =
    r.income_tax_before_credits_usd ??
    Math.round((r.tax_payable_usd + otherCreditsAppliedUsd + sportsAppliedUsd) * 100) / 100;
  const grossItZig =
    r.income_tax_before_credits_zig ??
    Math.round((r.tax_payable_zig + otherCreditsAppliedZig + sportsAppliedZig) * 100) / 100;

  const hasOtherCredits = otherCreditsAppliedUsd > 0 || otherCreditsAppliedZig > 0;
  const hasSportsActivity =
    sportsOpeningUsd > 0 ||
    sportsOpeningZig > 0 ||
    sportsEligibleUsd > 0 ||
    sportsEligibleZig > 0 ||
    sportsAppliedUsd > 0 ||
    sportsAppliedZig > 0 ||
    sportsCarriedForwardUsd > 0 ||
    sportsCarriedForwardZig > 0 ||
    sportsAddedLossUsd > 0 ||
    sportsAddedLossZig > 0;
  const hasPreLevyCredits = hasOtherCredits || sportsAppliedUsd > 0 || sportsAppliedZig > 0;

  const origIncUsd = r.original_income_usd ?? input.usd_sales;
  const origIncZig = r.original_income_zig ?? input.zig_sales;
  const excessUsdTransferred = r.fifty_fifty_excess_usd_transferred ?? 0;

  const computationRows: string[][] = isNotice58
    ? [
        ["Fixed quarterly obligation", money(notice58PerQuarterUsd, IS_USD), "\u2014"],
        ["Annual fixed obligation (4 QPDs)", money(r.total_tax_usd, IS_USD), "\u2014"],
        [`Cumulative obligation through Q${r.quarter}`, money(r.cumulative_due_usd, IS_USD), "\u2014"],
        ["Less confirmed prior QPDs paid", money(r.previous_paid_usd, IS_USD), "\u2014"],
      ]
    : [
        ["Original income (after exempt & recoupments)", money(origIncUsd, IS_USD), money(origIncZig, IS_ZIG)],
        ...(r.rule_mode === "50_50_basis" && excessUsdTransferred > 0.01
          ? [[
              `Par. 1A 50:50 pool transfer (@ ${exchangeRate} ZiG/USD)`,
              `-${money(excessUsdTransferred, IS_USD)}`,
              `+${money(Math.round(excessUsdTransferred * exchangeRate * 100) / 100, IS_ZIG)}`,
            ]]
          : []),
        ["Adjusted income (tax pool)", money(r.adjusted_income_usd, IS_USD), money(r.adjusted_income_zig, IS_ZIG)],
        ["Less allowable deductions & allowances", money(r.adjusted_deductions_usd, IS_USD), money(r.adjusted_deductions_zig, IS_ZIG)],
        ...(input.assessed_loss_usd > 0 || input.assessed_loss_zig > 0
          ? [["Less assessed loss brought forward", money(input.assessed_loss_usd, IS_USD), money(input.assessed_loss_zig, IS_ZIG)]]
          : []),
        ["Estimated annual taxable profit", money(r.taxable_profit_usd, IS_USD), money(r.taxable_profit_zig, IS_ZIG)],
        ...(hasPreLevyCredits
          ? [["Gross income tax (before credits)", money(grossItUsd, IS_USD), money(grossItZig, IS_ZIG)]]
          : []),
        ...(hasOtherCredits
          ? [["Less other eligible tax credits & DTR", money(otherCreditsAppliedUsd, IS_USD), money(otherCreditsAppliedZig, IS_ZIG)]]
          : []),
        ...(sportsAppliedUsd > 0 || sportsAppliedZig > 0
          ? [["Less Section 13C sports credit applied (requires evidence review)", money(sportsAppliedUsd, IS_USD), money(sportsAppliedZig, IS_ZIG)]]
          : []),
        [
          hasPreLevyCredits ? "Net income tax after credits" : "Income tax on taxable profit",
          money(r.tax_payable_usd, IS_USD),
          money(r.tax_payable_zig, IS_ZIG),
        ],
        ["AIDS levy (3% on tax after credits)", money(r.aids_levy_usd, IS_USD), money(r.aids_levy_zig, IS_ZIG)],
        ["Total tax chargeable (annual)", money(r.total_tax_usd, IS_USD), money(r.total_tax_zig, IS_ZIG)],
        [`Cumulative QPD${r.quarter} target (${percent(r.cumulative_percentage)} cum.)`, money(r.cumulative_due_usd, IS_USD), money(r.cumulative_due_zig, IS_ZIG)],
        ["Less confirmed prior QPDs paid", money(r.previous_paid_usd, IS_USD), money(r.previous_paid_zig, IS_ZIG)],
        ...(wht.section80Usd > 0 || wht.section80Zig > 0
          ? [["Less contract WHT prepayment (Sec. 80)", money(wht.section80Usd, IS_USD), money(wht.section80Zig, IS_ZIG)]]
          : []),
        ...(wht.directorsUsd > 0 || wht.directorsZig > 0
          ? [["Less directors' fees WHT prepayment", money(wht.directorsUsd, IS_USD), money(wht.directorsZig, IS_ZIG)]]
          : []),
        ...(wht.otherUsd > 0 || wht.otherZig > 0
          ? [["Less other creditable WHT prepayment", money(wht.otherUsd, IS_USD), money(wht.otherZig, IS_ZIG)]]
          : []),
      ];

  autoTable(doc, {
    startY: y,
    margin: { left: marginX, right: marginX },
    head: [[isNotice58 ? "Public Notice 58 obligation (USD only)" : "ITF 12C tax computation bridge", "USD", "ZiG"]],
    body: computationRows,
    foot: [["Final net payable now", money(r.net_payable_usd, IS_USD), isNotice58 ? "\u2014" : money(r.net_payable_zig, IS_ZIG)]],
    theme: "plain",
    styles: bodyStyles,
    headStyles: sectionHeadStyles,
    alternateRowStyles,
    footStyles: { fontStyle: "bold", textColor: INK, lineWidth: { top: 0.6 }, lineColor: SEAL, fillColor: GOLD_FILL },
    columnStyles: { 1: { halign: "right" }, 2: { halign: "right" } },
  });
  // @ts-expect-error - jspdf-autotable attaches this at runtime
  y = doc.lastAutoTable.finalY + 20;

  if (!isNotice58 && hasSportsActivity) {
    const ledgerRows: string[][] = [
      ["Opening Section 13C credit b/f", money(sportsOpeningUsd, IS_USD), money(sportsOpeningZig, IS_ZIG)],
      ["Current-year qualifying spend (US$10,000 cap)", money(sportsEligibleUsd, IS_USD), money(sportsEligibleZig, IS_ZIG)],
      ["Applied against current-year income tax", money(sportsAppliedUsd, IS_USD), money(sportsAppliedZig, IS_ZIG)],
      ["Closing Section 13C credit c/f", money(sportsCarriedForwardUsd, IS_USD), money(sportsCarriedForwardZig, IS_ZIG)],
      ["Added to assessed loss (loss year)", money(sportsAddedLossUsd, IS_USD), money(sportsAddedLossZig, IS_ZIG)],
    ];
    if (sportsEligibleZig > 0 && input.sports_exchange_rate_source) {
      ledgerRows.push(["ZiG conversion rate source", input.sports_exchange_rate_source, "Requires evidence review"]);
    } else {
      ledgerRows.push(["Verification status", "Requires supporting evidence review", "NSSA & tax clearance req."]);
    }
    if (input.sports_evidence_reference) {
      ledgerRows.push(["Supporting evidence reference", input.sports_evidence_reference, "\u2014"]);
    }
    autoTable(doc, {
      startY: y,
      margin: { left: marginX, right: marginX },
      head: [["Section 13C sports credit carry-forward ledger", "USD", "ZiG"]],
      body: ledgerRows,
      theme: "plain",
      styles: { ...bodyStyles, fontSize: 8.5 },
      headStyles: sectionHeadStyles,
      alternateRowStyles,
      columnStyles: { 1: { halign: "right" }, 2: { halign: "right" } },
    });
    // @ts-expect-error - jspdf-autotable attaches this at runtime
    y = doc.lastAutoTable.finalY + 20;
  }

  // --- QPD schedule ---
  const taxRatio =
    r.total_tax_usd > 0
      ? r.tax_payable_usd / r.total_tax_usd
      : r.total_tax_zig > 0
        ? r.tax_payable_zig / r.total_tax_zig
        : 1 / (1 + aidsLevyRate);

  const scheduleRows = r.schedule.map((inst, i) => {
    const usdBalance = inst.usd_balance ?? inst.usd - (inst.usd_paid ?? 0);
    const zigBalance = inst.zig_balance ?? inst.zig - (inst.zig_paid ?? 0);
    const paid = isNotice58 ? usdBalance <= 0.01 : usdBalance <= 0.01 && zigBalance <= 0.01;
    const retDate = inst.return_date ?? RETURN_DATES[i] ?? "";
    const payDate = DUE_DATES[i] ?? inst.label;
    const itUsd = inst.income_tax_usd ?? Math.round(inst.usd * taxRatio * 100) / 100;
    const alUsd = inst.aids_levy_usd ?? Math.max(0, Math.round((inst.usd - itUsd) * 100) / 100);
    const itZig = inst.income_tax_zig ?? Math.round(inst.zig * taxRatio * 100) / 100;
    const alZig = inst.aids_levy_zig ?? Math.max(0, Math.round((inst.zig - itZig) * 100) / 100);
    return [
      `Q${i + 1}`,
      `Ret ${retDate}\nPay ${payDate}`,
      `${Math.round(inst.percentage * 100)}%`,
      isNotice58
        ? money(inst.usd, IS_USD)
        : `${money(inst.usd, IS_USD)}\n(IT ${money(itUsd, IS_USD)} + AL ${money(alUsd, IS_USD)})`,
      isNotice58
        ? "\u2014"
        : `${money(inst.zig, IS_ZIG)}\n(IT ${money(itZig, IS_ZIG)} + AL ${money(alZig, IS_ZIG)})`,
      paid
        ? inst.usd <= 0.01 && inst.zig <= 0.01
          ? "Nil"
          : "Paid"
        : isNotice58
          ? money(usdBalance, IS_USD)
          : `${money(usdBalance, IS_USD)} / ${money(zigBalance, IS_ZIG)}`,
    ];
  });

  autoTable(doc, {
    startY: y,
    margin: { left: marginX, right: marginX },
    head: [[
      "QPD",
      "Return / Pay",
      isNotice58 ? "Share" : "%",
      isNotice58 ? "Fixed USD" : "USD (IT + AL)",
      isNotice58 ? "ZiG" : "ZiG (IT + AL)",
      "Balance",
    ]],
    body: scheduleRows,
    theme: "plain",
    styles: { ...bodyStyles, fontSize: 8.5 },
    headStyles: sectionHeadStyles,
    alternateRowStyles,
    columnStyles: {
      2: { halign: "right" },
      3: { halign: "right" },
      4: { halign: "right" },
      5: { halign: "right" },
    },
  });
  // @ts-expect-error - jspdf-autotable attaches this at runtime
  y = doc.lastAutoTable.finalY + 28;

  // --- Disclaimer ---
  doc.setDrawColor(...LINE);
  doc.setLineWidth(0.6);
  doc.line(marginX, y - 12, pageWidth - marginX, y - 12);
  doc.setFontSize(8);
  doc.setTextColor(...INK_SOFT);
  const refsSummary: string[] = [];
  if (input.withholding_credit_reference) {
    refsSummary.push(`WHT Ref: ${input.withholding_credit_reference}`);
  }
  if (input.other_tax_credit_reference) {
    refsSummary.push(`Other Credit Ref: ${input.other_tax_credit_reference}`);
  }
  if (input.sports_evidence_reference) {
    refsSummary.push(`13C Evidence Ref: ${input.sports_evidence_reference}`);
  }
  const refsLine = refsSummary.length > 0 ? ` Supporting references: ${refsSummary.join(" · ")}.` : "";
  const disclaimer =
    "Working paper — not an official ZIMRA ITF12C form. " +
    "Twelve C is an independent calculator and is not affiliated with the Zimbabwe Revenue Authority (ZIMRA) or TaRMS. " +
    `Rule v${ruleVersion} · Generated ${generatedIso}.${refsLine} ` +
    "Verify all figures against ZIMRA's TaRMS portal, or with a registered tax practitioner, before filing or making payment.";
  const wrapped = doc.splitTextToSize(disclaimer, pageWidth - marginX * 2);
  const pageHeight = doc.internal.pageSize.getHeight();
  if (y + wrapped.length * 10 > pageHeight - 78) {
    doc.addPage();
    y = 48;
  }
  doc.text(wrapped, marginX, y);
  y += wrapped.length * 10 + 18;

  // --- Sign-off block ---
  if (y + 38 > pageHeight - 36) {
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
    styles: { fontSize: 8.5, cellPadding: 5, textColor: INK, lineColor: LINE, lineWidth: { bottom: 0.5 } },
    headStyles: { fontStyle: "bold", fillColor: PAPER, textColor: INK_SOFT, fontSize: 7.5 },
  });

  const pageCount = doc.getNumberOfPages();
  const statutoryFooter =
    calculation.tax_year === 2026
      ? "ITA s72 · PN 17/36/58 of 2026 · SI 81/2025"
      : calculation.tax_year > 2026
        ? "ITA s72 · 2026.2 rules carried forward"
        : calculation.tax_year < 2025
          ? "ITA s72 · 2025.1 baseline carried forward"
          : `ITA s72 · ${calculation.tax_year} rules`;
  for (let p = 1; p <= pageCount; p += 1) {
    doc.setPage(p);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7);
    doc.setTextColor(...INK_SOFT);
    doc.text(
      `Twelve C · W1–W4 Working Papers · ${calculation.tax_year} · Rule v${ruleVersion} · ${statutoryFooter} · Self-reported, not ZIMRA-verified`,
      marginX,
      pageHeight - 18
    );
    doc.text(`Page ${p} of ${pageCount}`, pageWidth - marginX, pageHeight - 18, { align: "right" });
  }

  const filename = `Twelve-C-${safeFileSegment(business.name)}-${calculation.tax_year}-${safeFileSegment(
    calculation.quarter_label
  )}.pdf`;
  doc.save(filename);
}
