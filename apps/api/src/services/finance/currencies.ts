import crypto from 'node:crypto';

/**
 * WatchTube Multi-Currency Financial Architecture
 * ISO 4217 Currency Standards, Scale Definitions, and Exact Monetary Representation.
 */

export const DEFAULT_CREATOR_CURRENCY = 'USD' as const;
export const DEFAULT_LEGACY_CURRENCY = 'RWF' as const;

export interface CurrencyMetadata {
  readonly code: string;
  readonly name: string;
  readonly decimals: number; // Minor-unit exponent (0 for zero-decimal currencies, 2 for two-decimal currencies)
  readonly minorUnitName: string;
  readonly symbol: string;
  readonly isZeroDecimal: boolean;
}

export const SUPPORTED_CURRENCIES: Readonly<Record<string, CurrencyMetadata>> = Object.freeze({
  USD: {
    code: 'USD',
    name: 'US Dollar',
    decimals: 2,
    minorUnitName: 'cent',
    symbol: '$',
    isZeroDecimal: false,
  },
  RWF: {
    code: 'RWF',
    name: 'Rwandan Franc',
    decimals: 0,
    minorUnitName: 'franc',
    symbol: 'RWF',
    isZeroDecimal: true,
  },
  EUR: {
    code: 'EUR',
    name: 'Euro',
    decimals: 2,
    minorUnitName: 'cent',
    symbol: '€',
    isZeroDecimal: false,
  },
  GBP: {
    code: 'GBP',
    name: 'British Pound Sterling',
    decimals: 2,
    minorUnitName: 'penny',
    symbol: '£',
    isZeroDecimal: false,
  },
  KES: {
    code: 'KES',
    name: 'Kenyan Shilling',
    decimals: 2,
    minorUnitName: 'cent',
    symbol: 'KSh',
    isZeroDecimal: false,
  },
  UGX: {
    code: 'UGX',
    name: 'Ugandan Shilling',
    decimals: 0,
    minorUnitName: 'shilling',
    symbol: 'USh',
    isZeroDecimal: true,
  },
  TZS: {
    code: 'TZS',
    name: 'Tanzanian Shilling',
    decimals: 2,
    minorUnitName: 'cent',
    symbol: 'TSh',
    isZeroDecimal: false,
  },
  CAD: {
    code: 'CAD',
    name: 'Canadian Dollar',
    decimals: 2,
    minorUnitName: 'cent',
    symbol: 'CA$',
    isZeroDecimal: false,
  },
  AUD: {
    code: 'AUD',
    name: 'Australian Dollar',
    decimals: 2,
    minorUnitName: 'cent',
    symbol: 'A$',
    isZeroDecimal: false,
  },
  JPY: {
    code: 'JPY',
    name: 'Japanese Yen',
    decimals: 0,
    minorUnitName: 'yen',
    symbol: '¥',
    isZeroDecimal: true,
  },
  BIF: {
    code: 'BIF',
    name: 'Burundian Franc',
    decimals: 0,
    minorUnitName: 'franc',
    symbol: 'FBu',
    isZeroDecimal: true,
  },
});

export type SupportedCurrencyCode = keyof typeof SUPPORTED_CURRENCIES;

export class CurrencyMismatchError extends Error {
  readonly code = 'CURRENCY_MISMATCH';
  readonly statusCode = 400;

  constructor(currencyA: string, currencyB: string, context = 'operation') {
    super(
      `Currency mismatch in ${context}: cannot combine or compare "${currencyA}" and "${currencyB}". Each currency must maintain strict balance isolation.`
    );
    this.name = 'CurrencyMismatchError';
  }
}

export class InvalidCurrencyError extends Error {
  readonly code = 'INVALID_CURRENCY';
  readonly statusCode = 400;

  constructor(currency: unknown) {
    super(
      `Unsupported or invalid ISO 4217 currency code: "${String(currency)}". Must be one of: ${Object.keys(SUPPORTED_CURRENCIES).join(', ')}.`
    );
    this.name = 'InvalidCurrencyError';
  }
}

export class MissingConversionEvidenceError extends Error {
  readonly code = 'MISSING_CONVERSION_EVIDENCE';
  readonly statusCode = 400;

  constructor(message: string) {
    super(message);
    this.name = 'MissingConversionEvidenceError';
  }
}

