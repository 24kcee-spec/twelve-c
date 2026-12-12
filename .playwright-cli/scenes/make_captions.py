#!/usr/bin/env python3
from pathlib import Path


def ass_time(seconds: float) -> str:
    cs_total = round(seconds * 100)
    cs = cs_total % 100
    s_total = cs_total // 100
    s = s_total % 60
    m_total = s_total // 60
    m = m_total % 60
    h = m_total // 60
    return f"{h}:{m:02d}:{s:02d}.{cs:02d}"


def srt_time(seconds: float) -> str:
    ms_total = round(seconds * 1000)
    ms = ms_total % 1000
    s_total = ms_total // 1000
    s = s_total % 60
    m_total = s_total // 60
    m = m_total % 60
    h = m_total // 60
    return f"{h:02d}:{m:02d}:{s:02d},{ms:03d}"


def rounded_rect_path(x1: int, y1: int, x2: int, y2: int, r: int) -> str:
    k = round(r * 0.55)
    return (
        f"m {x1 + r} {y1} "
        f"l {x2 - r} {y1} "
        f"b {x2 - r + k} {y1} {x2} {y1 + r - k} {x2} {y1 + r} "
        f"l {x2} {y2 - r} "
        f"b {x2} {y2 - r + k} {x2 - r + k} {y2} {x2 - r} {y2} "
        f"l {x1 + r} {y2} "
        f"b {x1 + r - k} {y2} {x1} {y2 - r + k} {x1} {y2 - r} "
        f"l {x1} {y1 + r} "
        f"b {x1} {y1 + r - k} {x1 + r - k} {y1} {x1 + r} {y1}"
    )


def gold(text: str) -> str:
    return r"{\b1\c&H008AE6FD&}" + text + r"{\b0\c&H00FFFFFF&}"


def mint(text: str) -> str:
    return r"{\b1\c&H00B7E76E&}" + text + r"{\b0\c&H00FFFFFF&}"


