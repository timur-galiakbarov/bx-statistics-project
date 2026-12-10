import { Schema, model } from 'mongoose';

export const shortlistStatuses = ['new', 'contacted', 'answered', 'agreed', 'published', 'declined'] as const;

const priceEntrySchema = new Schema({
  price: { type: Number, required: true },
  at: { type: Date, required: true }
}, { _id: false });

const sampleSchema = new Schema({
  text: { type: String, required: true },
  date: { type: String, default: '' },
  comments: { type: Number, default: null },
  views: { type: Number, default: null },
  ad: { type: Boolean, default: false }
}, { _id: false });

const lastPlacementSchema = new Schema({
  publishedAt: { type: Date, required: true },
  price: { type: Number, default: null },
  gained: { type: Number, default: null },
  costPerSubscriber: { type: Number, default: null },
  measuredAt: { type: String, default: null },
  views: { type: Number, default: null }
}, { _id: false });

// Площадка в подборке пользователя: снимок строки подбора на момент добавления и его записи о переговорах.
// channelId — канал, который рекламируем: у каждого канала своя кампания. null — подбор по описанию без канала.
const schema = new Schema({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  channelId: { type: String, default: null },
  groupId: { type: Number, required: true },
  name: { type: String, required: true },
  url: { type: String, required: true },
  photo: { type: String, default: null },
  members: { type: Number, default: 0 },
  views: { type: Number, default: null },
  viewsToSubscribers: { type: Number, default: null },
  viewsLower: { type: Number, default: null },
  viewsUpper: { type: Number, default: null },
  viewsEarly: { type: Boolean, default: false },
  sellsAds: { type: String, default: 'unknown' },
  contacts: { type: [{ _id: false, label: String, url: String }], default: [] },
  messageUrl: { type: String, required: true },
  // Задача, из подбора по которой площадка добавлена: название своей группы или описание.
  task: { type: String, default: '' },
  // Доказательства из строки подбора: почему площадка подходит и что видел AI.
  reason: { type: String, default: '' },
  advertisers: { type: String, default: '' },
  priceHint: { type: String, default: null },
  promoPosts: { type: Number, default: 0 },
  adsPerWeek: { type: Number, default: 0 },
  complete: { type: Boolean, default: true },
  samples: { type: [sampleSchema], default: [] },
  status: { type: String, enum: shortlistStatuses, default: 'new' },
  price: { type: Number, default: null },
  note: { type: String, default: '' },
  // Цены, которые пользователь записывал по этой площадке: новые сверху.
  priceHistory: { type: [priceEntrySchema], default: [] },
  // Когда вышло текущее размещение: от этой даты считается результат по ночным срезам.
  publishedAt: { type: Date, default: null },
  // Результат прошлого размещения: сохраняется при повторе, чтобы не потерять цифры.
  lastPlacement: { type: lastPlacementSchema, default: null }
}, { timestamps: true });
schema.index({ userId: 1, channelId: 1, groupId: 1 }, { unique: true });
schema.index({ userId: 1, createdAt: -1 });
schema.index({ channelId: 1, status: 1 });
export const PlacementShortlistModel = model('PlacementShortlist', schema);
