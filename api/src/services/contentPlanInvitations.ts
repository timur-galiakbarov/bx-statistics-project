import { createHash, randomBytes } from 'node:crypto';
import { isValidObjectId, type Types } from 'mongoose';
import { env } from '../config/env.js';
import { DomainError } from '../errors/domainError.js';
import { ContentPlanInvitationModel } from '../models/ContentPlanInvitation.js';
import { ContentPlanMemberModel } from '../models/ContentPlanMember.js';
import { UserModel } from '../models/User.js';
import type { AccountUser } from '../repositories/accountRepository.js';
import { publishAccountUpdated } from './accountEvents.js';
import { isFeatureEnabledFor } from './featureFlags.js';

export const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const TOKEN_BYTES = 32;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

type InvitationRecord = {
  _id: Types.ObjectId;
  ownerId: Types.ObjectId;
  tokenHash: string;
  role: 'editor';
  expiresAt: Date;
  revokedAt?: Date | null;
  acceptedAt?: Date | null;
  acceptedById?: Types.ObjectId | null;
  grantedAt?: Date | null;
  accessRevokedAt?: Date | null;
  createdAt?: Date;
};

type OwnerRecord = {
  _id: Types.ObjectId;
  firstName?: string;
  lastName?: string;
  photo?: string;
  isActive?: boolean | null;
  isAdmin?: boolean | null;
  activeTo?: Date;
  enforceAccessRestrictions?: boolean | null;
};

export type InvitationStatus = 'pending' | 'expired' | 'revoked' | 'used' | 'accepted' | 'unavailable' | 'self';

export type InvitationPreview = {
  status: InvitationStatus;
  role: 'editor';
  inviter: { name: string; photo?: string } | null;
  expiresAt: string;
  viewer: { id: string; name: string; photo?: string } | null;
  canAccept: boolean;
  canOpenCabinet: boolean;
  accessActive: boolean;
  ownerAvailable: boolean;
  cabinetId?: string;
};

export type PendingInvitation = {
  id: string;
  createdAt: string;
  expiresAt: string;
};

export type CreatedInvitation = {
  id: string;
  role: 'editor';
  url: string;
  createdAt: string;
  expiresAt: string;
  message: string;
};

function ownerIdOf(value: unknown) {
  return String(value);
}

function userDisplayName(user: Pick<OwnerRecord, 'firstName' | 'lastName'>) {
  return [user.firstName, user.lastName].filter(Boolean).join(' ').trim() || 'Владелец кабинета';
}

export function generateInvitationToken() {
  return randomBytes(TOKEN_BYTES).toString('base64url');
}

