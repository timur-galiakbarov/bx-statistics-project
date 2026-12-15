import { DomainError } from '../errors/domainError.js';

export const postConflict = () => new DomainError('Пост уже изменён другим пользователем или отправляется. Скопируйте свой текст и обновите план кнопкой в редакторе.', { status: 409, code: 'CONTENT_PLAN_POST_CONFLICT' });

export function requirePostRevision(value: unknown): number {
  if (!Number.isSafeInteger(value) || (value as number) < 0) {
    throw new DomainError('Обновите страницу и откройте пост заново.', { status: 409, code: 'CONTENT_PLAN_REVISION_REQUIRED' });
  }
  return value as number;
}

/** У старых постов поля нет: считаем их первой версией. */
export function postRevisionFilter(revision: number) {
  return revision === 0 ? { $or: [{ revision: 0 }, { revision: { $exists: false } }] } : { revision };
}
