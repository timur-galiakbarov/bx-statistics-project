import { requireAdmin } from '../middleware/auth.js';
import { Router } from 'express';
import { ContentPlanMemberModel } from '../models/ContentPlanMember.js';
import { UserModel } from '../models/User.js';
import { findMember, listContentPlanCabinets, validMemberId } from '../services/contentPlanSharing.js';
import { publishAccountUpdated } from '../services/accountEvents.js';
import { DomainError } from '../errors/domainError.js';

export const contentPlanSharingRouter = Router();

contentPlanSharingRouter.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
contentPlanSharingRouter.get('/', async (req, res, next) => {
  try {
    const links = req.user!.isAdmin ? await ContentPlanMemberModel.find({ ownerId: req.user!.id }).lean() : [];
    const members = links.length ? await UserModel.find({ _id: { $in: links.map(link => link.memberId) } }).select('firstName lastName photo').lean() : [];
    res.json({ success: true, data: {
      cabinets: await listContentPlanCabinets(req.user!),
      members: members.map(user => ({ id: String(user._id), name: `${user.firstName} ${user.lastName}`.trim(), photo: user.photo }))
    } });
  } catch (error) { next(error); }
});

contentPlanSharingRouter.get('/user/:id', requireAdmin, async (req, res, next) => {
  try { res.json({ success: true, data: await findMember(req.params.id) }); }
  catch (error) { next(error); }
});

contentPlanSharingRouter.post('/members', requireAdmin, async (req, res, next) => {
  try {
    const member = await findMember(req.body?.id);
    if (member.id === req.user!.id) throw new DomainError('Вы уже владелец своего кабинета.', { code: 'SELF_MEMBERSHIP' });
    await ContentPlanMemberModel.updateOne({ ownerId: req.user!.id, memberId: member.id }, { $setOnInsert: { role: 'editor' } }, { upsert: true });
    publishAccountUpdated(member.id);
    res.json({ success: true, data: member });
  } catch (error) { next(error); }
});

contentPlanSharingRouter.delete('/members/:id', requireAdmin, async (req, res, next) => {
  try {
    const memberId = validMemberId(req.params.id);
    await ContentPlanMemberModel.deleteOne({ ownerId: req.user!.id, memberId });
    publishAccountUpdated(memberId);
    res.json({ success: true, data: null });
  } catch (error) { next(error); }
});