export function hashInvitationToken(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

export function validInvitationToken(value: unknown) {
  if (typeof value !== 'string' || !TOKEN_PATTERN.test(value)) {
    throw new DomainError('Ссылка-приглашение недействительна или скопирована не полностью.', {
      status: 404,
      code: 'INVITATION_INVALID'
    });
  }
  return value;
}

export function invitationPath(token: string) {
  return `/invite/${token}`;
}

export function invitationUrl(token: string) {
  const base = new URL(env.authSuccessRedirectUrl);
  return new URL(`/app${invitationPath(token)}`, base).toString();
}

export function buildInvitationMessage(ownerName: string, url: string) {
  const name = ownerName.trim() || 'Владелец кабинета';
  return [
    `${name} приглашает вас стать редактором контент-плана в Socstat.`,
    '',
    'Вы сможете работать со всеми постами кабинета: создавать, редактировать, планировать и публиковать их. Подключениями и оплатой управляет владелец. Тариф и лимиты генерации общие.',
    '',
    `Присоединиться: ${url}`,
    '',
    'Ссылка действует 7 дней и подходит одному человеку. Передавайте её лично.'
  ].join('\n');
}

async function loadOwner(ownerId: unknown) {
  return UserModel.findOne({ _id: ownerId })
    .select('firstName lastName photo isActive isAdmin activeTo enforceAccessRestrictions')
    .lean<OwnerRecord>();
}

async function ownerAvailable(owner: OwnerRecord | null) {
  return Boolean(owner && owner.isActive !== false && await isFeatureEnabledFor('contentPlan', owner));
}

function inviterFrom(owner: OwnerRecord | null) {
  return owner ? { name: userDisplayName(owner), photo: owner.photo } : null;
}

function viewerFrom(viewer?: AccountUser | null) {
  return viewer ? { id: viewer.id, name: `${viewer.firstName} ${viewer.lastName}`.trim() || 'Пользователь Socstat', photo: viewer.photo } : null;
}

async function findInvitation(token: string) {
  return ContentPlanInvitationModel.findOne({ tokenHash: hashInvitationToken(token) }).lean<InvitationRecord>();
}

async function isMember(ownerId: Types.ObjectId | string, memberId: string) {
  return Boolean(await ContentPlanMemberModel.exists({ ownerId, memberId, role: 'editor' }));
}

function invitationErrorFor(invitation: InvitationRecord, now = new Date()) {
  if (invitation.acceptedAt) {
    return new DomainError('Приглашение уже использовано другим человеком. Попросите владельца создать новое.', {
      status: 409,
      code: 'INVITATION_ALREADY_USED'
    });
  }
  if (invitation.revokedAt) {
    return new DomainError('Владелец отозвал это приглашение.', { status: 410, code: 'INVITATION_REVOKED' });
  }
  if (invitation.expiresAt.getTime() <= now.getTime()) {
    return new DomainError('Срок действия приглашения истёк. Попросите владельца создать новое.', { status: 410, code: 'INVITATION_EXPIRED' });
  }
  return new DomainError('Ссылка-приглашение недействительна.', { status: 404, code: 'INVITATION_INVALID' });
}

export async function createInvitation(owner: AccountUser): Promise<CreatedInvitation> {
  if (!owner.isAdmin) {
    throw new DomainError('Приглашать редакторов может только администратор Socstat.', { status: 403, code: 'ADMIN_REQUIRED' });
  }
  if (!await isFeatureEnabledFor('contentPlan', owner)) {
    throw new DomainError('Контент-план вашего кабинета сейчас недоступен, поэтому приглашение создать нельзя.', {
      status: 409,
      code: 'CONTENT_PLAN_UNAVAILABLE'
    });
  }

  const now = new Date();
  // 32 случайных байта делают перебор токена нецелесообразным; в базе остаётся только хеш.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const token = generateInvitationToken();
    try {
      const invitation = await ContentPlanInvitationModel.create({
        ownerId: owner.id,
        tokenHash: hashInvitationToken(token),
        expiresAt: new Date(now.getTime() + INVITATION_TTL_MS)
      });
      const url = invitationUrl(token);
      return {
        id: String(invitation._id),
        role: 'editor',
        url,
        createdAt: (invitation.createdAt ?? now).toISOString(),
        expiresAt: invitation.expiresAt.toISOString(),
        message: buildInvitationMessage(`${owner.firstName} ${owner.lastName}`.trim(), url)
      };
    } catch (error) {
      if ((error as { code?: number }).code !== 11000 || attempt === 1) throw error;
    }
  }

  throw new Error('Invitation token collision');
}

export async function listPendingInvitations(ownerId: string, now = new Date()): Promise<PendingInvitation[]> {
  const invitations = await ContentPlanInvitationModel.find({
    ownerId,
    acceptedAt: null,
    revokedAt: null,
    expiresAt: { $gt: now }
  }).sort({ createdAt: -1 }).lean<InvitationRecord[]>();
  return invitations.map((invitation) => ({
    id: String(invitation._id),
    createdAt: (invitation.createdAt ?? now).toISOString(),
    expiresAt: invitation.expiresAt.toISOString()
  }));
}

