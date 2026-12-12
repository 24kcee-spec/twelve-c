import Link from "next/link";
import { Badge, Button, Card, Disclosure, Eyebrow, SectionHeading } from "@/components/ui";
import { PublicHeader } from "@/components/PublicHeader";
import { ContextualBackNav } from "@/components/PageBreadcrumb";
import { InPageNavigation } from "@/components/InPageNavigation";
import { WalkthroughPlayer } from "@/components/WalkthroughPlayer";

export const metadata = {
  title: "How to use Twelve C | Walkthrough & Documentation",
  description:
    "Watch the Twelve C complete practical walkthrough and review ZIMRA QPD methodology, due dates, and worked examples.",
};

const SECTIONS = [
  { id: "walkthrough", label: "Walkthrough" },
  { id: "workflow", label: "Where Twelve C fits" },
  { id: "who", label: "Who must pay" },
  { id: "inputs", label: "What you enter" },
  { id: "method", label: "How it's calculated" },
  { id: "dates", label: "QPD dates" },
  { id: "example", label: "Worked example" },
  { id: "mistakes", label: "Common mistakes" },
  { id: "faq", label: "FAQ" },
];

const INPUTS = [
  {
    n: "01",
    title: "Business defaults",
    detail: "Exchange rate, corporate tax rate, and AIDS levy rate — set once, used on every calculation until overridden.",
  },
  {
    n: "02",
    title: "Monthly income",
    detail: "Actual sales for closed months plus an estimate for the month in progress, in USD and ZiG separately. Annualised automatically.",
  },
  {
    n: "03",
    title: "Deductions, add-backs & capital assets",
    detail: "Cost of sales, salaries and other expenses, plus tax adjustments such as depreciation add-backs, exempt income, recoupments and assessed losses. SIA is calculated for qualifying elected assets; non-SIA wear-and-tear is entered manually using a supported amount.",
  },
  {
    n: "04",
    title: "Currency split (PN 17/36/58 of 2026)",
    detail: "Computed automatically — Twelve C checks whether USD turnover exceeds 50% (Par. 1A 50:50 basis) or is 50% or less (Par. 1B independent Currency of Trade).",
  },
  {
    n: "05",
    title: "Confirmed payments",
    detail: "Amounts that you enter as already remitted, with dates and available payment references. These user-entered records carry forward into later QPD calculations; they are not matched to a bank feed or independently confirmed by ZIMRA.",
  },
];

const METHOD_STEPS = [
  {
    n: "01",
    title: "Paragraph 1A (50:50 basis) vs Paragraph 1B (Currency of Trade)",
    body: "Twelve C applies the currency-treatment rules in the relevant ZIMRA QPD notices and section 4A of the Finance Act [Chapter 23:04], as amended. For the 2026 rules, the 50:50 basis applies only when the foreign-currency share exceeds 50%; at 50% or less, the Currency of Trade basis applies.",
    why: "If USD turnover is strictly greater than 50% (Par. 1A), prior-year assessed losses b/f are subtracted from the pre-split taxable base first, then taxable profit is assessed on a 50% USD / 50% ZiG basis. If USD turnover is 50% or less (Par. 1B), USD and ZiG revenues and allowable expenses remain in their independent Currency of Trade with zero cross-currency expense pooling.",
  },
  {
    n: "02",
    title: "Adjusted income, add-backs and deductions",
    body: "Non-deductible accounting charges (depreciation, unapproved donations, entertainment, fines) are added back, exempt income is excluded, and statutory capital/scrapping allowances and finance costs are applied.",
    why: "Only deductible expenses in the active basis reduce taxable income — preventing accounting depreciation or mismatched currency conversions from distorting TaRMS returns.",
  },
  {
    n: "03",
    title: "Taxable profit, statutory rate (25% default), AIDS Levy (3%)",
    body: "Taxable profit = adjusted income − adjusted deductions (floored at zero). Income Tax applies your taxpayer category rate (25% standard default, or 0% / 15% / 17.5% / 20% special rates), and AIDS levy = Income Tax × 3%. Unregistered traders under Public Notice 58 of 2026 owe fixed quarterly USD charges instead.",
    why: "25.75% effective applies at the 25% standard rate, while special classifications apply reduced/exempt rates and Public Notice 58 fixes quarterly USD charges. Income Tax and AIDS Levy are reported on separate lines per instalment on TaRMS.",
  },
  {
    n: "04",
    title: "2026 return dates & cumulative payment schedule",
    body: "TaRMS QPD returns are due on 20 March, 20 June, 20 September, and 15 December; cumulative payments are due on 25 March (10%), 25 June (35%), 25 September (65%), and 20 December (100%).",
    why: "Each instalment due is that quarter's cumulative target minus what you've already confirmed paying — so a mid-year revision adjusts only what's still ahead, never what's already settled.",
  },
];

