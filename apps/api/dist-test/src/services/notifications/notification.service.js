"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.FinancialNotificationConsumer = exports.NotificationService = void 0;
exports.getNotificationService = getNotificationService;
exports.setNotificationService = setNotificationService;
const email_1 = require("../email");
const currencies_1 = require("../finance/currencies");
function formatRwfCents(amountCents) {
    // Minor units to major string with thousands separators
    const amount = Number(amountCents);
    return amount.toLocaleString('en-US');
}
class NotificationService {
    repository;
    constructor(repository) {
        this.repository = repository;
    }
    async createNotification(input) {
        return this.repository.create(input);
    }
    async listNotifications(userId, query) {
        const [notifications, total, unreadCount] = await Promise.all([
            this.repository.findMany(userId, query),
            this.repository.count(userId, false),
            this.repository.count(userId, true),
        ]);
        return {
            notifications,
            total,
            unreadCount,
        };
    }
    async getUnreadCount(userId) {
        return this.repository.count(userId, true);
    }
    async markAsRead(userId, notificationId) {
        return this.repository.markAsRead(userId, notificationId);
    }
    async markAllAsRead(userId) {
        return this.repository.markAllAsRead(userId);
    }
    async getPreferences(userId) {
        return this.repository.getPreferences(userId);
    }
    async updatePreferences(userId, input) {
        return this.repository.updatePreferences(userId, input);
    }
    getRepository() {
        return this.repository;
    }
}
exports.NotificationService = NotificationService;
let notificationServiceInstance = null;
function getNotificationService() {
    if (!notificationServiceInstance) {
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const { PrismaNotificationRepository } = require('./notificationRepository');
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const { prisma } = require('@watchtube/database');
        notificationServiceInstance = new NotificationService(new PrismaNotificationRepository(prisma));
    }
    return notificationServiceInstance;
}
function setNotificationService(service) {
    notificationServiceInstance = service;
}
/**
 * Consumer that bridges Workstream A's Financial Notification Events into
 * persistent in-app notifications and email dispatches.
 */