export async function revokeInvitation(ownerId: string, invitationId: unknown) {
  if (typeof invitationId !== 'string' || !isValidObjectId(invitationId)) {
    throw new DomainError('Приглашение не найдено.', { status: 404, code: 'INVITATION_NOT_FOUND' });
  }
  const invitation = await ContentPlanInvitationModel.findOne({ _id: invitationId, ownerId }).lean<InvitationRecord>();
  if (!invitation) {
    throw new DomainError('Приглашение не найдено.', { status: 404, code: 'INVITATION_NOT_FOUND' });
  }
  if (invitation.acceptedAt) {
    throw new DomainError('Приглашение уже приняли, поэтому отозвать его нельзя. Отзовите доступ редактора.', {
      status: 409,
      code: 'INVITATION_ALREADY_ACCEPTED'
    });
  }
  if (invitation.revokedAt) return { id: String(invitation._id), revokedAt: invitation.revokedAt.toISOString() };

  const revokedAt = new Date();
  const updated = await ContentPlanInvitationModel.findOneAndUpdate({
    _id: invitationId,
    ownerId,
    acceptedAt: null,
    revokedAt: null
  }, { $set: { revokedAt } }, { new: true }).lean<InvitationRecord>();
  if (!updated) {
    const fresh = await ContentPlanInvitationModel.findOne({ _id: invitationId, ownerId }).lean<InvitationRecord>();
    if (!fresh) throw new DomainError('Приглашение не найдено.', { status: 404, code: 'INVITATION_NOT_FOUND' });
    if (fresh.acceptedAt) {
      throw new DomainError('Приглашение уже приняли, поэтому отозвать его нельзя. Отзовите доступ редактора.', {
        status: 409,
        code: 'INVITATION_ALREADY_ACCEPTED'
      });
    }
    return { id: String(fresh._id), revokedAt: (fresh.revokedAt ?? revokedAt).toISOString() };
  }
  return { id: String(updated._id), revokedAt: revokedAt.toISOString() };
}

/** Повторное открытие принятой ссылки не восстанавливает отозванный доступ. */
export async function markAcceptedInvitationAccessRevoked(ownerId: string, memberId: string) {
  await ContentPlanInvitationModel.updateMany({
    ownerId,
    acceptedById: memberId,
    acceptedAt: { $ne: null },
    accessRevokedAt: null
  }, { $set: { accessRevokedAt: new Date() } });
}

export async function getInvitationPreview(tokenValue: unknown, viewer?: AccountUser | null): Promise<InvitationPreview> {
  const token = validInvitationToken(tokenValue);
  const invitation = await findInvitation(token);
  if (!invitation) {
    throw new DomainError('Ссылка-приглашение недействительна или скопирована не полностью.', {
      status: 404,
      code: 'INVITATION_INVALID'
    });
  }

  const owner = await loadOwner(invitation.ownerId);
  const available = await ownerAvailable(owner);
  const now = new Date();
  const isSelf = Boolean(viewer && invitation.ownerId && ownerIdOf(invitation.ownerId) === viewer.id);
  const acceptedByViewer = Boolean(viewer && invitation.acceptedById && ownerIdOf(invitation.acceptedById) === viewer.id);
  const membershipActive = acceptedByViewer ? await isMember(invitation.ownerId, viewer!.id) : false;

  let status: InvitationStatus;
  if (isSelf) {
    status = 'self';
  } else if (invitation.acceptedAt) {
    status = acceptedByViewer ? 'accepted' : 'used';
  } else if (invitation.revokedAt) {
    status = 'revoked';
  } else if (invitation.expiresAt.getTime() <= now.getTime()) {
    status = 'expired';
  } else if (!available) {
    status = 'unavailable';
  } else {
    status = 'pending';
  }

  const canOpenCabinet = acceptedByViewer && membershipActive && available;
  const canAccept = Boolean(viewer && status === 'pending' && available && !isSelf);

  return {
    status,
    role: 'editor',
    inviter: inviterFrom(owner),
    expiresAt: invitation.expiresAt.toISOString(),
    viewer: viewerFrom(viewer),
    canAccept,
    canOpenCabinet,
    accessActive: acceptedByViewer && membershipActive,
    ownerAvailable: available,
    ...(canOpenCabinet ? { cabinetId: ownerIdOf(invitation.ownerId) } : {})
  };
}

