import crypto from 'node:crypto';
import {
  ActualConversionEvidence,
  DEFAULT_CREATOR_CURRENCY,
  InvalidExchangeRateError,
  MissingConversionEvidenceError,
  normalizeAndValidateCurrency,
  ProviderReconciliationStatus,
  ProviderSettlementLifecycleStatus,
  ProviderSettlementMetadata,
  validateAndCreateConversionEvidence,
} from '../finance/currencies';
import {
  PrismaProviderSettlementRepository,
  VALID_SETTLEMENT_TRANSITIONS,
} from './prismaProviderSettlementStore';
import {
  ConfirmProviderStatementInput,
  ConfirmSettlementReceiptInput,
  IngestProviderSettlementInput,
  IProviderSettlementRepository,
  MigrationRequiredError,
  PaginatedSettlementResult,
  ProviderSettlementError,
  ReviseProviderSettlementInput,
  SettlementActorContext,
  SettlementAtomicUpdateParams,
  SettlementAuditEventRecord,
  SettlementListFilters,
} from './providerSettlement.types';
import { RevenueAllocationPolicy, AttributionPolicyError } from './revenueAttribution';

export {
  ProviderSettlementError,
  MigrationRequiredError,
  PrismaProviderSettlementRepository,
  VALID_SETTLEMENT_TRANSITIONS,
};
export type {
  ConfirmProviderStatementInput,
  ConfirmSettlementReceiptInput,
  IngestProviderSettlementInput,
  IProviderSettlementRepository,
  PaginatedSettlementResult,
  ReviseProviderSettlementInput,
  SettlementActorContext,
  SettlementAtomicUpdateParams,
  SettlementAuditEventRecord,
  SettlementListFilters,
};

const ALLOWED_IMPORT_STATUSES: ReadonlySet<ProviderSettlementLifecycleStatus> = new Set([
  'ESTIMATED',
  'CONFIRMED',
  'PAYMENT_INITIATED',
]);

export class InMemoryProviderSettlementRepository implements IProviderSettlementRepository {
  private settlements = new Map<string, ProviderSettlementMetadata>();
  private events = new Map<string, SettlementAuditEventRecord[]>();

  private pushEvent(
    event: Omit<SettlementAuditEventRecord, 'id' | 'createdAt'>
  ): SettlementAuditEventRecord {
    const record: SettlementAuditEventRecord = {
      id: crypto.randomUUID(),
      createdAt: new Date(),
      ...event,
    };
    const existing = this.events.get(event.settlementId) ?? [];
    existing.push(record);
    this.events.set(event.settlementId, existing);
    return { ...record };
  }

  async findSettlementById(id: string): Promise<ProviderSettlementMetadata | null> {
    const s = this.settlements.get(id);
    return s ? { ...s } : null;
  }

  async findSettlementByRef(
    provider: string,
    periodMonth: string,
    providerSettlementRef: string,
    providerAccountRef = ''
  ): Promise<ProviderSettlementMetadata | null> {
    const acct = (providerAccountRef || '').trim();
    for (const s of this.settlements.values()) {
      if (
        s.provider === provider
        && (s.providerAccountRef || '') === acct
        && s.periodMonth === periodMonth
        && s.providerSettlementRef === providerSettlementRef
      ) {
        return { ...s };
      }
    }
    return null;
  }

  async saveSettlement(
    settlement: ProviderSettlementMetadata,
    actor?: SettlementActorContext
  ): Promise<ProviderSettlementMetadata> {
    this.settlements.set(settlement.settlementId, { ...settlement });
    this.pushEvent({
      settlementId: settlement.settlementId,
      eventType: 'IMPORTED',
      previousStatus: null,
      newStatus: settlement.settlementStatus,
      actorId: actor?.actorId ?? null,
      actorRole: actor?.actorRole ?? null,
      reason: 'Initial provider settlement report ingested',
      payload: {
        provider: settlement.provider,
        providerAccountRef: settlement.providerAccountRef ?? '',
        providerSettlementRef: settlement.providerSettlementRef,
        periodMonth: settlement.periodMonth,
        settlementCurrency: settlement.originalSettlementCurrency,
        netSettlementAmountUnits: settlement.netSettlementAmountUnits.toString(),
      },
    });
    return { ...settlement };
  }

  async updateSettlementStatus(
    id: string,
    status: ProviderSettlementLifecycleStatus,
    updates?: Partial<ProviderSettlementMetadata>
  ): Promise<ProviderSettlementMetadata> {
    return this.applyLifecycleUpdate(id, {
      newStatus: status,
      updates,
      conversionRecord: updates?.actualConversion,
      eventType: status === 'ALLOCATED' ? 'ALLOCATED' : 'STATUS_TRANSITION',
    });
  }

  async applyLifecycleUpdate(
    id: string,
    params: SettlementAtomicUpdateParams
  ): Promise<ProviderSettlementMetadata> {
    const existing = this.settlements.get(id);
    if (!existing) {
      throw new ProviderSettlementError(`Settlement "${id}" not found.`, 'SETTLEMENT_NOT_FOUND', 404);
    }

    const currentStatus = existing.settlementStatus;
    if (params.fromStatuses && !params.fromStatuses.includes(currentStatus)) {
      throw new ProviderSettlementError(
        `Settlement "${id}" transition from "${currentStatus}" to "${params.newStatus}" is not permitted from current state.`,
        'INVALID_SETTLEMENT_TRANSITION',
        409
      );
    }

    const allowedTargets = VALID_SETTLEMENT_TRANSITIONS[currentStatus];
    if (params.newStatus !== currentStatus && (!allowedTargets || !allowedTargets.has(params.newStatus))) {
      throw new ProviderSettlementError(
        `Invalid settlement status transition from "${currentStatus}" to "${params.newStatus}".`,
        'INVALID_SETTLEMENT_TRANSITION',
        409
      );
    }

    const updated: ProviderSettlementMetadata = {
      ...existing,
      ...params.updates,
      ...(params.conversionRecord ? { actualConversion: params.conversionRecord } : {}),
      settlementStatus: params.newStatus,
      updatedAt: new Date(),
    };
    this.settlements.set(id, updated);

    this.pushEvent({
      settlementId: id,
      eventType: params.eventType,
      previousStatus: currentStatus,
      newStatus: params.newStatus,
      actorId: params.actor?.actorId ?? null,
      actorRole: params.actor?.actorRole ?? null,
      reason: params.reason ?? null,
      payload: params.eventPayload ?? null,
    });

    return { ...updated };
  }

  async appendSettlementEvent(
    event: Omit<SettlementAuditEventRecord, 'id' | 'createdAt'>
  ): Promise<SettlementAuditEventRecord> {
    return this.pushEvent(event);
  }

