"""
Working Papers PDF export - a professional, printable summary of a
business's full QPD year, styled after the platform's own teaching
document (`Twelve C - QPD Working Papers 2026.pdf`).
"""

from __future__ import annotations

from datetime import datetime
from io import BytesIO
from xml.sax.saxutils import escape as xml_escape

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.platypus import (
    HRFlowable,
    KeepTogether,
    Paragraph,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)

from .xlsx_export import QuarterExportData, _cumulative_pct, _quarter_pct, _resolve_wht_totals

_INK = colors.HexColor("#1F1A17")
_INK_SOFT = colors.HexColor("#6B625A")
_SEAL = colors.HexColor("#9C6B2E")
_LINE = colors.HexColor("#D8CFC0")
_PAPER = colors.HexColor("#FBF7F0")
_GREEN = colors.HexColor("#E7EFE3")
_GOLD = colors.HexColor("#F3E6CC")

_STYLE_H2 = ParagraphStyle("h2", fontName="Helvetica-Bold", fontSize=13, textColor=_INK, spaceBefore=14, spaceAfter=6)
_STYLE_H3 = ParagraphStyle("h3", fontName="Helvetica-Bold", fontSize=10.5, textColor=_SEAL, spaceBefore=10, spaceAfter=4)
_STYLE_BODY = ParagraphStyle("body", fontName="Helvetica", fontSize=9, textColor=_INK, leading=13)
_STYLE_FAINT = ParagraphStyle("faint", fontName="Helvetica-Oblique", fontSize=8, textColor=_INK_SOFT, leading=11)
_STYLE_CELL = ParagraphStyle("cell", fontName="Helvetica", fontSize=8.5, textColor=_INK, leading=11)
_STYLE_CELL_R = ParagraphStyle("cellR", fontName="Helvetica", fontSize=8.5, textColor=_INK, leading=11, alignment=2)
_STYLE_CELL_BOLD_R = ParagraphStyle("cellBR", fontName="Helvetica-Bold", fontSize=8.5, textColor=_INK, leading=11, alignment=2)
_STYLE_HEAD_CELL = ParagraphStyle("headCell", fontName="Helvetica-Bold", fontSize=8, textColor=colors.white, leading=10)


def _money_usd(value) -> str:
    if value is None:
        return "\u2014"
    sign = "-" if value < 0 else ""
    return f"{sign}${abs(value):,.2f}"


def _money_zig(value) -> str:
    if value is None:
        return "\u2014"
    sign = "-" if value < 0 else ""
    return f"{sign}{abs(value):,.2f} ZiG"


def _pct(value) -> str:
    if value is None:
        return "\u2014"
    return f"{value * 100:.1f}%"


def _rate_provenance(i: dict) -> str:
    parts: list[str] = []
    source = str(i.get("exchange_rate_source") or "").strip()
    rate_date = str(i.get("exchange_rate_date") or "").strip()
    origin = str(i.get("exchange_rate_origin") or "").strip()
    if source:
        parts.append(source)
    if rate_date:
        parts.append(rate_date)
    if origin == "retrieved":
        parts.append("Retrieved")
    elif origin == "user_entered":
        parts.append("User-entered")
    return " \u00b7 ".join(parts)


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
        val = " ".join(ch for ch in val.split() if ch)
        val = "".join(c for c in val if ord(c) >= 32 and ord(c) != 127)[:limit]
        out[key] = val
    return out


def _fit_pdf_text(canvas, text: str, font_name: str, font_size: float, max_width: float) -> str:
    if not text or max_width <= 0:
        return ""
    if canvas.stringWidth(text, font_name, font_size) <= max_width:
        return text
    ellipsis = "..."
    ell_w = canvas.stringWidth(ellipsis, font_name, font_size)
    if ell_w >= max_width:
        return ""
    lo, hi = 0, len(text)
    while lo < hi:
        mid = (lo + hi + 1) // 2
        if canvas.stringWidth(text[:mid].rstrip(), font_name, font_size) + ell_w <= max_width:
            lo = mid
        else:
            hi = mid - 1
    return (text[:lo].rstrip() + ellipsis) if lo > 0 else ""


