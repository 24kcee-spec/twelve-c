"""
Working Papers Excel export - a downloadable .xlsx built from a business's
own saved QPD calculations, with the B/C/D/E steps written as LIVE Excel
formulas (not pasted values), in the same style as the platform's own
teaching workbook (`Twelve_C_QPD_Working_Papers.xlsx`).
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.worksheet import Worksheet

QUARTER_COLUMNS = ["C", "D", "E", "F"]  # Q1..Q4, one column each, on both sheets

# --- Ledger palette (matches the product's own design tokens) ---
_INK = "1F1A17"
_PAPER = "FBF7F0"
_SEAL = "9C6B2E"  # ochre gold
_LINE = "D8CFC0"
_GREEN_FILL = "E7EFE3"   # pulled-from-calculation inputs
_GOLD_FILL = "F3E6CC"    # headline figures
_HEADER_FILL = "2B231D"  # near-black header band
_GREY_TEXT = "6B625A"

_FONT_HEAD = Font(name="Georgia", size=16, bold=True, color="FFFFFF")
_FONT_SUBHEAD = Font(name="Calibri", size=10, color="D8CFC0")
_FONT_SECTION = Font(name="Calibri", size=11, bold=True, color=_INK)
_FONT_LABEL = Font(name="Calibri", size=10, color=_INK)
_FONT_LABEL_FAINT = Font(name="Calibri", size=9, italic=True, color=_GREY_TEXT)
_FONT_VALUE = Font(name="Consolas", size=10, color=_INK)
_FONT_VALUE_BOLD = Font(name="Consolas", size=10, bold=True, color=_INK)
_FONT_QHEAD = Font(name="Calibri", size=10, bold=True, color="FFFFFF")

_FILL_HEADER = PatternFill("solid", fgColor=_HEADER_FILL)
_FILL_GREEN = PatternFill("solid", fgColor=_GREEN_FILL)
_FILL_GOLD = PatternFill("solid", fgColor=_GOLD_FILL)
_THIN = Side(style="thin", color=_LINE)
_BORDER_BOTTOM = Border(bottom=_THIN)

USD_FMT = '"$"#,##0.00;[RED]-"$"#,##0.00'
ZIG_FMT = '#,##0.00 "ZiG";[RED]-#,##0.00 "ZiG"'
PCT_FMT = "0.0%"
RATE_FMT = "0.00"


@dataclass
class QuarterExportData:
    quarter: int
    quarter_label: str
    due_date: str
    has_calculation: bool
    input: dict = field(default_factory=dict)
    result: dict = field(default_factory=dict)
    actual_usd_paid: float | None = None
    actual_zig_paid: float | None = None
    payment_confirmed_at: datetime | None = None


def _safe_text(value: object) -> str:
    if value is None:
        return ""
    text = str(value)
    if text and text[0] in ("=", "+", "-", "@", "\t", "\r"):
        return f"'{text}"
    return text


def _set(ws: Worksheet, cell: str, value, font=_FONT_VALUE, fmt: str | None = None, fill=None, align=None):
    c = ws[cell]
    c.value = value
    c.font = font
    if fmt:
        c.number_format = fmt
    if fill:
        c.fill = fill
    if align:
        c.alignment = align
    return c


def _label(ws: Worksheet, row: int, text: str, *, faint: bool = False, indent: int = 0):
    c = ws[f"B{row}"]
    c.value = text
    c.font = _FONT_LABEL_FAINT if faint else _FONT_LABEL
    c.alignment = Alignment(indent=indent)


def _section(ws: Worksheet, row: int, text: str):
    ws.merge_cells(f"B{row}:F{row}")
    c = ws[f"B{row}"]
    c.value = text
    c.font = _FONT_SECTION
    c.fill = _FILL_GOLD
    for col in ("B", "C", "D", "E", "F"):
        ws[f"{col}{row}"].fill = _FILL_GOLD


def _cumulative_pct(quarter: int) -> float:
    return {1: 0.10, 2: 0.35, 3: 0.65, 4: 1.00}[quarter]


def _quarter_pct(quarter: int) -> float:
    return {1: 0.10, 2: 0.25, 3: 0.30, 4: 0.35}[quarter]


def _resolve_wht_totals(i: dict) -> tuple[float, float, float, float, float, float, float, float]:
    s80_u = float(i.get("withholding_section80_usd") or 0)
    s80_z = float(i.get("withholding_section80_zig") or 0)
    dir_u = float(i.get("withholding_directors_fees_usd") or 0)
    dir_z = float(i.get("withholding_directors_fees_zig") or 0)
    oth_u_raw = float(i.get("withholding_other_usd") or 0)
    oth_z_raw = float(i.get("withholding_other_zig") or 0)
    leg_u = float(i.get("withholding_credits_usd") or 0)
    leg_z = float(i.get("withholding_credits_zig") or 0)

    has_split_u = any(
        i.get(k) is not None
        for k in ("withholding_section80_usd", "withholding_directors_fees_usd", "withholding_other_usd")
    )
    split_u_sum = s80_u + dir_u + oth_u_raw
    use_split_u = has_split_u and (split_u_sum > 0 or leg_u == 0)

    has_split_z = any(
        i.get(k) is not None
        for k in ("withholding_section80_zig", "withholding_directors_fees_zig", "withholding_other_zig")
    )
    split_z_sum = s80_z + dir_z + oth_z_raw
    use_split_z = has_split_z and (split_z_sum > 0 or leg_z == 0)

    return (
        s80_u if use_split_u else 0.0,
        s80_z if use_split_z else 0.0,
        dir_u if use_split_u else 0.0,
        dir_z if use_split_z else 0.0,
        oth_u_raw if use_split_u else leg_u,
        oth_z_raw if use_split_z else leg_z,
        split_u_sum if use_split_u else leg_u,
        split_z_sum if use_split_z else leg_z,
    )


def _banner(ws: Worksheet, title: str, subtitle: str, width: int = 6):
    ws.merge_cells(f"A1:{get_column_letter(width)}1")
    ws.merge_cells(f"A2:{get_column_letter(width)}2")
    ws.row_dimensions[1].height = 30
    for col in range(1, width + 1):
        ws[f"{get_column_letter(col)}1"].fill = _FILL_HEADER
        ws[f"{get_column_letter(col)}2"].fill = _FILL_HEADER
    _set(ws, "A1", title, font=_FONT_HEAD, fill=_FILL_HEADER)
    _set(ws, "A2", subtitle, font=_FONT_SUBHEAD, fill=_FILL_HEADER)


def _clean_meta(meta: dict | None) -> dict[str, str]:
    raw = meta or {}
    out: dict[str, str] = {}
    for key, limit in (
        ("firm_name", 120),
        ("tin_number", 60),
        ("client_ref", 60),
        ("prepared_by", 120),
        ("reviewed_by", 120),
    ):
        val = str(raw.get(key) or "")
        val = " ".join(part for part in val.split() if part)
        val = "".join(c for c in val if ord(c) >= 32 and ord(c) != 127)[:limit]
        out[key] = _safe_text(val) if val else ""
    return out


def _read_me_sheet(
    wb: Workbook,
    business_name: str,
    tax_year: int,
    generated_on: str,
    rule_version: str,
    meta: dict[str, str] | None = None,
) -> None:
    ws = wb.create_sheet("Read Me")
    ws.sheet_view.showGridLines = False
    for col, w in zip("ABCDEF", (3, 34, 20, 20, 20, 20)):
        ws.column_dimensions[col].width = w

    m = meta or {}
    safe_business = _safe_text(business_name)
    banner_title = m.get("firm_name") or "Twelve C"
    _banner(ws, banner_title, f"QPD Working Papers \u2014 {safe_business} \u2014 {tax_year} \u00b7 Rule v{rule_version}")

    details_parts: list[str] = []
    if m.get("firm_name"):
        details_parts.append(f"Practice: {m['firm_name']}")
    if m.get("tin_number"):
        details_parts.append(f"TIN / BP: {m['tin_number']}")
    if m.get("client_ref"):
        details_parts.append(f"Client ref: {m['client_ref']}")
    if m.get("prepared_by"):
        details_parts.append(f"Prepared by: {m['prepared_by']}")
    if m.get("reviewed_by"):
        details_parts.append(f"Reviewed by: {m['reviewed_by']}")
    if m.get("prepared_by") or m.get("reviewed_by"):
        details_parts.append(f"Sign-off date: {generated_on[:10]}")

    rows = [
        ("", ""),
        *((("Practice & sign-off details", "  \u00b7  ".join(details_parts)),) if details_parts else ()),
        ("Working paper notice",
         "Working paper \u2014 not an official ZIMRA ITF12C form. Generated by Twelve C (Rule "
         f"v{rule_version}, {generated_on}). Verify all figures on TaRMS before filing."),
        ("What a QPD is",
         "Quarterly Payment Date: ZIMRA provisional tax due on 25 March, 25 June, "
         "25 September and 20 December (returns due 20 March, 20 June, 20 September, 15 December)."),
        ("ITF 12C Tax Sequence",
         "Taxable profit yields gross income tax, followed by pre-levy tax credits & DTR, "
         "Section 13C qualifying sports credit (with carry-forward/loss tracking), net income tax "
         "after credits, 3% AIDS levy on net tax, cumulative QPD share, and WHT prepayments "
         "(Section 80, directors' fees, and other WHT)."),
        ("Two currencies",
         "USD and ZiG are worked as separate legs and never netted. Under Public Notices 17, 36 & 58 "
         "of 2026, if estimated foreign-currency income exceeds 50%, the 50/50 basis applies (assessed "
         "losses reduce the pre-split base). At 50% or less, each currency is taxed in the currency of trade."),
        ("Cumulative & Instalment Shares",
         "Cumulative targets are 10%, 35%, 65%, 100% (corresponding to 10%, 25%, 30%, 35% quarterly "
         "instalments). Each quarter re-estimates the year, applies the cumulative share, and subtracts "
         "confirmed prior QPD payments and creditable WHT prepayments."),
        ("Where the annual sales estimate comes from",
         "The \"Annual sales estimate\" row on the Inputs sheet is the figure this business "
         "confirmed on Twelve C's New Calculation page for that quarter. It is a PULLED figure here, "
         "coloured green \u2014 everything below it on the Working Papers sheet is a live formula."),
        ("Colour code",
         "Green = pulled from this business's saved calculation. Black = calculated by an "
         "Excel formula on this sheet. Gold = a headline figure (net payable this quarter)."),
        ("Self-reported verification status",
         "Payments recorded and calculation inputs are user-entered records. Twelve C does not verify payments "
         "against a bank, TaRMS, or ZIMRA, and Section 13C sports credit claims are not verified against SRC, "
         "NSSA, or ZIMRA registries. Retain supporting invoices, registration proof, and clearances."),
        ("Workpaper index (W1\u2013W4)",
         f"Rule v{rule_version} ({tax_year}): W1 Tax computation \u00b7 W2 Currency split (Par. 1A 50:50 vs "
         "Par. 1B Currency of trade) \u00b7 W3 QPD schedule (10/25/30/35%) \u00b7 W4 TaRMS preparation."),
        ("Not affiliated with ZIMRA / TaRMS",
         "Working paper \u2014 not an official ZIMRA ITF12C form. This workbook is an independent working-papers record generated by Twelve C. "
         "Verify all rates, exchange rates, and Section 13C supporting evidence on TaRMS before filing."),
    ]
    r = 4
    for label, body in rows:
        if not label and not body:
            r += 1
            continue
        _set(ws, f"B{r}", label, font=_FONT_SECTION)
        ws.merge_cells(f"B{r+1}:F{r+1}")
        _set(ws, f"B{r+1}", body, font=_FONT_LABEL)
        ws[f"B{r+1}"].alignment = Alignment(wrap_text=True, vertical="top")
        ws.row_dimensions[r + 1].height = 34
        r += 3

    r += 1
    ws.merge_cells(f"B{r}:F{r}")
    _set(
        ws,
        f"B{r}",
        f"Generated by Twelve C on {generated_on}. Independent working-papers record — not affiliated with ZIMRA or TaRMS.",
        font=_FONT_LABEL_FAINT,
    )
    ws[f"B{r}"].alignment = Alignment(wrap_text=True, vertical="top")
    ws.row_dimensions[r].height = 30


def _quarter_headers(ws: Worksheet, quarters: list[QuarterExportData], header_row: int) -> None:
    _set(ws, f"B{header_row}", "", font=_FONT_QHEAD, fill=_FILL_HEADER)
    ws[f"B{header_row}"].fill = _FILL_HEADER
    for col, q in zip(QUARTER_COLUMNS, quarters):
        label = f"{_safe_text(q.quarter_label or f'Q{q.quarter}')} \u2014 due {q.due_date}"
        if not q.has_calculation:
            label += "  (not yet calculated)"
        _set(ws, f"{col}{header_row}", label, font=_FONT_QHEAD, fill=_FILL_HEADER)
        ws[f"{col}{header_row}"].alignment = Alignment(wrap_text=True, vertical="center")
    ws.row_dimensions[header_row].height = 30


def _inputs_sheet(wb: Workbook, business_name: str, tax_year: int, quarters: list[QuarterExportData]) -> dict[str, int]:
    ws = wb.create_sheet("Inputs")
    ws.sheet_view.showGridLines = False
    ws.column_dimensions["A"].width = 2
    ws.column_dimensions["B"].width = 48
    for col in QUARTER_COLUMNS:
        ws.column_dimensions[col].width = 24

    rows: dict[str, int] = {}
    r = 1
    _quarter_headers(ws, quarters, r)
    r += 2

    def add(key: str, text: str, *, section: str | None = None, faint: bool = False):
        nonlocal r
        if section:
            _section(ws, r, section)
            r += 1
        _label(ws, r, text, faint=faint)
        rows[key] = r
        r += 1

    add("exchange_rate", "Exchange rate (ZiG per 1 USD)", section="Rates and constants")
    add("exchange_rate_source", "Exchange rate source (optional)", faint=True)
    add("exchange_rate_date", "Exchange rate date (optional)", faint=True)
    add("exchange_rate_origin", "Exchange rate origin (optional)", faint=True)
    add("tax_rate", "Corporate income tax rate")
    add("aids_levy_rate", "AIDS levy (on tax payable after credits)")
    add("quarter_pct", "Instalment % for this QPD")
    add("cumulative_pct", "Cumulative % of the year's tax due by this date")
    r += 1

    add("sales_usd", "ANNUAL SALES ESTIMATE \u2014 USD", section="Annual sales estimate (pulled from Twelve C)")
    add("sales_zig", "ANNUAL SALES ESTIMATE \u2014 ZiG")
    r += 1

    add("cos_usd", "Cost of sales \u2014 USD", section="Annual expense estimates \u2014 USD")
    add("sal_usd", "Salaries and wages \u2014 USD")
    add("oth_usd", "Other allowable expenses \u2014 USD")
    add("cap_usd", "Capital allowances \u2014 USD")
    r += 1

    add("cos_zig", "Cost of sales \u2014 ZiG", section="Annual expense estimates \u2014 ZiG")
    add("sal_zig", "Salaries and wages \u2014 ZiG")
    add("oth_zig", "Other allowable expenses \u2014 ZiG")
    add("cap_zig", "Capital allowances \u2014 ZiG")
    r += 1

    add("addback_usd", "Non-deductible add-backs (in other exp.) \u2014 USD", section="Adjustments, pre-levy credits & Section 13C")
    add("addback_zig", "Non-deductible add-backs (in other exp.) \u2014 ZiG")
    add("recoup_usd", "Taxable recoupments \u2014 USD")
    add("recoup_zig", "Taxable recoupments \u2014 ZiG")
    add("exempt_usd", "Exempt / non-taxable income \u2014 USD")
    add("exempt_zig", "Exempt / non-taxable income \u2014 ZiG")
    add("fin_scrap_usd", "Finance costs & scrapping allowance \u2014 USD")
    add("fin_scrap_zig", "Finance costs & scrapping allowance \u2014 ZiG")
    add("loss_usd", "Assessed loss brought forward \u2014 USD")
    add("loss_zig", "Assessed loss brought forward \u2014 ZiG")
    add("other_credits_usd", "Other eligible tax credits & DTR \u2014 USD")
    add("other_credits_zig", "Other eligible tax credits & DTR \u2014 ZiG")
    add("other_credits_ref", "Other tax credits / DTR reference")
    add("sports_bf_usd", "Section 13C credit brought forward \u2014 USD")
    add("sports_bf_zig", "Section 13C credit brought forward \u2014 ZiG")
    add("sports_credit_usd", "Section 13C eligible current spend \u2014 USD")
    add("sports_credit_zig", "Section 13C eligible current spend \u2014 ZiG")
    add("sports_evidence_ref", "Section 13C supporting evidence reference")
    add("sports_rate_source", "Section 13C ZiG conversion rate source")
    add("rule_version", "Calculation rule version")
    add("rule_mode", "Rule mode")
    add("fixed_qpd_usd", "Public Notice 58 fixed quarterly tax \u2014 USD")
    r += 1

    add("wht_sec80_usd", "Contract WHT prepayment (Sec. 80) \u2014 USD", section="Withholding tax prepayments & payments")
    add("wht_sec80_zig", "Contract WHT prepayment (Sec. 80) \u2014 ZiG")
    add("wht_dir_usd", "Directors' fees WHT prepayment \u2014 USD")
    add("wht_dir_zig", "Directors' fees WHT prepayment \u2014 ZiG")
    add("wht_other_usd", "Other creditable WHT prepayment \u2014 USD")
    add("wht_other_zig", "Other creditable WHT prepayment \u2014 ZiG")
    add("wht_usd", "Total withholding tax prepayments \u2014 USD")
    add("wht_zig", "Total withholding tax prepayments \u2014 ZiG")
    add("wht_reference", "Withholding tax certificate / statement reference")
    add("prev_paid_usd", "Paid at earlier QPDs this year (cumulative) \u2014 USD")
    add("prev_paid_zig", "Paid at earlier QPDs this year (cumulative) \u2014 ZiG")
    add("actual_paid_usd", "Actually paid on THIS QPD \u2014 USD")
    add("actual_paid_zig", "Actually paid on THIS QPD \u2014 ZiG")

    for col, q in zip(QUARTER_COLUMNS, quarters):
        i = q.input or {}
        res = q.result or {}
        usd_exp = i.get("usd_expenses") or {}
        zig_exp = i.get("zig_expenses") or {}
        usd_adj = i.get("usd_adjustments") or {}
        zig_adj = i.get("zig_adjustments") or {}

        def put(row_key: str, value, fmt: str):
            cell = f"{col}{rows[row_key]}"
            _set(ws, cell, value if value is not None else 0, fmt=fmt, fill=_FILL_GREEN)

        put("exchange_rate", i.get("exchange_rate"), RATE_FMT)
        put("exchange_rate_source", _safe_text(i.get("exchange_rate_source") or ""), "@")
        put("exchange_rate_date", _safe_text(i.get("exchange_rate_date") or ""), "@")
        raw_origin = i.get("exchange_rate_origin")
        origin_label = "Retrieved" if raw_origin == "retrieved" else ("User-entered" if raw_origin == "user_entered" else "")
        put("exchange_rate_origin", origin_label, "@")
        put("tax_rate", i.get("tax_rate"), PCT_FMT)
        put("aids_levy_rate", i.get("aids_levy_rate"), PCT_FMT)
        put("quarter_pct", res.get("quarter_percentage") or _quarter_pct(q.quarter), PCT_FMT)
        put("cumulative_pct", _cumulative_pct(q.quarter), PCT_FMT)

        put("sales_usd", i.get("usd_sales"), USD_FMT)
        put("sales_zig", i.get("zig_sales"), ZIG_FMT)

        put("cos_usd", usd_exp.get("cost_of_sales"), USD_FMT)
        put("sal_usd", usd_exp.get("salaries"), USD_FMT)
        put("oth_usd", usd_exp.get("other_expenses"), USD_FMT)
        put("cap_usd", usd_exp.get("capital_allowances"), USD_FMT)

        put("cos_zig", zig_exp.get("cost_of_sales"), ZIG_FMT)
        put("sal_zig", zig_exp.get("salaries"), ZIG_FMT)
        put("oth_zig", zig_exp.get("other_expenses"), ZIG_FMT)
        put("cap_zig", zig_exp.get("capital_allowances"), ZIG_FMT)

        addback_usd = (
            float(usd_adj.get("depreciation") or 0)
            + float(usd_adj.get("unapproved_donations") or 0)
            + float(usd_adj.get("entertainment") or 0)
            + float(usd_adj.get("fines_penalties") or 0)
        )
        addback_zig = (
            float(zig_adj.get("depreciation") or 0)
            + float(zig_adj.get("unapproved_donations") or 0)
            + float(zig_adj.get("entertainment") or 0)
            + float(zig_adj.get("fines_penalties") or 0)
        )
        fin_scrap_usd = float(usd_adj.get("finance_costs") or 0) + float(usd_adj.get("scrapping_allowance") or 0)
        fin_scrap_zig = float(zig_adj.get("finance_costs") or 0) + float(zig_adj.get("scrapping_allowance") or 0)

        put("addback_usd", addback_usd, USD_FMT)
        put("addback_zig", addback_zig, ZIG_FMT)
        put("recoup_usd", usd_adj.get("recoupments") or 0, USD_FMT)
        put("recoup_zig", zig_adj.get("recoupments") or 0, ZIG_FMT)
        put("exempt_usd", usd_adj.get("exempt_income") or 0, USD_FMT)
        put("exempt_zig", zig_adj.get("exempt_income") or 0, ZIG_FMT)
        put("fin_scrap_usd", fin_scrap_usd, USD_FMT)
        put("fin_scrap_zig", fin_scrap_zig, ZIG_FMT)

        put("loss_usd", i.get("assessed_loss_usd"), USD_FMT)
        put("loss_zig", i.get("assessed_loss_zig"), ZIG_FMT)
        put("other_credits_usd", i.get("other_tax_credits_usd") or 0, USD_FMT)
        put("other_credits_zig", i.get("other_tax_credits_zig") or 0, ZIG_FMT)
        put("other_credits_ref", _safe_text(i.get("other_tax_credit_reference") or ""), "@")
        put("sports_bf_usd", res.get("sports_credit_opening_usd", i.get("sports_credit_brought_forward_usd") or 0), USD_FMT)
        put("sports_bf_zig", res.get("sports_credit_opening_zig", i.get("sports_credit_brought_forward_zig") or 0), ZIG_FMT)
        put("sports_credit_usd", res.get("sports_credit_eligible_usd", i.get("sports_expenditure_credit_usd") or 0), USD_FMT)
        put("sports_credit_zig", res.get("sports_credit_eligible_zig", i.get("sports_expenditure_credit_zig") or 0), ZIG_FMT)
        put("sports_evidence_ref", _safe_text(i.get("sports_evidence_reference") or ""), "@")
        put("sports_rate_source", _safe_text(i.get("sports_exchange_rate_source") or ""), "@")
        put("rule_version", _safe_text(res.get("rule_version") or ""), "@")
        rule_mode = str(res.get("rule_mode") or "")
        fixed_q_usd = float(res.get("total_tax_usd") or 0) / 4.0 if rule_mode == "notice58_fixed_quarterly" else 0.0
        put("rule_mode", _safe_text(rule_mode), "@")
        put("fixed_qpd_usd", fixed_q_usd, USD_FMT)

        s80_u, s80_z, dir_u, dir_z, oth_u, oth_z, tot_u, tot_z = _resolve_wht_totals(i)
        put("wht_sec80_usd", s80_u, USD_FMT)
        put("wht_sec80_zig", s80_z, ZIG_FMT)
        put("wht_dir_usd", dir_u, USD_FMT)
        put("wht_dir_zig", dir_z, ZIG_FMT)
        put("wht_other_usd", oth_u, USD_FMT)
        put("wht_other_zig", oth_z, ZIG_FMT)
        put("wht_usd", tot_u, USD_FMT)
        put("wht_zig", tot_z, ZIG_FMT)
        put("wht_reference", _safe_text(i.get("withholding_credit_reference") or ""), "@")

        put("prev_paid_usd", i.get("previous_qpds_paid_usd"), USD_FMT)
        put("prev_paid_zig", i.get("previous_qpds_paid_zig"), ZIG_FMT)
        put("actual_paid_usd", q.actual_usd_paid if q.has_calculation else None, USD_FMT)
        put("actual_paid_zig", q.actual_zig_paid if q.has_calculation else None, ZIG_FMT)

        if not q.has_calculation:
            for row_key in rows:
                ws[f"{col}{rows[row_key]}"].font = _FONT_LABEL_FAINT

    ws.freeze_panes = "C4"
    return rows


def _working_papers_sheet(
    wb: Workbook, quarters: list[QuarterExportData], inputs_rows: dict[str, int]
) -> None:
    ws = wb.create_sheet("Working Papers")
    ws.sheet_view.showGridLines = False
    ws.column_dimensions["A"].width = 2
    ws.column_dimensions["B"].width = 52
    for col in QUARTER_COLUMNS:
        ws.column_dimensions[col].width = 24

    IR = inputs_rows
    r = 1
    _quarter_headers(ws, quarters, r)
    r += 2

    rows: dict[str, int] = {}

    def label_row(key: str, text: str, *, section: str | None = None):
        nonlocal r
        if section:
            _section(ws, r, section)
            r += 1
        _label(ws, r, text)
        rows[key] = r
        r += 1

    label_row("exchange_rate", "Exchange rate (ZiG per USD)", section="From Inputs")
    label_row("tax_rate", "Corporate tax rate")
    label_row("aids_levy_rate", "AIDS levy rate")
    r += 1

    label_row("net_inc_usd", "Taxable turnover (after exempt & recoupments) \u2014 USD", section="B. Currency split (Public Notices 17, 36 & 58 of 2026)")
    label_row("net_inc_zig", "Taxable turnover (after exempt & recoupments) \u2014 ZiG")
    label_row("zig_in_usd", "ZiG turnover converted to USD")
    label_row("total_income", "Total turnover, USD equivalent")
    label_row("usd_share", "USD share of income")
    label_row("zig_share", "ZiG share of income")
    label_row("excess_usd_transferred", "Excess USD income transferred to ZiG pool under 50:50")
    label_row("ratio_usd", "Payment ratio \u2014 USD (50% cap if USD > 50%)")
    label_row("ratio_zig", "Payment ratio \u2014 ZiG")
    label_row("rule_applied", "Rule applied")
    r += 1

    label_row("ded_usd_raw", "Net allowable deductions \u2014 USD", section="C. Net allowable deductions by currency & combined USD equivalent")
    label_row("ded_zig_raw", "Net allowable deductions \u2014 ZiG")
    label_row("total_ded", "Combined deductions, USD equivalent")
    r += 1

    label_row("adj_inc_usd", "Adjusted income \u2014 USD", section="D. ITF 12C tax computation bridge \u2014 USD leg")
    label_row("adj_ded_usd", "Adjusted deductions \u2014 USD")
    label_row("profit_pre_loss_usd", "Profit before loss \u2014 USD")
    label_row("loss_usd", "Less: assessed loss applied \u2014 USD")
    label_row("taxable_profit_usd", "TAXABLE PROFIT \u2014 USD")
    label_row("income_tax_before_credit_usd", "Gross income tax (before credits) \u2014 USD")
    label_row("other_credits_applied_usd", "Less: other eligible tax credits & DTR \u2014 USD")
    label_row("sports_credit_added_to_assessed_loss_usd", "Section 13C credit added to assessed loss \u2014 USD")
    label_row("sports_credit_avail_usd", "Section 13C available credit (opening + eligible) \u2014 USD")
    label_row("sports_credit_applied_usd", "Less: Section 13C credit applied (requires evidence review) \u2014 USD")
    label_row("income_tax_usd", "Income tax after pre-levy credits \u2014 USD")
    label_row("sports_credit_carried_forward_usd", "Closing Section 13C credit carried forward \u2014 USD")
    label_row("aids_levy_usd", "AIDS levy (3% of net income tax) \u2014 USD")
    label_row("total_tax_usd", "TOTAL TAX FOR THE YEAR AT THIS ESTIMATE \u2014 USD")
    r += 1

    label_row("adj_inc_zig", "Adjusted income \u2014 ZiG", section="D. ITF 12C tax computation bridge \u2014 ZiG leg")
    label_row("adj_ded_zig", "Adjusted deductions \u2014 ZiG")
    label_row("profit_pre_loss_zig", "Profit before loss \u2014 ZiG")
    label_row("loss_zig", "Less: assessed loss applied \u2014 ZiG")
    label_row("taxable_profit_zig", "TAXABLE PROFIT \u2014 ZiG")
    label_row("income_tax_before_credit_zig", "Gross income tax (before credits) \u2014 ZiG")
    label_row("other_credits_applied_zig", "Less: other eligible tax credits & DTR \u2014 ZiG")
    label_row("sports_credit_added_to_assessed_loss_zig", "Section 13C credit added to assessed loss \u2014 ZiG")
    label_row("sports_credit_avail_zig", "Section 13C available credit (opening + eligible) \u2014 ZiG")
    label_row("sports_credit_applied_zig", "Less: Section 13C credit applied (requires evidence review) \u2014 ZiG")
    label_row("income_tax_zig", "Income tax after pre-levy credits \u2014 ZiG")
    label_row("sports_credit_carried_forward_zig", "Closing Section 13C credit carried forward \u2014 ZiG")
    label_row("aids_levy_zig", "AIDS levy (3% of net income tax) \u2014 ZiG")
    label_row("total_tax_zig", "TOTAL TAX FOR THE YEAR AT THIS ESTIMATE \u2014 ZiG")
    r += 1

    label_row("quarter_pct", "Instalment % for this QPD", section="E. What to pay on this QPD \u2014 cumulative method")
    label_row("cum_pct", "Cumulative % of the year's tax due by this date")
    label_row("cum_due_usd", "Cumulative tax due by this date \u2014 USD")
    label_row("prev_paid_usd", "Less: paid at earlier QPDs (actual) \u2014 USD")
    label_row("wht_sec80_usd", "Less: contract WHT prepayment (Sec. 80) \u2014 USD")
    label_row("wht_dir_usd", "Less: directors' fees WHT prepayment \u2014 USD")
    label_row("wht_other_usd", "Less: other creditable WHT prepayment \u2014 USD")
    label_row("wht_usd", "Less: total withholding tax prepayments \u2014 USD")
    label_row("net_usd", "NET PAYABLE ON THIS QPD \u2014 USD")
    label_row("actual_usd", "Actually paid on this QPD \u2014 USD")
    label_row("owing_usd", "Still owing after this payment \u2014 USD")
    r += 1
    label_row("cum_due_zig", "Cumulative tax due by this date \u2014 ZiG")
    label_row("prev_paid_zig", "Less: paid at earlier QPDs (actual) \u2014 ZiG")
    label_row("wht_sec80_zig", "Less: contract WHT prepayment (Sec. 80) \u2014 ZiG")
    label_row("wht_dir_zig", "Less: directors' fees WHT prepayment \u2014 ZiG")
    label_row("wht_other_zig", "Less: other creditable WHT prepayment \u2014 ZiG")
    label_row("wht_zig", "Less: total withholding tax prepayments \u2014 ZiG")
    label_row("net_zig", "NET PAYABLE ON THIS QPD \u2014 ZiG")
    label_row("actual_zig", "Actually paid on this QPD \u2014 ZiG")
    label_row("owing_zig", "Still owing after this payment \u2014 ZiG")

    for col, q in zip(QUARTER_COLUMNS, quarters):
        IN = f"Inputs!{col}"

        def f(row_key: str, formula: str, fmt: str, bold: bool = False, gold: bool = False):
            cell = f"{col}{rows[row_key]}"
            font = _FONT_VALUE_BOLD if (bold or gold) else _FONT_VALUE
            _set(ws, cell, formula, font=font, fmt=fmt, fill=_FILL_GOLD if gold else None)

        f("exchange_rate", f"={IN}{IR['exchange_rate']}", RATE_FMT)
        f("tax_rate", f"={IN}{IR['tax_rate']}", PCT_FMT)
        f("aids_levy_rate", f"={IN}{IR['aids_levy_rate']}", PCT_FMT)

        exr = f"{col}{rows['exchange_rate']}"
        f("net_inc_usd", f"=MAX(0,{IN}{IR['sales_usd']}-{IN}{IR['exempt_usd']}+{IN}{IR['recoup_usd']})", USD_FMT)
        f("net_inc_zig", f"=MAX(0,{IN}{IR['sales_zig']}-{IN}{IR['exempt_zig']}+{IN}{IR['recoup_zig']})", ZIG_FMT)
        nu = f"{col}{rows['net_inc_usd']}"
        nz = f"{col}{rows['net_inc_zig']}"

        f("zig_in_usd", f"={nz}/{exr}", USD_FMT)
        f("total_income", f"={nu}+{col}{rows['zig_in_usd']}", USD_FMT)
        ti = f"{col}{rows['total_income']}"
        f("usd_share", f"=IF({ti}=0,0,{nu}/{ti})", PCT_FMT)
        f("zig_share", f"=IF({ti}=0,0,{col}{rows['zig_in_usd']}/{ti})", PCT_FMT)
        us = f"{col}{rows['usd_share']}"
        rm_ref = f"{IN}{IR['rule_mode']}"
        fq_ref = f"{IN}{IR['fixed_qpd_usd']}"

        f("excess_usd_transferred", f'=IF({rm_ref}="notice58_fixed_quarterly",0,IF({ti}=0,0,IF({us}>0.5,MAX(0,{nu}-0.5*{ti}),0)))', USD_FMT)
        f("ratio_usd", f'=IF({rm_ref}="notice58_fixed_quarterly",1,IF({ti}=0,0,IF({us}>0.5,0.5,{us})))', PCT_FMT)
        f("ratio_zig", f'=IF({rm_ref}="notice58_fixed_quarterly",0,IF({ti}=0,0,1-{col}{rows["ratio_usd"]}))', PCT_FMT)
        f(
            "rule_applied",
            f'=IF({rm_ref}="notice58_fixed_quarterly","Public Notice 58 fixed quarterly",IF({ti}=0,"No income yet",IF({us}>0.5,"USD > 50%: 50/50 basis","<=50% USD: Currency of trade")))',
            "@",
        )

        f(
            "ded_usd_raw",
            f"={IN}{IR['cos_usd']}+{IN}{IR['sal_usd']}+MAX(0,{IN}{IR['oth_usd']}-{IN}{IR['addback_usd']})+{IN}{IR['fin_scrap_usd']}+{IN}{IR['cap_usd']}",
            USD_FMT,
        )
        f(
            "ded_zig_raw",
            f"={IN}{IR['cos_zig']}+{IN}{IR['sal_zig']}+MAX(0,{IN}{IR['oth_zig']}-{IN}{IR['addback_zig']})+{IN}{IR['fin_scrap_zig']}+{IN}{IR['cap_zig']}",
            ZIG_FMT,
        )
        du = f"{col}{rows['ded_usd_raw']}"
        dz = f"{col}{rows['ded_zig_raw']}"
        f("total_ded", f"={du}+{dz}/{exr}", USD_FMT, bold=True)
        td = f"{col}{rows['total_ded']}"

        # USD leg (ITF 12C order)
        f("adj_inc_usd", f'=IF({rm_ref}="notice58_fixed_quarterly",0,IF({ti}=0,0,IF({us}>0.5,0.5*{ti},{nu})))', USD_FMT)
        f("adj_ded_usd", f'=IF({rm_ref}="notice58_fixed_quarterly",0,IF({ti}=0,{du},IF({us}>0.5,0.5*{td},{du})))', USD_FMT)
        f("profit_pre_loss_usd", f"=MAX(0,{col}{rows['adj_inc_usd']}-{col}{rows['adj_ded_usd']})", USD_FMT)
        f(
            "loss_usd",
            f"=IF({ti}=0,{IN}{IR['loss_usd']},IF({us}>0.5,0.5*({IN}{IR['loss_usd']}+{IN}{IR['loss_zig']}/{exr}),{IN}{IR['loss_usd']}))",
            USD_FMT,
        )
        f(
            "taxable_profit_usd",
            f'=IF({rm_ref}="notice58_fixed_quarterly",0,IF({ti}=0,0,MAX(0,{col}{rows["profit_pre_loss_usd"]}-{col}{rows["loss_usd"]})))',
            USD_FMT,
            bold=True,
        )
        f("income_tax_before_credit_usd", f"={col}{rows['taxable_profit_usd']}*{col}{rows['tax_rate']}", USD_FMT)
        f(
            "other_credits_applied_usd",
            f"=MIN({col}{rows['income_tax_before_credit_usd']},{IN}{IR['other_credits_usd']})",
            USD_FMT,
        )
        f(
            "sports_credit_added_to_assessed_loss_usd",
            f"=IF(IF({us}>0.5,({ti}-{td})<0,({nu}-{du})<0),{IN}{IR['sports_credit_usd']},0)",
            USD_FMT,
        )
        f(
            "sports_credit_avail_usd",
            f"=IF(IF({us}>0.5,({ti}-{td})<0,({nu}-{du})<0),{IN}{IR['sports_bf_usd']},{IN}{IR['sports_bf_usd']}+{IN}{IR['sports_credit_usd']})",
            USD_FMT,
        )
        f(
            "sports_credit_applied_usd",
            f"=MIN(MAX(0,{col}{rows['income_tax_before_credit_usd']}-{col}{rows['other_credits_applied_usd']}),{col}{rows['sports_credit_avail_usd']})",
            USD_FMT,
        )
        f(
            "income_tax_usd",
            f"=MAX(0,{col}{rows['income_tax_before_credit_usd']}-{col}{rows['other_credits_applied_usd']}-{col}{rows['sports_credit_applied_usd']})",
            USD_FMT,
        )
        f(
            "sports_credit_carried_forward_usd",
            f"=MAX(0,{col}{rows['sports_credit_avail_usd']}-{col}{rows['sports_credit_applied_usd']})",
            USD_FMT,
        )
        f("aids_levy_usd", f"={col}{rows['income_tax_usd']}*{col}{rows['aids_levy_rate']}", USD_FMT)
        f(
            "total_tax_usd",
            f'=IF({rm_ref}="notice58_fixed_quarterly",4*{fq_ref},{col}{rows["income_tax_usd"]}+{col}{rows["aids_levy_usd"]})',
            USD_FMT,
            bold=True,
        )

        # ZiG leg (ITF 12C order)
        f("adj_inc_zig", f'=IF({rm_ref}="notice58_fixed_quarterly",0,IF({ti}=0,0,IF({us}>0.5,0.5*{ti}*{exr},{nz})))', ZIG_FMT)
        f("adj_ded_zig", f'=IF({rm_ref}="notice58_fixed_quarterly",0,IF({ti}=0,{dz},IF({us}>0.5,0.5*{td}*{exr},{dz})))', ZIG_FMT)
        f("profit_pre_loss_zig", f"=MAX(0,{col}{rows['adj_inc_zig']}-{col}{rows['adj_ded_zig']})", ZIG_FMT)
        f(
            "loss_zig",
            f"=IF({ti}=0,{IN}{IR['loss_zig']},IF({us}>0.5,0.5*({IN}{IR['loss_usd']}*{exr}+{IN}{IR['loss_zig']}),{IN}{IR['loss_zig']}))",
            ZIG_FMT,
        )
        f(
            "taxable_profit_zig",
            f'=IF({rm_ref}="notice58_fixed_quarterly",0,IF({ti}=0,0,MAX(0,{col}{rows["profit_pre_loss_zig"]}-{col}{rows["loss_zig"]})))',
            ZIG_FMT,
            bold=True,
        )
        f("income_tax_before_credit_zig", f"={col}{rows['taxable_profit_zig']}*{col}{rows['tax_rate']}", ZIG_FMT)
        f(
            "other_credits_applied_zig",
            f"=MIN({col}{rows['income_tax_before_credit_zig']},{IN}{IR['other_credits_zig']})",
            ZIG_FMT,
        )
        f(
            "sports_credit_added_to_assessed_loss_zig",
            f"=IF(IF({us}>0.5,({ti}-{td})<0,({nz}-{dz})<0),{IN}{IR['sports_credit_zig']},0)",
            ZIG_FMT,
        )
        f(
            "sports_credit_avail_zig",
            f"=IF(IF({us}>0.5,({ti}-{td})<0,({nz}-{dz})<0),{IN}{IR['sports_bf_zig']},{IN}{IR['sports_bf_zig']}+{IN}{IR['sports_credit_zig']})",
            ZIG_FMT,
        )
        f(
            "sports_credit_applied_zig",
            f"=MIN(MAX(0,{col}{rows['income_tax_before_credit_zig']}-{col}{rows['other_credits_applied_zig']}),{col}{rows['sports_credit_avail_zig']})",
            ZIG_FMT,
        )
        f(
            "income_tax_zig",
            f"=MAX(0,{col}{rows['income_tax_before_credit_zig']}-{col}{rows['other_credits_applied_zig']}-{col}{rows['sports_credit_applied_zig']})",
            ZIG_FMT,
        )
        f(
            "sports_credit_carried_forward_zig",
            f"=MAX(0,{col}{rows['sports_credit_avail_zig']}-{col}{rows['sports_credit_applied_zig']})",
            ZIG_FMT,
        )
        f("aids_levy_zig", f"={col}{rows['income_tax_zig']}*{col}{rows['aids_levy_rate']}", ZIG_FMT)
        f(
            "total_tax_zig",
            f'=IF({rm_ref}="notice58_fixed_quarterly",0,{col}{rows["income_tax_zig"]}+{col}{rows["aids_levy_zig"]})',
            ZIG_FMT,
            bold=True,
        )

        # QPD Instalment & Reconciliation
        f("quarter_pct", f"={IN}{IR['quarter_pct']}", PCT_FMT)
        f("cum_pct", f"={IN}{IR['cumulative_pct']}", PCT_FMT)
        cp = f"{col}{rows['cum_pct']}"
        f("cum_due_usd", f'=IF({rm_ref}="notice58_fixed_quarterly",{q.quarter}*{fq_ref},{col}{rows["total_tax_usd"]}*{cp})', USD_FMT)
        f("prev_paid_usd", f"={IN}{IR['prev_paid_usd']}", USD_FMT)
        f("wht_sec80_usd", f"={IN}{IR['wht_sec80_usd']}", USD_FMT)
        f("wht_dir_usd", f"={IN}{IR['wht_dir_usd']}", USD_FMT)
        f("wht_other_usd", f"={IN}{IR['wht_other_usd']}", USD_FMT)
        f("wht_usd", f"={col}{rows['wht_sec80_usd']}+{col}{rows['wht_dir_usd']}+{col}{rows['wht_other_usd']}", USD_FMT)
        f(
            "net_usd",
            f'=IF({rm_ref}="notice58_fixed_quarterly",MAX(0,{col}{rows["cum_due_usd"]}-{col}{rows["prev_paid_usd"]}),MAX(0,{col}{rows["cum_due_usd"]}-{col}{rows["prev_paid_usd"]}-{col}{rows["wht_usd"]}))',
            USD_FMT,
            gold=True,
        )
        f("actual_usd", f"={IN}{IR['actual_paid_usd']}", USD_FMT)
        f("owing_usd", f"=MAX(0,{col}{rows['net_usd']}-{col}{rows['actual_usd']})", USD_FMT)

        f("cum_due_zig", f'=IF({rm_ref}="notice58_fixed_quarterly",0,{col}{rows["total_tax_zig"]}*{cp})', ZIG_FMT)
        f("prev_paid_zig", f"={IN}{IR['prev_paid_zig']}", ZIG_FMT)
        f("wht_sec80_zig", f"={IN}{IR['wht_sec80_zig']}", ZIG_FMT)
        f("wht_dir_zig", f"={IN}{IR['wht_dir_zig']}", ZIG_FMT)
        f("wht_other_zig", f"={IN}{IR['wht_other_zig']}", ZIG_FMT)
        f("wht_zig", f"={col}{rows['wht_sec80_zig']}+{col}{rows['wht_dir_zig']}+{col}{rows['wht_other_zig']}", ZIG_FMT)
        f(
            "net_zig",
            f'=IF({rm_ref}="notice58_fixed_quarterly",0,MAX(0,{col}{rows["cum_due_zig"]}-{col}{rows["prev_paid_zig"]}-{col}{rows["wht_zig"]}))',
            ZIG_FMT,
            gold=True,
        )
        f("actual_zig", f"={IN}{IR['actual_paid_zig']}", ZIG_FMT)
        f("owing_zig", f"=MAX(0,{col}{rows['net_zig']}-{col}{rows['actual_zig']})", ZIG_FMT)

    ws.freeze_panes = "C4"

    r_notes = max(rows.values()) + 3
    ws.merge_cells(f"B{r_notes}:F{r_notes}")
    _set(
        ws,
        f"B{r_notes}",
        "Working paper \u2014 not an official ZIMRA ITF12C form. Every cell above is a live Excel formula reading from the Inputs sheet. "
        "Currency treatment follows the selected tax-year QPD rules and relevant ZIMRA notices; USD and ZiG outputs are shown on separate lines. Section 13C claims require supporting evidence review. Not affiliated with ZIMRA / TaRMS.",
        font=_FONT_LABEL_FAINT,
    )
    ws[f"B{r_notes}"].alignment = Alignment(wrap_text=True, vertical="top")
    ws.row_dimensions[r_notes].height = 30


def build_qpd_workbook(
    business_name: str,
    tax_year: int,
    quarters: list[QuarterExportData],
    generated_on: str | None = None,
    meta: dict | None = None,
) -> Workbook:
    if len(quarters) != 4 or [q.quarter for q in quarters] != [1, 2, 3, 4]:
        raise ValueError("quarters must contain exactly 4 entries, quarter 1..4 in order")

    from .tax_rules import get_tax_rules

    default_rule_version = get_tax_rules(tax_year).rule_version
    rule_version = next(
        (str(q.result.get("rule_version")) for q in quarters if q.result and q.result.get("rule_version")),
        default_rule_version,
    )
    generated_on = generated_on or datetime.utcnow().strftime("%Y-%m-%dT%H:%M:%SZ")
    clean_meta = _clean_meta(meta)

    wb = Workbook()
    del wb[wb.sheetnames[0]]

    _read_me_sheet(wb, business_name, tax_year, generated_on, rule_version, clean_meta)
    inputs_rows = _inputs_sheet(wb, business_name, tax_year, quarters)
    _working_papers_sheet(wb, quarters, inputs_rows)

    wb.active = wb["Read Me"]
    return wb