export class InvalidExchangeRateError extends Error {
  readonly code = 'INVALID_EXCHANGE_RATE';
  readonly statusCode = 400;

  constructor(message: string) {
    super(message);
    this.name = 'InvalidExchangeRateError';
  }
}

/**
 * Validates and normalizes an ISO 4217 currency code.
 */
export function normalizeAndValidateCurrency(code: unknown): string {
  if (typeof code !== 'string') {
    throw new InvalidCurrencyError(code);
  }
  const normalized = code.trim().toUpperCase();
  if (!SUPPORTED_CURRENCIES[normalized]) {
    throw new InvalidCurrencyError(normalized);
  }
  return normalized;
}

/**
 * Asserts that two currencies are identical.
 * Throws CurrencyMismatchError if they differ.
 */
export function assertMatchingCurrencies(
  currencyA: string,
  currencyB: string,
  context = 'financial calculation'
): void {
  const normA = normalizeAndValidateCurrency(currencyA);
  const normB = normalizeAndValidateCurrency(currencyB);
  if (normA !== normB) {
    throw new CurrencyMismatchError(normA, normB, context);
  }
}

/**
 * Returns metadata for a supported currency.
 */
export function getCurrencyMetadata(currency: string): CurrencyMetadata {
  const normalized = normalizeAndValidateCurrency(currency);
  return SUPPORTED_CURRENCIES[normalized];
}

/**
 * Formats an atomic minor-unit BigInt amount according to its currency's scale.
 * NEVER divides RWF by 100!
 * Formats USD with 2 decimal places.
 */
export function formatMonetaryAmount(amountUnits: bigint, currency: string): string {
  const meta = getCurrencyMetadata(currency);
  const sign = amountUnits < 0n ? '-' : '';
  const absAmount = amountUnits < 0n ? -amountUnits : amountUnits;

  if (meta.isZeroDecimal || meta.decimals === 0) {
    // Whole unit currencies like RWF: 1 stored unit = 1 whole RWF.
    // e.g. 1000n -> "1,000 RWF"
    const formattedWhole = absAmount.toLocaleString('en-US');
    return `${sign}${formattedWhole} ${meta.code}`;
  }

  // Two-decimal currencies like USD, EUR, GBP: 1 stored unit = 1 cent / 100th of whole unit.
  // e.g. 1000n USD -> "$10.00"
  const divisor = 10n ** BigInt(meta.decimals);
  const wholePart = absAmount / divisor;
  const fractionalPart = absAmount % divisor;
  const paddedFraction = fractionalPart.toString().padStart(meta.decimals, '0');
  const formattedWhole = wholePart.toLocaleString('en-US');

  return `${sign}${meta.symbol}${formattedWhole}.${paddedFraction}`;
}

/**
 * Structured monetary representation ensuring currency and integer scale are explicit.
 */
export interface MonetaryValue {
  readonly amountUnits: bigint;
  readonly currency: string;
  readonly scale: number;
}

export function createMonetaryValue(amountUnits: bigint, currency: string): MonetaryValue {
  const meta = getCurrencyMetadata(currency);
  return {
    amountUnits,
    currency: meta.code,
    scale: meta.decimals,
  };
}

/**
 * Converts stored minor units to an exact decimal string representation without floating-point math.
 * e.g., 5000n with scale 2 -> "50.00"
 * e.g., 5000n with scale 0 (RWF) -> "5000"
 */
export function convertMinorUnitsToDecimalString(amountUnits: bigint, currency: string): string {
  const meta = getCurrencyMetadata(currency);
  const sign = amountUnits < 0n ? '-' : '';
  const absAmount = amountUnits < 0n ? -amountUnits : amountUnits;

  if (meta.decimals === 0) {
    return `${sign}${absAmount.toString()}`;
  }

  const divisor = 10n ** BigInt(meta.decimals);
  const wholePart = absAmount / divisor;
  const fractionalPart = absAmount % divisor;
  const paddedFraction = fractionalPart.toString().padStart(meta.decimals, '0');
  return `${sign}${wholePart.toString()}.${paddedFraction}`;
}

