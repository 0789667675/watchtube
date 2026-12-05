"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.InvalidExchangeRateError = exports.MissingConversionEvidenceError = exports.InvalidCurrencyError = exports.CurrencyMismatchError = exports.SUPPORTED_CURRENCIES = exports.DEFAULT_LEGACY_CURRENCY = exports.DEFAULT_CREATOR_CURRENCY = void 0;
exports.normalizeAndValidateCurrency = normalizeAndValidateCurrency;
exports.assertMatchingCurrencies = assertMatchingCurrencies;
exports.getCurrencyMetadata = getCurrencyMetadata;
exports.formatMonetaryAmount = formatMonetaryAmount;
exports.createMonetaryValue = createMonetaryValue;
exports.convertMinorUnitsToDecimalString = convertMinorUnitsToDecimalString;
exports.parseDecimalStringToMinorUnits = parseDecimalStringToMinorUnits;
exports.serializeMonetaryValue = serializeMonetaryValue;
exports.validateAndCreateConversionEvidence = validateAndCreateConversionEvidence;
const node_crypto_1 = __importDefault(require("node:crypto"));
/**
 * WatchTube Multi-Currency Financial Architecture
 * ISO 4217 Currency Standards, Scale Definitions, and Exact Monetary Representation.
 */
exports.DEFAULT_CREATOR_CURRENCY = 'USD';
exports.DEFAULT_LEGACY_CURRENCY = 'RWF';
exports.SUPPORTED_CURRENCIES = Object.freeze({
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
class CurrencyMismatchError extends Error {
    code = 'CURRENCY_MISMATCH';
    statusCode = 400;
    constructor(currencyA, currencyB, context = 'operation') {
        super(`Currency mismatch in ${context}: cannot combine or compare "${currencyA}" and "${currencyB}". Each currency must maintain strict balance isolation.`);
        this.name = 'CurrencyMismatchError';
    }
}
exports.CurrencyMismatchError = CurrencyMismatchError;
class InvalidCurrencyError extends Error {
    code = 'INVALID_CURRENCY';
    statusCode = 400;
    constructor(currency) {
        super(`Unsupported or invalid ISO 4217 currency code: "${String(currency)}". Must be one of: ${Object.keys(exports.SUPPORTED_CURRENCIES).join(', ')}.`);
        this.name = 'InvalidCurrencyError';
    }
}
exports.InvalidCurrencyError = InvalidCurrencyError;
class MissingConversionEvidenceError extends Error {
    code = 'MISSING_CONVERSION_EVIDENCE';
    statusCode = 400;
    constructor(message) {
        super(message);
        this.name = 'MissingConversionEvidenceError';
    }
}
exports.MissingConversionEvidenceError = MissingConversionEvidenceError;
class InvalidExchangeRateError extends Error {
    code = 'INVALID_EXCHANGE_RATE';
    statusCode = 400;
    constructor(message) {
        super(message);
        this.name = 'InvalidExchangeRateError';
    }
}
exports.InvalidExchangeRateError = InvalidExchangeRateError;
/**
 * Validates and normalizes an ISO 4217 currency code.
 */
function normalizeAndValidateCurrency(code) {
    if (typeof code !== 'string') {
        throw new InvalidCurrencyError(code);
    }
    const normalized = code.trim().toUpperCase();
    if (!exports.SUPPORTED_CURRENCIES[normalized]) {
        throw new InvalidCurrencyError(normalized);
    }
    return normalized;
}
/**
 * Asserts that two currencies are identical.
 * Throws CurrencyMismatchError if they differ.
 */
function assertMatchingCurrencies(currencyA, currencyB, context = 'financial calculation') {
    const normA = normalizeAndValidateCurrency(currencyA);
    const normB = normalizeAndValidateCurrency(currencyB);
    if (normA !== normB) {
        throw new CurrencyMismatchError(normA, normB, context);
    }
}
/**
 * Returns metadata for a supported currency.
 */
function getCurrencyMetadata(currency) {
    const normalized = normalizeAndValidateCurrency(currency);
    return exports.SUPPORTED_CURRENCIES[normalized];
}
/**
 * Formats an atomic minor-unit BigInt amount according to its currency's scale.
 * NEVER divides RWF by 100!
 * Formats USD with 2 decimal places.
 */
function formatMonetaryAmount(amountUnits, currency) {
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
function createMonetaryValue(amountUnits, currency) {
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
function convertMinorUnitsToDecimalString(amountUnits, currency) {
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
function parseDecimalStringToMinorUnits(decimalStr, currency) {
    const meta = getCurrencyMetadata(currency);
    const trimmed = decimalStr.trim();
    if (!trimmed) {
        throw new InvalidExchangeRateError('Amount string cannot be empty.');
    }
    const isNegative = trimmed.startsWith('-');
    const cleanStr = isNegative ? trimmed.slice(1) : trimmed;
    if (!/^\d+(\.\d+)?$/.test(cleanStr)) {
        throw new InvalidExchangeRateError(`Invalid monetary amount format: "${decimalStr}". Must be an exact decimal number without exponents.`);
    }
    const parts = cleanStr.split('.');
    const wholePartStr = parts[0];
    const fractionPartStr = parts[1] || '';
    if (meta.decimals === 0) {
        if (fractionPartStr.length > 0 && BigInt(fractionPartStr) > 0n) {
            throw new InvalidExchangeRateError(`Currency "${meta.code}" is a zero-decimal currency and does not accept fractional amounts ("${decimalStr}").`);
        }
        const wholeUnits = BigInt(wholePartStr);
        return isNegative ? -wholeUnits : wholeUnits;
    }
    if (fractionPartStr.length > meta.decimals) {
        throw new InvalidExchangeRateError(`Fractional precision "${fractionPartStr}" exceeds allowed ${meta.decimals} decimal places for "${meta.code}".`);
    }
    const paddedFraction = fractionPartStr.padEnd(meta.decimals, '0');
    const totalMinorUnits = BigInt(wholePartStr) * (10n ** BigInt(meta.decimals)) + BigInt(paddedFraction);
    return isNegative ? -totalMinorUnits : totalMinorUnits;
}
function serializeMonetaryValue(value) {
    return {
        amountUnits: value.amountUnits.toString(),
        currency: value.currency,
        scale: value.scale,
        decimalAmount: convertMinorUnitsToDecimalString(value.amountUnits, value.currency),
        formatted: formatMonetaryAmount(value.amountUnits, value.currency),
    };
}
/**
 * Validates and creates an immutable actual currency conversion evidence record.
 * Never allows invented or approximate market exchange rates.
 */
function validateAndCreateConversionEvidence(input) {
    const sourceCurrency = normalizeAndValidateCurrency(input.sourceCurrency);
    const destinationCurrency = normalizeAndValidateCurrency(input.destinationCurrency);
    if (sourceCurrency === destinationCurrency) {
        throw new InvalidExchangeRateError(`Source currency "${sourceCurrency}" and destination currency "${destinationCurrency}" cannot be identical for currency conversion.`);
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
        throw new InvalidExchangeRateError(`Invalid actualExchangeRate "${input.actualExchangeRate}". Must be a strictly positive finite decimal string.`);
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
            throw new InvalidExchangeRateError(`Conversion rateDirection "${trimmedDirection}" conflicts with conversion currencies (${sourceCurrency} -> ${destinationCurrency}).`);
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
        throw new InvalidExchangeRateError(`Exchange rate math mismatch: expected destination amount ${netDestinationExpected.toString()} ${destinationCurrency} (from rate ${input.rateNumerator.toString()}/${input.rateDenominator.toString()} minus fee ${conversionFeeUnits.toString()}), but got recorded destination amount ${input.destinationAmountUnits.toString()} ${destinationCurrency}. Actual rate must match settlement evidence.`);
    }
    const conversionId = `conv_${node_crypto_1.default.randomUUID()}`;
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