def _header(
    business_name: str,
    tax_year: int,
    generated_on: str,
    rule_version: str,
    meta: dict[str, str] | None = None,
):
    m = meta or {}
    firm_name = m.get("firm_name", "")
    header_sub = (
        f"Prepared with Twelve C \u00b7 QPD Working Papers \u2014 {tax_year} \u00b7 Rule v{rule_version}"
        if firm_name
        else f"QPD Provisional Tax \u2014 Working Papers \u00b7 Rule v{rule_version}"
    )
    meta_right_parts = []
    if m.get("tin_number"):
        meta_right_parts.append(f"TIN / BP: {m['tin_number']}")
    if m.get("client_ref"):
        meta_right_parts.append(f"Ref: {m['client_ref']}")
    right_line2 = f"Tax year {tax_year}  \u00b7  Generated {generated_on}"
    right_line3 = "  \u00b7  ".join(meta_right_parts)

    def draw(canvas, doc):
        canvas.saveState()
        inner_w = A4[0] - 36 * mm
        left_max_w = inner_w * 0.56
        right_max_w = inner_w * 0.40
        title_font_size = 15 if firm_name else 20
        title_text = _fit_pdf_text(
            canvas, firm_name or "Twelve C", "Helvetica-Bold", title_font_size, left_max_w
        )
        sub_text = _fit_pdf_text(canvas, header_sub, "Helvetica", 9.0, left_max_w)
        biz_text = _fit_pdf_text(canvas, business_name, "Helvetica", 8.5, right_max_w)
        gen_text = _fit_pdf_text(canvas, right_line2, "Helvetica", 7.8, right_max_w)
        ref_text = _fit_pdf_text(canvas, right_line3, "Helvetica", 7.5, right_max_w)

        canvas.setFillColor(colors.HexColor("#2B231D"))
        canvas.rect(0, A4[1] - 30 * mm, A4[0], 30 * mm, fill=1, stroke=0)
        canvas.setFillColor(colors.white)
        canvas.setFont("Helvetica-Bold", title_font_size)
        canvas.drawString(18 * mm, A4[1] - 13 * mm, title_text)
        canvas.setFont("Helvetica", 9.0)
        canvas.setFillColor(colors.HexColor("#D8CFC0"))
        canvas.drawString(18 * mm, A4[1] - 20.5 * mm, sub_text)
        canvas.setFont("Helvetica", 8.5)
        canvas.setFillColor(colors.white)
        canvas.drawRightString(A4[0] - 18 * mm, A4[1] - 12.5 * mm, biz_text)
        canvas.setFillColor(colors.HexColor("#D8CFC0"))
        canvas.setFont("Helvetica", 7.8)
        canvas.drawRightString(A4[0] - 18 * mm, A4[1] - 18.5 * mm, gen_text)
        if ref_text:
            canvas.setFont("Helvetica", 7.5)
            canvas.drawRightString(A4[0] - 18 * mm, A4[1] - 24 * mm, ref_text)
        canvas.setFillColor(_INK_SOFT)
        canvas.setFont("Helvetica", 7)
        statutory = (
            "ITA s72 \u00b7 PN 17/36/58 of 2026 \u00b7 SI 81/2025"
            if tax_year == 2026
            else "ITA s72 \u00b7 2026.2 rules carried forward"
            if tax_year > 2026
            else "ITA s72 \u00b7 2025.1 baseline carried forward"
            if tax_year < 2025
            else f"ITA s72 \u00b7 {tax_year} rules"
        )
        canvas.drawString(
            18 * mm,
            12 * mm,
            f"Twelve C \u00b7 W1\u2013W4 Working Papers \u00b7 {tax_year} \u00b7 Rule v{rule_version} \u00b7 {statutory} \u00b7 Self-reported, not ZIMRA-verified",
        )
        canvas.drawRightString(A4[0] - 18 * mm, 12 * mm, f"Page {doc.page}")
        canvas.restoreState()

    return draw