/**
 * Parses an exact decimal string representation into BigInt minor units for a specific currency.
 * Rejects floats, scientific notation, and invalid fractional lengths exceeding currency scale.
 * NEVER uses parseFloat()!
 * e.g., "50.00" USD -> 5000n
 * e.g., "5000" RWF -> 5000n
 * e.g., "50.5" RWF -> throws InvalidExchangeRateError (RWF is zero-decimal)
 */
export function parseDecimalStringToMinorUnits(decimalStr: string, currency: string): bigint {
  const meta = getCurrencyMetadata(currency);
  const trimmed = decimalStr.trim();
  if (!trimmed) {
    throw new InvalidExchangeRateError('Amount string cannot be empty.');
  }

  const isNegative = trimmed.startsWith('-');
  const cleanStr = isNegative ? trimmed.slice(1) : trimmed;

  if (!/^\d+(\.\d+)?$/.test(cleanStr)) {
    throw new InvalidExchangeRateError(
      `Invalid monetary amount format: "${decimalStr}". Must be an exact decimal number without exponents.`
    );
  }

  const parts = cleanStr.split('.');
  const wholePartStr = parts[0];
  const fractionPartStr = parts[1] || '';

  if (meta.decimals === 0) {
    if (fractionPartStr.length > 0 && BigInt(fractionPartStr) > 0n) {
      throw new InvalidExchangeRateError(
        `Currency "${meta.code}" is a zero-decimal currency and does not accept fractional amounts ("${decimalStr}").`
      );
    }
    const wholeUnits = BigInt(wholePartStr);
    return isNegative ? -wholeUnits : wholeUnits;
  }

  if (fractionPartStr.length > meta.decimals) {
    throw new InvalidExchangeRateError(
      `Fractional precision "${fractionPartStr}" exceeds allowed ${meta.decimals} decimal places for "${meta.code}".`
    );
  }

  const paddedFraction = fractionPartStr.padEnd(meta.decimals, '0');
  const totalMinorUnits =
    BigInt(wholePartStr) * (10n ** BigInt(meta.decimals)) + BigInt(paddedFraction);
  return isNegative ? -totalMinorUnits : totalMinorUnits;
}

export interface SerializedMonetaryValue {
  readonly amountUnits: string;
  readonly currency: string;
  readonly scale: number;
  readonly decimalAmount: string;
  readonly formatted: string;
}

export function serializeMonetaryValue(value: MonetaryValue): SerializedMonetaryValue {
  return {
    amountUnits: value.amountUnits.toString(),
    currency: value.currency,
    scale: value.scale,
    decimalAmount: convertMinorUnitsToDecimalString(value.amountUnits, value.currency),
    formatted: formatMonetaryAmount(value.amountUnits, value.currency),
  };
}

/**
 * Stage 5 of multi-currency settlement flow:
 * Actual currency conversion evidence.
 * Required when actual funds received or converted differ from the settlement currency.
 */
export interface ActualConversionEvidence {
  readonly conversionId: string;
  readonly sourceCurrency: string;
  readonly sourceAmountUnits: bigint;
  readonly destinationCurrency: string;
  readonly destinationAmountUnits: bigint;
  readonly actualExchangeRate: string; // Exact string representation, e.g. "1345.500000"
  readonly rateNumerator: bigint; // Exact integer ratio: destination = (source * num) / den
  readonly rateDenominator: bigint;
  readonly rateDirection: string; // e.g. "USD_TO_RWF" or "EUR_TO_USD"
  readonly conversionTimestamp: Date;
  readonly conversionSource: string; // Bank or payment intermediary (e.g. "Bank of Kigali", "Stripe Clearing")
  readonly conversionFeeUnits: bigint;
  readonly conversionFeeCurrency: string;
  readonly externalTransactionRef: string; // Bank transfer/swift reference
  readonly supportingEvidenceRef: string; // Statement/contract reference
  readonly createdAt: Date;
}

export interface CreateActualConversionInput {
  readonly sourceCurrency: string;
  readonly sourceAmountUnits: bigint;
  readonly destinationCurrency: string;
  readonly destinationAmountUnits: bigint;
  readonly actualExchangeRate: string;
  readonly rateNumerator: bigint;
  readonly rateDenominator: bigint;
  readonly rateDirection: string;
  readonly conversionTimestamp: Date;
  readonly conversionSource: string;
  readonly conversionFeeUnits?: bigint;
  readonly conversionFeeCurrency?: string;
  readonly externalTransactionRef: string;
  readonly supportingEvidenceRef: string;
}

