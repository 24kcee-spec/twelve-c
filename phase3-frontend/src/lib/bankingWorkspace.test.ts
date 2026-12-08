import test from "node:test";
import assert from "node:assert/strict";
import {
  buildCommandActions,
  computePortfolioSummary,
  extractTaxYears,
  filterCommandActions,
  filterPortfolioBusinesses,
  getBusinessPortfolioMetrics,
} from "./bankingWorkspace";
import { emptyExpenses, Business, QpdCalculationOut } from "./types";
import { calculateQpd } from "./zimraMath";

function makeBusiness(id: string, name: string): Business {
  return {
    id,
    name,
    default_exchange_rate: 26.8,
    default_tax_rate: 0.25,
    default_aids_levy_rate: 0.03,
    taxpayer_category: "company_or_trust",
    special_qpd_case: "standard",
    registered_with_zimra: true,
    notice58_trade_type: null,
    years_in_operation: null,
    manufacturing_export_percent: null,
    created_at: "2026-01-10T08:00:00Z",
    updated_at: "2026-01-10T08:00:00Z",
  };
}

function makeCalc(overrides: Partial<QpdCalculationOut> = {}): QpdCalculationOut {
  const input_json = {
    usd_sales: 100000,
    zig_sales: 0,
    usd_expenses: { cost_of_sales: 0, salaries: 20000, other_expenses: 20000, capital_allowances: 0 },
    zig_expenses: emptyExpenses(),
    exchange_rate: 26.8,
    tax_rate: 0.25,
    aids_levy_rate: 0.03,
    quarter: overrides.quarter ?? 1,
    previous_qpds_paid_usd: 0,
    previous_qpds_paid_zig: 0,
    assessed_loss_usd: 0,
    assessed_loss_zig: 0,
    withholding_credits_usd: 0,
    withholding_credits_zig: 0,
  };
  const taxYear = overrides.tax_year ?? 2026;
  // Historical saved years may be displayed in the portfolio, but the
  // calculator only creates current calculations for configured years.
  const calculationYear = taxYear === 2024 ? 2025 : taxYear;
  return {
    id: overrides.id ?? "calc-1",
    business_id: overrides.business_id ?? "b1",
    tax_year: taxYear,
    quarter_label: overrides.quarter_label ?? `QPD${overrides.quarter ?? 1}`,
    quarter: overrides.quarter ?? 1,
    input_json,
    result_json: calculateQpd({ ...input_json, tax_year: calculationYear }),
    actual_usd_paid: overrides.actual_usd_paid ?? null,
    actual_zig_paid: overrides.actual_zig_paid ?? null,
    payment_confirmed_at: overrides.payment_confirmed_at ?? null,
    created_at: overrides.created_at ?? "2026-03-20T10:00:00Z",
  };
}

test("extractTaxYears returns unique years sorted descending", () => {
  const calcs = [makeCalc({ tax_year: 2024 }), makeCalc({ tax_year: 2026 }), makeCalc({ tax_year: 2025 }), makeCalc({ tax_year: 2026 })];
  assert.deepEqual(extractTaxYears(calcs), [2026, 2025, 2024]);
});

test("computePortfolioSummary aggregates overdue, upcoming, unconfirmed, and up-to-date businesses accurately", () => {
  const b1 = makeBusiness("b1", "Apex Logistics");
  const b2 = makeBusiness("b2", "Savanna Foods");
  const b3 = makeBusiness("b3", "NewCo Trading");

  // QPD1 due 25 Mar 2026; evaluate on 2026-04-01 so QPD1 is overdue if unpaid, and QPD2 (25 Jun) is upcoming
  const today = new Date(2026, 3, 1);

  const b1Q1Overdue = makeCalc({ id: "c1", business_id: "b1", quarter: 1, tax_year: 2026 });
  const b2Q1Paid = makeCalc({
    id: "c2",
    business_id: "b2",
    quarter: 1,
    tax_year: 2026,
    actual_usd_paid: 772.5,
    actual_zig_paid: 20703,
    payment_confirmed_at: "2026-03-24T10:00:00Z",
  });

  const summary = computePortfolioSummary(
    [
      { business: b1, calculations: [b1Q1Overdue] },
      { business: b2, calculations: [b2Q1Paid] },
      { business: b3, calculations: [] },
    ],
    today
  );

  assert.equal(summary.totalBusinesses, 3);
  assert.equal(summary.overdueBusinesses, 1);
  assert.equal(summary.overdueInstalments, 1);
  assert.equal(summary.unconfirmedCalculations, 1);
  assert.equal(summary.upToDateBusinesses, 1);
  assert.equal(summary.overdueUsd, b1Q1Overdue.result_json.net_payable_usd);
});

