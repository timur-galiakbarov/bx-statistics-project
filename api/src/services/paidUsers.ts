import type { Types } from 'mongoose';
import { PaymentModel } from '../models/Payment.js';

const paidPaymentFilter = { status: 'paid', amount: { $gt: 0 } };

export async function getPaidUserIds(userIds: Array<string | Types.ObjectId>) {
  const paidUserIds = await PaymentModel.distinct('userId', { ...paidPaymentFilter, userId: { $in: userIds } });
  return new Set(paidUserIds.map((userId) => userId.toString()));
}