/**
 * Validates and creates an immutable actual currency conversion evidence record.
 * Never allows invented or approximate market exchange rates.
 */
export function validateAndCreateConversionEvidence(
  input: CreateActualConversionInput
): ActualConversionEvidence {
  const sourceCurrency = normalizeAndValidateCurrency(input.sourceCurrency);
  const destinationCurrency = normalizeAndValidateCurrency(input.destinationCurrency);

  if (sourceCurrency === destinationCurrency) {
    throw new InvalidExchangeRateError(
      `Source currency "${sourceCurrency}" and destination currency "${destinationCurrency}" cannot be identical for currency conversion.`
    );
  }

  if (input.sourceAmountUnits <= 0n) {
    throw new InvalidExchangeRateError('Source amount must be greater than zero.');
  }

  if (input.destinationAmountUnits <= 0n) {
    throw new InvalidExchangeRateError('Destination amount must be greater than zero.');
  }

  if (input.rateNumerator <= 0n || input.rateDenominator <= 0n) {
    throw new InvalidExchangeRateError('Exchange rate numerator and denominator must be positive integers.');
  }

  if (!input.actualExchangeRate || !input.actualExchangeRate.trim()) {
    throw new MissingConversionEvidenceError('actualExchangeRate string representation is required.');
  }
  const trimmedExchangeRate = input.actualExchangeRate.trim();
  if (!/^\d+(\.\d+)?$/.test(trimmedExchangeRate) || /^[0.]+$/.test(trimmedExchangeRate)) {
    throw new InvalidExchangeRateError(
      `Invalid actualExchangeRate "${input.actualExchangeRate}". Must be a strictly positive finite decimal string.`
    );
  }

  const trimmedDirection = (input.rateDirection || '').trim();
  if (!trimmedDirection) {
    throw new MissingConversionEvidenceError('rateDirection is required.');
  }
  const dirMatch = trimmedDirection.match(/^([A-Z]{3})_TO_([A-Z]{3})$/i);
  if (dirMatch) {
    const dirSource = dirMatch[1].toUpperCase();
    const dirDest = dirMatch[2].toUpperCase();
    if (dirSource !== sourceCurrency || dirDest !== destinationCurrency) {
      throw new InvalidExchangeRateError(
        `Conversion rateDirection "${trimmedDirection}" conflicts with conversion currencies (${sourceCurrency} -> ${destinationCurrency}).`
      );
    }
  }

  if (!input.conversionSource || !input.conversionSource.trim()) {
    throw new MissingConversionEvidenceError('conversionSource (bank or payment intermediary) is required.');
  }

  if (!input.externalTransactionRef || !input.externalTransactionRef.trim()) {
    throw new MissingConversionEvidenceError('externalTransactionRef (bank reference) is required.');
  }

  if (!input.supportingEvidenceRef || !input.supportingEvidenceRef.trim()) {
    throw new MissingConversionEvidenceError('supportingEvidenceRef is required to prove actual conversion.');
  }

  const conversionFeeUnits = input.conversionFeeUnits ?? 0n;
  if (conversionFeeUnits < 0n) {
    throw new InvalidExchangeRateError('Conversion fee units cannot be negative.');
  }

  const conversionFeeCurrency = input.conversionFeeCurrency
    ? normalizeAndValidateCurrency(input.conversionFeeCurrency)
    : destinationCurrency;

  // Exact math verification:
  // Expected destination gross = (sourceAmountUnits * rateNumerator) / rateDenominator
  const expectedGrossDestination = (input.sourceAmountUnits * input.rateNumerator) / input.rateDenominator;
  const netDestinationExpected = conversionFeeCurrency === destinationCurrency
    ? expectedGrossDestination - conversionFeeUnits
    : expectedGrossDestination;

  // Allow integer rounding discrepancy of at most 2 minor units (rounding artifact)
  const diff = netDestinationExpected > input.destinationAmountUnits
    ? netDestinationExpected - input.destinationAmountUnits
    : input.destinationAmountUnits - netDestinationExpected;

  if (diff > 2n) {
    throw new InvalidExchangeRateError(
      `Exchange rate math mismatch: expected destination amount ${netDestinationExpected.toString()} ${destinationCurrency} (from rate ${input.rateNumerator.toString()}/${input.rateDenominator.toString()} minus fee ${conversionFeeUnits.toString()}), but got recorded destination amount ${input.destinationAmountUnits.toString()} ${destinationCurrency}. Actual rate must match settlement evidence.`
    );
  }

  const conversionId = `conv_${crypto.randomUUID()}`;

  return {
    conversionId,
    sourceCurrency,
    sourceAmountUnits: input.sourceAmountUnits,
    destinationCurrency,
    destinationAmountUnits: input.destinationAmountUnits,
    actualExchangeRate: trimmedExchangeRate,
    rateNumerator: input.rateNumerator,
    rateDenominator: input.rateDenominator,
    rateDirection: trimmedDirection,
    conversionTimestamp: input.conversionTimestamp,
    conversionSource: input.conversionSource.trim(),
    conversionFeeUnits,
    conversionFeeCurrency,
    externalTransactionRef: input.externalTransactionRef.trim(),
    supportingEvidenceRef: input.supportingEvidenceRef.trim(),
    createdAt: new Date(),
  };
}