  async listSettlementEvents(settlementId: string): Promise<SettlementAuditEventRecord[]> {
    return [...(this.events.get(settlementId) ?? [])].map((e) => ({ ...e }));
  }

  private applyFilters(filters?: SettlementListFilters): ProviderSettlementMetadata[] {
    let list = Array.from(this.settlements.values());
    if (filters?.provider) {
      list = list.filter((s) => s.provider === filters.provider);
    }
    if (filters?.providerAccountRef !== undefined) {
      list = list.filter((s) => (s.providerAccountRef || '') === filters.providerAccountRef);
    }
    if (filters?.periodMonth) {
      list = list.filter((s) => s.periodMonth === filters.periodMonth);
    }
    if (filters?.settlementCurrency) {
      const curr = normalizeAndValidateCurrency(filters.settlementCurrency);
      list = list.filter((s) => s.originalSettlementCurrency === curr);
    }
    if (filters?.settlementStatus) {
      list = list.filter((s) => s.settlementStatus === filters.settlementStatus);
    }
    if (filters?.reconciliationStatus) {
      list = list.filter((s) => (s.reconciliationStatus ?? 'UNRECONCILED') === filters.reconciliationStatus);
    }
    if (filters?.fromDate) {
      list = list.filter((s) => s.createdAt.getTime() >= filters.fromDate!.getTime());
    }
    if (filters?.toDate) {
      list = list.filter((s) => s.createdAt.getTime() <= filters.toDate!.getTime());
    }
    list.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    return list;
  }

  async listSettlements(filters?: SettlementListFilters): Promise<ProviderSettlementMetadata[]> {
    const list = this.applyFilters(filters);
    const limit = Math.min(100, Math.max(1, Math.trunc(filters?.limit ?? 100)));
    return list.slice(0, limit).map((s) => ({ ...s }));
  }

  async listSettlementsPaginated(filters: SettlementListFilters = {}): Promise<PaginatedSettlementResult> {
    const list = this.applyFilters(filters);
    const page = Math.max(1, Math.trunc(filters.page ?? 1));
    const limit = Math.min(100, Math.max(1, Math.trunc(filters.limit ?? 20)));
    const skip = (page - 1) * limit;
    return {
      items: list.slice(skip, skip + limit).map((s) => ({ ...s })),
      total: list.length,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(list.length / limit)),
    };
  }
}

/**
 * Provider Settlement Service:
 * Authoritative multi-currency advertising settlement ingestion, lifecycle management,
 * actual receipt & bank FX verification, discrepancy tracking, and allocation safety gate.
 */
export class ProviderSettlementService {
  constructor(
    private readonly repo: IProviderSettlementRepository = new PrismaProviderSettlementRepository()
  ) {}

  /**
   * Ingests an advertising provider's settlement report line.
   * Strictly preserves original currency, gross revenue, fees, deductions, and status.
   * Scoped idempotency by `(provider, providerAccountRef, periodMonth, providerSettlementRef)`.
   */
  async ingestProviderSettlement(
    input: IngestProviderSettlementInput
  ): Promise<{ settlement: ProviderSettlementMetadata; idempotentReplay: boolean }> {
    const provider = input.provider?.trim();
    if (!provider) {
      throw new ProviderSettlementError('provider is required.', 'INVALID_PROVIDER', 400);
    }

    const providerAccountRef = (input.providerAccountRef || '').trim();

    const providerSettlementRef = input.providerSettlementRef?.trim();
    if (!providerSettlementRef) {
      throw new ProviderSettlementError(
        'providerSettlementRef is required.',
        'INVALID_SETTLEMENT_REF',
        400
      );
    }

    const periodMonth = input.periodMonth?.trim();
    if (!periodMonth || !/^\d{4}-(0[1-9]|1[0-2])$/.test(periodMonth)) {
      throw new ProviderSettlementError('periodMonth must be YYYY-MM format.', 'INVALID_PERIOD', 400);
    }

    const settlementCurrency = normalizeAndValidateCurrency(input.settlementCurrency);
    const providerFeeCurrency = input.providerFeeCurrency
      ? normalizeAndValidateCurrency(input.providerFeeCurrency)
      : settlementCurrency;
    if (providerFeeCurrency !== settlementCurrency) {
      throw new ProviderSettlementError(
        `Provider fee currency "${providerFeeCurrency}" must match settlement currency "${settlementCurrency}".`,
        'CURRENCY_MISMATCH',
        400
      );
    }

    if (input.reportedGrossRevenueUnits <= 0n) {
      throw new ProviderSettlementError(
        'reportedGrossRevenueUnits must be greater than zero.',
        'INVALID_GROSS_REVENUE',
        400
      );
    }

    const providerFeeUnits = input.providerFeeUnits ?? 0n;
    if (providerFeeUnits < 0n) {
      throw new ProviderSettlementError('providerFeeUnits cannot be negative.', 'INVALID_FEE', 400);
    }

    const invalidTrafficDeductionUnits = input.invalidTrafficDeductionUnits ?? 0n;
    if (invalidTrafficDeductionUnits < 0n) {
      throw new ProviderSettlementError(
        'invalidTrafficDeductionUnits cannot be negative.',
        'INVALID_DEDUCTION',
        400
      );
    }

    const otherDeductionUnits = input.otherDeductionUnits ?? 0n;
    if (otherDeductionUnits < 0n) {
      throw new ProviderSettlementError('otherDeductionUnits cannot be negative.', 'INVALID_DEDUCTION', 400);
    }

    if (providerFeeUnits + invalidTrafficDeductionUnits + otherDeductionUnits > input.reportedGrossRevenueUnits) {
      throw new ProviderSettlementError(
        'Provider fees and deductions cannot exceed reported gross revenue.',
        'NEGATIVE_NET_SETTLEMENT',
        400
      );
    }

    const status: ProviderSettlementLifecycleStatus = input.settlementStatus ?? 'ESTIMATED';
    if (!ALLOWED_IMPORT_STATUSES.has(status)) {
      throw new ProviderSettlementError(
        `Initial settlement status "${status}" is invalid on import. Allowed initial statuses: ESTIMATED, CONFIRMED, PAYMENT_INITIATED.`,
        'INVALID_INITIAL_STATUS',
        400
      );
    }

    const netSettlementAmountUnits =
      input.reportedGrossRevenueUnits -
      providerFeeUnits -
      invalidTrafficDeductionUnits -
      otherDeductionUnits;

    // Pre-check idempotency by (provider, providerAccountRef, periodMonth, providerSettlementRef)
    const existing = await this.repo.findSettlementByRef(
      provider,
      periodMonth,
      providerSettlementRef,
      providerAccountRef
    );
    if (existing) {
      if (
        existing.originalSettlementCurrency !== settlementCurrency ||
        existing.reportedGrossRevenueUnits !== input.reportedGrossRevenueUnits ||
        existing.providerFeeUnits !== providerFeeUnits ||
        existing.invalidTrafficDeductionUnits !== invalidTrafficDeductionUnits ||
        (existing.otherDeductionUnits ?? 0n) !== otherDeductionUnits
      ) {
        if (typeof this.repo.appendSettlementEvent === 'function') {
          await this.repo.appendSettlementEvent({
            settlementId: existing.settlementId,
            eventType: 'CONFLICT_REJECTED',
            previousStatus: existing.settlementStatus,
            newStatus: existing.settlementStatus,
            actorId: input.actor?.actorId ?? null,
            actorRole: input.actor?.actorRole ?? null,
            reason: `Conflicting duplicate report for "${providerSettlementRef}" rejected without overwriting history.`,
            payload: {
              incomingCurrency: settlementCurrency,
              incomingGross: input.reportedGrossRevenueUnits.toString(),
              existingCurrency: existing.originalSettlementCurrency,
              existingGross: existing.reportedGrossRevenueUnits.toString(),
            },
          });
        }
        throw new ProviderSettlementError(
          `Settlement "${providerSettlementRef}" already exists with different financial amounts.`,
          'IDEMPOTENCY_CONFLICT',
          409
        );
      }
      return { settlement: existing, idempotentReplay: true };
    }

    const settlementId = crypto.randomUUID();
    const initialReconStatus: ProviderReconciliationStatus =
      status === 'ESTIMATED' ? 'UNRECONCILED' : 'PENDING_EVIDENCE';

    const settlement: ProviderSettlementMetadata = {
      settlementId,
      provider,
      providerAccountRef,
      providerSettlementRef,
      periodMonth,
      originalSettlementCurrency: settlementCurrency,
      reportedGrossRevenueUnits: input.reportedGrossRevenueUnits,
      providerFeeUnits,
      providerFeeCurrency,
      invalidTrafficDeductionUnits,
      otherDeductionUnits,
      netSettlementAmountUnits,
      settlementStatus: status,
      reconciliationStatus: initialReconStatus,
      conversionStatus: 'NOT_REQUIRED',
      reportedAt: input.reportedAt ?? new Date(),
      confirmedAt: status === 'CONFIRMED' || status === 'PAYMENT_INITIATED' ? (input.confirmedAt ?? new Date()) : undefined,
      expectedPaymentDate: input.expectedPaymentDate,
      settlementDate: input.settlementDate,
      supportingEvidenceRef: input.supportingEvidenceRef?.trim(),
      discrepancyAmountUnits: 0n,
      importMetadata: input.importMetadata,
      notes: input.notes?.trim(),
      createdAt: new Date(),
    };

    if (typeof this.repo.ingestSettlementIdempotent === 'function') {
      return this.repo.ingestSettlementIdempotent(settlement, input.actor);
    }

    const saved = await this.repo.saveSettlement(settlement, input.actor);
    return { settlement: saved, idempotentReplay: false };
  }