def _summary_table(quarters: list[QuarterExportData]) -> Table:
    header = ["QPD", "Due date", "Inst. / Cum.", "USD to pay", "ZiG to pay", "USD paid", "ZiG paid"]
    data = [[Paragraph(h, _STYLE_HEAD_CELL) for h in header]]
    for q in quarters:
        res = q.result or {}
        is_notice58 = res.get("rule_mode") == "notice58_fixed_quarterly"
        if not q.has_calculation:
            row = [
                Paragraph(q.quarter_label or f"Q{q.quarter}", _STYLE_CELL),
                Paragraph(q.due_date, _STYLE_CELL),
                Paragraph(f"{_pct(_quarter_pct(q.quarter))} / {_pct(_cumulative_pct(q.quarter))}", _STYLE_CELL_R),
                Paragraph("Not yet calculated", _STYLE_FAINT),
                "",
                "",
                "",
            ]
        else:
            q_pct = res.get("quarter_percentage") or _quarter_pct(q.quarter)
            share_text = (
                "Fixed (25%)"
                if is_notice58
                else f"{_pct(q_pct)} / {_pct(res.get('cumulative_percentage'))}"
            )
            net_usd = res.get("net_payable_usd") or 0
            net_zig = res.get("net_payable_zig") or 0
            nil_due = net_usd <= 0.01 and (is_notice58 or net_zig <= 0.01)
            paid_usd_str = "Nil ($0.00)" if (nil_due and q.actual_usd_paid is None) else _money_usd(q.actual_usd_paid)
            paid_zig_str = "\u2014" if is_notice58 else ("Nil" if (nil_due and q.actual_zig_paid is None) else _money_zig(q.actual_zig_paid))
            row = [
                Paragraph(q.quarter_label or f"Q{q.quarter}", _STYLE_CELL),
                Paragraph(q.due_date, _STYLE_CELL),
                Paragraph(share_text, _STYLE_CELL_R),
                Paragraph(_money_usd(net_usd), _STYLE_CELL_BOLD_R),
                Paragraph("\u2014" if is_notice58 else _money_zig(net_zig), _STYLE_CELL_BOLD_R),
                Paragraph(paid_usd_str, _STYLE_CELL_R),
                Paragraph(paid_zig_str, _STYLE_CELL_R),
            ]
        data.append(row)

    t = Table(data, colWidths=[16 * mm, 24 * mm, 24 * mm, 25 * mm, 28 * mm, 23 * mm, 29 * mm])
    t.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#2B231D")),
                ("BOTTOMPADDING", (0, 0), (-1, 0), 6),
                ("TOPPADDING", (0, 0), (-1, 0), 6),
                ("LINEBELOW", (0, 0), (-1, 0), 0.5, _LINE),
                ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, _PAPER]),
                ("LINEBELOW", (0, 1), (-1, -1), 0.4, _LINE),
                ("TOPPADDING", (0, 1), (-1, -1), 5),
                ("BOTTOMPADDING", (0, 1), (-1, -1), 5),
                ("LEFTPADDING", (0, 0), (-1, -1), 5),
                ("RIGHTPADDING", (0, 0), (-1, -1), 5),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
            ]
        )
    )
    return t


