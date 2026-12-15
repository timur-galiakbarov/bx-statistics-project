import { Router } from 'express';
import { requireUser } from '../middleware/auth.js';
import { acceptInvitation, getInvitationPreview } from '../services/contentPlanInvitations.js';

/**
 * Публичная часть приглашения: GET только показывает данные и ничего не расходует.
 * Присоединение — отдельный POST после явного нажатия «Присоединиться».
 */
export const contentPlanInvitationsRouter = Router();

contentPlanInvitationsRouter.use((_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  res.set('X-Robots-Tag', 'noindex, nofollow');
  next();
});

contentPlanInvitationsRouter.get('/:token', async (req, res, next) => {
  try {
    res.json({ success: true, data: await getInvitationPreview(req.params.token, req.user ?? null) });
  } catch (error) {
    next(error);
  }
});

contentPlanInvitationsRouter.post('/:token/accept', requireUser, async (req, res, next) => {
  try {
    res.json({ success: true, data: await acceptInvitation(req.params.token, req.user!) });
  } catch (error) {
    next(error);
  }
});
