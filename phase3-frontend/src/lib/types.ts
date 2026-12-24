export interface UserOut {
  id: string;
  email: string;
  is_active: boolean;
  is_verified: boolean;
  mfa_enabled: boolean;
  has_password: boolean;
  is_study_guest: boolean;
}

export interface TokenPair {
  access_token: string;
  refresh_token: string;
  token_type: "bearer";
}

export interface AccessTokenResponse {
  access_token: string;
  token_type: "bearer";
}

export interface MfaRequiredResponse {
  mfa_required: true;
  mfa_pending_token: string;
}

export interface MfaSetupResponse {
  provisioning_uri: string;
  qr_code_data_uri: string;
  secret: string;
}

export interface DeleteAccountRequest {
  password?: string;
  totp_code?: string;
}

export type TaxpayerCategory = "company_or_trust" | "individual_trade" | "pension_fund" | "licensed_investor" | "special_mining_lease" | "mining_company_or_trust" | "boot_bot_operator" | "industrial_park_developer" | "tourist_development_zone_operator" | "manufacturing_exporter" | "special_economic_zone_operator";
export type SpecialQpdCase = "standard" | "migrated_transport_operator" | "migrated_professional" | "notice58_unregistered_trade";

export interface Business {
  id: string;
  name: string;
  default_exchange_rate: number;
  default_tax_rate: number;
  default_aids_levy_rate: number;
  taxpayer_category: TaxpayerCategory;
  special_qpd_case: SpecialQpdCase;
  registered_with_zimra: boolean;
  notice58_trade_type: string | null;
  years_in_operation: number | null;
  manufacturing_export_percent: number | null;
  wp_firm_name?: string | null;
  wp_tin_number?: string | null;
  wp_client_ref?: string | null;
  wp_prepared_by?: string | null;
  wp_reviewed_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface CurrencyExpensesIn {
  cost_of_sales: number;
  salaries: number;
  other_expenses: number;
  capital_allowances: number;
}

export const emptyExpenses = (): CurrencyExpensesIn => ({
  cost_of_sales: 0,
  salaries: 0,
  other_expenses: 0,
  capital_allowances: 0,
});

export interface CurrencyTaxAdjustmentsIn {
  depreciation: number;
  unapproved_donations: number;
  entertainment: number;
  fines_penalties: number;
  recoupments: number;
  exempt_income: number;
  finance_costs: number;
  scrapping_allowance: number;
}

export const emptyAdjustments = (): CurrencyTaxAdjustmentsIn => ({
  depreciation: 0,
  unapproved_donations: 0,
  entertainment: 0,
  fines_penalties: 0,
  recoupments: 0,
  exempt_income: 0,
  finance_costs: 0,
  scrapping_allowance: 0,
});

export interface QpdCalculationCreate {
  tax_year: number;
  quarter_label: string;
  quarter: number;
  usd_sales: number;
  zig_sales: number;
  usd_expenses: CurrencyExpensesIn;
  zig_expenses: CurrencyExpensesIn;
  usd_adjustments?: CurrencyTaxAdjustmentsIn;
  zig_adjustments?: CurrencyTaxAdjustmentsIn;
  exchange_rate: number;
  exchange_rate_source?: string | null;
  exchange_rate_date?: string | null;
  exchange_rate_origin?: "user_entered" | "retrieved" | null;
  tax_rate?: number | null;
  aids_levy_rate?: number | null;
  // Leave both undefined to let the backend auto-sum confirmed prior-quarter
  // payments for this business/tax_year. Only pass these to override that.
  previous_qpds_paid_usd?: number | null;
  previous_qpds_paid_zig?: number | null;

  // Prior-year assessed tax loss carried forward - reduces the taxable base
  // before tax is computed, not a credit against tax already computed.
  assessed_loss_usd?: number;
  assessed_loss_zig?: number;

  // Eligible pre-levy tax credits and double-taxation relief (ITF 12C sequence)
  other_tax_credits_usd?: number;
  other_tax_credits_zig?: number;
  other_tax_credit_reference?: string | null;

