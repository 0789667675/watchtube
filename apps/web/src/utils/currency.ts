/**
 * WatchTube Frontend Multi-Currency Formatting Utilities (ISO 4217).
 * Mirrors `apps/api/src/services/finance/currencies.ts` strictly using BigInt arithmetic.
 * Zero floating-point division is permitted for monetary minor-unit conversion.
 */

export interface CurrencyMetadata {
  readonly code: string;
  readonly name: string;
  readonly decimals: number;
  readonly minorUnitName: string;
  readonly symbol: string;
  readonly isZeroDecimal: boolean;
}

export const DEFAULT_CREATOR_CURRENCY = 'USD' as const;
export const DEFAULT_LEGACY_CURRENCY = 'RWF' as const;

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

export function isSupportedCurrency(code: string): boolean {
  return Boolean(SUPPORTED_CURRENCIES[code.trim().toUpperCase()]);
}

export function getCurrencyMetadata(code: string): CurrencyMetadata | null {
  const normalized = code.trim().toUpperCase();
  return SUPPORTED_CURRENCIES[normalized] ?? null;
}

function parseMinorUnitsToBigInt(value: string | number | bigint | undefined | null): bigint | null {
  if (value === undefined || value === null || value === '') return 0n;
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    return BigInt(Math.trunc(value));
  }
  const trimmed = value.trim();
  if (!trimmed) return 0n;
  if (/^-?\d+$/.test(trimmed)) {
    return BigInt(trimmed);
  }
  return null;
}

function formatGroupedIntegerString(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/**
 * Formats an exact minor-unit amount (string, safe integer number, or bigint)
 * according to the currency's ISO 4217 minor-unit scale without using floating-point division.
 */
export function formatMinorUnits(
  amount: string | number | bigint | undefined | null,
  currency: string = DEFAULT_CREATOR_CURRENCY
): string {
  const rawCurr = (currency || DEFAULT_CREATOR_CURRENCY).trim().toUpperCase();
  const effectiveCode = rawCurr === 'RWF / CENTS' ? DEFAULT_LEGACY_CURRENCY : rawCurr;
  const meta = SUPPORTED_CURRENCIES[effectiveCode];
  if (!meta) {
    return `${String(amount ?? '0')} ${effectiveCode} (unsupported)`;
  }

  const units = parseMinorUnitsToBigInt(amount);
  if (units === null) {
    return `0 ${meta.code}`;
  }

  const sign = units < 0n ? '-' : '';
  const absUnits = units < 0n ? -units : units;

  if (meta.isZeroDecimal || meta.decimals === 0) {
    return `${sign}${formatGroupedIntegerString(absUnits.toString())} ${meta.code}`;
  }

  const divisor = 10n ** BigInt(meta.decimals);
  const wholePart = absUnits / divisor;
  const fractionalPart = absUnits % divisor;
  const paddedFraction = fractionalPart.toString().padStart(meta.decimals, '0');
  const formattedWhole = formatGroupedIntegerString(wholePart.toString());

  return `${sign}${meta.symbol}${formattedWhole}.${paddedFraction}`;
}