  /**
   * Transitions ESTIMATED -> CONFIRMED or ESTIMATED/CONFIRMED -> PAYMENT_INITIATED.
   * Never marks funds as received or allocatable.
   */
  async confirmProviderStatement(
    input: ConfirmProviderStatementInput
  ): Promise<ProviderSettlementMetadata> {
    const settlement = await this.repo.findSettlementById(input.settlementId);
    if (!settlement) {
      throw new ProviderSettlementError(
        `Settlement "${input.settlementId}" not found.`,
        'SETTLEMENT_NOT_FOUND',
        404
      );
    }

    const targetStatus = input.targetStatus ?? 'CONFIRMED';
    if (settlement.settlementStatus === targetStatus) {
      return settlement;
    }

    const updateParams: SettlementAtomicUpdateParams = {
      fromStatuses: targetStatus === 'CONFIRMED' ? ['ESTIMATED', 'DISPUTED'] : ['ESTIMATED', 'CONFIRMED'],
      newStatus: targetStatus,
      updates: {
        reconciliationStatus: 'PENDING_EVIDENCE',
        confirmedAt: input.confirmedAt ?? settlement.confirmedAt ?? new Date(),
        ...(input.expectedPaymentDate ? { expectedPaymentDate: input.expectedPaymentDate } : {}),
        ...(input.supportingEvidenceRef ? { supportingEvidenceRef: input.supportingEvidenceRef.trim() } : {}),
        ...(input.notes ? { notes: input.notes.trim() } : {}),
      },
      eventType: targetStatus === 'CONFIRMED' ? 'STATEMENT_CONFIRMED' : 'PAYMENT_INITIATED',
      reason: `Settlement transitioned from ${settlement.settlementStatus} to ${targetStatus}`,
      actor: input.actor,
      eventPayload: {
        expectedPaymentDate: input.expectedPaymentDate?.toISOString() ?? null,
        supportingEvidenceRef: input.supportingEvidenceRef?.trim() ?? null,
      },
    };

    if (typeof this.repo.applyLifecycleUpdate === 'function') {
      return this.repo.applyLifecycleUpdate(settlement.settlementId, updateParams);
    }
    return this.repo.updateSettlementStatus(settlement.settlementId, targetStatus, updateParams.updates);
  }