  // Only non-final withholding tax that is legally creditable and supported
  // by a certificate/official statement may be entered here.
  withholding_credits_usd?: number;
  withholding_credits_zig?: number;
  withholding_section80_usd?: number;
  withholding_section80_zig?: number;
  withholding_directors_fees_usd?: number;
  withholding_directors_fees_zig?: number;
  withholding_other_usd?: number;
  withholding_other_zig?: number;
  withholding_credit_reference?: string | null;
  /** Section 13C credit claimed for qualifying corporate sports expenditure. */
  // Legacy API field names: record qualifying expenditure actually incurred in this tax year.
  sports_expenditure_credit_usd?: number;
  sports_expenditure_credit_zig?: number;
  sports_activity_type?: "rural_sports_academy" | "registered_youth_development_programme" | null;
  sports_programme_name?: string | null;
  sports_programme_registration_reference?: string | null;
  sports_rural_location?: string | null;
  sports_rural_academy_qualification_confirmed?: boolean;
  sports_expenditure_date?: string | null;
  sports_prior_year_tax_compliant?: boolean;
  sports_nssa_compliant?: boolean;
  sports_evidence_reference?: string | null;
  sports_corporate_taxpayer_confirmed?: boolean;
  sports_exchange_rate_source?: string | null;
  sports_credit_brought_forward_usd?: number;
  sports_credit_brought_forward_zig?: number;
  sports_credit_brought_forward_tax_year?: number | null;
  sports_credit_brought_forward_reference?: string | null;
  carry_confirmed_payment?: boolean;
}

export interface QpdInstalmentOut {
  label: string;
  percentage: number;
  usd: number;
  zig: number;
  usd_paid: number;
  zig_paid: number;
  usd_balance: number;
  zig_balance: number;
  income_tax_usd?: number;
  income_tax_zig?: number;
  aids_levy_usd?: number;
  aids_levy_zig?: number;
  return_date?: string | null;
}

export type QpdRuleMode = "50_50_basis" | "currency_of_trade" | "zero_income" | "notice58_fixed_quarterly";

export interface QpdResultJson {
  usd_ratio: number;
  zig_ratio: number;
  payment_ratio_usd: number;
  payment_ratio_zig: number;
  adjusted_income_usd: number;
  adjusted_income_zig: number;
  adjusted_deductions_usd: number;
  adjusted_deductions_zig: number;
  taxable_profit_usd: number;
  taxable_profit_zig: number;
  tax_payable_usd: number;
  tax_payable_zig: number;
  aids_levy_usd: number;
  aids_levy_zig: number;
  total_tax_usd: number;
  total_tax_zig: number;
  quarter_percentage?: number;
  original_income_usd?: number;
  original_income_zig?: number;
  original_deductions_usd?: number;
  original_deductions_zig?: number;
  fifty_fifty_excess_usd_transferred?: number;
  income_tax_before_credits_usd?: number;
  income_tax_before_credits_zig?: number;
  other_credits_applied_usd?: number;
  other_credits_applied_zig?: number;
  sports_credit_opening_usd?: number;
  sports_credit_opening_zig?: number;
  total_credits_applied_usd?: number;
  total_credits_applied_zig?: number;
  withholding_total_usd?: number;
  withholding_total_zig?: number;
  sports_credit_eligible_usd?: number;
  sports_credit_eligible_zig?: number;
  sports_credit_applied_usd?: number;
  sports_credit_applied_zig?: number;
  sports_credit_carried_forward_usd?: number;
  sports_credit_carried_forward_zig?: number;
  sports_credit_added_to_assessed_loss_usd?: number;
  sports_credit_added_to_assessed_loss_zig?: number;
  schedule: QpdInstalmentOut[];
  quarter: number;
  due_date: string;
  cumulative_percentage: number;
  cumulative_due_usd: number;
  cumulative_due_zig: number;
  previous_paid_usd: number;
  previous_paid_zig: number;
  net_payable_usd: number;
  net_payable_zig: number;
  rule_mode?: QpdRuleMode;
  return_due_date?: string | null;
  own_taxable_profit_usd?: number;
  own_taxable_profit_zig?: number;
  rule_version?: string;
}

export interface QpdStoredInput {
  usd_sales: number;
  zig_sales: number;
  usd_expenses: CurrencyExpensesIn;
  zig_expenses: CurrencyExpensesIn;
  usd_adjustments?: CurrencyTaxAdjustmentsIn;
  zig_adjustments?: CurrencyTaxAdjustmentsIn;
  exchange_rate: number;
  exchange_rate_source?: string | null;
  exchange_rate_date?: string | null;
  exchange_rate_origin?: "user_entered" | "retrieved" | null;
  tax_rate: number;
  aids_levy_rate: number;
  quarter: number;
  previous_qpds_paid_usd: number;
  previous_qpds_paid_zig: number;
  assessed_loss_usd: number;
  assessed_loss_zig: number;
  other_tax_credits_usd?: number;
  other_tax_credits_zig?: number;
  other_tax_credit_reference?: string | null;
  withholding_credits_usd: number;
  withholding_credits_zig: number;
  withholding_section80_usd?: number;
  withholding_section80_zig?: number;
  withholding_directors_fees_usd?: number;
  withholding_directors_fees_zig?: number;
  withholding_other_usd?: number;
  withholding_other_zig?: number;
  withholding_credit_reference?: string | null;
  sports_expenditure_credit_usd?: number;
  sports_expenditure_credit_zig?: number;
  sports_activity_type?: "rural_sports_academy" | "registered_youth_development_programme" | null;
  sports_programme_name?: string | null;
  sports_programme_registration_reference?: string | null;
  sports_rural_location?: string | null;
  sports_rural_academy_qualification_confirmed?: boolean;
  sports_expenditure_date?: string | null;
  sports_prior_year_tax_compliant?: boolean;
  sports_nssa_compliant?: boolean;
  sports_evidence_reference?: string | null;
  sports_corporate_taxpayer_confirmed?: boolean;
  sports_exchange_rate_source?: string | null;
  sports_credit_brought_forward_usd?: number;
  sports_credit_brought_forward_zig?: number;
  sports_credit_brought_forward_tax_year?: number | null;
  sports_credit_brought_forward_reference?: string | null;
}

export type CalculationStatus = "active" | "superseded" | "voided";

export interface QpdPaymentCreate {
  payment_date: string;
  currency: "USD" | "ZIG";
  amount: number;
  reference?: string | null;
  evidence_reference?: string | null;
  is_reversal?: boolean;
  idempotency_key?: string | null;
}

export interface QpdPaymentOut {
  id: string;
  calculation_id: string;
  business_id: string;
  payment_date: string;
  currency: "USD" | "ZIG";
  amount: number;
  reference?: string | null;
  evidence_reference?: string | null;
  is_reversal: boolean;
  idempotency_key?: string | null;
  source_payment_id?: string | null;
  is_date_inferred?: boolean;
  created_by?: string | null;
  created_at: string;
}

export interface QpdCalculationOut {
  id: string;
  business_id: string;
  tax_year: number;
  quarter_label: string;
  quarter: number;
  input_json: QpdStoredInput;
  result_json: QpdResultJson;
  actual_usd_paid: number | null;
  actual_zig_paid: number | null;
  payment_confirmed_at: string | null;
  status?: CalculationStatus;
  superseded_by_id?: string | null;
  voided_at?: string | null;
  payments?: QpdPaymentOut[];
  created_at: string;
}

export interface ConfirmActualPaymentRequest {
  actual_usd_paid: number;
  actual_zig_paid: number;
  payment_date?: string;
  reference?: string | null;
  evidence_reference?: string | null;
}

// --- Capital asset register ---

export type AssetCategory =
  | "commercial_building"
  | "industrial_farm_building"
  | "motor_vehicle"
  | "machinery_other";

export const ASSET_CATEGORY_LABELS: Record<AssetCategory, string> = {
  commercial_building: "Commercial building",
  industrial_farm_building: "Industrial / farm building",
  motor_vehicle: "Motor vehicle",
  machinery_other: "Machinery & other movable assets",
};

export interface CapitalAssetCreate {
  description: string;
  category: AssetCategory;
  cost_usd: number;
  cost_zig: number;
  year_acquired: number;
  elect_sia: boolean;
}

export interface CapitalAssetOut extends CapitalAssetCreate {
  id: string;
  business_id: string;
  created_at: string;
}

export interface CapitalAllowanceTotals {
  tax_year: number;
  total_allowance_usd: number;
  total_allowance_zig: number;
}

export interface MonthlyIncomeEntry {
  month: number;
  usd_amount: number;
  zig_amount: number;
  is_estimate: boolean;
}

export interface MonthlyIncomeEntryOut extends MonthlyIncomeEntry {
  id: string;
  business_id: string;
  tax_year: number;
  updated_at: string;
}

// --- QPD payment reconciliation only; this is not a statutory penalty assessment. ---

export type ComplianceStatus = "review_required" | "no_tax_due" | "fully_compliant" | "within_buffer" | "under_estimated";

export interface ComplianceCheck {
  status: ComplianceStatus;
  is_final: boolean;
  reference_tax: number;
  total_remitted: number;
  accuracy_ratio: number | null;
  shortfall_to_90pct?: number | null;
  shortfall_to_95pct?: number | null;
  max_penalty_exposure?: number | null;
  message: string;
}

export interface QuarterBreakdown {
  quarter: number;
  quarter_label: string;
  due_date: string;
  has_calculation: boolean;
  calculation_id: string | null;
  calculated_at: string | null;
  projected_annual_profit_usd: number | null;
  projected_annual_profit_zig: number | null;
  total_projected_tax_usd: number | null;
  total_projected_tax_zig: number | null;
  cumulative_percentage: number | null;
  required_cumulative_tax_usd: number | null;
  required_cumulative_tax_zig: number | null;
  previous_paid_usd: number | null;
  previous_paid_zig: number | null;
  net_due_usd: number | null;
  net_due_zig: number | null;
  actual_usd_paid: number | null;
  actual_zig_paid: number | null;
  payment_confirmed_at: string | null;
  rule_mode?: QpdRuleMode | null;
}

export interface BusinessCompliance {
  business_id: string;
  tax_year: number;
  has_data: boolean;
  overall_status: ComplianceStatus | null;
  usd: ComplianceCheck | null;
  zig: ComplianceCheck | null;
  latest_calculated_quarter: number | null;
  quarters_missing: number[];
  quarters_unconfirmed?: number[];
  quarters: QuarterBreakdown[];
}

export class ApiError extends Error {
  status: number;
  detail: unknown;