def _kv_table(rows: list[tuple[str, str, str]]) -> Table:
    """rows of (label, usd_value, zig_value) -> a compact two-currency table."""
    data = [[Paragraph("", _STYLE_HEAD_CELL), Paragraph("USD", _STYLE_HEAD_CELL), Paragraph("ZiG", _STYLE_HEAD_CELL)]]
    for label, usd_v, zig_v in rows:
        bold = label.isupper() or label.startswith("NET") or label.startswith("TAXABLE") or label.startswith("TOTAL TAX")
        style_label = _STYLE_CELL if not bold else ParagraphStyle("b", parent=_STYLE_CELL, fontName="Helvetica-Bold")
        style_val = _STYLE_CELL_R if not bold else _STYLE_CELL_BOLD_R
        data.append([Paragraph(label, style_label), Paragraph(usd_v, style_val), Paragraph(zig_v, style_val)])

    t = Table(data, colWidths=[80 * mm, 33 * mm, 33 * mm])
    t.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#3A2F26")),
                ("TOPPADDING", (0, 0), (-1, 0), 4),
                ("BOTTOMPADDING", (0, 0), (-1, 0), 4),
                ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, _PAPER]),
                ("LINEBELOW", (0, 1), (-1, -1), 0.3, _LINE),
                ("TOPPADDING", (0, 1), (-1, -1), 3),
                ("BOTTOMPADDING", (0, 1), (-1, -1), 3),
                ("LEFTPADDING", (0, 0), (-1, -1), 6),
                ("RIGHTPADDING", (0, 0), (-1, -1), 6),
            ]
        )
    )
    return t


