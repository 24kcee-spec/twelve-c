import test from "node:test";
import assert from "node:assert/strict";
import {
  cacheKeys,
  cachedFetch,
  clearWorkspaceCache,
  dedupeInflight,
  patchCalculationInList,
  patchCompliancePayment,
  readCache,
  readCacheEntry,
  removeCalculationFromList,
  seedBusinessesCache,
  subscribeCacheKey,
  writeCache,
} from "./workspaceCache";
import { Business, BusinessCompliance, QpdCalculationOut } from "./types";

function makeBiz(id: string, name: string): Business {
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
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
  };
}

function makeCalc(id: string, taxYear = 2026, quarter = 1): QpdCalculationOut {
  return {
    id,
    business_id: "b1",
    tax_year: taxYear,
    quarter_label: `QPD${quarter}`,
    quarter,
    input_json: {
      usd_sales: 10000,
      zig_sales: 0,
      usd_expenses: { cost_of_sales: 0, salaries: 0, other_expenses: 0, capital_allowances: 0 },
      zig_expenses: { cost_of_sales: 0, salaries: 0, other_expenses: 0, capital_allowances: 0 },
      exchange_rate: 26.8,
      tax_rate: 0.25,
      aids_levy_rate: 0.03,
      quarter,
      previous_qpds_paid_usd: 0,
      previous_qpds_paid_zig: 0,
      assessed_loss_usd: 0,
      assessed_loss_zig: 0,
      withholding_credits_usd: 0,
      withholding_credits_zig: 0,
    },
    result_json: {
      total_tax_usd: 1000,
      total_tax_zig: 26800,
      net_payable_usd: 100,
      net_payable_zig: 2680,
      cumulative_percentage: 0.1,
      tax_usd: 100,
      tax_zig: 2680,
      aids_levy_usd: 3,
      aids_levy_zig: 80.4,
      gross_cumulative_tax_usd: 100,
      gross_cumulative_tax_zig: 2680,
      previous_paid_usd: 0,
      previous_paid_zig: 0,
      trade_ratio_usd: 1,
      trade_ratio_zig: 0,
      qpd_split_usd: 1,
      qpd_split_zig: 0,
      schedule: [],
    } as unknown as QpdCalculationOut["result_json"],
    actual_usd_paid: 0,
    actual_zig_paid: 0,
    payment_confirmed_at: null,
    created_at: "2026-01-15T00:00:00Z",
  };
}

test("dedupeInflight shares concurrent calls and clears after resolution", async () => {
  clearWorkspaceCache();
  let calls = 0;
  const fetcher = async () => {
    calls += 1;
    await new Promise((r) => setTimeout(r, 10));
    return ["ok"];
  };

  const [a, b] = await Promise.all([
    dedupeInflight("key-1", fetcher),
    dedupeInflight("key-1", fetcher),
  ]);
  assert.equal(calls, 1);
  assert.deepEqual(a, ["ok"]);
  assert.deepEqual(b, ["ok"]);

  await dedupeInflight("key-1", fetcher);
  assert.equal(calls, 2);
});

test("cachedFetch serves fresh hits without refetching and supports force bypass", async () => {
  clearWorkspaceCache();
  let calls = 0;
  const fetcher = async () => {
    calls += 1;
    return { count: calls };
  };

  const first = await cachedFetch("stats", fetcher, { ttlMs: 5000, now: 1000 });
  const second = await cachedFetch("stats", fetcher, { ttlMs: 5000, now: 2000 });
  assert.equal(first.count, 1);
  assert.equal(second.count, 1);
  assert.equal(calls, 1);

  const forced = await cachedFetch("stats", fetcher, { force: true, ttlMs: 5000, now: 2500 });
  assert.equal(forced.count, 2);
  assert.equal(calls, 2);

  const staleCheck = readCacheEntry<{ count: number }>("stats", 100, Date.now() + 500);
  assert.equal(staleCheck?.fresh, false);
});

test("seedBusinessesCache populates list and per-business cache and notifies listeners", () => {
  clearWorkspaceCache();
  let notifications = 0;
  const unsub = subscribeCacheKey("businesses", () => {
    notifications += 1;
  });

  const b1 = makeBiz("b1", "Alpha");
  const b2 = makeBiz("b2", "Beta");
  seedBusinessesCache([b1, b2]);

  assert.equal(notifications, 1);
  assert.equal(readCache<Business[]>(cacheKeys.businesses())?.length, 2);
  assert.equal(readCache<Business>(cacheKeys.business("b1"))?.name, "Alpha");
  assert.equal(readCache<Business>(cacheKeys.business("b2"))?.name, "Beta");

  unsub();
  writeCache(cacheKeys.businesses(), [b1]);
  assert.equal(notifications, 1);
});

test("optimistic patch helpers update calculation lists and compliance quarters cleanly", () => {
  const c1 = makeCalc("c1", 2026, 1);
  const c2 = makeCalc("c2", 2026, 2);
  const updatedC1 = { ...c1, actual_usd_paid: 100, payment_confirmed_at: "2026-03-20T10:00:00Z" };

  const patchedList = patchCalculationInList([c2, c1], updatedC1);
  assert.equal(patchedList?.[1].actual_usd_paid, 100);
  assert.equal(removeCalculationFromList(patchedList, "c1")?.length, 1);

  const compliance: BusinessCompliance = {
    business_id: "b1",
    tax_year: 2026,
    has_data: true,
    overall_status: "under_estimated",
    usd: null,
    zig: null,
    latest_calculated_quarter: 1,
    quarters_missing: [2, 3, 4],
    quarters: [
      {
        quarter: 1,
        quarter_label: "QPD1",
        due_date: "2026-03-25",
        has_calculation: true,
        calculation_id: "c1",
        calculated_at: "2026-01-15T00:00:00Z",
        projected_annual_profit_usd: 10000,
        projected_annual_profit_zig: 0,
        total_projected_tax_usd: 1000,
        total_projected_tax_zig: 26800,
        cumulative_percentage: 0.1,
        required_cumulative_tax_usd: 100,
        required_cumulative_tax_zig: 2680,
        previous_paid_usd: 0,
        previous_paid_zig: 0,
        net_due_usd: 100,
        net_due_zig: 2680,
        actual_usd_paid: 0,
        actual_zig_paid: 0,
        payment_confirmed_at: null,
      },
    ],
  };

  const patchedComp = patchCompliancePayment(compliance, "c1", 60, 1000, "2026-03-20T12:00:00Z");
  assert.equal(patchedComp?.quarters[0].actual_usd_paid, 60);
  assert.equal(patchedComp?.quarters[0].actual_zig_paid, 1000);
  assert.equal(patchedComp?.quarters[0].payment_confirmed_at, "2026-03-20T12:00:00Z");
});