# (start_sec, end_sec, step_badge, tag_title, rich_ass_text, plain_srt_text)
CUES = [
    # Scene 1: s1.webm (0.00 -> 13.73)
    (
        0.15,
        5.55,
        "GUIDE  ·  8 TASKS",
        "TWELVE C  ·  CAC 4006 PRACTICAL WALKTHROUGH",
        f"Fictional {gold('2026 QPD')} Estimation & Payment Reconciliation Guide (Tasks 1–8)",
        "Fictional 2026 QPD Estimation & Payment Reconciliation Guide (Tasks 1-8)",
    ),
    (
        5.55,
        13.73,
        "TASK 01 / 08",
        "TASK 1 OF 8  ·  OPEN STUDY MODE",
        f"Open {mint('https://twelve-c.vercel.app/study')} to start an anonymous research session",
        "Open https://twelve-c.vercel.app/study to start an anonymous research session",
    ),
    # Scene 2: s2.webm (13.73 -> 34.33)
    (
        13.73,
        21.25,
        "TASK 02 / 08",
        "TASK 2 OF 8  ·  ADD FICTIONAL BUSINESS",
        f"Add business: {gold('Mthunzi Office Supplies (Pvt) Ltd — STUDY')} (fictional data only)",
        "Add business: Mthunzi Office Supplies (Pvt) Ltd — STUDY (fictional data only)",
    ),
    (
        21.25,
        31.25,
        "TASK 02 / 08",
        "TASK 2 OF 8  ·  TAXPAYER PROFILE & DEFAULT RATE",
        f"Confirm {gold('Company (25%)')} · {gold('Standard QPD')} · {gold('ZIMRA Registered')} · Rate {gold('26.80 ZiG/USD')}",
        "Confirm Company (25%), Standard QPD, ZIMRA Registered = Yes, Rate = 26.80 ZiG/USD",
    ),
    (
        31.25,
        34.33,
        "TASK 02 / 08",
        "TASK 2 OF 8  ·  SAVE BUSINESS PROFILE",
        f"Click {mint('Add business')} to save the fictional company to your Study Mode dashboard",
        "Click Add business to save the fictional company to your Study Mode dashboard",
    ),
    # Scene 3: s3.webm (34.33 -> 59.01)
    (
        34.33,
        40.85,
        "TASK 03 / 08",
        "TASK 3 OF 8  ·  CREATE NEW QPD CALCULATION",
        f"Open {mint('New QPD')} · Select Tax Year {gold('2026')} and Quarter {gold('QPD 3')} (Rate: 26.80)",
        "Open New QPD · Select Tax Year 2026 and Quarter QPD 3 (Rate: 26.80 ZiG/USD)",
    ),
    (
        40.85,
        46.85,
        "TASK 04 / 08",
        "TASK 4 OF 8  ·  ENTER ANNUALISED SALES",
        f"Enter annualised Sales: {gold('USD 40,000.00')}  |  {gold('ZiG 1,072,000.00')}",
        "Enter annualised Sales: USD 40,000.00 | ZiG 1,072,000.00",
    ),
    (
        46.85,
        51.65,
        "TASK 04 / 08",
        "TASK 4 OF 8  ·  ENTER COST OF SALES",
        f"Enter annualised Cost of sales: {gold('USD 16,000.00')}  |  {gold('ZiG 428,800.00')}",
        "Enter annualised Cost of sales: USD 16,000.00 | ZiG 428,800.00",
    ),
    (
        51.65,
        55.55,
        "TASK 04 / 08",
        "TASK 4 OF 8  ·  ENTER SALARIES",
        f"Enter annualised Salaries: {gold('USD 4,000.00')}  |  {gold('ZiG 107,200.00')}",
        "Enter annualised Salaries: USD 4,000.00 | ZiG 107,200.00",
    ),
    (
        55.55,
        59.01,
        "TASK 04 / 08",
        "TASK 4 OF 8  ·  ZERO ADJUSTMENTS & CREDITS",
        f"Keep Other expenses, Capital allowances, Assessed losses & Credits at {gold('0.00')}",
        "Keep Other expenses, Capital allowances, Assessed losses & Credits at 0.00",
    ),
    # Scene 4: s4.webm (59.01 -> 77.51)
    (
        59.01,
        67.35,
        "TASK 05 / 08",
        "TASK 5 OF 8  ·  RUN QPD CALCULATION",
        f"Click {mint('Calculate QPD')} — ZiG 1,072,000 ÷ {gold('26.80')} = {gold('USD 40,000.00')} equivalent",
        "Click Calculate QPD — ZiG 1,072,000 / 26.80 = USD 40,000.00 equivalent",
    ),
    (
        67.35,
        77.51,
        "TASK 05 / 08",
        "TASK 5 OF 8  ·  CURRENCY TREATMENT (50% BOUNDARY)",
        f"{gold('50.0% USD')} share (50% or less) -> {mint('Currency of Trade')}: USD & ZiG legs stay separate",
        "50.0% USD share (50% or less) -> Currency of Trade: USD & ZiG legs stay separate",
    ),
    # Scene 5: s5.webm (77.51 -> 111.01)
    (
        77.51,
        89.05,
        "TASK 05 / 08",
        "TASK 5 OF 8  ·  W1 TAXABLE PROFIT",
        f"Separate taxable profit: {gold('USD 20,000.00')}  |  {gold('ZiG 536,000.00')} (no cross-netting)",
        "Separate taxable profit: USD 20,000.00 | ZiG 536,000.00 (no cross-netting)",
    ),
    (
        89.05,
        97.05,
        "TASK 05 / 08",
        "TASK 5 OF 8  ·  INCOME TAX AT 25%",
        f"Company income tax (25%): {gold('USD 5,000.00')}  |  {gold('ZiG 134,000.00')}",
        "Company income tax (25%): USD 5,000.00 | ZiG 134,000.00",
    ),
    (
        97.05,
        104.05,
        "TASK 05 / 08",
        "TASK 5 OF 8  ·  AIDS LEVY AT 3%",
        f"AIDS levy (3% of income tax): {gold('USD 150.00')}  |  {gold('ZiG 4,020.00')}",
        "AIDS levy (3% of income tax): USD 150.00 | ZiG 4,020.00",
    ),
    (
        104.05,
        111.01,
        "TASK 05 / 08",
        "TASK 5 OF 8  ·  TOTAL ESTIMATED ANNUAL TAX",
        f"Annual tax incl. AIDS levy: {gold('USD 5,150.00')}  |  {gold('ZiG 138,020.00')}",
        "Annual tax incl. AIDS levy: USD 5,150.00 | ZiG 138,020.00",
    ),
    # Scene 6: s6.webm (111.01 -> 133.01)
    (
        111.01,
        123.25,
        "TASK 05 / 08",
        "TASK 5 OF 8  ·  W3 QUARTERLY SCHEDULE",
        f"Instalments: {gold('10%, 25%, 30%, 35%')}  |  Cumulative targets: {gold('10%, 35%, 65%, 100%')}",
        "Instalments: 10%, 25%, 30%, 35% | Cumulative targets: 10%, 35%, 65%, 100%",
    ),
    (
        123.25,
        133.01,
        "TASK 05 / 08",
        "TASK 5 OF 8  ·  QPD 3 CUMULATIVE TARGET (65%)",
        f"QPD 3 cumulative target before payments: {gold('USD 3,347.50')}  |  {gold('ZiG 89,713.00')}",
        "QPD 3 cumulative target before payments: USD 3,347.50 | ZiG 89,713.00",
    ),
    # Scene 7: s7.webm (133.01 -> 155.51)
    (
        133.01,
        145.25,
        "TASK 06 / 08",
        "TASK 6 OF 8  ·  RECORD FICTIONAL PAYMENT",
        f"Payment Ledger · Date: {gold('25 Sep 2026')} · {gold('USD 1,000.00')} · Ref: {gold('STUDY-PRN-001')}",
        "Open Payment Ledger · Date: 25 Sep 2026 · USD 1,000.00 · Ref: STUDY-PRN-001",
    ),
    (
        145.25,
        155.51,
        "TASK 07 / 08",
        "TASK 7 OF 8  ·  VERIFY LEDGER & REMAINING BALANCE",
        f"Paid: {mint('USD 1,000.00')} · Remaining balance: {gold('USD 2,347.50')}  |  {gold('ZiG 89,713.00')}",
        "Paid: USD 1,000.00 · Remaining QPD 3 balance: USD 2,347.50 | ZiG 89,713.00",
    ),
    # Scene 8: s8.webm (155.51 -> 180.00)
    (
        155.51,
        169.50,
        "TASK 07 / 08",
        "TASK 7 OF 8  ·  W4 TaRMS WORKING PAPER & SCOPE",
        f"Review W4 working paper — Twelve C {mint('prepares estimates only')} (does not file or pay ZIMRA)",
        "Review W4 working paper — Twelve C prepares estimates only (does not file or pay ZIMRA)",
    ),
    (
        169.50,
        174.50,
        "TASK 07 / 08",
        "TASK 7 OF 8  ·  RECONCILIATION & HISTORY TRAIL",
        f"Inspect {mint('Reconciliation')} & {mint('History')} tabs — calculated target vs recorded payment",
        "Inspect Reconciliation & History tabs — calculated target vs recorded payment",
    ),
    (
        174.50,
        179.95,
        "TASK 08 / 08",
        "TASK 8 OF 8  ·  COMPLETE THE EVALUATION",
        f"Return to the {gold('Google Form')} now and answer all evaluation questions (fictional case)",
        "Return to the Google Form now and answer all evaluation questions (fictional case)",
    ),
]


