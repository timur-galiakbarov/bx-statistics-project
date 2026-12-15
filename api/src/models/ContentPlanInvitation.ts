import { Schema, model } from 'mongoose';

/**
 * Одноразовое приглашение редактора. В базе лежит только SHA-256 токена:
 * исходная ссылка показывается владельцу при создании и больше не восстанавливается.
 */
const schema = new Schema(
  {
    ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    tokenHash: { type: String, required: true, unique: true },
    role: { type: String, enum: ['editor'], default: 'editor', required: true },
    expiresAt: { type: Date, required: true, index: true },
    revokedAt: { type: Date, default: null },
    acceptedAt: { type: Date, default: null },
    acceptedById: { type: Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    // Успешно завершённое принятие. Нужно, чтобы повтор запроса не выдал доступ
    // заново после того, как владелец уже отозвал редактора.
    grantedAt: { type: Date, default: null },
    // Отозванный доступ участника не восстанавливается повторным открытием ссылки.
    accessRevokedAt: { type: Date, default: null }
  },
  { timestamps: true }
);

schema.index({ ownerId: 1, acceptedAt: 1, expiresAt: 1 });
schema.index({ ownerId: 1, acceptedById: 1, accessRevokedAt: 1 });

export const ContentPlanInvitationModel = model('ContentPlanInvitation', schema);
