"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.MigrationRequiredError = exports.ProviderSettlementError = void 0;
class ProviderSettlementError extends Error {
    code;
    statusCode;
    constructor(message, code = 'PROVIDER_SETTLEMENT_ERROR', statusCode = 400) {
        super(message);
        this.name = 'ProviderSettlementError';
        this.code = code;
        this.statusCode = statusCode;
    }
}
exports.ProviderSettlementError = ProviderSettlementError;
class MigrationRequiredError extends ProviderSettlementError {
    constructor(message = 'Multi-currency provider settlement tables have not been migrated in PostgreSQL yet. Review and apply packages/database/prisma/proposed_multi_currency_migration.sql first.') {
        super(message, 'SCHEMA_MIGRATION_REQUIRED', 503);
        this.name = 'MigrationRequiredError';
    }
}
exports.MigrationRequiredError = MigrationRequiredError;