const QPD_SCHEDULE = [
  { q: "QPD1", returnDate: "20 March", date: "25 March", cumulative: 0.1 },
  { q: "QPD2", returnDate: "20 June", date: "25 June", cumulative: 0.35 },
  { q: "QPD3", returnDate: "20 September", date: "25 September", cumulative: 0.65 },
  { q: "QPD4", returnDate: "15 December", date: "20 December", cumulative: 1.0 },
];

// Figures below match the verified fixture in phase1-engine's test suite
// (USD sales 12,000 / salaries 3,000 / other expenses 8,900 / rate 26.8),
// checked against the source tax-computation workbook used to build the QPD engine. ITF 12C is the annual Income Tax Self-Assessment Return, not the quarterly provisional-tax remittance form. Do not edit
// these without re-verifying against that fixture.
const EXAMPLE_ROWS = [
  { label: "USD sales (annual estimate)", usd: "12,000.00" },
  { label: "Salaries", usd: "3,000.00" },
  { label: "Other expenses", usd: "8,900.00" },
  { label: "Exchange rate", usd: "26.8 ZiG / USD" },
];
const EXAMPLE_RESULTS = [
  { label: "Original sales mix (before tax-basis adjustment)", usd: "100% USD", zig: "0% ZiG", note: "The USD share exceeds 50%, so Paragraph 1A applies the 50:50 calculation basis reflected in the adjusted-income and deduction rows below." },
  { label: "Adjusted income", usd: "6,000.00", zig: "160,800.00" },
  { label: "Adjusted deductions", usd: "5,950.00", zig: "159,460.00" },
  { label: "Taxable profit", usd: "50.00", zig: "1,340.00" },
  { label: "Tax payable (25%)", usd: "12.50", zig: "335.00" },
  { label: "AIDS levy (3% of tax)", usd: "0.375", zig: "10.05" },
  { label: "Total tax due", usd: "12.875", zig: "345.05" },
];
const EXAMPLE_SCHEDULE = [
  { q: "QPD1 \u00b7 Ret 20 Mar / Pay 25 Mar", pct: "10%", usd: "1.29", zig: "34.51" },
  { q: "QPD2 \u00b7 Ret 20 Jun / Pay 25 Jun", pct: "25%", usd: "3.22", zig: "86.26" },
  { q: "QPD3 \u00b7 Ret 20 Sep / Pay 25 Sep", pct: "30%", usd: "3.86", zig: "103.52" },
  { q: "QPD4 \u00b7 Ret 15 Dec / Pay 20 Dec", pct: "35%", usd: "4.51", zig: "120.77" },
];

const MISTAKES = [
  "Converting a ZiG figure to USD (or vice-versa) before entering it — enter each amount in the currency it actually occurred in and let the engine apply Par. 1A or Par. 1B.",
  "Treating the 50/50 rule as always applying — under Public Notices 17, 36 & 58 of 2026 it only fires when USD turnover exceeds 50%; at 50% or below, Par. 1B keeps each currency separate.",
  "Reading the QPD percentages as four equal instalments instead of a cumulative target — QPD3's 30% is on top of the 35% already targeted by QPD2.",
  "Missing the TaRMS return deadline (20 Mar / 20 Jun / 20 Sep / 15 Dec), which falls 5 days before the payment due date.",
  "Leaving a capital asset out of the register or leaving accounting depreciation in Other Expenses without an add-back.",
];

const FAQ = [
  {
    q: "Does Twelve C file anything with ZIMRA on my behalf?",
    a: "No. Twelve C calculates and records your QPD figures and produces working papers and PDF summaries for your own records or for your accountant — it does not submit anything to ZIMRA directly.",
  },
  {
    q: "What if my USD and ZiG trade shares are exactly 50% / 50%?",
    a: "Under Public Notices 17, 36 & 58 of 2026, the Paragraph 1A 50:50 basis applies only when USD sales are strictly greater than 50%. At 50% or lower USD share, Paragraph 1B assesses each Currency of Trade independently without cross-currency expense pooling.",
  },
  {
    q: "Can I revise an earlier quarter's estimate?",
    a: "Yes — running a new calculation for a later quarter carries forward what you've already confirmed paying, so a revised annual estimate only changes what's still ahead, not instalments already settled.",
  },
  {
    q: "Where do the tax rate and AIDS levy figures come from?",
    a: "25% standard corporate tax and 3% AIDS levy on tax payable (25.75% effective), verified against ZIMRA's published rates. Twelve C also applies special statutory rates (0%, 15%, 17.5%, 20%) by taxpayer classification, fixed quarterly USD amounts for Public Notice 58 unregistered trader categories, and lets you configure custom rates per business.",
  },
  {
    q: "Can I run more than one business?",
    a: "Yes, under a single login, each with its own exchange rate, tax rate, and AIDS levy rate defaults.",
  },
];