class FinancialNotificationConsumer {
    notificationService;
    emailDispatcher;
    constructor(notificationService, emailDispatcher = (0, email_1.getEmailDispatcher)()) {
        this.notificationService = notificationService;
        this.emailDispatcher = emailDispatcher;
    }
    async onFinancialEvent(event) {
        const repo = this.notificationService.getRepository();
        switch (event.eventType) {
            case 'PAYMENT_RECEIVED': {
                let recipientUserId = event.creatorUserId;
                let channelName = 'Your Channel';
                let recipientEmail = null;
                if (event.channelId) {
                    const owner = await repo.findChannelOwnerUserId(event.channelId);
                    if (owner) {
                        recipientUserId = owner.userId;
                        channelName = owner.channelName;
                        recipientEmail = owner.email;
                    }
                }
                if (!recipientUserId && event.payerUserId) {
                    recipientUserId = event.payerUserId;
                }
                const curr = event.currency || currencies_1.DEFAULT_LEGACY_CURRENCY;
                const amountStr = formatRwfCents(event.amountCents);
                const amountDisplay = (0, currencies_1.formatMonetaryAmount)(event.amountCents, curr);
                if (recipientUserId) {
                    await this.notificationService.createNotification({
                        userId: recipientUserId,
                        type: 'PAYMENT_RECEIVED',
                        title: 'Payment Received',
                        message: `Received ${amountDisplay} via ${event.provider} for ${channelName}.`,
                        metadata: {
                            transactionId: event.transactionId,
                            amountCents: event.amountCents.toString(),
                            currency: curr,
                            provider: event.provider,
                            providerReference: event.providerReference,
                        },
                    });
                    if (!recipientEmail) {
                        recipientEmail = await repo.findUserEmail(recipientUserId);
                    }
                    if (recipientEmail) {
                        await this.emailDispatcher.sendEmail((0, email_1.renderPaymentReceivedEmail)({
                            recipientEmail,
                            channelName,
                            amountRwf: amountStr,
                            currency: curr,
                            formattedAmount: amountDisplay,
                            provider: event.provider,
                            transactionId: event.providerReference || event.transactionId,
                        }));
                    }
                }
                break;
            }
            case 'WITHDRAWAL_REQUESTED': {
                if (!event.creatorUserId)
                    break;
                const creatorUserId = event.creatorUserId;
                const curr = event.currency || currencies_1.DEFAULT_LEGACY_CURRENCY;
                const amountStr = formatRwfCents(event.amountCents);
                const amountDisplay = (0, currencies_1.formatMonetaryAmount)(event.amountCents, curr);
                await this.notificationService.createNotification({
                    userId: creatorUserId,
                    type: 'WITHDRAWAL_REQUESTED',
                    title: 'Withdrawal Requested',
                    message: `Withdrawal of ${amountDisplay} to ${event.provider} (${event.recipientPhoneMasked}) has been requested.`,
                    metadata: {
                        payoutId: event.payoutId,
                        amountCents: event.amountCents.toString(),
                        currency: curr,
                        provider: event.provider,
                        recipientPhoneMasked: event.recipientPhoneMasked,
                    },
                });
                const email = await repo.findUserEmail(creatorUserId);
                if (email) {
                    let channelName = 'Creator Wallet';
                    if (event.channelId) {
                        const owner = await repo.findChannelOwnerUserId(event.channelId);
                        if (owner)
                            channelName = owner.channelName;
                    }
                    await this.emailDispatcher.sendEmail((0, email_1.renderWithdrawalRequestedEmail)({
                        recipientEmail: email,
                        channelName,
                        amountRwf: amountStr,
                        currency: curr,
                        formattedAmount: amountDisplay,
                        provider: event.provider,
                        maskedPhone: event.recipientPhoneMasked,
                        payoutId: event.payoutId,
                    }));
                }
                break;
            }
            case 'WITHDRAWAL_DISPATCHED': {
                if (!event.creatorUserId)
                    break;
                const creatorUserId = event.creatorUserId;
                const curr = event.currency || currencies_1.DEFAULT_LEGACY_CURRENCY;
                const amountStr = formatRwfCents(event.amountCents);
                const amountDisplay = (0, currencies_1.formatMonetaryAmount)(event.amountCents, curr);
                await this.notificationService.createNotification({
                    userId: creatorUserId,
                    type: 'WITHDRAWAL_DISPATCHED',
                    title: 'Withdrawal Dispatched',
                    message: `Withdrawal of ${amountDisplay} has been successfully transferred to ${event.provider} (${event.recipientPhoneMasked}).`,
                    metadata: {
                        payoutId: event.payoutId,
                        amountCents: event.amountCents.toString(),
                        currency: curr,
                        provider: event.provider,
                        providerReference: event.providerReference,
                        recipientPhoneMasked: event.recipientPhoneMasked,
                    },
                });
                const email = await repo.findUserEmail(creatorUserId);
                if (email) {
                    let channelName = 'Creator Wallet';
                    if (event.channelId) {
                        const owner = await repo.findChannelOwnerUserId(event.channelId);
                        if (owner)
                            channelName = owner.channelName;
                    }
                    await this.emailDispatcher.sendEmail((0, email_1.renderWithdrawalDispatchedEmail)({
                        recipientEmail: email,
                        channelName,
                        amountRwf: amountStr,
                        currency: curr,
                        formattedAmount: amountDisplay,
                        provider: event.provider,
                        maskedPhone: event.recipientPhoneMasked,
                        providerReference: event.providerReference,
                    }));
                }
                break;
            }
            case 'WITHDRAWAL_FAILED': {
                if (!event.creatorUserId)
                    break;
                const creatorUserId = event.creatorUserId;
                const curr = event.currency || currencies_1.DEFAULT_LEGACY_CURRENCY;
                const amountStr = formatRwfCents(event.amountCents);
                const amountDisplay = (0, currencies_1.formatMonetaryAmount)(event.amountCents, curr);
                await this.notificationService.createNotification({
                    userId: creatorUserId,
                    type: 'WITHDRAWAL_FAILED',
                    title: 'Withdrawal Failed',
                    message: `Withdrawal of ${amountDisplay} could not be completed (${event.reason}). All reserved funds were restored to your wallet.`,
                    metadata: {
                        payoutId: event.payoutId,
                        amountCents: event.amountCents.toString(),
                        currency: curr,
                        provider: event.provider,
                        recipientPhoneMasked: event.recipientPhoneMasked,
                        reason: event.reason,
                    },
                });
                const email = await repo.findUserEmail(creatorUserId);
                if (email) {
                    let channelName = 'Creator Wallet';
                    if (event.channelId) {
                        const owner = await repo.findChannelOwnerUserId(event.channelId);
                        if (owner)
                            channelName = owner.channelName;
                    }
                    await this.emailDispatcher.sendEmail((0, email_1.renderWithdrawalFailedEmail)({
                        recipientEmail: email,
                        channelName,
                        amountRwf: amountStr,
                        currency: curr,
                        formattedAmount: amountDisplay,
                        provider: event.provider,
                        maskedPhone: event.recipientPhoneMasked,
                        reason: event.reason,
                    }));
                }
                break;
            }
            case 'REVENUE_ATTRIBUTED': {
                let recipientUserId = event.creatorUserId;
                let channelName = 'Your Channel';
                if (event.channelId) {
                    const owner = await repo.findChannelOwnerUserId(event.channelId);
                    if (owner) {
                        recipientUserId = owner.userId;
                        channelName = owner.channelName;
                    }
                }
                if (recipientUserId) {
                    const curr = event.currency || currencies_1.DEFAULT_LEGACY_CURRENCY;
                    const amountDisplay = (0, currencies_1.formatMonetaryAmount)(event.amountCents, curr);
                    await this.notificationService.createNotification({
                        userId: recipientUserId,
                        type: 'REVENUE_ATTRIBUTED',
                        title: 'Advertising Revenue Credited',
                        message: `Your channel "${channelName}" was credited ${amountDisplay} for advertising revenue.`,
                        metadata: {
                            attributionLineId: event.attributionLineId,
                            reportId: event.reportId,
                            amountCents: event.amountCents.toString(),
                            currency: curr,
                            provider: event.provider,
                        },
                    });
                }
                break;
            }
        }
    }
}
exports.FinancialNotificationConsumer = FinancialNotificationConsumer;