  constructor(status: number, detail: unknown) {
    super(typeof detail === "string" ? detail : "Request failed");
    this.status = status;
    this.detail = detail;
  }
}

// --- Platform connector plugins (Vercel, Render, Neon, TinyFish) ---

export type PluginId = "vercel" | "render" | "neon" | "tinyfish";

export interface PluginConfigFields {
  project_id?: string;
  team_id?: string;
  service_id?: string;
  branch_id?: string;
  target_url?: string;
  goal?: string;
}

export interface PluginSyncItem {
  id: string;
  title: string;
  subtitle?: string;
  state: string;
  url?: string;
  timestamp?: string;
}

export interface PluginSyncSummary {
  synced_at: string;
  ok: boolean;
  headline: string;
  details: { label: string; value: string }[];
  items: PluginSyncItem[];
  error?: string;
}

export interface PluginOut {
  id: PluginId;
  name: string;
  category: string;
  description: string;
  docs_url: string;
  env_configured: boolean;
  required_env_vars: string[];
  enabled: boolean;
  config: PluginConfigFields;
  last_sync: PluginSyncSummary | null;
  updated_at: string | null;
  /** False when connector settings/history are held only in function memory. */
  state_persistent: boolean;
}

export interface PluginLinkUpdate {
  enabled?: boolean;
  config?: PluginConfigFields;
}

export interface TinyFishRunRequest {
  url: string;
  goal: string;
}