test("filterPortfolioBusinesses filters by search query and status bucket cleanly", () => {
  const b1 = makeBusiness("b1", "Apex Logistics");
  const b2 = makeBusiness("b2", "Savanna Foods");
  const today = new Date(2026, 3, 1);

  const items = [
    { business: b1, calculations: [makeCalc({ id: "c1", business_id: "b1", quarter: 1, tax_year: 2026 })] },
    {
      business: b2,
      calculations: [
        makeCalc({
          id: "c2",
          business_id: "b2",
          quarter: 1,
          tax_year: 2026,
          actual_usd_paid: 772.5,
          actual_zig_paid: 20703,
          payment_confirmed_at: "2026-03-24T10:00:00Z",
        }),
      ],
    },
  ];

  assert.equal(getBusinessPortfolioMetrics(items[0].calculations, today).status, "overdue");
  assert.equal(getBusinessPortfolioMetrics(items[1].calculations, today).status, "clear");

  assert.equal(filterPortfolioBusinesses(items, { query: "sav", filter: "all" }, today).length, 1);
  assert.equal(filterPortfolioBusinesses(items, { query: "", filter: "overdue" }, today)[0].business.id, "b1");
  assert.equal(filterPortfolioBusinesses(items, { query: "", filter: "clear" }, today)[0].business.id, "b2");
  assert.equal(filterPortfolioBusinesses(items, { query: "", filter: "attention" }, today).length, 1);
});

test("buildCommandActions and filterCommandActions rank business & reconciliation shortcuts cleanly", () => {
  const b1 = makeBusiness("b1", "Apex Logistics");
  const b2 = makeBusiness("b2", "Kwekwe Mining");
  const actions = buildCommandActions({
    businesses: [b1, b2],
    currentBusiness: b1,
    isStudyGuest: false,
  });

  const defaultList = filterCommandActions(actions, "");
  assert.ok(defaultList.some((a) => a.id === "nav-account"));
  assert.ok(defaultList.some((a) => a.id === "current-new-b1"));
  assert.ok(!actions.some((a) => a.id === "nav-integrations"));
  assert.equal(filterCommandActions(actions, "vercel").length, 0);

  const reconMatches = filterCommandActions(actions, "kwekwe");
  assert.equal(reconMatches.length, 3);
  assert.equal(reconMatches[0].title, "Kwekwe Mining");
  assert.ok(reconMatches.some((a) => a.href === "/dashboard/b2?view=reconciliation"));

  assert.equal(filterCommandActions(actions, "section 72").length, 0);
  assert.equal(filterCommandActions(actions, "notice 71").length, 0);
  assert.ok(filterCommandActions(actions, "notice 58").some((a) => a.id === "ref-learn"));
});

test("getBusinessPortfolioMetrics detects Notice 58 USD-only portfolios", () => {
  const today = new Date(2026, 3, 1);
  const stdMetrics = getBusinessPortfolioMetrics([makeCalc({ id: "s1", quarter: 1 })], today);
  assert.equal(stdMetrics.notice58Only, false);

  const n58Input = {
    usd_sales: 0,
    zig_sales: 0,
    usd_expenses: emptyExpenses(),
    zig_expenses: emptyExpenses(),
    exchange_rate: 26.8,
    tax_rate: 0.25,
    aids_levy_rate: 0.03,
    quarter: 1,
    previous_qpds_paid_usd: 0,
    previous_qpds_paid_zig: 0,
    assessed_loss_usd: 0,
    assessed_loss_zig: 0,
    withholding_credits_usd: 0,
    withholding_credits_zig: 0,
  };
  const n58Calc: QpdCalculationOut = {
    ...makeCalc({ id: "n1", quarter: 1 }),
    input_json: n58Input,
    result_json: calculateQpd({
      ...n58Input,
      tax_year: 2026,
      special_qpd_case: "notice58_unregistered_trade",
      registered_with_zimra: false,
      notice58_trade_type: "car_dealer",
    }),
  };
  const n58Metrics = getBusinessPortfolioMetrics([n58Calc], today);
  assert.equal(n58Metrics.notice58Only, true);
  assert.equal(n58Metrics.overdueUsd, 15000);
  assert.equal(n58Metrics.overdueZig, 0);
});