def _quarter_section(q: QuarterExportData) -> list:
    story: list = []
    title = f"{q.quarter_label or f'Q{q.quarter}'} \u2014 due {q.due_date}"
    story.append(Paragraph(title, _STYLE_H2))

    if not q.has_calculation:
        story.append(Paragraph("Not yet calculated this tax year.", _STYLE_FAINT))
        return story

    i = q.input or {}
    res = q.result or {}
    usd_exp = i.get("usd_expenses") or {}
    zig_exp = i.get("zig_expenses") or {}

    rule_mode = res.get("rule_mode") or ("50_50_basis" if res.get("payment_ratio_usd") == 0.5 else "currency_of_trade")
    is_notice58 = rule_mode == "notice58_fixed_quarterly"
    if is_notice58:
        story.append(
            Paragraph(
                f"Public Notice 58 of 2026 fixed quarterly USD charge (unregistered trader)  \u00b7  "
                f"Reference rate {i.get('exchange_rate', 0):,.2f} ZiG/USD",
                _STYLE_FAINT,
            )
        )
        per_q = (res.get("schedule") or [{}])[0].get("usd", res.get("net_payable_usd"))
        story.append(Paragraph("Public Notice 58 obligation (USD only)", _STYLE_H3))
        story.append(
            _kv_table(
                [
                    ("Fixed quarterly charge", _money_usd(per_q), "\u2014"),
                    ("Annual fixed obligation (4 QPDs)", _money_usd(res.get("total_tax_usd")), "\u2014"),
                    ("Cumulative obligation through this QPD", _money_usd(res.get("cumulative_due_usd")), "\u2014"),
                    ("Less: paid at earlier QPDs", _money_usd(res.get("previous_paid_usd")), "\u2014"),
                    ("NET PAYABLE ON THIS QPD", _money_usd(res.get("net_payable_usd")), "\u2014"),
                    ("Actually paid on this QPD", _money_usd(q.actual_usd_paid), "\u2014"),
                ]
            )
        )
        story.append(Spacer(1, 4 * mm))
        return story

    rule_label = (
        "50:50 basis (USD > 50%)"
        if rule_mode == "50_50_basis"
        else "Currency of trade (<= 50% USD)"
        if rule_mode == "currency_of_trade"
        else "Zero turnover"
    )
    q_pct = res.get("quarter_percentage") or _quarter_pct(q.quarter)
    rate_prov = _rate_provenance(i)
    rate_prov_suffix = f" ({rate_prov})" if rate_prov else ""
    story.append(
        Paragraph(
            f"Active exchange rate: 1 USD = {i.get('exchange_rate', 0):,.2f} ZiG{rate_prov_suffix}  \u00b7  "
            f"Tax rate {_pct(i.get('tax_rate'))}  \u00b7  AIDS levy {_pct(i.get('aids_levy_rate'))}  \u00b7  "
            f"{_pct(q_pct)} instalment ({_pct(res.get('cumulative_percentage'))} cumulative)  \u00b7  {rule_label}",
            _STYLE_FAINT,
        )
    )

    story.append(Paragraph("Currency split & 50:50 pool adjustment", _STYLE_H3))
    exr = float(i.get("exchange_rate") or 26.8)
    orig_usd = res.get("original_income_usd", i.get("usd_sales"))
    orig_zig = res.get("original_income_zig", i.get("zig_sales"))
    excess_usd = float(res.get("fifty_fifty_excess_usd_transferred") or 0.0)
    split_rows = [
        ("Annual sales estimate", _money_usd(i.get("usd_sales")), _money_zig(i.get("zig_sales"))),
        ("Original income (after exempt & recoupments)", _money_usd(orig_usd), _money_zig(orig_zig)),
        ("USD / ZiG share of income", _pct(res.get("usd_ratio")), _pct(res.get("zig_ratio"))),
        ("Payment ratio applied", _pct(res.get("payment_ratio_usd")), _pct(res.get("payment_ratio_zig"))),
    ]
    if rule_mode == "50_50_basis" and excess_usd > 0.01:
        split_rows.append(
            (
                f"Par. 1A 50:50 pool transfer (@ {exr:,.2f} ZiG/USD)",
                f"-{_money_usd(excess_usd)}",
                f"+{_money_zig(round(excess_usd * exr, 2))}",
            )
        )
    story.append(_kv_table(split_rows))

    story.append(Paragraph("Deductions (annual estimate, as revised this quarter)", _STYLE_H3))
    story.append(
        _kv_table(
            [
                ("Cost of sales", _money_usd(usd_exp.get("cost_of_sales")), _money_zig(zig_exp.get("cost_of_sales"))),
                ("Salaries and wages", _money_usd(usd_exp.get("salaries")), _money_zig(zig_exp.get("salaries"))),
                ("Other allowable expenses", _money_usd(usd_exp.get("other_expenses")), _money_zig(zig_exp.get("other_expenses"))),
                ("Capital allowances", _money_usd(usd_exp.get("capital_allowances")), _money_zig(zig_exp.get("capital_allowances"))),
            ]
        )
    )

    story.append(Paragraph("ITF 12C Tax Computation Bridge (USD & ZiG)", _STYLE_H3))
    other_cr_usd = float(res.get("other_credits_applied_usd") or 0.0)
    other_cr_zig = float(res.get("other_credits_applied_zig") or 0.0)
    s13c_open_usd = float(res.get("sports_credit_opening_usd") or i.get("sports_credit_brought_forward_usd") or 0.0)
    s13c_open_zig = float(res.get("sports_credit_opening_zig") or i.get("sports_credit_brought_forward_zig") or 0.0)
    s13c_elig_usd = float(res.get("sports_credit_eligible_usd") or 0.0)
    s13c_elig_zig = float(res.get("sports_credit_eligible_zig") or 0.0)
    s13c_app_usd = float(res.get("sports_credit_applied_usd") or 0.0)
    s13c_app_zig = float(res.get("sports_credit_applied_zig") or 0.0)
    s13c_cf_usd = float(res.get("sports_credit_carried_forward_usd") or 0.0)
    s13c_cf_zig = float(res.get("sports_credit_carried_forward_zig") or 0.0)
    s13c_loss_usd = float(res.get("sports_credit_added_to_assessed_loss_usd") or 0.0)
    s13c_loss_zig = float(res.get("sports_credit_added_to_assessed_loss_zig") or 0.0)
    gross_it_usd = res.get(
        "income_tax_before_credits_usd",
        round(float(res.get("tax_payable_usd") or 0.0) + other_cr_usd + s13c_app_usd, 2),
    )
    gross_it_zig = res.get(
        "income_tax_before_credits_zig",
        round(float(res.get("tax_payable_zig") or 0.0) + other_cr_zig + s13c_app_zig, 2),
    )

    bridge_rows: list[tuple[str, str, str]] = [
        ("Adjusted income (tax pool)", _money_usd(res.get("adjusted_income_usd")), _money_zig(res.get("adjusted_income_zig"))),
        ("Adjusted deductions", _money_usd(res.get("adjusted_deductions_usd")), _money_zig(res.get("adjusted_deductions_zig"))),
        ("Less: assessed loss b/f", _money_usd(i.get("assessed_loss_usd")), _money_zig(i.get("assessed_loss_zig"))),
        ("TAXABLE PROFIT", _money_usd(res.get("taxable_profit_usd")), _money_zig(res.get("taxable_profit_zig"))),
        ("Gross income tax (before credits)", _money_usd(gross_it_usd), _money_zig(gross_it_zig)),
    ]
    if other_cr_usd > 0 or other_cr_zig > 0:
        bridge_rows.append(("Less: other eligible tax credits & DTR", _money_usd(other_cr_usd), _money_zig(other_cr_zig)))
    if s13c_app_usd > 0 or s13c_app_zig > 0:
        bridge_rows.append(("Less: Section 13C sports credit applied (requires evidence review)", _money_usd(s13c_app_usd), _money_zig(s13c_app_zig)))
    bridge_rows.extend([
        ("Income tax after pre-levy credits", _money_usd(res.get("tax_payable_usd")), _money_zig(res.get("tax_payable_zig"))),
        ("AIDS levy @ 3% of tax after credits", _money_usd(res.get("aids_levy_usd")), _money_zig(res.get("aids_levy_zig"))),
        ("TOTAL TAX FOR THE YEAR", _money_usd(res.get("total_tax_usd")), _money_zig(res.get("total_tax_zig"))),
    ])
    story.append(_kv_table(bridge_rows))

    has_13c_activity = any(
        val > 0
        for val in (
            s13c_open_usd, s13c_open_zig, s13c_elig_usd, s13c_elig_zig,
            s13c_app_usd, s13c_app_zig, s13c_cf_usd, s13c_cf_zig, s13c_loss_usd, s13c_loss_zig,
        )
    )
    if has_13c_activity:
        story.append(Paragraph("Section 13C sports credit ledger (Requires supporting evidence review)", _STYLE_H3))
        s13c_rows = [
            ("Opening credit b/f", _money_usd(s13c_open_usd), _money_zig(s13c_open_zig)),
            ("Current-year eligible spend (US$10,000 cap)", _money_usd(s13c_elig_usd), _money_zig(s13c_elig_zig)),
            ("Applied against income tax", _money_usd(s13c_app_usd), _money_zig(s13c_app_zig)),
            ("Closing credit carried forward", _money_usd(s13c_cf_usd), _money_zig(s13c_cf_zig)),
            ("Added to assessed loss (loss year)", _money_usd(s13c_loss_usd), _money_zig(s13c_loss_zig)),
        ]
        if s13c_elig_zig > 0 and i.get("sports_exchange_rate_source"):
            s13c_rows.append(("ZiG cap conversion rate source", str(i.get("sports_exchange_rate_source")), "Verified w/ evidence"))
        if i.get("sports_evidence_reference"):
            s13c_rows.append(("Section 13C supporting evidence ref.", str(i.get("sports_evidence_reference")), "\u2014"))
        story.append(_kv_table(s13c_rows))

    wht_s80_u, wht_s80_z, wht_dir_u, wht_dir_z, wht_oth_u, wht_oth_z, wht_tot_u, wht_tot_z = _resolve_wht_totals(i)
    wht_rows: list[tuple[str, str, str]] = []
    if wht_s80_u > 0 or wht_s80_z > 0:
        wht_rows.append(("Less: contract WHT prepayment (Sec. 80)", _money_usd(wht_s80_u), _money_zig(wht_s80_z)))
    if wht_dir_u > 0 or wht_dir_z > 0:
        wht_rows.append(("Less: directors' fees WHT prepayment", _money_usd(wht_dir_u), _money_zig(wht_dir_z)))
    if wht_oth_u > 0 or wht_oth_z > 0 or not wht_rows:
        wht_rows.append(("Less: creditable withholding tax", _money_usd(wht_oth_u), _money_zig(wht_oth_z)))
    if i.get("withholding_credit_reference"):
        wht_rows.append(("Withholding certificate / statement ref.", str(i.get("withholding_credit_reference")), "\u2014"))
    if i.get("other_tax_credit_reference"):
        wht_rows.append(("Other credits / DTR reference", str(i.get("other_tax_credit_reference")), "\u2014"))

    story.append(Paragraph(f"What to pay on this QPD \u2014 {_pct(q_pct)} instalment / {_pct(res.get('cumulative_percentage'))} cumulative", _STYLE_H3))
    story.append(
        _kv_table(
            [
                ("Cumulative tax due by this date", _money_usd(res.get("cumulative_due_usd")), _money_zig(res.get("cumulative_due_zig"))),
                ("Less: paid at earlier QPDs", _money_usd(res.get("previous_paid_usd")), _money_zig(res.get("previous_paid_zig"))),
                *wht_rows,
                ("NET PAYABLE ON THIS QPD", _money_usd(res.get("net_payable_usd")), _money_zig(res.get("net_payable_zig"))),
                ("Actually paid on this QPD", _money_usd(q.actual_usd_paid), _money_zig(q.actual_zig_paid)),
            ]
        )
    )
    story.append(Spacer(1, 4 * mm))
    return story


