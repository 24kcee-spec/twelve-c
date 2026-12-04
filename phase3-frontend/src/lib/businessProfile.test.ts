import test from "node:test";
import assert from "node:assert/strict";
import { describeBusinessProfileSummary, validateBusinessProfileDraft } from "./businessProfile";

test("validateBusinessProfileDraft accepts valid Notice 58 unregistered trader profile", () => {
  const res = validateBusinessProfileDraft({
    name: "  Harare Spares  ",
    defaultExchangeRate: "28.5",
    taxpayerCategory: "company_or_trust",
    specialQpdCase: "notice58_unregistered_trade",
    registeredWithZimra: true,
    notice58TradeType: "spare_parts_dealer",
    yearsInOperation: "",
    manufacturingExportPercent: "",
  });

  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.payload.name, "Harare Spares");
  assert.equal(res.payload.default_exchange_rate, 28.5);
  assert.equal(res.payload.registered_with_zimra, false);
  assert.equal(res.payload.notice58_trade_type, "spare_parts_dealer");
});

test("validateBusinessProfileDraft enforces export % for manufacturing exporters and years for SEZ", () => {
  const missingExport = validateBusinessProfileDraft({
    name: "Exporter Co",
    defaultExchangeRate: "26.8",
    taxpayerCategory: "manufacturing_exporter",
    specialQpdCase: "standard",
    registeredWithZimra: true,
    notice58TradeType: "",
    yearsInOperation: "",
    manufacturingExportPercent: "",
  });
  assert.equal(missingExport.ok, false);

  const missingYears = validateBusinessProfileDraft({
    name: "SEZ Co",
    defaultExchangeRate: "26.8",
    taxpayerCategory: "special_economic_zone_operator",
    specialQpdCase: "standard",
    registeredWithZimra: true,
    notice58TradeType: "",
    yearsInOperation: "",
    manufacturingExportPercent: "",
  });
  assert.equal(missingYears.ok, false);

  const validSez = validateBusinessProfileDraft({
    name: "SEZ Co",
    defaultExchangeRate: "26.8",
    taxpayerCategory: "special_economic_zone_operator",
    specialQpdCase: "standard",
    registeredWithZimra: true,
    notice58TradeType: "",
    yearsInOperation: "3",
    manufacturingExportPercent: "",
  });
  assert.equal(validSez.ok, true);
  if (!validSez.ok) return;
  assert.equal(validSez.payload.years_in_operation, 3);
});

test("describeBusinessProfileSummary shows effective tax rate or Notice 58 fixed amount", () => {
  const n58Summary = describeBusinessProfileSummary({
    taxpayerCategory: "company_or_trust",
    specialQpdCase: "notice58_unregistered_trade",
    registeredWithZimra: false,
    notice58TradeType: "car_dealer",
    yearsInOperation: "",
    manufacturingExportPercent: "",
  });
  assert.match(n58Summary ?? "", /US\$15,000 per quarter/);

  const exporterSummary = describeBusinessProfileSummary({
    taxpayerCategory: "manufacturing_exporter",
    specialQpdCase: "standard",
    registeredWithZimra: true,
    notice58TradeType: "",
    yearsInOperation: "",
    manufacturingExportPercent: "55",
  });
  assert.match(exporterSummary ?? "", /15% \(\+ 3% AIDS levy\)/);
});
