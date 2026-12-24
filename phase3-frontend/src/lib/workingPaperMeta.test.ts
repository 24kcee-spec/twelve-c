import test from "node:test";
import assert from "node:assert/strict";
import {
  buildWorkingPaperMetaQuery,
  emptyWorkingPaperMeta,
  hasWorkingPaperMeta,
  normalizeWorkingPaperMeta,
  parseWorkingPaperMetaParams,
  workingPaperMetaFromBusiness,
  workingPaperMetaToBusinessPatch,
} from "./workingPaperMeta";

test("normalizeWorkingPaperMeta trims, removes control characters, and clamps length", () => {
  const meta = normalizeWorkingPaperMeta({
    firmName: "  Moyo & Partners\u0007\nChartered Accountants  ",
    tinNumber: " 2001234567\u0000 ",
    clientRef: "  BYO-2026-014 ",
    preparedBy: "A".repeat(160),
    reviewedBy: "  T. Ncube ",
  });

  assert.equal(meta.firmName, "Moyo & Partners Chartered Accountants");
  assert.equal(meta.tinNumber, "2001234567");
  assert.equal(meta.clientRef, "BYO-2026-014");
  assert.equal(meta.preparedBy.length, 120);
  assert.equal(meta.reviewedBy, "T. Ncube");
  assert.equal(hasWorkingPaperMeta(meta), true);
  assert.equal(hasWorkingPaperMeta(emptyWorkingPaperMeta()), false);
});

test("query string round-trip omits blank values and preserves populated fields", () => {
  const qs = buildWorkingPaperMetaQuery({
    firmName: "Bulawayo Tax Practice",
    tinNumber: "2000998877",
    clientRef: "",
    preparedBy: "S. Dube",
    reviewedBy: "   ",
  });
  const parsed = parseWorkingPaperMetaParams(new URLSearchParams(qs));
  assert.equal(parsed.firmName, "Bulawayo Tax Practice");
  assert.equal(parsed.tinNumber, "2000998877");
  assert.equal(parsed.clientRef, "");
  assert.equal(parsed.preparedBy, "S. Dube");
  assert.equal(parsed.reviewedBy, "");
  assert.equal(qs.includes("client_ref"), false);
  assert.equal(qs.includes("reviewed_by"), false);
});

test("business DB column mapping converts blank strings to null and sanitizes reads", () => {
  const patch = workingPaperMetaToBusinessPatch({
    firmName: "  Ncube & Co\u0007 ",
    tinNumber: "   ",
    clientRef: "BYO-011",
    preparedBy: "T. Moyo",
    reviewedBy: "",
  });
  assert.deepEqual(patch, {
    wp_firm_name: "Ncube & Co",
    wp_tin_number: null,
    wp_client_ref: "BYO-011",
    wp_prepared_by: "T. Moyo",
    wp_reviewed_by: null,
  });

  const roundTrip = workingPaperMetaFromBusiness(patch);
  assert.deepEqual(roundTrip, {
    firmName: "Ncube & Co",
    tinNumber: "",
    clientRef: "BYO-011",
    preparedBy: "T. Moyo",
    reviewedBy: "",
  });
});
