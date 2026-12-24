import test from "node:test";
import assert from "node:assert/strict";
import {
  buildWorkingPaperMetaQuery,
  emptyWorkingPaperMeta,
  hasWorkingPaperMeta,
  normalizeWorkingPaperMeta,
  parseWorkingPaperMetaParams,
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
