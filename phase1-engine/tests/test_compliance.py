"""
Tests for the conservative QPD reconciliation helper.

The helper is intentionally not a statutory compliance test. It must not
emit a 90%/95% ratio, a statutory shortfall, or a penalty estimate.
"""
import pytest

from zimra_qpd.compliance import ComplianceStatus, assess_accuracy, assess_accuracy_dual


def test_payment_comparison_never_claims_statutory_compliance_or_penalty():
    result = assess_accuracy(69216.0, 17304.0, is_final=True)
    assert result.status == ComplianceStatus.REVIEW_REQUIRED
    assert result.accuracy_ratio is None
    assert result.shortfall_to_90pct is None
    assert result.shortfall_to_95pct is None
    assert result.max_penalty_exposure is None
    assert "not a statutory compliance or penalty assessment" in result.message
    assert "Section 72(10)" in result.message
    assert "Section 72(11)" in result.message


def test_zero_tax_estimate_has_no_tax_due_comparison():
    result = assess_accuracy(0.0, 0.0, is_final=True)
    assert result.status == ComplianceStatus.NO_TAX_DUE
    assert result.accuracy_ratio is None
    assert result.max_penalty_exposure is None


def test_usd_and_zig_are_individually_marked_for_review():
    dual = assess_accuracy_dual(
        reference_tax_usd=10000.0,
        reference_tax_zig=300000.0,
        total_remitted_usd=10000.0,
        total_remitted_zig=50000.0,
        is_final=True,
    )
    assert dual.usd.status == ComplianceStatus.REVIEW_REQUIRED
    assert dual.zig.status == ComplianceStatus.REVIEW_REQUIRED
    assert dual.overall_status == ComplianceStatus.REVIEW_REQUIRED


def test_no_automatic_percentage_threshold_is_applied():
    just_below_old_ninety = assess_accuracy(1000.0, 899.99)
    just_above_old_ninety = assess_accuracy(1000.0, 900.01)
    assert just_below_old_ninety.status == just_above_old_ninety.status == ComplianceStatus.REVIEW_REQUIRED
    assert just_below_old_ninety.max_penalty_exposure is None
    assert just_above_old_ninety.max_penalty_exposure is None