def main() -> None:
    out_dir = Path(".playwright-cli/scenes")
    ass_path = out_dir / "stylish_captions.ass"
    srt_path = out_dir / "stylish_captions.srt"

    card_shadow = rounded_rect_path(190, 945, 1730, 1049, 16)
    card_bg = rounded_rect_path(190, 941, 1730, 1045, 16)
    accent_bar = rounded_rect_path(212, 958, 218, 1028, 3)

    ass_lines = [
        "[Script Info]",
        "ScriptType: v4.00+",
        "PlayResX: 1920",
        "PlayResY: 1080",
        "WrapStyle: 2",
        "ScaledBorderAndShadow: yes",
        "",
        "[V4+ Styles]",
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
        "Style: DrawLayer,Noto Sans,20,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1",
        "Style: TaskTag,Noto Sans,21,&H00B7E76E,&H000000FF,&H00000000,&H00000000,1,0,0,0,100,100,1.6,0,1,0,0,7,0,0,0,1",
        "Style: StepCounter,Noto Sans,20,&H009BB4A3,&H000000FF,&H00000000,&H00000000,1,0,0,0,100,100,1.5,0,1,0,0,9,0,0,0,1",
        "Style: StepText,Noto Sans,29,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1",
        "",
        "[Events]",
        "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
        # Bottom progress track & emerald fill bar (0 -> 180.00s)
        f"Dialogue: 0,0:00:00.00,0:03:00.00,DrawLayer,,0,0,0,,{{\\pos(0,1075)\\an7\\bord0\\shad0\\1c&H00181F1A&\\1a&H55&\\p1}}m 0 0 l 1920 0 l 1920 5 l 0 5{{\\p0}}",
        f"Dialogue: 1,0:00:00.00,0:03:00.00,DrawLayer,,0,0,0,,{{\\pos(0,1075)\\an7\\bord0\\shad0\\1c&H0081B910&\\fscx0\\t(0,180000,\\fscx100)\\p1}}m 0 0 l 1920 0 l 1920 5 l 0 5{{\\p0}}",
        # Rock-steady persistent floating card container (98% opaque dark forest) so zero blinking or text bleed-through
        f"Dialogue: 0,0:00:00.15,0:02:59.95,DrawLayer,,0,0,0,,{{\\pos(0,0)\\an7\\bord0\\shad0\\blur4\\1c&H00000000&\\1a&HB0&\\fad(220,250)\\p1}}{card_shadow}{{\\p0}}",
        f"Dialogue: 1,0:00:00.15,0:02:59.95,DrawLayer,,0,0,0,,{{\\pos(0,0)\\an7\\bord1.5\\shad0\\1c&H001C2614&\\1a&H04&\\3c&H006E8B78&\\3a&H48&\\fad(220,250)\\p1}}{card_bg}{{\\p0}}",
        f"Dialogue: 2,0:00:00.15,0:02:59.95,DrawLayer,,0,0,0,,{{\\pos(0,0)\\an7\\bord0\\shad0\\1c&H0081B910&\\fad(220,250)\\p1}}{accent_bar}{{\\p0}}",
    ]

    srt_lines = []

    for idx, (start, end, step_badge, tag, rich_text, plain_text) in enumerate(CUES, start=1):
        st = ass_time(start)
        et = ass_time(end)
        fad = r"\fad(100,80)"

        ass_lines.append(
            f"Dialogue: 3,{st},{et},TaskTag,,0,0,0,,{{\\pos(240,956)\\an7{fad}}}{tag}"
        )
        ass_lines.append(
            f"Dialogue: 3,{st},{et},StepCounter,,0,0,0,,{{\\pos(1702,956)\\an9{fad}}}{step_badge}"
        )
        ass_lines.append(
            f"Dialogue: 3,{st},{et},StepText,,0,0,0,,{{\\pos(240,989)\\an7{fad}}}{rich_text}"
        )

        srt_lines.extend([
            str(idx),
            f"{srt_time(start)} --> {srt_time(end)}",
            f"{tag}\n{plain_text}",
            "",
        ])

    ass_path.write_text("\n".join(ass_lines) + "\n", encoding="utf-8")
    srt_path.write_text("\n".join(srt_lines), encoding="utf-8")
    print(f"Wrote {ass_path} ({len(CUES)} cues) and {srt_path}")


if __name__ == "__main__":
    main()