  /**
   * Records an auditable provider report revision without silently erasing history.
   * Captures the exact previous snapshot in an immutable ProviderSettlementEvent and flags
   * discrepancies if funds were already received against old totals.
   */
  async recordProviderReportRevision(
    input: ReviseProviderSettlementInput
  ): Promise<ProviderSettlementMetadata> {
    const settlement = await this.repo.findSettlementById(input.settlementId);
    if (!settlement) {
      throw new ProviderSettlementError(
        `Settlement "${input.settlementId}" not found.`,
        'SETTLEMENT_NOT_FOUND',
        404
      );
    }

    if (settlement.settlementStatus === 'ALLOCATED') {
      throw new ProviderSettlementError(
        `Settlement "${input.settlementId}" is already ALLOCATED and cannot be revised in-place.`,
        'ALREADY_ALLOCATED',
        409
      );
    }

    const reason = input.reason?.trim();
    if (!reason) {
      throw new ProviderSettlementError('Revision reason is required.', 'INVALID_REVISION_REASON', 400);
    }

    if (input.reportedGrossRevenueUnits <= 0n) {
      throw new ProviderSettlementError(
        'reportedGrossRevenueUnits must be greater than zero.',
        'INVALID_GROSS_REVENUE',
        400
      );
    }

    const fee = input.providerFeeUnits ?? 0n;
    const ivt = input.invalidTrafficDeductionUnits ?? 0n;
    const other = input.otherDeductionUnits ?? 0n;
    if (fee < 0n || ivt < 0n || other < 0n) {
      throw new ProviderSettlementError('Fees and deductions cannot be negative.', 'INVALID_DEDUCTION', 400);
    }
    if (fee + ivt + other > input.reportedGrossRevenueUnits) {
      throw new ProviderSettlementError(
        'Provider fees and deductions cannot exceed reported gross revenue.',
        'NEGATIVE_NET_SETTLEMENT',
        400
      );
    }

    const newNet = input.reportedGrossRevenueUnits - fee - ivt - other;
    let discrepancyAmountUnits = 0n;
    let discrepancyNotes = settlement.discrepancyNotes;
    let reconciliationStatus: ProviderReconciliationStatus =
      settlement.reconciliationStatus ?? 'PENDING_EVIDENCE';

    if (
      settlement.actualReceivedAmountUnits !== undefined &&
      settlement.actualReceivedCurrency === settlement.originalSettlementCurrency
    ) {
      const diff =
        newNet > settlement.actualReceivedAmountUnits
          ? newNet - settlement.actualReceivedAmountUnits
          : settlement.actualReceivedAmountUnits - newNet;
      if (diff > 0n) {
        discrepancyAmountUnits = diff;
        reconciliationStatus = 'DISCREPANCY_DETECTED';
        discrepancyNotes = `Revised net settlement (${newNet.toString()} ${settlement.originalSettlementCurrency}) differs from already-received funds (${settlement.actualReceivedAmountUnits.toString()} ${settlement.actualReceivedCurrency}).`;
      } else {
        reconciliationStatus = 'RECONCILED';
        discrepancyNotes = undefined;
      }
    } else if (settlement.actualReceivedAmountUnits !== undefined) {
      reconciliationStatus = 'DISCREPANCY_DETECTED';
      discrepancyNotes = 'Cross-currency settlement revised after receipt; conversion reconciliation re-check required.';
    }

    const updateParams: SettlementAtomicUpdateParams = {
      newStatus: settlement.settlementStatus,
      updates: {
        reportedGrossRevenueUnits: input.reportedGrossRevenueUnits,
        providerFeeUnits: fee,
        invalidTrafficDeductionUnits: ivt,
        otherDeductionUnits: other,
        netSettlementAmountUnits: newNet,
        reconciliationStatus,
        discrepancyAmountUnits,
        discrepancyNotes,
        ...(input.supportingEvidenceRef ? { supportingEvidenceRef: input.supportingEvidenceRef.trim() } : {}),
        ...(input.notes ? { notes: input.notes.trim() } : {}),
      },
      eventType: 'REPORT_REVISION',
      reason,
      actor: input.actor,
      eventPayload: {
        previousSnapshot: {
          reportedGrossRevenueUnits: settlement.reportedGrossRevenueUnits.toString(),
          providerFeeUnits: settlement.providerFeeUnits.toString(),
          invalidTrafficDeductionUnits: settlement.invalidTrafficDeductionUnits.toString(),
          otherDeductionUnits: (settlement.otherDeductionUnits ?? 0n).toString(),
          netSettlementAmountUnits: settlement.netSettlementAmountUnits.toString(),
        },
        revisedSnapshot: {
          reportedGrossRevenueUnits: input.reportedGrossRevenueUnits.toString(),
          providerFeeUnits: fee.toString(),
          invalidTrafficDeductionUnits: ivt.toString(),
          otherDeductionUnits: other.toString(),
          netSettlementAmountUnits: newNet.toString(),
        },
      },
    };

    if (typeof this.repo.applyLifecycleUpdate === 'function') {
      return this.repo.applyLifecycleUpdate(settlement.settlementId, updateParams);
    }
    return this.repo.updateSettlementStatus(settlement.settlementId, settlement.settlementStatus, updateParams.updates);
  }

