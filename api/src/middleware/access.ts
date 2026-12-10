import type { NextFunction, Request, Response } from 'express';
import { env } from '../config/env.js';
import { SavedGroupModel } from '../models/SavedGroup.js';
import { getVkAccessToken } from '../repositories/accountRepository.js';
import { getReportPassState, isReportPassActiveFor } from '../services/reportPass.js';
import { vkApiRequest } from '../services/vkClient.js';

function getAccessEnd(activeTo: string) {
  const date = new Date(`${activeTo}T23:59:59.999Z`);

  return Number.isNaN(date.getTime()) ? null : date;
}

export function hasActiveAccess(user: Pick<NonNullable<Express.Request['user']>, 'activeTo' | 'activeToExact' | 'isAdmin' | 'enforceAccessRestrictions'> | null | undefined) {
  if (!user) {
    return false;
  }

  if (user.isAdmin && !user.enforceAccessRestrictions) {
    return true;
  }

  if (user.activeToExact) {
    return new Date(user.activeToExact).getTime() > Date.now();
  }

  const accessEnd = getAccessEnd(user.activeTo);

  return Boolean(accessEnd && accessEnd.getTime() >= Date.now());
}

/** Free full report state for a user without access; null when access is active and the pass is not needed. */
export function getUserReportPassState(user: NonNullable<Express.Request['user']>) {
  return hasActiveAccess(user) ? null : getReportPassState(user.reportPass);
}

export function hasReportPassAccess(user: Express.Request['user'], platform: string, sourceId: string) {
  return Boolean(user && isReportPassActiveFor(user.reportPass, platform, sourceId));
}

export function requireActiveAccess(req: Request, res: Response, next: NextFunction) {
  if (hasActiveAccess(req.user)) {
    next();
    return;
  }

  res.status(402).json({
    success: false,
    error: 'ACCESS_EXPIRED',
    message: 'Доступ к аналитике истёк. Продлите доступ в разделе оплаты.',
    data: {
      activeTo: req.user?.activeTo ?? null
    }
  });
}

/** A saved basic/bonus community stays fully available after paid or trial access has ended. */
export async function hasBonusCommunityAccess(user: NonNullable<Express.Request['user']>, groupId: string) {
  const savedGroup = await SavedGroupModel.findOne({
    userId: user.id,
    vkGroupId: groupId,
    source: { $in: ['free', 'bonus'] }
  }).lean<{ source: 'free' | 'bonus' }>();

  if (!savedGroup) {
    return false;
  }

  if (savedGroup.source === 'free') {
    return true;
  }

  const accessToken = await getVkAccessToken(user.id);
  if (!accessToken) {
    return false;
  }

  try {
    return Boolean(await vkApiRequest<0 | 1>('groups.isMember', accessToken, {
      group_id: env.socstatVkGroupId,
      user_id: user.vkId
    }));
  } catch {
    return false;
  }
}
