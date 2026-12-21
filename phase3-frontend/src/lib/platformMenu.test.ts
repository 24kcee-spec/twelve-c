import test from "node:test";
import assert from "node:assert/strict";
import { getPlatformMenuSections, isPlatformMenuItemActive } from "./platformMenu";

test("signed-out menu prioritizes study mode, walkthrough, sign-in, and guides without duplicates", () => {
  const sections = getPlatformMenuSections({ isSignedIn: false });
  const capabilityIds = sections.capabilities.map((i) => i.id);
  const guideHrefs = sections.guides.map((i) => i.href);
  const legalHrefs = sections.legal.map((i) => i.href);

  assert.deepEqual(capabilityIds, [
    "study",
    "calculator-overview",
    "workspace-login",
    "create-account",
  ]);
  assert.equal(sections.capabilities[0]?.href, "/study");
  assert.equal(new Set(guideHrefs).size, guideHrefs.length);
  assert.equal(new Set(legalHrefs).size, legalHrefs.length);
});

test("signed-in menu resolves entity-specific calculator, reconciliation, and history links when a business is active", () => {
  const sections = getPlatformMenuSections({
    isSignedIn: true,
    isStudyGuest: false,
    currentBusinessId: "biz-42",
    currentBusinessName: "Mthunzi Office Supplies",
  });

  const byId = Object.fromEntries(sections.capabilities.map((i) => [i.id, i]));
  assert.equal(byId.dashboard?.href, "/dashboard");
  assert.equal(byId.calculator?.href, "/dashboard/biz-42/new");
  assert.equal(byId.reconciliation?.href, "/dashboard/biz-42?view=reconciliation");
  assert.equal(byId.history?.href, "/dashboard/biz-42?view=history");
  assert.equal(byId.integrations, undefined, "connector administration is not part of the user workspace");
  assert.match(byId.calculator?.description ?? "", /Mthunzi Office Supplies/);
});

test("signed-in menu falls back to portfolio dashboard when no business is selected", () => {
  const sections = getPlatformMenuSections({
    isSignedIn: true,
    isStudyGuest: true,
    currentBusinessId: null,
  });

  const byId = Object.fromEntries(sections.capabilities.map((i) => [i.id, i]));
  assert.equal(byId.calculator?.href, "/dashboard");
  assert.equal(byId.reconciliation?.href, "/dashboard");
  assert.equal(byId.history, undefined);
});

test("isPlatformMenuItemActive highlights base routes without false positives on hash or query links", () => {
  assert.equal(isPlatformMenuItemActive("/tutorial", "/tutorial"), true);
  assert.equal(isPlatformMenuItemActive("/tutorial", "/tutorial#dates"), false);
  assert.equal(isPlatformMenuItemActive("/dashboard/biz-1", "/dashboard/biz-1?view=reconciliation"), false);
  assert.equal(isPlatformMenuItemActive("/learn", "/learn"), true);
  assert.equal(isPlatformMenuItemActive("/legal/disclaimer", "/legal/disclaimer"), true);
  assert.equal(isPlatformMenuItemActive("/legal/disclaimer", "/legal/privacy-policy"), false);
});