  /**
   * Confirms actual bank/intermediary receipt of settlement funds.
   * Supports full receipt, cross-currency conversion with evidence, partial receipt tracking,
   * and explicit pending-evidence preservation without ever inventing exchange rates or bank refs.
   */
  async confirmSettlementReceipt(
    input: ConfirmSettlementReceiptInput
  ): Promise<ProviderSettlementMetadata> {
    const settlement = await this.repo.findSettlementById(input.settlementId);
    if (!settlement) {
      throw new ProviderSettlementError(
        `Settlement "${input.settlementId}" not found.`,
        'SETTLEMENT_NOT_FOUND',
        404
      );
    }

    const receivedCurrency = normalizeAndValidateCurrency(input.actualReceivedCurrency);
    if (input.actualReceivedAmountUnits <= 0n) {
      throw new ProviderSettlementError(
        'actualReceivedAmountUnits must be greater than zero.',
        'INVALID_RECEIVED_AMOUNT',
        400
      );
    }

    const incomingEvidence = (input.supportingEvidenceRef || '').trim();
    const incomingBankRef = (input.bankReference || '').trim();

    if (
      settlement.settlementStatus === 'FUNDS_RECEIVED' ||
      settlement.settlementStatus === 'CONVERTED' ||
      settlement.settlementStatus === 'ALLOCATED'
    ) {
      const sameReceipt =
        settlement.actualReceivedAmountUnits === input.actualReceivedAmountUnits &&
        settlement.actualReceivedCurrency === receivedCurrency &&
        (!incomingEvidence || settlement.supportingEvidenceRef === incomingEvidence) &&
        (!incomingBankRef || settlement.bankReference === incomingBankRef);

      if (sameReceipt) {
        return settlement; // Idempotent replay
      }

      if (typeof this.repo.appendSettlementEvent === 'function') {
        await this.repo.appendSettlementEvent({
          settlementId: settlement.settlementId,
          eventType: 'CONFLICT_REJECTED',
          previousStatus: settlement.settlementStatus,
          newStatus: settlement.settlementStatus,
          actorId: input.actor?.actorId ?? null,
          actorRole: input.actor?.actorRole ?? null,
          reason: 'Conflicting duplicate receipt rejected without overwriting settled receipt.',
          payload: {
            incomingCurrency: receivedCurrency,
            incomingAmountUnits: input.actualReceivedAmountUnits.toString(),
            existingCurrency: settlement.actualReceivedCurrency ?? settlement.originalSettlementCurrency,
            existingAmountUnits: (settlement.actualReceivedAmountUnits ?? 0n).toString(),
          },
        });
      }

      throw new ProviderSettlementError(
        `Settlement "${settlement.settlementId}" already recorded receipt of ${(settlement.actualReceivedAmountUnits ?? 0n).toString()} ${settlement.actualReceivedCurrency ?? settlement.originalSettlementCurrency}; conflicting duplicate receipt rejected.`,
        'DUPLICATE_RECEIPT_CONFLICT',
        409
      );
    }

    if (!incomingEvidence && !input.markConversionPending) {
      throw new MissingConversionEvidenceError(
        'supportingEvidenceRef (e.g. bank statement reference) is required to confirm settlement receipt.'
      );
    }

    if (
      settlement.settlementStatus === 'PARTIAL_RECEIVED' &&
      settlement.actualReceivedCurrency &&
      settlement.actualReceivedCurrency !== receivedCurrency
    ) {
      throw new ProviderSettlementError(
        `Subsequent partial receipt currency "${receivedCurrency}" differs from previously recorded partial receipt currency "${settlement.actualReceivedCurrency}".`,
        'CURRENCY_MISMATCH',
        409
      );
    }

    const receivedAt = input.receivedAt ?? new Date();
    const cumulativeReceivedUnits =
      settlement.settlementStatus === 'PARTIAL_RECEIVED'
        ? (settlement.actualReceivedAmountUnits ?? 0n) + input.actualReceivedAmountUnits
        : input.actualReceivedAmountUnits;

    let actualConversion: ActualConversionEvidence | undefined;
    let newStatus: ProviderSettlementLifecycleStatus = 'FUNDS_RECEIVED';
    let reconciliationStatus: ProviderReconciliationStatus = 'RECONCILED';
    let conversionStatus: 'NOT_REQUIRED' | 'PENDING_EVIDENCE' | 'VERIFIED' = 'NOT_REQUIRED';
    let discrepancyAmountUnits = 0n;
    let discrepancyNotes: string | undefined;

    if (receivedCurrency !== settlement.originalSettlementCurrency) {
      if (!input.actualConversion) {
        if (input.markConversionPending) {
          // Preserve partial/unverified receipt explicitly WITHOUT marking verified or allocatable
          const pendingParams: SettlementAtomicUpdateParams = {
            newStatus: 'PARTIAL_RECEIVED',
            updates: {
              actualReceivedAmountUnits: cumulativeReceivedUnits,
              actualReceivedCurrency: receivedCurrency,
              actualReceivedAt: receivedAt,
              settlementDate: receivedAt,
              bankReference: incomingBankRef || settlement.bankReference,
              supportingEvidenceRef: incomingEvidence || settlement.supportingEvidenceRef,
              reconciliationStatus: 'PENDING_EVIDENCE',
              conversionStatus: 'PENDING_EVIDENCE',
              discrepancyNotes:
                'Cross-currency receipt recorded without verified FX conversion evidence; conversion verification remains PENDING.',
              ...(input.notes ? { notes: input.notes.trim() } : {}),
            },
            eventType: 'PENDING_EVIDENCE_RECORDED',
            reason: 'Cross-currency receipt recorded pending FX conversion evidence',
            actor: input.actor,
            eventPayload: {
              actualReceivedAmountUnits: cumulativeReceivedUnits.toString(),
              actualReceivedCurrency: receivedCurrency,
              bankReference: incomingBankRef || null,
            },
          };

          if (typeof this.repo.applyLifecycleUpdate === 'function') {
            return this.repo.applyLifecycleUpdate(settlement.settlementId, pendingParams);
          }
          return this.repo.updateSettlementStatus(settlement.settlementId, 'PARTIAL_RECEIVED', pendingParams.updates);
        }

        throw new MissingConversionEvidenceError(
          `Actual received currency "${receivedCurrency}" differs from settlement currency "${settlement.originalSettlementCurrency}", but no actual conversion evidence was provided. Never invent exchange rates.`
        );
      }

      if (input.actualConversion.sourceCurrency !== settlement.originalSettlementCurrency) {
        throw new InvalidExchangeRateError(
          `Conversion source currency "${input.actualConversion.sourceCurrency}" must match settlement currency "${settlement.originalSettlementCurrency}".`
        );
      }
      if (input.actualConversion.destinationCurrency !== receivedCurrency) {
        throw new InvalidExchangeRateError(
          `Conversion destination currency "${input.actualConversion.destinationCurrency}" must match received currency "${receivedCurrency}".`
        );
      }

      actualConversion = validateAndCreateConversionEvidence(input.actualConversion);
      conversionStatus = 'VERIFIED';

      if (
        input.isPartialReceipt ||
        actualConversion.sourceAmountUnits < settlement.netSettlementAmountUnits
      ) {
        newStatus = 'PARTIAL_RECEIVED';
        reconciliationStatus = 'PARTIAL_DISCREPANCY';
        discrepancyAmountUnits =
          settlement.netSettlementAmountUnits > actualConversion.sourceAmountUnits
            ? settlement.netSettlementAmountUnits - actualConversion.sourceAmountUnits
            : 0n;
        discrepancyNotes = `Converted source amount (${actualConversion.sourceAmountUnits.toString()} ${settlement.originalSettlementCurrency}) is less than net settlement (${settlement.netSettlementAmountUnits.toString()} ${settlement.originalSettlementCurrency}); shortfall of ${discrepancyAmountUnits.toString()} ${settlement.originalSettlementCurrency} remains outstanding.`;
      } else if (actualConversion.sourceAmountUnits > settlement.netSettlementAmountUnits) {
        newStatus = 'CONVERTED';
        reconciliationStatus = 'DISCREPANCY_DETECTED';
        discrepancyAmountUnits = actualConversion.sourceAmountUnits - settlement.netSettlementAmountUnits;
        discrepancyNotes = `Converted source amount (${actualConversion.sourceAmountUnits.toString()}) exceeds net settlement (${settlement.netSettlementAmountUnits.toString()}).`;
      } else {
        newStatus = 'CONVERTED';
        reconciliationStatus = 'RECONCILED';
      }
    } else {
      // Same currency received — do NOT create an unnecessary conversion record
      const documentedFee = input.documentedBankFeeUnits ?? 0n;
      if (documentedFee < 0n) {
        throw new ProviderSettlementError('documentedBankFeeUnits cannot be negative.', 'INVALID_FEE', 400);
      }
      const effectiveSettled = cumulativeReceivedUnits + documentedFee;

      if (input.isPartialReceipt || effectiveSettled < settlement.netSettlementAmountUnits) {
        newStatus = 'PARTIAL_RECEIVED';
        reconciliationStatus = 'PARTIAL_DISCREPANCY';
        discrepancyAmountUnits = settlement.netSettlementAmountUnits - cumulativeReceivedUnits;
        discrepancyNotes = `Partial receipt recorded: received ${cumulativeReceivedUnits.toString()} of ${settlement.netSettlementAmountUnits.toString()} ${settlement.originalSettlementCurrency} (outstanding shortfall: ${discrepancyAmountUnits.toString()} ${settlement.originalSettlementCurrency}).`;
      } else if (effectiveSettled > settlement.netSettlementAmountUnits) {
        newStatus = 'FUNDS_RECEIVED';
        reconciliationStatus = 'DISCREPANCY_DETECTED';
        discrepancyAmountUnits = effectiveSettled - settlement.netSettlementAmountUnits;
        discrepancyNotes = `Received amount (${cumulativeReceivedUnits.toString()} ${receivedCurrency}) exceeds confirmed net settlement (${settlement.netSettlementAmountUnits.toString()} ${settlement.originalSettlementCurrency}).`;
      } else {
        newStatus = 'FUNDS_RECEIVED';
        reconciliationStatus = 'RECONCILED';
        if (documentedFee > 0n) {
          discrepancyAmountUnits = documentedFee;
          discrepancyNotes = `Documented intermediary wire deduction of ${documentedFee.toString()} ${receivedCurrency} accounted for.`;
        }
      }
    }

    if (!incomingEvidence && conversionStatus !== 'VERIFIED') {
      throw new MissingConversionEvidenceError(
        'supportingEvidenceRef is required when verification is asserted.'
      );
    }

    const updateParams: SettlementAtomicUpdateParams = {
      newStatus,
      updates: {
        actualReceivedAmountUnits: cumulativeReceivedUnits,
        actualReceivedCurrency: receivedCurrency,
        actualReceivedAt: receivedAt,
        settlementDate: receivedAt,
        bankReference: incomingBankRef || settlement.bankReference,
        actualConversion,
        supportingEvidenceRef: incomingEvidence || settlement.supportingEvidenceRef,
        reconciliationStatus,
        conversionStatus,
        discrepancyAmountUnits,
        discrepancyNotes,
        ...(input.notes ? { notes: input.notes.trim() } : {}),
      },
      conversionRecord: actualConversion
        ? { ...actualConversion, verificationStatus: 'VERIFIED', notes: input.notes?.trim() }
        : undefined,
      eventType: newStatus === 'PARTIAL_RECEIVED' ? 'PARTIAL_RECEIPT_RECORDED' : 'RECEIPT_RECORDED',
      reason: discrepancyNotes ?? 'Verified settlement receipt recorded',
      actor: input.actor,
      eventPayload: {
        trancheAmountUnits: input.actualReceivedAmountUnits.toString(),
        cumulativeReceivedUnits: cumulativeReceivedUnits.toString(),
        actualReceivedCurrency: receivedCurrency,
        bankReference: incomingBankRef || null,
        supportingEvidenceRef: incomingEvidence || null,
        discrepancyAmountUnits: discrepancyAmountUnits.toString(),
        conversionRecorded: Boolean(actualConversion),
      },
    };

    if (typeof this.repo.applyLifecycleUpdate === 'function') {
      return this.repo.applyLifecycleUpdate(settlement.settlementId, updateParams);
    }
    return this.repo.updateSettlementStatus(settlement.settlementId, newStatus, updateParams.updates);
  }

