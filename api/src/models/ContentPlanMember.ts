import { Schema, model } from 'mongoose';

const schema = new Schema({
  ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  memberId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  role: { type: String, enum: ['editor'], default: 'editor', required: true }
}, { timestamps: true });

schema.index({ ownerId: 1, memberId: 1 }, { unique: true });
export const ContentPlanMemberModel = model('ContentPlanMember', schema);
