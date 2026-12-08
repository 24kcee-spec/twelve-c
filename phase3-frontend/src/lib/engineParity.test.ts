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
    });
  }
});
