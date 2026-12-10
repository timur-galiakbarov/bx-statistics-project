import { DomainError } from '../errors/domainError.js';
import { hasActiveAccess } from '../middleware/access.js';
import { UserModel } from '../models/User.js';

/** Проверяем свежий срок, включая точное время окончания и режим администратора. */
export async function assertContentPlanPublishAccess(userId: string) {
  const user = await UserModel.findById(userId)
    .select('activeTo hasExactAccessEnd isAdmin enforceAccessRestrictions')
    .lean();
  if (!user || !hasActiveAccess({
    activeTo: user.activeTo.toISOString().slice(0, 10),
    activeToExact: user.hasExactAccessEnd ? user.activeTo.toISOString() : undefined,
    isAdmin: user.isAdmin,
    enforceAccessRestrictions: user.enforceAccessRestrictions
  })) {
    throw new DomainError('Для публикации нужен действующий тариф. Продлите доступ в разделе оплаты.', {
      status: 402,
      code: 'ACCESS_EXPIRED'
    });
  }
}