export default function TutorialPage() {
  return (
    <main className="min-h-screen bg-paper">
      <PublicHeader />

      <div className="mx-auto max-w-4xl px-4 pb-24 pt-8 sm:px-6 sm:pt-10">
        <ContextualBackNav currentLabel="How Twelve C works" />
        <Eyebrow>Documentation</Eyebrow>
        <h1 className="mt-2 font-display text-3xl text-ink sm:text-4xl">
          How Twelve C calculates your QPD
        </h1>
        <p className="mt-3 max-w-2xl text-sm leading-relaxed text-ink-soft">
          A reference for how Twelve C prepares QPD estimates, explains the currency basis, and produces working papers for review before the official ZIMRA process.
        </p>

        <InPageNavigation sections={SECTIONS} />

        <section id="walkthrough" className="mt-8 scroll-mt-28">
          <WalkthroughPlayer />
        </section>

        <section id="workflow" className="mt-12 scroll-mt-28">
          <SectionHeading n="00" title="Where Twelve C fits in the accounting process" />
          <p className="mt-3 max-w-3xl text-sm leading-relaxed text-ink-soft">
            Twelve C is designed to sit between the business&apos;s accounting records and the official ZIMRA QPD process. It is a preparation and review workspace, not a replacement for source records, TaRMS or ZIMRA payment channels.
          </p>
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Card>
              <h3 className="text-sm font-semibold text-ink">1. Assemble source information</h3>
              <p className="mt-1 text-xs leading-relaxed text-ink-soft">Use the business&apos;s sales, expense, payroll and tax-supporting records. Enter amounts in the currency in which they arose and retain the underlying evidence outside Twelve C.</p>
            </Card>
            <Card>
              <h3 className="text-sm font-semibold text-ink">2. Prepare and review in Twelve C</h3>
              <p className="mt-1 text-xs leading-relaxed text-ink-soft">Run the QPD estimate, inspect the tax computation, currency treatment, cumulative schedule and saved working papers. Revise the estimate when the underlying information changes.</p>
            </Card>
            <Card>
              <h3 className="text-sm font-semibold text-ink">3. Complete the official ZIMRA process</h3>
              <p className="mt-1 text-xs leading-relaxed text-ink-soft">A responsible person checks the result and completes the applicable return and payment steps through ZIMRA&apos;s official channels. Twelve C does not connect to TaRMS to submit a return or initiate a payment.</p>
            </Card>
            <Card>
              <h3 className="text-sm font-semibold text-ink">4. Record and reconcile what was paid</h3>
              <p className="mt-1 text-xs leading-relaxed text-ink-soft">After a remittance, enter the actual date, currency, amount and available reference in the payment ledger. These are user-entered records, not bank-feed matches or independent ZIMRA confirmations.</p>
            </Card>
          </div>
          <div className="mt-4 rounded-lg border border-line bg-surface p-4">
            <h3 className="text-sm font-semibold text-ink">Do not confuse the ZIMRA forms</h3>
            <p className="mt-1 text-sm leading-relaxed text-ink-soft">
              ZIMRA identifies ITF 12B as the provisional-tax payment remittance form. ITF 12C is the annual Income Tax Self-Assessment Return. Twelve C is the name of this independent application; it is neither official form and does not replace either one.
            </p>
          </div>
        </section>

        <section id="who" className="mt-12 scroll-mt-28">
          <SectionHeading n="01" title="Who must pay QPDs" />
          <p className="mt-3 max-w-2xl text-sm leading-relaxed text-ink-soft">
            Every registered company, Private Business Corporation, and any
            individual with business or investment income outside formal
            employment is expected to self-assess and pay provisional tax in
            quarterly instalments, rather than one lump sum at year end.
          </p>
          <Card className="mt-4">
            <dl className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <dt className="font-mono text-[11px] uppercase tracking-[0.1em] text-ink-faint">Rate</dt>
                <dd className="mt-1 text-sm text-ink-soft">25% corporate tax + 3% AIDS levy (25.75% effective) standard; 0%–20% special categories &amp; Notice 58 fixed USD</dd>
              </div>
              <div>
                <dt className="font-mono text-[11px] uppercase tracking-[0.1em] text-ink-faint">Currencies</dt>
                <dd className="mt-1 text-sm text-ink-soft">USD and ZiG, assessed and reported separately</dd>
              </div>
              <div>
                <dt className="font-mono text-[11px] uppercase tracking-[0.1em] text-ink-faint">Basis</dt>
                <dd className="mt-1 text-sm text-ink-soft">Self-assessed estimate, revised as the year progresses</dd>
              </div>
            </dl>
          </Card>
        </section>

        <section id="inputs" className="mt-12 scroll-mt-28">
          <SectionHeading n="02" title="What you enter" />
          <p className="mt-3 max-w-2xl text-sm leading-relaxed text-ink-soft">
            Five inputs feed every calculation. Set the first once per
            business; the rest are entered or updated each quarter.
          </p>
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            {INPUTS.map((item) => (
              <Card key={item.n}>
                <div className="flex gap-3">
                  <span className="font-mono text-xs text-ink-faint">{item.n}</span>
                  <div>
                    <h3 className="text-sm font-semibold text-ink">{item.title}</h3>
                    <p className="mt-1 text-xs leading-relaxed text-ink-soft">{item.detail}</p>
                  </div>
                </div>
              </Card>
            ))}
          </div>
        </section>

        <section id="method" className="mt-12 scroll-mt-28">
          <SectionHeading n="03" title="How it's calculated" />
          <p className="mt-3 max-w-2xl text-sm leading-relaxed text-ink-soft">
            Four steps, run in order, every time. Expand any step for the
            statutory reasoning behind it.
          </p>
          <div className="mt-4 divide-y divide-line rounded-md border border-line bg-surface shadow-card">
            {METHOD_STEPS.map((step) => (
              <div key={step.n} className="p-4">
                <div className="flex gap-3">
                  <span className="font-mono text-xs text-ink-faint">{step.n}</span>
                  <div className="w-full">
                    <h3 className="text-sm font-semibold text-ink">{step.title}</h3>
                    <p className="mt-1 text-sm leading-relaxed text-ink-soft">{step.body}</p>
                    <details className="group mt-2">
                      <summary className="cursor-pointer text-xs font-medium text-usd [&::-webkit-details-marker]:hidden">
                        Why it matters
                      </summary>
                      <p className="mt-1.5 text-xs leading-relaxed text-ink-faint">{step.why}</p>
                    </details>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>

        <section id="dates" className="mt-12 scroll-mt-28">
          <SectionHeading n="04" title="QPD dates" />
          <p className="mt-3 max-w-2xl text-sm leading-relaxed text-ink-soft">
            A running cumulative target, not four equal chunks. Each
            instalment due is that quarter&apos;s target minus what you&apos;ve
            already confirmed paying.
          </p>
          <div className="mt-4 overflow-x-auto rounded-md border border-line bg-surface shadow-card">
            <table className="w-full min-w-[520px] border-collapse text-sm">
              <thead>
                <tr className="border-b border-line text-left">
                  <th className="px-4 py-3 font-mono text-[11px] uppercase tracking-[0.1em] text-ink-faint">Instalment</th>
                  <th className="px-4 py-3 font-mono text-[11px] uppercase tracking-[0.1em] text-ink-faint">Return due</th>
                  <th className="px-4 py-3 font-mono text-[11px] uppercase tracking-[0.1em] text-ink-faint">Payment due</th>
                  <th className="px-4 py-3 text-right font-mono text-[11px] uppercase tracking-[0.1em] text-ink-faint">Cumulative</th>
                </tr>
              </thead>
              <tbody>
                {QPD_SCHEDULE.map((row, i) => (
                  <tr key={row.q} className={i < QPD_SCHEDULE.length - 1 ? "border-b border-line" : ""}>
                    <td className="px-4 py-3 font-medium text-ink">{row.q}</td>
                    <td className="px-4 py-3 text-ink-soft">{row.returnDate}</td>
                    <td className="px-4 py-3 text-ink-soft">{row.date}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-ink">
                      {(row.cumulative * 100).toFixed(0)}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section id="example" className="mt-12 scroll-mt-28">
          <SectionHeading n="05" title="Worked example" />
          <p className="mt-3 max-w-2xl text-sm leading-relaxed text-ink-soft">
            A worked engine test scenario showing how the source figures flow through the calculation and QPD schedule. It is not an official ZIMRA form or a ZIMRA approval of the application.
          </p>

          <div className="letterhead mt-4 rounded-md border border-line bg-surface shadow-card">
            <div className="flex items-center justify-between border-b border-line px-4 py-3">
              <Eyebrow>Inputs</Eyebrow>
              <Badge variant="outline">Scenario A</Badge>
            </div>
            <table className="w-full border-collapse text-sm">
              <tbody>
                {EXAMPLE_ROWS.map((row, i) => (
                  <tr key={row.label} className={i < EXAMPLE_ROWS.length - 1 ? "border-b border-line" : ""}>
                    <td className="px-4 py-2.5 text-ink-soft">{row.label}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-ink">{row.usd}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="border-t border-line px-4 py-3">
              <Eyebrow>Result</Eyebrow>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[480px] border-collapse text-sm">
                <thead>
                  <tr className="border-b border-line text-left">
                    <th className="px-4 py-2 font-mono text-[11px] uppercase tracking-[0.1em] text-ink-faint">Line</th>
                    <th className="px-4 py-2 text-right font-mono text-[11px] uppercase tracking-[0.1em] text-usd">USD</th>
                    <th className="px-4 py-2 text-right font-mono text-[11px] uppercase tracking-[0.1em] text-zig">ZiG</th>
                  </tr>
                </thead>
                <tbody>
                  {EXAMPLE_RESULTS.map((row, i) => (
                    <tr
                      key={row.label}
                      className={`${i < EXAMPLE_RESULTS.length - 1 ? "border-b border-line" : ""} ${
                        row.label === "Total tax due" ? "font-semibold" : ""
                      }`}
                    >
                      <td className="px-4 py-2.5 text-ink-soft">
                        {row.label}
                        {row.note && <span className="ml-2 text-xs text-ink-faint">({row.note})</span>}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-ink">{row.usd}</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-ink">{row.zig}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="border-t border-line px-4 py-3">
              <Eyebrow>Schedule</Eyebrow>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[420px] border-collapse text-sm">
                <thead>
                  <tr className="border-b border-line text-left">
                    <th className="px-4 py-2 font-mono text-[11px] uppercase tracking-[0.1em] text-ink-faint">Instalment</th>
                    <th className="px-4 py-2 text-right font-mono text-[11px] uppercase tracking-[0.1em] text-ink-faint">%</th>
                    <th className="px-4 py-2 text-right font-mono text-[11px] uppercase tracking-[0.1em] text-usd">USD</th>
                    <th className="px-4 py-2 text-right font-mono text-[11px] uppercase tracking-[0.1em] text-zig">ZiG</th>
                  </tr>
                </thead>
                <tbody>
                  {EXAMPLE_SCHEDULE.map((row, i) => (
                    <tr key={row.q} className={i < EXAMPLE_SCHEDULE.length - 1 ? "border-b border-line" : ""}>
                      <td className="px-4 py-2.5 text-ink-soft">{row.q}</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-ink-faint">{row.pct}</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-ink">{row.usd}</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-ink">{row.zig}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>

        <section id="mistakes" className="mt-12 scroll-mt-28">
          <SectionHeading n="06" title="Common mistakes" />
          <Card className="mt-4 border-danger/30">
            <ul className="space-y-2.5 text-sm leading-relaxed text-ink-soft">
              {MISTAKES.map((m) => (
                <li key={m} className="flex gap-2.5">
                  <span className="mt-1 h-1 w-1 shrink-0 rounded-full bg-danger" />
                  <span>{m}</span>
                </li>
              ))}
            </ul>
          </Card>
        </section>

        <section id="faq" className="mt-12 scroll-mt-28">
          <SectionHeading n="07" title="Frequently asked questions" />
          <Card className="mt-4">
            {FAQ.map((item) => (
              <Disclosure key={item.q} summary={item.q}>
                {item.a}
              </Disclosure>
            ))}
          </Card>
        </section>

        <p className="mt-10 text-xs leading-relaxed text-ink-faint">
          This page is a reference for how figures are derived, not tax
          advice — rates and rules reflect our best understanding of current
          ZIMRA policy and can change with each national budget. See our{" "}
          <Link href="/legal/disclaimer" className="text-usd hover:underline">
            disclaimer
          </Link>{" "}
          and confirm anything material against ZIMRA&apos;s TaRMS portal or a
          registered tax practitioner.
        </p>

        <div className="mt-10 rounded-md border border-usd/30 bg-usd-soft p-5 text-center">
          <p className="text-sm text-ink-soft">Ready to see it with your own numbers?</p>
          <Link href="/register" className="mt-3 inline-block">
            <Button variant="primary">Get started</Button>
          </Link>
        </div>
      </div>
    </main>
  );
}
