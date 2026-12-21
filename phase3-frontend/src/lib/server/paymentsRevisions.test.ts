import test from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { DELETE, GET, POST } from "@/app/api/[...path]/route";
import { resetSlidingWindowRateLimits } from "@/lib/server/rateLimit";
import { getStore } from "@/lib/server/store";

function makeReq(
  path: string,
  method: "GET" | "POST" | "DELETE",
  token: string,
  body?: unknown,
  extraHeaders?: Record<string, string>
): NextRequest {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    ...(extraHeaders ?? {}),
  };
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  return new NextRequest(`http://localhost:3000${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

async function callRoute(
  handler: typeof GET,
  req: NextRequest,
  segments: string[]
) {
  return handler(req, { params: { path: segments } });
}

test("payments ledger, atomic revision supersession, delete 409 guard, void, and reversal validation", async () => {
  process.env.JWT_SECRET_KEY = "unit-test-jwt-secret-key-for-payments";
  delete process.env.DATABASE_URL;
  delete process.env.POSTGRES_URL;
  resetSlidingWindowRateLimits();

  const store = getStore();
  store.users.clear();
  store.refreshTokens.clear();
  store.consumedMfaChallenges.clear();
  store.businesses.clear();
  store.calculations.clear();
  store.payments.clear();
  store.assets.clear();
  store.monthlyIncome.clear();
  store.pluginLinks.clear();

  const healthRes = await callRoute(
    GET,
    new NextRequest("http://localhost:3000/api/health", { method: "GET" }),
    ["health"]
  );
  assert.equal(healthRes.status, 200);
  assert.ok(healthRes.headers.get("X-Request-ID"));
  const healthBody = (await healthRes.json()) as { rule_version: string; supported_tax_years: number[] };
  assert.equal(healthBody.rule_version, "2026.2");
  assert.deepEqual(healthBody.supported_tax_years, [2025, 2026]);

  // 1. Register + login to get Bearer access token
  const regRes = await callRoute(
    POST,
    new NextRequest("http://localhost:3000/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "ledger-test@example.com",
        password: "Str0ngPassw0rd!",
      }),
    }),
    ["auth", "register"]
  );
  assert.equal(regRes.status, 201);

  const loginRes = await callRoute(
    POST,
    new NextRequest("http://localhost:3000/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "ledger-test@example.com",
        password: "Str0ngPassw0rd!",
      }),
    }),
    ["auth", "login"]
  );
  assert.equal(loginRes.status, 200);
  const { access_token: token } = (await loginRes.json()) as { access_token: string };
  assert.ok(token);

  // 2. Create business
  const bizRes = await callRoute(
    POST,
    makeReq("/api/businesses", "POST", token, {
      name: "Ledger Test Pvt Ltd",
      default_exchange_rate: 26.8,
    }),
    ["businesses"]
  );
  assert.equal(bizRes.status, 201);
  const biz = (await bizRes.json()) as { id: string };

  // 3. Create Q1 calculation #1 (unpaid) and verify unpaid deletion succeeds
  const calcTempRes = await callRoute(
    POST,
    makeReq(`/api/businesses/${biz.id}/qpd-calculations`, "POST", token, {
      tax_year: 2026,
      quarter_label: "Q1",
      quarter: 1,
      exchange_rate: 26.8,
      usd_sales: 50000,
      zig_sales: 0,
      usd_expenses: { cost_of_sales: 10000, salaries: 0, other_expenses: 0, capital_allowances: 0 },
      zig_expenses: { cost_of_sales: 0, salaries: 0, other_expenses: 0, capital_allowances: 0 },
    }),
    ["businesses", biz.id, "qpd-calculations"]
  );
  assert.equal(calcTempRes.status, 201);
  const calcTemp = (await calcTempRes.json()) as { id: string; status: string };
  assert.equal(calcTemp.status, "active");

  const delUnpaid = await callRoute(
    DELETE,
    makeReq(`/api/businesses/${biz.id}/qpd-calculations/${calcTemp.id}`, "DELETE", token),
    ["businesses", biz.id, "qpd-calculations", calcTemp.id]
  );
  assert.equal(delUnpaid.status, 204);

  // 4. Recreate Q1 calculation and record dated USD & ZiG payments
  const calc1Res = await callRoute(
    POST,
    makeReq(`/api/businesses/${biz.id}/qpd-calculations`, "POST", token, {
      tax_year: 2026,
      quarter_label: "Q1",
      quarter: 1,
      exchange_rate: 26.8,
      usd_sales: 100000,
      zig_sales: 0,
      usd_expenses: { cost_of_sales: 20000, salaries: 0, other_expenses: 0, capital_allowances: 0 },
      zig_expenses: { cost_of_sales: 0, salaries: 0, other_expenses: 0, capital_allowances: 0 },
    }),
    ["businesses", biz.id, "qpd-calculations"]
  );
  assert.equal(calc1Res.status, 201);
  const calc1 = (await calc1Res.json()) as { id: string };

  const payUsdRes = await callRoute(
    POST,
    makeReq(
      `/api/businesses/${biz.id}/qpd-calculations/${calc1.id}/payments`,
      "POST",
      token,
      {
        payment_date: "2026-03-24",
        currency: "USD",
        amount: 600,
        reference: "PRN-2026-001",
        evidence_reference: "RCPT-001",
      },
      { "Idempotency-Key": "usd-idem-001" }
    ),
    ["businesses", biz.id, "qpd-calculations", calc1.id, "payments"]
  );
  assert.equal(payUsdRes.status, 201);
  const payUsd = (await payUsdRes.json()) as { id: string; is_date_inferred: boolean };
  assert.equal(payUsd.is_date_inferred, false);

  // Repeating with identical Idempotency-Key returns 200 and same payment without duplicating ledger row
  const payUsdDup = await callRoute(
    POST,
    makeReq(
      `/api/businesses/${biz.id}/qpd-calculations/${calc1.id}/payments`,
      "POST",
      token,
      {
        payment_date: "2026-03-24",
        currency: "USD",
        amount: 600,
        reference: "PRN-2026-001",
      },
      { "Idempotency-Key": "usd-idem-001" }
    ),
    ["businesses", biz.id, "qpd-calculations", calc1.id, "payments"]
  );
  assert.equal(payUsdDup.status, 200);
  assert.equal(((await payUsdDup.json()) as { id: string }).id, payUsd.id);

  // Body idempotency_key works identically
  const payZigRes = await callRoute(
    POST,
    makeReq(`/api/businesses/${biz.id}/qpd-calculations/${calc1.id}/payments`, "POST", token, {
      payment_date: "2026-03-24",
      currency: "ZIG",
      amount: 5000,
      reference: "PRN-2026-002",
      idempotency_key: "zig-body-key-1",
    }),
    ["businesses", biz.id, "qpd-calculations", calc1.id, "payments"]
  );
  assert.equal(payZigRes.status, 201);
  const payZigDup = await callRoute(
    POST,
    makeReq(`/api/businesses/${biz.id}/qpd-calculations/${calc1.id}/payments`, "POST", token, {
      payment_date: "2026-03-24",
      currency: "ZIG",
      amount: 5000,
      reference: "PRN-2026-002",
      idempotency_key: "zig-body-key-1",
    }),
    ["businesses", biz.id, "qpd-calculations", calc1.id, "payments"]
  );
  assert.equal(payZigDup.status, 200);

  // Reject over-reversal > net paid
  const badReversalRes = await callRoute(
    POST,
    makeReq(`/api/businesses/${biz.id}/qpd-calculations/${calc1.id}/payments`, "POST", token, {
      payment_date: "2026-03-25",
      currency: "USD",
      amount: 700,
      is_reversal: true,
      reference: "REV-TOO-BIG",
    }),
    ["businesses", biz.id, "qpd-calculations", calc1.id, "payments"]
  );
  assert.equal(badReversalRes.status, 422);

  // Partial reversal succeeds and updates net summary
  const okReversalRes = await callRoute(
    POST,
    makeReq(`/api/businesses/${biz.id}/qpd-calculations/${calc1.id}/payments`, "POST", token, {
      payment_date: "2026-03-25",
      currency: "USD",
      amount: 150,
      is_reversal: true,
      reference: "REV-001",
    }),
    ["businesses", biz.id, "qpd-calculations", calc1.id, "payments"]
  );
  assert.equal(okReversalRes.status, 201);

  const getCalc1Res = await callRoute(
    GET,
    makeReq(`/api/businesses/${biz.id}/qpd-calculations/${calc1.id}`, "GET", token),
    ["businesses", biz.id, "qpd-calculations", calc1.id]
  );
  const calc1Updated = (await getCalc1Res.json()) as {
    actual_usd_paid: number;
    actual_zig_paid: number;
    payments: unknown[];
  };
  assert.equal(calc1Updated.actual_usd_paid, 450);
  assert.equal(calc1Updated.actual_zig_paid, 5000);
  assert.equal(calc1Updated.payments.length, 3);

  // 5. Deleting a paid calculation returns 409 Conflict
  const delPaid = await callRoute(
    DELETE,
    makeReq(`/api/businesses/${biz.id}/qpd-calculations/${calc1.id}`, "DELETE", token),
    ["businesses", biz.id, "qpd-calculations", calc1.id]
  );
  assert.equal(delPaid.status, 409);

  // 6. Creating a new Q1 revision supersedes calc1 and carries forward payments
  const calc2Res = await callRoute(
    POST,
    makeReq(`/api/businesses/${biz.id}/qpd-calculations`, "POST", token, {
      tax_year: 2026,
      quarter_label: "Q1 Revised",
      quarter: 1,
      exchange_rate: 26.8,
      usd_sales: 110000,
      zig_sales: 0,
      usd_expenses: { cost_of_sales: 20000, salaries: 0, other_expenses: 0, capital_allowances: 0 },
      zig_expenses: { cost_of_sales: 0, salaries: 0, other_expenses: 0, capital_allowances: 0 },
    }),
    ["businesses", biz.id, "qpd-calculations"]
  );
  assert.equal(calc2Res.status, 201);
  const calc2 = (await calc2Res.json()) as {
    id: string;
    status: string;
    actual_usd_paid: number;
    actual_zig_paid: number;
    payments: unknown[];
  };
  assert.equal(calc2.status, "active");
  assert.equal(calc2.actual_usd_paid, 450);
  assert.equal(calc2.actual_zig_paid, 5000);
  assert.equal(calc2.payments.length, 3);
  assert.equal(
    (calc2.payments[0] as { source_payment_id?: string | null; is_date_inferred?: boolean }).source_payment_id,
    payUsd.id
  );
  assert.equal(
    (calc2.payments[0] as { is_date_inferred?: boolean }).is_date_inferred,
    false
  );

  const oldCalc1Res = await callRoute(
    GET,
    makeReq(`/api/businesses/${biz.id}/qpd-calculations/${calc1.id}`, "GET", token),
    ["businesses", biz.id, "qpd-calculations", calc1.id]
  );
  const oldCalc1 = (await oldCalc1Res.json()) as {
    status: string;
    superseded_by_id: string | null;
  };
  assert.equal(oldCalc1.status, "superseded");
  assert.equal(oldCalc1.superseded_by_id, calc2.id);

  // Deleting superseded calculation returns 409
  const delSuperseded = await callRoute(
    DELETE,
    makeReq(`/api/businesses/${biz.id}/qpd-calculations/${calc1.id}`, "DELETE", token),
    ["businesses", biz.id, "qpd-calculations", calc1.id]
  );
  assert.equal(delSuperseded.status, 409);

  // 7. Voiding active calc2 marks it voided with voided_at and excludes it from compliance
  const voidRes = await callRoute(
    POST,
    makeReq(`/api/businesses/${biz.id}/qpd-calculations/${calc2.id}/void`, "POST", token),
    ["businesses", biz.id, "qpd-calculations", calc2.id, "void"]
  );
  assert.equal(voidRes.status, 200);
  const voidedCalc2 = (await voidRes.json()) as { status: string; voided_at?: string | null };
  assert.equal(voidedCalc2.status, "voided");
  assert.ok(voidedCalc2.voided_at);

  // Double-void and voiding superseded calculation return 409 Conflict
  const doubleVoid = await callRoute(
    POST,
    makeReq(`/api/businesses/${biz.id}/qpd-calculations/${calc2.id}/void`, "POST", token),
    ["businesses", biz.id, "qpd-calculations", calc2.id, "void"]
  );
  assert.equal(doubleVoid.status, 409);

  const voidSuperseded = await callRoute(
    POST,
    makeReq(`/api/businesses/${biz.id}/qpd-calculations/${calc1.id}/void`, "POST", token),
    ["businesses", biz.id, "qpd-calculations", calc1.id, "void"]
  );
  assert.equal(voidSuperseded.status, 409);

  // Filtered calculation query (?status=voided&tax_year=2026&limit=1&offset=0)
  const voidedListRes = await callRoute(
    GET,
    makeReq(`/api/businesses/${biz.id}/qpd-calculations?status=voided&tax_year=2026&limit=1&offset=0`, "GET", token),
    ["businesses", biz.id, "qpd-calculations"]
  );
  assert.equal(voidedListRes.status, 200);
  const voidedList = (await voidedListRes.json()) as Array<{ id: string }>;
  assert.deepEqual(voidedList.map((c) => c.id), [calc2.id]);

  const compRes = await callRoute(
    GET,
    makeReq(`/api/businesses/${biz.id}/compliance?tax_year=2026`, "GET", token),
    ["businesses", biz.id, "compliance"]
  );
  assert.equal(compRes.status, 200);
  const comp = (await compRes.json()) as { has_data: boolean };
  assert.equal(comp.has_data, false);

  // 8. Revising an active paid Q2 calculation with carry_confirmed_payment=false clears confirmation
  const q2FirstRes = await callRoute(
    POST,
    makeReq(`/api/businesses/${biz.id}/qpd-calculations`, "POST", token, {
      tax_year: 2026,
      quarter_label: "Q2",
      quarter: 2,
      exchange_rate: 26.8,
      usd_sales: 80000,
      zig_sales: 0,
      usd_expenses: { cost_of_sales: 10000, salaries: 0, other_expenses: 0, capital_allowances: 0 },
      zig_expenses: { cost_of_sales: 0, salaries: 0, other_expenses: 0, capital_allowances: 0 },
    }),
    ["businesses", biz.id, "qpd-calculations"]
  );
  assert.equal(q2FirstRes.status, 201);
  const q2First = (await q2FirstRes.json()) as { id: string };

  const q2ConfRes = await callRoute(
    POST,
    makeReq(`/api/businesses/${biz.id}/qpd-calculations/${q2First.id}/confirm-payment`, "POST", token, {
      actual_usd_paid: 300,
      actual_zig_paid: 0,
    }),
    ["businesses", biz.id, "qpd-calculations", q2First.id, "confirm-payment"]
  );
  assert.equal(q2ConfRes.status, 200);
  const q2Confirmation = (await q2ConfRes.json()) as {
    actual_usd_paid: number;
    payments: Array<{ reference: string | null; is_reversal: boolean; amount: number }>;
  };
  assert.equal(q2Confirmation.actual_usd_paid, 300);
  assert.equal(q2Confirmation.payments.length, 1);
  assert.equal(q2Confirmation.payments[0].reference, "Quick total reconciliation adjustment");
  assert.equal(q2Confirmation.payments[0].is_reversal, false);

  // Saving the same reconciled total again must not create another ledger entry.
  const q2ConfRetryRes = await callRoute(
    POST,
    makeReq(`/api/businesses/${biz.id}/qpd-calculations/${q2First.id}/confirm-payment`, "POST", token, {
      actual_usd_paid: 300,
      actual_zig_paid: 0,
    }),
    ["businesses", biz.id, "qpd-calculations", q2First.id, "confirm-payment"]
  );
  assert.equal(q2ConfRetryRes.status, 200);
  const q2ConfirmationRetry = (await q2ConfRetryRes.json()) as {
    actual_usd_paid: number;
    payments: Array<{ reference: string | null; is_reversal: boolean; amount: number }>;
  };
  assert.equal(q2ConfirmationRetry.actual_usd_paid, 300);
  assert.equal(q2ConfirmationRetry.payments.length, 1);

  const q2ClearedRes = await callRoute(
    POST,
    makeReq(`/api/businesses/${biz.id}/qpd-calculations`, "POST", token, {
      tax_year: 2026,
      quarter_label: "Q2 Revised",
      quarter: 2,
      exchange_rate: 26.8,
      usd_sales: 90000,
      zig_sales: 0,
      usd_expenses: { cost_of_sales: 10000, salaries: 0, other_expenses: 0, capital_allowances: 0 },
      zig_expenses: { cost_of_sales: 0, salaries: 0, other_expenses: 0, capital_allowances: 0 },
      carry_confirmed_payment: false,
    }),
    ["businesses", biz.id, "qpd-calculations"]
  );
  assert.equal(q2ClearedRes.status, 201);
  const q2Cleared = (await q2ClearedRes.json()) as {
    actual_usd_paid: number | null;
    actual_zig_paid: number | null;
    payment_confirmed_at: string | null;
    payments: unknown[];
  };
  assert.equal(q2Cleared.actual_usd_paid, null);
  assert.equal(q2Cleared.actual_zig_paid, null);
  assert.equal(q2Cleared.payment_confirmed_at, null);
  assert.equal(q2Cleared.payments.length, 0);

  // A confirmed QPD3 remittance must reduce the cumulative amount due at QPD4.
  const q3Res = await callRoute(
    POST,
    makeReq(`/api/businesses/${biz.id}/qpd-calculations`, "POST", token, {
      tax_year: 2026,
      quarter_label: "Q3",
      quarter: 3,
      exchange_rate: 26.8,
      usd_sales: 100000,
      zig_sales: 0,
      usd_expenses: { cost_of_sales: 20000, salaries: 10000, other_expenses: 5000, capital_allowances: 0 },
      zig_expenses: { cost_of_sales: 0, salaries: 0, other_expenses: 0, capital_allowances: 0 },
    }),
    ["businesses", biz.id, "qpd-calculations"]
  );
  assert.equal(q3Res.status, 201);
  const q3 = (await q3Res.json()) as { id: string };

  const q3ConfirmRes = await callRoute(
    POST,
    makeReq(`/api/businesses/${biz.id}/qpd-calculations/${q3.id}/confirm-payment`, "POST", token, {
      actual_usd_paid: 125,
      actual_zig_paid: 0,
      payment_date: "2026-09-25",
    }),
    ["businesses", biz.id, "qpd-calculations", q3.id, "confirm-payment"]
  );
  assert.equal(q3ConfirmRes.status, 200);
  const q3Confirmed = (await q3ConfirmRes.json()) as {
    actual_usd_paid: number;
    payments: Array<{ reference: string | null; amount: number }>;
  };
  assert.equal(q3Confirmed.actual_usd_paid, 125);
  assert.equal(q3Confirmed.payments.length, 1);
  assert.equal(q3Confirmed.payments[0].reference, "Quick total reconciliation adjustment");

  const q4Res = await callRoute(
    POST,
    makeReq(`/api/businesses/${biz.id}/qpd-calculations`, "POST", token, {
      tax_year: 2026,
      quarter_label: "Q4",
      quarter: 4,
      exchange_rate: 26.8,
      usd_sales: 100000,
      zig_sales: 0,
      usd_expenses: { cost_of_sales: 20000, salaries: 10000, other_expenses: 5000, capital_allowances: 0 },
      zig_expenses: { cost_of_sales: 0, salaries: 0, other_expenses: 0, capital_allowances: 0 },
    }),
    ["businesses", biz.id, "qpd-calculations"]
  );
  assert.equal(q4Res.status, 201);
  const q4 = (await q4Res.json()) as {
    result_json: {
      previous_paid_usd: number;
      cumulative_due_usd: number;
      net_payable_usd: number;
    };
  };
  assert.equal(q4.result_json.previous_paid_usd, 125);
  assert.equal(
    q4.result_json.net_payable_usd,
    Math.max(0, q4.result_json.cumulative_due_usd - 125)
  );
});
