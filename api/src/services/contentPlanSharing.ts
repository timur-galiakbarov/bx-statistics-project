import { isValidObjectId } from 'mongoose';
import type { Request, Response, NextFunction } from 'express';
import { ContentPlanMemberModel } from '../models/ContentPlanMember.js';
import { UserModel } from '../models/User.js';
import { DomainError } from '../errors/domainError.js';
import { mapUser, type AccountUser } from '../repositories/accountRepository.js';
import { hasActiveAccess } from '../middleware/access.js';
import { isFeatureEnabledFor } from './featureFlags.js';

declare global {
  namespace Express {
    interface Request { contentPlanOwner?: AccountUser; }
  }
}

export function validMemberId(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-f\d]{24}$/i.test(value.trim())) {
    throw new DomainError('Скопируйте ID пользователя из его профиля Socstat.', { code: 'INVALID_MEMBER_ID' });
  }
  return value.trim().toLowerCase();
}

export async function findMember(value: unknown) {
  const id = validMemberId(value);
  const user = await UserModel.findOne({ _id: id, isActive: { $ne: false } }).select('firstName lastName photo').lean();
  if (!user) throw new DomainError('Пользователь не найден. Попросите его войти в Socstat и скопировать ID из профиля.', { status: 404, code: 'MEMBER_NOT_FOUND' });
  return { id: String(user._id), name: `${user.firstName} ${user.lastName}`.trim(), photo: user.photo };
}

export async function listContentPlanCabinets(user: AccountUser) {
  const links = await ContentPlanMemberModel.find({ memberId: user.id }).lean();
  const owners = links.length ? await UserModel.find({ _id: { $in: links.map(link => link.ownerId) }, isActive: { $ne: false } }).lean<Parameters<typeof mapUser>[0][]>() : [];
  const users = [user, ...owners.map(mapUser)];
  const cabinets = await Promise.all(users.map(async owner => ({
    id: owner.id, name: owner.id === user.id ? 'Мой кабинет' : `Кабинет: ${owner.firstName} ${owner.lastName}`.trim(),
    role: owner.id === user.id ? 'owner' as const : 'editor' as const,
    enabled: await isFeatureEnabledFor('contentPlan', owner)
  })));
  return cabinets.filter(cabinet => cabinet.enabled);
}

/** Не меняем req.user: личность и права администратора остаются у вошедшего человека. */
export async function attachContentPlanOwner(req: Request, _res: Response, next: NextFunction) {
  try {
    const user = req.user!;
    const value = req.query.ownerId;
    if (value === undefined || value === user.id) { req.contentPlanOwner = user; next(); return; }
    if (typeof value !== 'string' || !isValidObjectId(value)) throw new DomainError('Кабинет недоступен.', { status: 403, code: 'CABINET_FORBIDDEN' });
    const member = await ContentPlanMemberModel.exists({ ownerId: value, memberId: user.id, role: 'editor' });
    if (!member) throw new DomainError('Доступ к кабинету отозван или не предоставлен.', { status: 403, code: 'CABINET_FORBIDDEN' });
    const owner = await UserModel.findOne({ _id: value, isActive: { $ne: false } }).lean<Parameters<typeof mapUser>[0]>();
    if (!owner) throw new DomainError('Кабинет недоступен.', { status: 403, code: 'CABINET_FORBIDDEN' });
    req.contentPlanOwner = mapUser(owner);
    // Новые подключения и изменение ключей доступны только владельцу.
    if (/^\/(bot|channels|vk)(\/|$)/i.test(req.path) && !(req.method === 'GET' && req.path === '/channels')) {
      throw new DomainError('Подключениями управляет владелец кабинета.', { status: 403, code: 'CABINET_OWNER_REQUIRED' });
    }
    next();
  } catch (error) { next(error); }
}

export function contentPlanPermissions(req: Request) {
  return { canPublish: hasActiveAccess(req.contentPlanOwner), canManageChannels: req.contentPlanOwner!.id === req.user!.id };
}