def build_qpd_pdf(
    business_name: str,
    tax_year: int,
    quarters: list[QuarterExportData],
    generated_on: str | None = None,
    meta: dict | None = None,
) -> bytes:
    if len(quarters) != 4 or [q.quarter for q in quarters] != [1, 2, 3, 4]:
        raise ValueError("quarters must contain exactly 4 entries, quarter 1..4 in order")
    clean_meta = _clean_meta(meta)

    from .tax_rules import get_tax_rules

    default_rule_version = get_tax_rules(tax_year).rule_version
    rule_version = next(
        (str(q.result.get("rule_version")) for q in quarters if q.result and q.result.get("rule_version")),
        default_rule_version,
    )
    generated_on = generated_on or datetime.utcnow().strftime("%Y-%m-%dT%H:%M:%SZ")

    buf = BytesIO()
    doc = SimpleDocTemplate(
        buf,
        pagesize=A4,
        topMargin=38 * mm,
        bottomMargin=20 * mm,
        leftMargin=18 * mm,
        rightMargin=18 * mm,
        title=f"Twelve C \u2014 {business_name} \u2014 {tax_year} QPD Working Papers",
    )

    story: list = []

    has_any_13c = any(
        q.result
        and (
            float(q.result.get("sports_credit_opening_usd") or 0) > 0
            or float(q.result.get("sports_credit_opening_zig") or 0) > 0
            or float(q.result.get("sports_credit_eligible_usd") or 0) > 0
            or float(q.result.get("sports_credit_eligible_zig") or 0) > 0
            or float(q.result.get("sports_credit_applied_usd") or 0) > 0
            or float(q.result.get("sports_credit_applied_zig") or 0) > 0
        )
        for q in quarters
    )
    verification_note = (
        "<b>Self-reported &amp; not ZIMRA-verified:</b> Recorded payments and calculation inputs are user-entered records. "
        "Twelve C does not verify payments against a bank, TaRMS, or ZIMRA"
        + (
            ", and Section 13C sports credit claims are not verified against SRC, NSSA, or ZIMRA registries. "
            "Retain supporting invoices, registration proof, and clearances."
            if has_any_13c
            else ". Verify all figures on TaRMS before filing."
        )
    )
    notice_tbl = Table(
        [[Paragraph(verification_note, _STYLE_FAINT)]],
        colWidths=[A4[0] - 36 * mm],
    )
    notice_tbl.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#FBF7F0")),
                ("BOX", (0, 0), (-1, -1), 0.7, colors.HexColor("#9C6B2E")),
                ("LEFTPADDING", (0, 0), (-1, -1), 7),
                ("RIGHTPADDING", (0, 0), (-1, -1), 7),
                ("TOPPADDING", (0, 0), (-1, -1), 5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
            ]
        )
    )
    story.append(notice_tbl)
    story.append(Spacer(1, 5 * mm))

    story.append(Paragraph("What a QPD is", _STYLE_H2))
    story.append(
        Paragraph(
            "Quarterly Payment Date: ZIMRA provisional tax due on 25 March, 25 June, "
            "25 September and 20 December (returns due 20 March, 20 June, 20 September, "
            "15 December). Under the ITF 12C sequence, taxable profit gives gross income tax, "
            "followed by pre-levy tax credits & DTR, Section 13C qualifying sports credit, "
            "net income tax after credits, then 3% AIDS levy, cumulative QPD share "
            "(10% / 35% / 65% / 100%, with QPD1\u2013QPD4 instalments 10% / 25% / 30% / 35%), "
            "prior QPDs, and separated withholding tax prepayments (Sec. 80, directors' fees, other).",
            _STYLE_BODY,
        )
    )
    story.append(Spacer(1, 5 * mm))
    story.append(Paragraph("Amounts to pay at each QPD", _STYLE_H2))
    story.append(_summary_table(quarters))
    story.append(Spacer(1, 3 * mm))
    story.append(
        Paragraph(
            "\u201cPaid\u201d reflects the confirmed amount for a quarter; zero-due quarters show Nil ($0.00).",
            _STYLE_FAINT,
        )
    )
    story.append(Spacer(1, 6 * mm))
    story.append(HRFlowable(width="100%", thickness=0.6, color=_LINE))

    for q in quarters:
        story.append(Spacer(1, 4 * mm))
        story.append(KeepTogether(_quarter_section(q)))

    story.append(Spacer(1, 8 * mm))
    story.append(HRFlowable(width="100%", thickness=0.6, color=_LINE))
    story.append(Spacer(1, 3 * mm))
    story.append(
        Paragraph(
            f"Working paper \u2014 not an official ZIMRA ITF12C form. Generated by Twelve C on {generated_on} "
            f"(Rule v{rule_version}), from this business's own saved calculations. Independent calculation aid \u2014 "
            "not affiliated with ZIMRA or TaRMS. Verify all rates and figures on TaRMS before filing.",
            _STYLE_FAINT,
        )
    )
    story.append(Spacer(1, 5 * mm))
    sig_date = generated_on[:10]
    prep_val = xml_escape(clean_meta["prepared_by"]) if clean_meta["prepared_by"] else "______________________"
    rev_val = xml_escape(clean_meta["reviewed_by"]) if clean_meta["reviewed_by"] else "______________________"
    prep_date = sig_date if clean_meta["prepared_by"] else "____________"
    rev_date = sig_date if clean_meta["reviewed_by"] else "____________"
    signoff_tbl = Table(
        [
            [
                Paragraph("<b>Prepared by</b>", _STYLE_CELL),
                Paragraph("<b>Date</b>", _STYLE_CELL),
                Paragraph("<b>Reviewed by</b>", _STYLE_CELL),
                Paragraph("<b>Date</b>", _STYLE_CELL),
            ],
            [
                Paragraph(prep_val, _STYLE_CELL),
                Paragraph(prep_date, _STYLE_CELL),
                Paragraph(rev_val, _STYLE_CELL),
                Paragraph(rev_date, _STYLE_CELL),
            ],
        ],
        colWidths=[58 * mm, 29 * mm, 58 * mm, 29 * mm],
    )
    signoff_tbl.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), _PAPER),
                ("LINEBELOW", (0, 1), (-1, 1), 0.5, _LINE),
                ("TOPPADDING", (0, 0), (-1, -1), 4),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                ("LEFTPADDING", (0, 0), (-1, -1), 5),
                ("RIGHTPADDING", (0, 0), (-1, -1), 5),
            ]
        )
    )
    story.append(signoff_tbl)

    header_cb = _header(business_name, tax_year, generated_on, rule_version, clean_meta)
    doc.build(story, onFirstPage=header_cb, onLaterPages=header_cb)
    return buf.getvalue()