  /**
   * Prepares funds from a verified settlement for revenue allocation.
   * Strictly preserves the separation between:
   *  - providerSettlementCurrency (original currency settled by ad provider)
   *  - treasuryReceiptCurrency (actual currency received/converted into WatchTube treasury)
   *  - creator allocationCurrency (defaults to originalSettlementCurrency unless explicit
   *    non-treasury or USD-target policy authorizes allocating converted treasury proceeds)
   * Strictly rejects ESTIMATED, unreceived, partial, pending-evidence, disputed, or already-allocated settlements.
   */
  async prepareSettlementForAllocation(
    settlementId: string,
    policy?: RevenueAllocationPolicy | null
  ): Promise<{
    settlement: ProviderSettlementMetadata;
    providerSettlementCurrency: string;
    treasuryReceiptCurrency: string;
    treasuryConversionOccurred: boolean;
    treasuryConversionAppliedToAllocation: boolean;
    allocationCurrency: string;
    netOriginalSettlementAmountUnits: bigint;
    treasuryReceivedAmountUnits: bigint;
    netAllocatableAmountUnits: bigint;
  }> {
    const settlement = await this.repo.findSettlementById(settlementId);
    if (!settlement) {
      throw new ProviderSettlementError(
        `Settlement "${settlementId}" not found.`,
        'SETTLEMENT_NOT_FOUND',
        404
      );
    }

    if (settlement.settlementStatus === 'ESTIMATED') {
      throw new ProviderSettlementError(
        `Settlement "${settlementId}" is in ESTIMATED status. Estimated provider earnings cannot be treated as money received or allocated to creator wallets.`,
        'ESTIMATED_REVENUE_NOT_ALLOCATABLE',
        409
      );
    }

    if (
      settlement.settlementStatus === 'CONFIRMED' ||
      settlement.settlementStatus === 'PAYMENT_INITIATED'
    ) {
      throw new ProviderSettlementError(
        `Settlement "${settlementId}" is in ${settlement.settlementStatus} status. Actual funds must be received into WatchTube's account before allocation.`,
        'SETTLEMENT_FUNDS_NOT_RECEIVED',
        409
      );
    }

    if (settlement.settlementStatus === 'PARTIAL_RECEIVED') {
      throw new ProviderSettlementError(
        `Settlement "${settlementId}" is only PARTIAL_RECEIVED (reconciliation status: ${settlement.reconciliationStatus}). Missing funds cannot be allocated as received revenue, and pending verification must complete first.`,
        settlement.conversionStatus === 'PENDING_EVIDENCE'
          ? 'MISSING_CONVERSION_EVIDENCE'
          : 'PARTIAL_SETTLEMENT_NOT_ALLOCATABLE',
        409
      );
    }

    if (settlement.settlementStatus === 'DISPUTED') {
      throw new ProviderSettlementError(
        `Settlement "${settlementId}" is DISPUTED and cannot be allocated.`,
        'SETTLEMENT_DISPUTED',
        409
      );
    }

    if (settlement.settlementStatus === 'ALLOCATED') {
      throw new ProviderSettlementError(
        `Settlement "${settlementId}" has already been allocated. Cannot allocate settlement multiple times.`,
        'ALREADY_ALLOCATED',
        409
      );
    }

    const providerSettlementCurrency = settlement.originalSettlementCurrency;
    const treasuryReceiptCurrency =
      settlement.actualReceivedCurrency ?? settlement.originalSettlementCurrency;
    const treasuryConversionOccurred = treasuryReceiptCurrency !== providerSettlementCurrency;

    if (
      treasuryConversionOccurred &&
      (!settlement.actualConversion || settlement.conversionStatus === 'PENDING_EVIDENCE')
    ) {
      throw new MissingConversionEvidenceError(
        `Settlement "${settlementId}" converted from ${providerSettlementCurrency} to ${treasuryReceiptCurrency} lacks verified bank conversion evidence.`
      );
    }

    if ((settlement.discrepancyAmountUnits ?? 0n) > 0n || settlement.reconciliationStatus !== 'RECONCILED') {
      throw new ProviderSettlementError(
        `Settlement "${settlementId}" has unresolved discrepancy or reconciliation status "${settlement.reconciliationStatus}" and cannot be prepared for allocation.`,
        'UNRESOLVED_SETTLEMENT_DISCREPANCY',
        409
      );
    }

    if (
      policy !== undefined &&
      (
        !policy ||
        !Number.isInteger(policy.creatorShareBasisPoints) ||
        policy.creatorShareBasisPoints < 0 ||
        policy.creatorShareBasisPoints > 10_000
      )
    ) {
      throw new AttributionPolicyError(
        'Revenue allocation is blocked because the standard commercial creatorShareBasisPoints policy has not received explicit Founder approval.'
      );
    }

    const netOriginalSettlementAmountUnits = settlement.netSettlementAmountUnits;
    const treasuryReceivedAmountUnits =
      settlement.actualReceivedAmountUnits ?? settlement.netSettlementAmountUnits;

    // Treasury FX conversions (especially USD -> RWF company cash conversions) NEVER
    // automatically convert USD creator earnings into RWF. Creator allocation retains
    // originalSettlementCurrency unless a non-USD settlement explicitly converted INTO
    // DEFAULT_CREATOR_CURRENCY (USD) or an explicit creator-conversion authorization says otherwise.
    const explicitTreasuryCurrencyAuthorized = Boolean(
      policy?.allowTreasuryCurrencyForAllocation
      && policy?.creatorConversionAuthorizationRef
      && policy?.designatedCreatorCurrency === treasuryReceiptCurrency
    );
    const convertsForeignSettlementIntoDefaultUsd =
      treasuryConversionOccurred
      && providerSettlementCurrency !== DEFAULT_CREATOR_CURRENCY
      && treasuryReceiptCurrency === DEFAULT_CREATOR_CURRENCY
      && !policy?.preserveOriginalSettlementCurrency;

    const treasuryConversionAppliedToAllocation =
      treasuryConversionOccurred &&
      (explicitTreasuryCurrencyAuthorized || convertsForeignSettlementIntoDefaultUsd);

    const allocationCurrency = treasuryConversionAppliedToAllocation
      ? treasuryReceiptCurrency
      : providerSettlementCurrency;
    const netAllocatableAmountUnits = treasuryConversionAppliedToAllocation
      ? treasuryReceivedAmountUnits
      : netOriginalSettlementAmountUnits;

    return {
      settlement,
      providerSettlementCurrency,
      treasuryReceiptCurrency,
      treasuryConversionOccurred,
      treasuryConversionAppliedToAllocation,
      allocationCurrency,
      netOriginalSettlementAmountUnits,
      treasuryReceivedAmountUnits,
      netAllocatableAmountUnits,
    };
  }

