import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { calculateQpd, type EngineQpdInput } from "./zimraMath";
import { emptyAdjustments, emptyExpenses } from "./types";

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(THIS_DIR, "../../..");
const PHASE1_ENGINE = path.join(REPO_ROOT, "phase1-engine/src/zimra_qpd");
const PHASE2_ENGINE = path.join(REPO_ROOT, "phase2-backend/engine/zimra_qpd");

function runPythonVector(input: EngineQpdInput) {
  const script = `
import dataclasses, json, sys
sys.path.insert(0, ${JSON.stringify(path.join(REPO_ROOT, "phase1-engine/src"))})
from zimra_qpd.calculator import CurrencyExpenses, CurrencyTaxAdjustments, QpdInput, calculate_qpd

payload = json.loads(sys.stdin.read())
payload["usd_expenses"] = CurrencyExpenses(**payload.pop("usd_expenses"))
payload["zig_expenses"] = CurrencyExpenses(**payload.pop("zig_expenses"))
if payload.get("usd_adjustments") is not None:
    payload["usd_adjustments"] = CurrencyTaxAdjustments(**payload.pop("usd_adjustments"))
else:
    payload.pop("usd_adjustments", None)
if payload.get("zig_adjustments") is not None:
    payload["zig_adjustments"] = CurrencyTaxAdjustments(**payload.pop("zig_adjustments"))
else:
    payload.pop("zig_adjustments", None)
res = calculate_qpd(QpdInput(**payload))
out = dataclasses.asdict(res)
out["schedule"] = [
    {**dataclasses.asdict(s), "usd_balance": s.usd_balance, "zig_balance": s.zig_balance}
    for s in res.schedule
]
print(json.dumps(out))
`;
  const stdout = execFileSync("python3", ["-c", script], {
    input: JSON.stringify(input),
    encoding: "utf8",
  });
  return JSON.parse(stdout) as Record<string, unknown>;
}

