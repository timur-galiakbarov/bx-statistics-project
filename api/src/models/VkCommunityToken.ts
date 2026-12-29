import { Schema, model } from 'mongoose';

const schema = new Schema({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  groupId: { type: String, required: true },
  name: { type: String, required: true },
  encrypted: { type: String, required: true, select: false },
  reconnect: { type: Boolean, default: false }
}, { timestamps: true });

schema.index({ userId: 1, groupId: 1 }, { unique: true });
export const VkCommunityToken = model('VkCommunityToken', schema);
