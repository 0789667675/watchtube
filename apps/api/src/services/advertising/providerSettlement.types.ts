import {
  ActualConversionEvidence,
  CreateActualConversionInput,
  ProviderReconciliationStatus,
  ProviderSettlementLifecycleStatus,
  ProviderSettlementMetadata,
} from '../finance/currencies';

export class ProviderSettlementError extends Error {
  readonly code: string;
  readonly statusCode: number;

  constructor(message: string, code = 'PROVIDER_SETTLEMENT_ERROR', statusCode = 400) {
    super(message);
    this.name = 'ProviderSettlementError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

export class MigrationRequiredError extends ProviderSettlementError {
  constructor(
    message = 'Multi-currency provider settlement tables have not been migrated in PostgreSQL yet. Review and apply packages/database/prisma/proposed_multi_currency_migration.sql first.'
  ) {
    super(message, 'SCHEMA_MIGRATION_REQUIRED', 503);
    this.name = 'MigrationRequiredError';
  }
}

export interface SettlementActorContext {
  readonly actorId?: string;
  readonly actorRole?: string;
}

export interface IngestProviderSettlementInput {
  readonly provider: string;
  readonly providerAccountRef?: string;
  readonly providerSettlementRef: string;
  readonly periodMonth: string; // YYYY-MM
  readonly settlementCurrency: string;
  readonly reportedGrossRevenueUnits: bigint;
  readonly providerFeeUnits?: bigint;
  readonly providerFeeCurrency?: string;
  readonly invalidTrafficDeductionUnits?: bigint;
  readonly otherDeductionUnits?: bigint;
  readonly settlementStatus?: 'ESTIMATED' | 'CONFIRMED' | 'PAYMENT_INITIATED';
  readonly settlementDate?: Date;
  readonly reportedAt?: Date;
  readonly confirmedAt?: Date;
  readonly expectedPaymentDate?: Date;
  readonly supportingEvidenceRef?: string;
  readonly importMetadata?: Record<string, unknown>;
  readonly notes?: string;
  readonly actor?: SettlementActorContext;
}

export interface ConfirmProviderStatementInput {
  readonly settlementId: string;
  readonly targetStatus?: 'CONFIRMED' | 'PAYMENT_INITIATED';
  readonly confirmedAt?: Date;
  readonly expectedPaymentDate?: Date;
  readonly supportingEvidenceRef?: string;
  readonly notes?: string;
  readonly actor?: SettlementActorContext;
}

export interface ReviseProviderSettlementInput {
  readonly settlementId: string;
  readonly reportedGrossRevenueUnits: bigint;
  readonly providerFeeUnits?: bigint;
  readonly invalidTrafficDeductionUnits?: bigint;
  readonly otherDeductionUnits?: bigint;
  readonly reason: string;
  readonly supportingEvidenceRef?: string;
  readonly notes?: string;
  readonly actor?: SettlementActorContext;
}

export interface ConfirmSettlementReceiptInput {
  readonly settlementId: string;
  readonly actualReceivedAmountUnits: bigint;
  readonly actualReceivedCurrency: string;
  readonly receivedAt?: Date;
  readonly bankReference?: string;
  readonly supportingEvidenceRef?: string;
  readonly isPartialReceipt?: boolean;
  readonly documentedBankFeeUnits?: bigint;
  readonly markConversionPending?: boolean;
  readonly notes?: string;
  readonly actualConversion?: CreateActualConversionInput;
  readonly actor?: SettlementActorContext;
}

export interface SettlementAuditEventRecord {
  readonly id: string;
  readonly settlementId: string;
  readonly eventType: string;
  readonly previousStatus: string | null;
  readonly newStatus: string | null;
  readonly actorId: string | null;
  readonly actorRole: string | null;
  readonly reason: string | null;
  readonly payload: Record<string, unknown> | null;
  readonly createdAt: Date;
}

export interface SettlementListFilters {
  readonly provider?: string;
  readonly providerAccountRef?: string;
  readonly periodMonth?: string;
  readonly settlementCurrency?: string;
  readonly settlementStatus?: ProviderSettlementLifecycleStatus;
  readonly reconciliationStatus?: ProviderReconciliationStatus;
  readonly fromDate?: Date;
  readonly toDate?: Date;
  readonly page?: number;
  readonly limit?: number;
}

export interface PaginatedSettlementResult {
  readonly items: ProviderSettlementMetadata[];
  readonly total: number;
  readonly page: number;
  readonly limit: number;
  readonly totalPages: number;
}

export interface SettlementAtomicUpdateParams {
  readonly fromStatuses?: readonly ProviderSettlementLifecycleStatus[];
  readonly newStatus: ProviderSettlementLifecycleStatus;
  readonly updates?: Partial<ProviderSettlementMetadata>;
  readonly conversionRecord?: ActualConversionEvidence & {
    readonly verificationStatus?: 'PENDING_EVIDENCE' | 'VERIFIED';
    readonly notes?: string;
  };
  readonly eventType: string;
  readonly reason?: string;
  readonly actor?: SettlementActorContext;
  readonly eventPayload?: Record<string, unknown>;
}

export interface IProviderSettlementRepository {
  findSettlementById(id: string): Promise<ProviderSettlementMetadata | null>;
  findSettlementByRef(
    provider: string,
    periodMonth: string,
    providerSettlementRef: string,
    providerAccountRef?: string
  ): Promise<ProviderSettlementMetadata | null>;
  saveSettlement(
    settlement: ProviderSettlementMetadata,
    actor?: SettlementActorContext
  ): Promise<ProviderSettlementMetadata>;
  ingestSettlementIdempotent?(
    settlement: ProviderSettlementMetadata,
    actor?: SettlementActorContext
  ): Promise<{ settlement: ProviderSettlementMetadata; idempotentReplay: boolean }>;
  updateSettlementStatus(
    id: string,
    status: ProviderSettlementLifecycleStatus,
    updates?: Partial<ProviderSettlementMetadata>
  ): Promise<ProviderSettlementMetadata>;
  applyLifecycleUpdate?(
    id: string,
    params: SettlementAtomicUpdateParams
  ): Promise<ProviderSettlementMetadata>;
  appendSettlementEvent?(
    event: Omit<SettlementAuditEventRecord, 'id' | 'createdAt'>
  ): Promise<SettlementAuditEventRecord>;
  listSettlementEvents?(settlementId: string): Promise<SettlementAuditEventRecord[]>;
  listSettlements(filters?: SettlementListFilters): Promise<ProviderSettlementMetadata[]>;
  listSettlementsPaginated?(filters?: SettlementListFilters): Promise<PaginatedSettlementResult>;
}