const SCENARIOS: { name: string; input: EngineQpdInput }[] = [
  {
    name: "Paragraph 1A 50:50 basis with prior payments, adjustments & QPD3 cumulative",
    input: {
      tax_year: 2026,
      quarter: 3,
      usd_sales: 100000,
      zig_sales: 536000,
      usd_expenses: { cost_of_sales: 30000, salaries: 10000, other_expenses: 5000, capital_allowances: 2000 },
      zig_expenses: { cost_of_sales: 100000, salaries: 40000, other_expenses: 15000, capital_allowances: 0 },
      usd_adjustments: { ...emptyAdjustments(), depreciation: 1000, recoupments: 2500 },
      zig_adjustments: { ...emptyAdjustments(), fines_penalties: 5000 },
      exchange_rate: 26.8,
      tax_rate: 0.25,
      aids_levy_rate: 0.03,
      previous_qpds_paid_usd: 1500,
      previous_qpds_paid_zig: 40200,
      assessed_loss_usd: 4000,
      assessed_loss_zig: 26800,
      other_tax_credits_usd: 500,
      other_tax_credits_zig: 13400,
      other_tax_credit_reference: "DTR-PARITY-01",
      withholding_credits_usd: 0,
      withholding_credits_zig: 0,
      withholding_section80_usd: 250,
      withholding_directors_fees_usd: 100,
      withholding_other_usd: 50,
      withholding_credit_reference: "WHT-PARITY-01",
    },
  },
  {
    name: "Paragraph 1B currency-of-trade ZiG-dominant",
    input: {
      tax_year: 2026,
      quarter: 2,
      usd_sales: 10000,
      zig_sales: 804000,
      usd_expenses: { ...emptyExpenses(), cost_of_sales: 4000 },
      zig_expenses: { ...emptyExpenses(), cost_of_sales: 200000 },
      exchange_rate: 26.8,
      tax_rate: 0.25,
      aids_levy_rate: 0.03,
      previous_qpds_paid_usd: 150,
      previous_qpds_paid_zig: 4000,
      assessed_loss_usd: 0,
      assessed_loss_zig: 50000,
      withholding_credits_usd: 0,
      withholding_credits_zig: 0,
    },
  },
  {
    name: "Section 13C cap across USD + ZiG spend with rural academy qualification",
    input: {
      tax_year: 2026,
      quarter: 4,
      usd_sales: 220000,
      zig_sales: 0,
      usd_expenses: { ...emptyExpenses(), salaries: 50000 },
      zig_expenses: emptyExpenses(),
      exchange_rate: 26.8,
      tax_rate: 0.25,
      aids_levy_rate: 0.03,
      previous_qpds_paid_usd: 0,
      previous_qpds_paid_zig: 0,
      assessed_loss_usd: 0,
      assessed_loss_zig: 0,
      withholding_credits_usd: 0,
      withholding_credits_zig: 0,
      taxpayer_category: "company_or_trust",
      sports_corporate_taxpayer_confirmed: true,
      sports_activity_type: "rural_sports_academy",
      sports_programme_name: "Matobo Youth Academy",
      sports_rural_location: "Matobo Rural District Council",
      sports_rural_academy_qualification_confirmed: true,
      sports_expenditure_date: "2026-08-15",
      sports_prior_year_tax_compliant: true,
      sports_nssa_compliant: true,
      sports_evidence_reference: "INV-13C-2026",
      sports_exchange_rate_source: "RBZ Interbank 15 Aug 2026",
      sports_expenditure_credit_usd: 8000,
      sports_expenditure_credit_zig: 134000,
    },
  },
  {
    name: "Public Notice 58 fixed quarterly unregistered trade",
    input: {
      tax_year: 2026,
      quarter: 3,
      usd_sales: 0,
      zig_sales: 0,
      usd_expenses: emptyExpenses(),
      zig_expenses: emptyExpenses(),
      exchange_rate: 26.8,
      tax_rate: 0.25,
      aids_levy_rate: 0.03,
      previous_qpds_paid_usd: 9000,
      previous_qpds_paid_zig: 0,
      assessed_loss_usd: 0,
      assessed_loss_zig: 0,
      withholding_credits_usd: 0,
      withholding_credits_zig: 0,
      special_qpd_case: "notice58_unregistered_trade",
      registered_with_zimra: false,
      notice58_trade_type: "spare_parts_dealer",
    },
  },
  {
    name: "Zero-income edge case",
    input: {
      tax_year: 2025,
      quarter: 1,
      usd_sales: 0,
      zig_sales: 0,
      usd_expenses: { ...emptyExpenses(), salaries: 1200 },
      zig_expenses: emptyExpenses(),
      exchange_rate: 26.8,
      tax_rate: 0.25,
      aids_levy_rate: 0.03,
      previous_qpds_paid_usd: 0,
      previous_qpds_paid_zig: 0,
      assessed_loss_usd: 0,
      assessed_loss_zig: 0,
      withholding_credits_usd: 0,
      withholding_credits_zig: 0,
    },
  },
  {
    name: "Registry-controlled rate override when legacy rates supplied",
    input: {
      tax_year: 2026,
      quarter: 1,
      usd_sales: 100000,
      zig_sales: 0,
      usd_expenses: emptyExpenses(),
      zig_expenses: emptyExpenses(),
      exchange_rate: 26.8,
      tax_rate: 0.2,
      aids_levy_rate: 0.01,
      previous_qpds_paid_usd: 0,
      previous_qpds_paid_zig: 0,
      assessed_loss_usd: 0,
      assessed_loss_zig: 0,
      withholding_credits_usd: 0,
      withholding_credits_zig: 0,
    },
  },
  {
    name: "Exact 50.00% USD threshold remains under Paragraph 1B currency-of-trade",
    input: {
      tax_year: 2026,
      quarter: 1,
      usd_sales: 50000,
      zig_sales: 1340000, // 50,000 USD equiv -> exact 50.00%
      usd_expenses: { ...emptyExpenses(), cost_of_sales: 10000 },
      zig_expenses: { ...emptyExpenses(), cost_of_sales: 268000 },
      exchange_rate: 26.8,
      tax_rate: 0.25,
      aids_levy_rate: 0.03,
      previous_qpds_paid_usd: 0,
      previous_qpds_paid_zig: 0,
      assessed_loss_usd: 0,
      assessed_loss_zig: 0,
      withholding_credits_usd: 0,
      withholding_credits_zig: 0,
    },
  },
  {
    name: "Just above 50% USD threshold (50.01%) triggers Paragraph 1A 50:50 split",
    input: {
      tax_year: 2026,
      quarter: 1,
      usd_sales: 50020,
      zig_sales: 1340000,
      usd_expenses: { ...emptyExpenses(), cost_of_sales: 10000 },
      zig_expenses: { ...emptyExpenses(), cost_of_sales: 268000 },
      exchange_rate: 26.8,
      tax_rate: 0.25,
      aids_levy_rate: 0.03,
      previous_qpds_paid_usd: 0,
      previous_qpds_paid_zig: 0,
      assessed_loss_usd: 0,
      assessed_loss_zig: 0,
      withholding_credits_usd: 0,
      withholding_credits_zig: 0,
    },
  },
  {
    name: "100% ZiG operations under Paragraph 1B with zero USD",
    input: {
      tax_year: 2026,
      quarter: 2,
      usd_sales: 0,
      zig_sales: 2680000,
      usd_expenses: emptyExpenses(),
      zig_expenses: { cost_of_sales: 800000, salaries: 200000, other_expenses: 100000, capital_allowances: 50000 },
      exchange_rate: 26.8,
      tax_rate: 0.25,
      aids_levy_rate: 0.03,
      previous_qpds_paid_usd: 0,
      previous_qpds_paid_zig: 40000,
      assessed_loss_usd: 0,
      assessed_loss_zig: 100000,
      withholding_credits_usd: 0,
      withholding_credits_zig: 5000,
      withholding_credit_reference: "WHT-1B-01",
    },
  },
  {
    name: "Assessed loss larger than taxable profit zeros tax cleanly",
    input: {
      tax_year: 2026,
      quarter: 2,
      usd_sales: 60000,
      zig_sales: 0,
      usd_expenses: { ...emptyExpenses(), cost_of_sales: 20000 },
      zig_expenses: emptyExpenses(),
      exchange_rate: 26.8,
      tax_rate: 0.25,
      aids_levy_rate: 0.03,
      previous_qpds_paid_usd: 0,
      previous_qpds_paid_zig: 0,
      assessed_loss_usd: 80000,
      assessed_loss_zig: 0,
      withholding_credits_usd: 0,
      withholding_credits_zig: 0,
    },
  },
  {
    name: "Section 13C excess credit carried forward when tax payable < credit",
    input: {
      tax_year: 2026,
      quarter: 1,
      usd_sales: 10000,
      zig_sales: 0,
      usd_expenses: { ...emptyExpenses(), salaries: 2000 },
      zig_expenses: emptyExpenses(),
      exchange_rate: 26.8,
      tax_rate: 0.25,
      aids_levy_rate: 0.03,
      previous_qpds_paid_usd: 0,
      previous_qpds_paid_zig: 0,
      assessed_loss_usd: 0,
      assessed_loss_zig: 0,
      withholding_credits_usd: 0,
      withholding_credits_zig: 0,
      taxpayer_category: "company_or_trust",
      sports_corporate_taxpayer_confirmed: true,
      sports_activity_type: "registered_youth_development_programme",
      sports_programme_name: "Highfield Youth Track",
      sports_programme_registration_reference: "SRC-2026-09",
      sports_expenditure_date: "2026-02-10",
      sports_prior_year_tax_compliant: true,
      sports_nssa_compliant: true,
      sports_evidence_reference: "INV-13C-CF",
      sports_expenditure_credit_usd: 5000,
    },
  },
  {
    name: "Section 13C added to assessed loss when taxpayer is already in genuine loss",
    input: {
      tax_year: 2026,
      quarter: 1,
      usd_sales: 10000,
      zig_sales: 0,
      usd_expenses: { ...emptyExpenses(), cost_of_sales: 25000 },
      zig_expenses: emptyExpenses(),
      exchange_rate: 26.8,
      tax_rate: 0.25,
      aids_levy_rate: 0.03,
      previous_qpds_paid_usd: 0,
      previous_qpds_paid_zig: 0,
      assessed_loss_usd: 0,
      assessed_loss_zig: 0,
      withholding_credits_usd: 0,
      withholding_credits_zig: 0,
      taxpayer_category: "company_or_trust",
      sports_corporate_taxpayer_confirmed: true,
      sports_activity_type: "rural_sports_academy",
      sports_programme_name: "Binga Sports Academy",
      sports_rural_location: "Binga RDC",
      sports_rural_academy_qualification_confirmed: true,
      sports_expenditure_date: "2026-03-01",
      sports_prior_year_tax_compliant: true,
      sports_nssa_compliant: true,
      sports_evidence_reference: "INV-13C-LOSS",
      sports_expenditure_credit_usd: 4000,
    },
  },
  {
    name: "Withholding tax exceeding cumulative due clamps net payable at zero",
    input: {
      tax_year: 2026,
      quarter: 1,
      usd_sales: 40000,
      zig_sales: 0,
      usd_expenses: emptyExpenses(),
      zig_expenses: emptyExpenses(),
      exchange_rate: 26.8,
      tax_rate: 0.25,
      aids_levy_rate: 0.03,
      previous_qpds_paid_usd: 0,
      previous_qpds_paid_zig: 0,
      assessed_loss_usd: 0,
      assessed_loss_zig: 0,
      withholding_credits_usd: 5000,
      withholding_credits_zig: 200000,
      withholding_credit_reference: "WHT-MAX-01",
    },
  },
  {
    name: "Previous QPDs paid exceeding cumulative due clamps net payable at zero",
    input: {
      tax_year: 2026,
      quarter: 3,
      usd_sales: 80000,
      zig_sales: 0,
      usd_expenses: { ...emptyExpenses(), salaries: 20000 },
      zig_expenses: emptyExpenses(),
      exchange_rate: 26.8,
      tax_rate: 0.25,
      aids_levy_rate: 0.03,
      previous_qpds_paid_usd: 15000,
      previous_qpds_paid_zig: 400000,
      assessed_loss_usd: 0,
      assessed_loss_zig: 0,
      withholding_credits_usd: 0,
      withholding_credits_zig: 0,
    },
  },
  {
    name: "Other credits applied before Section 13C before AIDS levy",
    input: {
      tax_year: 2026,
      quarter: 4,
      usd_sales: 120000,
      zig_sales: 1072000,
      usd_expenses: { ...emptyExpenses(), cost_of_sales: 20000 },
      zig_expenses: { ...emptyExpenses(), cost_of_sales: 200000 },
      exchange_rate: 26.8,
      tax_rate: 0.25,
      aids_levy_rate: 0.03,
      previous_qpds_paid_usd: 1200,
      previous_qpds_paid_zig: 30000,
      assessed_loss_usd: 0,
      assessed_loss_zig: 0,
      other_tax_credits_usd: 800,
      other_tax_credits_zig: 10000,
      other_tax_credit_reference: "DTR-ORDER-01",
      withholding_credits_usd: 0,
      withholding_credits_zig: 0,
      withholding_section80_usd: 100,
      withholding_directors_fees_zig: 1340,
      withholding_credit_reference: "WHT-ORDER-01",
      taxpayer_category: "company_or_trust",
      sports_corporate_taxpayer_confirmed: true,
      sports_activity_type: "registered_youth_development_programme",
      sports_programme_name: "Harare Youth Tennis",
      sports_programme_registration_reference: "SRC-ORDER-01",
      sports_expenditure_date: "2026-10-12",
      sports_prior_year_tax_compliant: true,
      sports_nssa_compliant: true,
      sports_evidence_reference: "INV-ORDER-01",
      sports_expenditure_credit_usd: 1500,
    },
  },
  {
    name: "Full add-backs and allowable tax computation adjustments",
    input: {
      tax_year: 2026,
      quarter: 2,
      usd_sales: 150000,
      zig_sales: 536000,
      usd_expenses: { cost_of_sales: 40000, salaries: 20000, other_expenses: 30000, capital_allowances: 5000 },
      zig_expenses: { cost_of_sales: 100000, salaries: 50000, other_expenses: 80000, capital_allowances: 10000 },
      usd_adjustments: {
        depreciation: 3000,
        unapproved_donations: 1000,
        entertainment: 500,
        fines_penalties: 500,
        recoupments: 4000,
        exempt_income: 2000,
        finance_costs: 1500,
        scrapping_allowance: 500,
      },
      zig_adjustments: {
        depreciation: 10000,
        unapproved_donations: 5000,
        entertainment: 0,
        fines_penalties: 5000,
        recoupments: 26800,
        exempt_income: 13400,
        finance_costs: 8000,
        scrapping_allowance: 2000,
      },
      exchange_rate: 26.8,
      tax_rate: 0.25,
      aids_levy_rate: 0.03,
      previous_qpds_paid_usd: 0,
      previous_qpds_paid_zig: 0,
      assessed_loss_usd: 0,
      assessed_loss_zig: 0,
      withholding_credits_usd: 0,
      withholding_credits_zig: 0,
    },
  },
  {
    name: "Migrated transport operator special QPD profile",
    input: {
      tax_year: 2026,
      quarter: 2,
      usd_sales: 90000,
      zig_sales: 0,
      usd_expenses: { ...emptyExpenses(), cost_of_sales: 30000 },
      zig_expenses: emptyExpenses(),
      exchange_rate: 26.8,
      tax_rate: 0.25,
      aids_levy_rate: 0.03,
      previous_qpds_paid_usd: 400,
      previous_qpds_paid_zig: 10000,
      assessed_loss_usd: 0,
      assessed_loss_zig: 0,
      withholding_credits_usd: 0,
      withholding_credits_zig: 0,
      taxpayer_category: "individual_trade",
      special_qpd_case: "migrated_transport_operator",
      registered_with_zimra: false,
    },
  },
  {
    name: "Manufacturing exporter >=51% qualifies for 15% corporate rate",
    input: {
      tax_year: 2026,
      quarter: 1,
      usd_sales: 200000,
      zig_sales: 0,
      usd_expenses: { ...emptyExpenses(), cost_of_sales: 100000 },
      zig_expenses: emptyExpenses(),
      exchange_rate: 26.8,
      tax_rate: 0.15,
      aids_levy_rate: 0.03,
      previous_qpds_paid_usd: 0,
      previous_qpds_paid_zig: 0,
      assessed_loss_usd: 0,
      assessed_loss_zig: 0,
      withholding_credits_usd: 0,
      withholding_credits_zig: 0,
      taxpayer_category: "manufacturing_exporter",
      manufacturing_export_percent: 60,
    },
  },
  {
    name: "Pension fund 15% tax rate across multi-currency QPD4",
    input: {
      tax_year: 2026,
      quarter: 4,
      usd_sales: 120000,
      zig_sales: 1340000,
      usd_expenses: { ...emptyExpenses(), salaries: 20000 },
      zig_expenses: { ...emptyExpenses(), salaries: 268000 },
      exchange_rate: 26.8,
      tax_rate: 0.15,
      aids_levy_rate: 0.03,
      previous_qpds_paid_usd: 5000,
      previous_qpds_paid_zig: 100000,
      assessed_loss_usd: 0,
      assessed_loss_zig: 0,
      withholding_credits_usd: 0,
      withholding_credits_zig: 0,
      taxpayer_category: "pension_fund",
    },
  },
  {
    name: "Public Notice 58 car_dealer overpaid clamped cleanly to zero",
    input: {
      tax_year: 2026,
      quarter: 2,
      usd_sales: 0,
      zig_sales: 0,
      usd_expenses: emptyExpenses(),
      zig_expenses: emptyExpenses(),
      exchange_rate: 26.8,
      tax_rate: 0.25,
      aids_levy_rate: 0.03,
      previous_qpds_paid_usd: 35000,
      previous_qpds_paid_zig: 0,
      assessed_loss_usd: 0,
      assessed_loss_zig: 0,
      withholding_credits_usd: 0,
      withholding_credits_zig: 0,
      special_qpd_case: "notice58_unregistered_trade",
      registered_with_zimra: false,
      notice58_trade_type: "car_dealer",
    },
  },
];