  /**
   * Transitions a reconciled FUNDS_RECEIVED or CONVERTED settlement into ALLOCATION_READY.
   * Does NOT credit any creator wallet and remains decoupled from commercial policy approval.
   */
  async markSettlementAllocationReady(input: {
    settlementId: string;
    actor?: SettlementActorContext;
  }): Promise<ProviderSettlementMetadata> {
    const { settlement, allocationCurrency, netAllocatableAmountUnits } =
      await this.prepareSettlementForAllocation(input.settlementId);

    if (settlement.settlementStatus === 'ALLOCATION_READY') {
      return settlement;
    }

    if (typeof this.repo.applyLifecycleUpdate === 'function') {
      return this.repo.applyLifecycleUpdate(settlement.settlementId, {
        fromStatuses: ['FUNDS_RECEIVED', 'CONVERTED'],
        newStatus: 'ALLOCATION_READY',
        eventType: 'ALLOCATION_READY',
        reason: `Settlement reconciled (${netAllocatableAmountUnits.toString()} ${allocationCurrency}) and marked ALLOCATION_READY pending commercial policy.`,
        actor: input.actor,
        eventPayload: {
          allocationCurrency,
          netAllocatableAmountUnits: netAllocatableAmountUnits.toString(),
          originalSettlementCurrency: settlement.originalSettlementCurrency,
        },
      });
    }

    return this.repo.updateSettlementStatus(settlement.settlementId, 'ALLOCATION_READY');
  }

  /**
   * Marks a settlement as ALLOCATED once attribution and ledger credits have completed under an approved policy.
   */
  async markSettlementAllocated(
    settlementId: string,
    policy?: RevenueAllocationPolicy | null,
    actor?: SettlementActorContext
  ): Promise<ProviderSettlementMetadata> {
    if (
      !policy ||
      !Number.isInteger(policy.creatorShareBasisPoints) ||
      policy.creatorShareBasisPoints < 0 ||
      policy.creatorShareBasisPoints > 10_000
    ) {
      throw new AttributionPolicyError(
        'Cannot allocate settlement until the standard commercial creatorShareBasisPoints policy is explicitly approved by the Founder.'
      );
    }

    await this.prepareSettlementForAllocation(settlementId, policy);

    const policyLabel = policy.policyVersion ? `${policy.policyVersion} (${policy.creatorShareBasisPoints} bps)` : `${policy.creatorShareBasisPoints} bps`;
    if (typeof this.repo.applyLifecycleUpdate === 'function') {
      return this.repo.applyLifecycleUpdate(settlementId, {
        fromStatuses: ['FUNDS_RECEIVED', 'CONVERTED', 'ALLOCATION_READY'],
        newStatus: 'ALLOCATED',
        eventType: 'ALLOCATED',
        reason: `Settlement allocated under approved commercial policy ${policyLabel}`,
        actor,
        eventPayload: {
          creatorShareBasisPoints: policy.creatorShareBasisPoints,
          policyVersion: policy.policyVersion ?? null,
          approvedBy: policy.approvedBy ?? null,
        },
      });
    }
    return this.repo.updateSettlementStatus(settlementId, 'ALLOCATED');
  }

  async getSettlement(settlementId: string): Promise<ProviderSettlementMetadata | null> {
    return this.repo.findSettlementById(settlementId);
  }

  async getSettlementHistory(settlementId: string): Promise<SettlementAuditEventRecord[]> {
    const existing = await this.repo.findSettlementById(settlementId);
    if (!existing) {
      throw new ProviderSettlementError(
        `Settlement "${settlementId}" not found.`,
        'SETTLEMENT_NOT_FOUND',
        404
      );
    }
    if (typeof this.repo.listSettlementEvents === 'function') {
      return this.repo.listSettlementEvents(settlementId);
    }
    return [];
  }

