import { Schema, model } from 'mongoose';

export const contentPlanStatuses = ['draft', 'scheduled', 'publishing', 'published', 'failed'] as const;
export type ContentPlanStatus = (typeof contentPlanStatuses)[number];

/**
 * Запланированный или опубликованный пост. scheduledAt хранится в UTC,
 * timeZone — IANA-зона автора на момент планирования (для показа и DST).
 */
const schema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, required: true, index: true },
    revision: { type: Number, default: 0 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    channelId: { type: Schema.Types.ObjectId, ref: 'ContentPlanChannel', required: true, index: true },
    platform: { type: String, enum: ['vk', 'telegram'], required: true },
    mediaId: { type: String },
    mediaIds: { type: [String], default: undefined },
    thumbnailId: { type: String, index: true },
    telegramHtml: String,
    title: { type: String, default: '' },
    text: { type: String, required: true },
    status: { type: String, enum: contentPlanStatuses, default: 'draft', index: true },
    scheduledAt: { type: Date, default: null },
    timeZone: { type: String, default: 'UTC' },
    autoPublish: { type: Boolean, default: true },
    publishedAt: { type: Date, default: null },
    publishProgress: { type: new Schema({
      phase: { type: String, enum: ['preparing', 'uploading', 'retrying', 'publishing', 'done', 'failed'], required: true },
      total: { type: Number, required: true },
      completed: { type: Number, required: true },
      current: { type: Number, required: true },
      attempt: { type: Number, required: true },
      maxAttempts: { type: Number, required: true },
      updatedAt: { type: Date, required: true }
    }, { _id: false }), default: undefined },
    externalPostId: { type: String, default: '' },
    externalUrl: { type: String, default: '' },
    error: { type: String, default: '' },
    attempts: { type: Number, default: 0 },
    nextAttemptAt: { type: Date, default: null },
    // Блокировка удаления действует две минуты; токен защищает от завершения старого запроса.
    deletionToken: { type: String, select: false },
    deletionStartedAt: { type: Date, select: false },
    sourceIdeaId: { type: Schema.Types.ObjectId, default: null }
  },
  { timestamps: true }
);

schema.index({ mediaId: 1 }, { unique: true, sparse: true });
schema.index({ mediaIds: 1 }, { unique: true, sparse: true });
schema.index({ userId: 1, scheduledAt: 1 });
schema.index({ status: 1, nextAttemptAt: 1, scheduledAt: 1 });
schema.index({ createdAt: 1 });
schema.index({ publishedAt: 1 });
schema.index({ status: 1, publishedAt: 1 });
schema.index({ userId: 1, publishedAt: 1 });

export const ContentPlanPostModel = model('ContentPlanPost', schema);