describe("Python <-> TypeScript engine parity & zero-drift verification", () => {
  it("keeps phase1-engine/src/zimra_qpd and phase2-backend/engine/zimra_qpd byte-for-byte identical", () => {
    const p1Files = fs.readdirSync(PHASE1_ENGINE).filter((f) => f.endsWith(".py")).sort();
    const p2Files = fs.readdirSync(PHASE2_ENGINE).filter((f) => f.endsWith(".py")).sort();
    assert.deepEqual(p1Files, p2Files);
    for (const file of p1Files) {
      const a = fs.readFileSync(path.join(PHASE1_ENGINE, file), "utf8");
      const b = fs.readFileSync(path.join(PHASE2_ENGINE, file), "utf8");
      assert.equal(a, b, `Engine drift detected in ${file}`);
    }
  });

  for (const scenario of SCENARIOS) {
    it(`matches Python engine output on: ${scenario.name}`, () => {
      const tsRes = calculateQpd(scenario.input) as unknown as Record<string, unknown>;
      const pyRes = runPythonVector(scenario.input);

      assert.equal(tsRes.rule_mode, pyRes.rule_mode);
      assert.equal(tsRes.rule_version, pyRes.rule_version);
      assert.equal(tsRes.due_date, pyRes.due_date);
      assert.equal(tsRes.return_due_date, pyRes.return_due_date);

      const numericKeys = [
        "usd_ratio", "zig_ratio", "payment_ratio_usd", "payment_ratio_zig",
        "adjusted_income_usd", "adjusted_income_zig",
        "adjusted_deductions_usd", "adjusted_deductions_zig",
        "taxable_profit_usd", "taxable_profit_zig",
        "tax_payable_usd", "tax_payable_zig",
        "aids_levy_usd", "aids_levy_zig",
        "total_tax_usd", "total_tax_zig",
        "cumulative_percentage", "cumulative_due_usd", "cumulative_due_zig",
        "previous_paid_usd", "previous_paid_zig",
        "net_payable_usd", "net_payable_zig",
        "sports_credit_eligible_usd", "sports_credit_eligible_zig",
        "sports_credit_applied_usd", "sports_credit_applied_zig",
        "sports_credit_carried_forward_usd", "sports_credit_carried_forward_zig",
        "other_credits_applied_usd", "other_credits_applied_zig",
        "withholding_total_usd", "withholding_total_zig",
        "fifty_fifty_excess_usd_transferred",
      ];
      for (const k of numericKeys) {
        const diff = Math.abs(Number(tsRes[k]) - Number(pyRes[k]));
        assert.ok(diff <= 0.01, `${k} drifted: TS=${tsRes[k]} vs PY=${pyRes[k]}`);
      }

      const tsSchedule = (tsRes.schedule as Array<Record<string, unknown>>) ?? [];
      const pySchedule = (pyRes.schedule as Array<Record<string, unknown>>) ?? [];
      assert.equal(tsSchedule.length, pySchedule.length);
      for (let i = 0; i < tsSchedule.length; i++) {
        assert.equal(tsSchedule[i].quarter_label, pySchedule[i].quarter_label);
        assert.equal(tsSchedule[i].return_date, pySchedule[i].return_date);
        assert.ok(Math.abs(Number(tsSchedule[i].usd) - Number(pySchedule[i].usd)) <= 0.01);
        assert.ok(Math.abs(Number(tsSchedule[i].zig) - Number(pySchedule[i].zig)) <= 0.01);
      }
    });
  }
});