/**
 * Provider Settlement Lifecycle Statuses.
 * Strictly distinguishes estimated earnings from confirmed settlements and actual bank receipts.
 */
export type ProviderSettlementLifecycleStatus =
  | 'ESTIMATED'          // Stage 1: Estimated revenue report (NOT money received)
  | 'CONFIRMED'          // Stage 2: Provider confirmed statement / remittance advice issued
  | 'PAYMENT_INITIATED'  // Stage 3: Provider payment initiated / expected date recorded
  | 'PARTIAL_RECEIVED'   // Partial receipt recorded; outstanding discrepancy tracked
  | 'FUNDS_RECEIVED'     // Stage 4: Full funds received into bank/treasury account (same currency)
  | 'CONVERTED'          // Stage 5: Actual FX conversion executed & verified by bank/treasury
  | 'ALLOCATION_READY'   // Stage 6: Reconciled & verified; awaiting Founder commercial policy/execution
  | 'ALLOCATED'          // Stage 7: Funds allocated to creator and platform ledger accounts
  | 'DISPUTED';          // Disputed discrepancy requiring resolution before allocation

export type ProviderReconciliationStatus =
  | 'UNRECONCILED'
  | 'PENDING_EVIDENCE'
  | 'PARTIAL_DISCREPANCY'
  | 'RECONCILED'
  | 'DISCREPANCY_DETECTED';

/**
 * Provider Settlement Ingestion Record.
 * Preserves the provider's original currency, amounts, fees, deductions, actual receipt, and evidence.
 */
export interface ProviderSettlementMetadata {
  readonly settlementId: string;
  readonly provider: string;
  readonly providerAccountRef?: string;
  readonly providerSettlementRef: string;
  readonly periodMonth: string; // YYYY-MM
  readonly originalSettlementCurrency: string;
  readonly reportedGrossRevenueUnits: bigint;
  readonly providerFeeUnits: bigint;
  readonly providerFeeCurrency?: string;
  readonly invalidTrafficDeductionUnits: bigint;
  readonly otherDeductionUnits?: bigint;
  readonly netSettlementAmountUnits: bigint; // gross - fees - IVT - otherDeductions
  readonly settlementStatus: ProviderSettlementLifecycleStatus;
  readonly reconciliationStatus?: ProviderReconciliationStatus;
  readonly conversionStatus?: 'NOT_REQUIRED' | 'PENDING_EVIDENCE' | 'VERIFIED';
  readonly reportedAt?: Date;
  readonly confirmedAt?: Date;
  readonly expectedPaymentDate?: Date;
  readonly settlementDate?: Date;
  readonly actualReceivedAmountUnits?: bigint;
  readonly actualReceivedCurrency?: string;
  readonly actualReceivedAt?: Date;
  readonly bankReference?: string;
  readonly actualConversion?: ActualConversionEvidence;
  readonly supportingEvidenceRef?: string;
  readonly discrepancyAmountUnits?: bigint;
  readonly discrepancyNotes?: string;
  readonly importMetadata?: Record<string, unknown>;
  readonly notes?: string;
  readonly createdAt: Date;
  readonly updatedAt?: Date;
}