  async listSettlements(filters?: SettlementListFilters): Promise<ProviderSettlementMetadata[]> {
    return this.repo.listSettlements(filters);
  }

  async listSettlementsPaginated(filters?: SettlementListFilters): Promise<PaginatedSettlementResult> {
    if (typeof this.repo.listSettlementsPaginated === 'function') {
      return this.repo.listSettlementsPaginated(filters);
    }
    const items = await this.repo.listSettlements(filters);
    const page = Math.max(1, Math.trunc(filters?.page ?? 1));
    const limit = Math.min(100, Math.max(1, Math.trunc(filters?.limit ?? 20)));
    const skip = (page - 1) * limit;
    return {
      items: items.slice(skip, skip + limit),
      total: items.length,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(items.length / limit)),
    };
  }

  /**
   * Produces an executive settlement reconciliation statement for SUPER_ADMIN.
   * Completely preserves both original provider currency & amount and actual received currency & amount.
   */
  async getSettlementReconciliationReport(settlementId: string) {
    const settlement = await this.repo.findSettlementById(settlementId);
    if (!settlement) {
      throw new ProviderSettlementError(
        `Settlement "${settlementId}" not found.`,
        'SETTLEMENT_NOT_FOUND',
        404
      );
    }

    const events =
      typeof this.repo.listSettlementEvents === 'function'
        ? await this.repo.listSettlementEvents(settlementId)
        : [];

    const hasConversion = Boolean(settlement.actualConversion);
    const hasPartialOrFullReceipt =
      settlement.settlementStatus === 'PARTIAL_RECEIVED' ||
      settlement.settlementStatus === 'FUNDS_RECEIVED' ||
      settlement.settlementStatus === 'CONVERTED' ||
      settlement.settlementStatus === 'ALLOCATION_READY' ||
      settlement.settlementStatus === 'ALLOCATED';
    const isFullyReceived =
      settlement.settlementStatus === 'FUNDS_RECEIVED' ||
      settlement.settlementStatus === 'CONVERTED' ||
      settlement.settlementStatus === 'ALLOCATION_READY' ||
      settlement.settlementStatus === 'ALLOCATED';

    return {
      settlementId: settlement.settlementId,
      provider: settlement.provider,
      providerAccountRef: settlement.providerAccountRef ?? '',
      providerSettlementRef: settlement.providerSettlementRef,
      periodMonth: settlement.periodMonth,
      originalSettlement: {
        currency: settlement.originalSettlementCurrency,
        reportedGrossRevenueUnits: settlement.reportedGrossRevenueUnits.toString(),
        providerFeeUnits: settlement.providerFeeUnits.toString(),
        providerFeeCurrency: settlement.providerFeeCurrency ?? settlement.originalSettlementCurrency,
        invalidTrafficDeductionUnits: settlement.invalidTrafficDeductionUnits.toString(),
        otherDeductionUnits: (settlement.otherDeductionUnits ?? 0n).toString(),
        netSettlementAmountUnits: settlement.netSettlementAmountUnits.toString(),
      },
      actualReceipt: hasPartialOrFullReceipt
        ? {
            currency: settlement.actualReceivedCurrency || settlement.originalSettlementCurrency,
            amountUnits: (settlement.actualReceivedAmountUnits ?? settlement.netSettlementAmountUnits).toString(),
            receivedAt: (settlement.actualReceivedAt ?? settlement.settlementDate)?.toISOString() || null,
            bankReference: settlement.bankReference || null,
            supportingEvidenceRef: settlement.supportingEvidenceRef || null,
            isPartial: settlement.settlementStatus === 'PARTIAL_RECEIVED',
          }
        : null,
      conversion: hasConversion && settlement.actualConversion
        ? {
            conversionId: settlement.actualConversion.conversionId,
            sourceCurrency: settlement.actualConversion.sourceCurrency,
            sourceAmountUnits: settlement.actualConversion.sourceAmountUnits.toString(),
            destinationCurrency: settlement.actualConversion.destinationCurrency,
            destinationAmountUnits: settlement.actualConversion.destinationAmountUnits.toString(),
            actualExchangeRate: settlement.actualConversion.actualExchangeRate,
            rateNumerator: settlement.actualConversion.rateNumerator.toString(),
            rateDenominator: settlement.actualConversion.rateDenominator.toString(),
            rateDirection: settlement.actualConversion.rateDirection,
            conversionSource: settlement.actualConversion.conversionSource,
            conversionFeeUnits: settlement.actualConversion.conversionFeeUnits.toString(),
            conversionFeeCurrency: settlement.actualConversion.conversionFeeCurrency,
            externalTransactionRef: settlement.actualConversion.externalTransactionRef,
            supportingEvidenceRef: settlement.actualConversion.supportingEvidenceRef,
            verificationStatus: settlement.conversionStatus ?? 'VERIFIED',
            conversionTimestamp: settlement.actualConversion.conversionTimestamp.toISOString(),
          }
        : null,
      discrepancy: {
        reconciliationStatus: settlement.reconciliationStatus ?? 'UNRECONCILED',
        discrepancyAmountUnits: (settlement.discrepancyAmountUnits ?? 0n).toString(),
        discrepancyCurrency: settlement.originalSettlementCurrency,
        discrepancyNotes: settlement.discrepancyNotes ?? null,
      },
      lifecycle: {
        status: settlement.settlementStatus,
        reconciliationStatus: settlement.reconciliationStatus ?? 'UNRECONCILED',
        conversionStatus: settlement.conversionStatus ?? 'NOT_REQUIRED',
        isAllocatable:
          isFullyReceived &&
          settlement.conversionStatus !== 'PENDING_EVIDENCE' &&
          (settlement.discrepancyAmountUnits ?? 0n) === 0n &&
          settlement.reconciliationStatus === 'RECONCILED' &&
          settlement.settlementStatus !== 'ALLOCATED',
        isAllocationReady: settlement.settlementStatus === 'ALLOCATION_READY',
        isAllocated: settlement.settlementStatus === 'ALLOCATED',
        allocationPolicyApproved: false,
        allocationPolicyVersionRequired: true,
        pendingFounderDecision: 'Commercial standard creatorShareBasisPoints approval required before allocating settled revenue to creator wallets.',
        expectedPaymentDate: settlement.expectedPaymentDate?.toISOString() ?? null,
        confirmedAt: settlement.confirmedAt?.toISOString() ?? null,
      },
      events: events.map((ev) => ({
        ...ev,
        createdAt: ev.createdAt.toISOString(),
      })),
      createdAt: settlement.createdAt.toISOString(),
    };
  }
}