async function grantAccess(invitation: InvitationRecord, user: AccountUser) {
  const ownerId = ownerIdOf(invitation.ownerId);
  const invitationId = invitation._id;
  // Уникальный индекс пары владелец+редактор не даёт создать дубликат даже при повторах.
  await ContentPlanMemberModel.updateOne(
    { ownerId, memberId: user.id },
    { $setOnInsert: { role: 'editor' } },
    { upsert: true }
  );
  await ContentPlanInvitationModel.updateOne(
    { _id: invitationId, acceptedById: user.id, accessRevokedAt: null, grantedAt: null },
    { $set: { grantedAt: new Date() } }
  );
  // Финальная проверка закрывает гонку с отзывом участника: если доступ успели
  // отозвать во время принятия, только что созданная связь удаляется.
  const freshness = await ContentPlanInvitationModel.findById(invitationId, { accessRevokedAt: 1 }).lean<InvitationRecord>();
  if (freshness?.accessRevokedAt) {
    await ContentPlanMemberModel.deleteOne({ ownerId, memberId: user.id });
    throw new DomainError('Доступ к кабинету уже отозван. Приглашение не выдаёт его повторно.', {
      status: 409,
      code: 'INVITATION_ACCESS_REVOKED'
    });
  }
  publishAccountUpdated(user.id);
  publishAccountUpdated(ownerId);
  return { ownerId, alreadyAccepted: Boolean(invitation.acceptedAt && invitation.grantedAt), alreadyMember: false };
}

export async function acceptInvitation(tokenValue: unknown, user: AccountUser) {
  const token = validInvitationToken(tokenValue);
  const invitation = await findInvitation(token);
  if (!invitation) {
    throw new DomainError('Ссылка-приглашение недействительна или скопирована не полностью.', {
      status: 404,
      code: 'INVITATION_INVALID'
    });
  }
  if (ownerIdOf(invitation.ownerId) === user.id) {
    throw new DomainError('Это ваше собственное приглашение. Вы уже владелец этого кабинета.', {
      status: 400,
      code: 'SELF_INVITATION'
    });
  }

  const owner = await loadOwner(invitation.ownerId);
  if (!await ownerAvailable(owner)) {
    throw new DomainError('Кабинет владельца сейчас недоступен. Попробуйте позже или попросите владельца создать новое приглашение.', {
      status: 409,
      code: 'INVITER_UNAVAILABLE'
    });
  }

  const now = new Date();
  if (invitation.acceptedAt) {
    if (!invitation.acceptedById || ownerIdOf(invitation.acceptedById) !== user.id) throw invitationErrorFor(invitation, now);
    const memberExists = await isMember(invitation.ownerId, user.id);
    if (memberExists) {
      return { ownerId: ownerIdOf(invitation.ownerId), alreadyAccepted: true, alreadyMember: true };
    }
    if (invitation.grantedAt || invitation.accessRevokedAt) {
      throw new DomainError('Доступ к кабинету уже отозван. Приглашение не выдаёт его повторно.', {
        status: 409,
        code: 'INVITATION_ACCESS_REVOKED'
      });
    }
    // Ответ мог оборваться после атомарного принятия, но до создания связи.
    // Только тот же человек и только незавершённое принятие может его закончить.
    return grantAccess(invitation, user);
  }

  if (invitation.revokedAt || invitation.expiresAt.getTime() <= now.getTime()) throw invitationErrorFor(invitation, now);

  const claimed = await ContentPlanInvitationModel.findOneAndUpdate({
    _id: invitation._id,
    ownerId: invitation.ownerId,
    revokedAt: null,
    acceptedAt: null,
    expiresAt: { $gt: now }
  }, { $set: { acceptedAt: now, acceptedById: user.id } }, { new: true }).lean<InvitationRecord>();
  if (!claimed) {
    const fresh = await ContentPlanInvitationModel.findById(invitation._id).lean<InvitationRecord>();
    if (fresh?.acceptedAt && fresh.acceptedById && ownerIdOf(fresh.acceptedById) === user.id) {
      const memberExists = await isMember(fresh.ownerId, user.id);
      if (memberExists) return { ownerId: ownerIdOf(fresh.ownerId), alreadyAccepted: true, alreadyMember: true };
      if (fresh.grantedAt || fresh.accessRevokedAt) {
        throw new DomainError('Доступ к кабинету уже отозван. Приглашение не выдаёт его повторно.', {
          status: 409,
          code: 'INVITATION_ACCESS_REVOKED'
        });
      }
      return grantAccess(fresh, user);
    }
    throw fresh ? invitationErrorFor(fresh, now) : new DomainError('Ссылка-приглашение недействительна.', { status: 404, code: 'INVITATION_INVALID' });
  }

  return grantAccess(claimed, user);
}
