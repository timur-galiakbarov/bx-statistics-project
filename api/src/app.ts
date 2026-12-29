import { competitorsRouter } from './routes/competitors.js';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import morgan from 'morgan';
import { env } from './config/env.js';
import { attachUser } from './middleware/auth.js';
import { accountRouter } from './routes/account.js';
import { adCheckRouter } from './routes/adCheck.js';
import { analyticsRouter } from './routes/analytics.js';
import { authRouter } from './routes/auth.js';
import { compareRouter } from './routes/compare.js';
import { dashboardRouter } from './routes/dashboard.js';
import { legacyRouter } from './routes/legacy.js';
import { notificationsRouter } from './routes/notifications.js';
import { paymentsRouter } from './routes/payments.js';
import { placementsRouter } from './routes/placements.js';
import { postsRouter } from './routes/posts.js';
import { contentRouter } from './routes/content.js';
import { contentPlanRouter } from './routes/contentPlan.js';
import { contentPlanInvitationsRouter } from './routes/contentPlanInvitations.js';
import { pushRouter } from './routes/push.js';
import { vkRouter } from './routes/vk.js';
import { youtubeRouter } from './routes/youtube.js';
import { telegramRouter } from './routes/telegram.js';
import { snapshotsRouter } from './routes/snapshots.js';
import { describeVkFailure, VkApiError } from './services/vkClient.js';
import { DomainError } from './errors/domainError.js';
import { canConnectCommunities, communitySession } from './services/vkCommunityAccess.js';
import { redactInvitationTokens } from './services/invitationPrivacy.js';

export function createApp() {
  const app = express();

  app.set('trust proxy', 1);
  app.use(helmet());
  app.use(cors({ origin: env.webOrigin, credentials: true }));
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));
  app.use(cookieParser());
  // Токен приглашения живёт в адресе. В журнал запросов он попадать не должен.
  morgan.token('url', (req) => req.url?.startsWith('/api/auth/vk/callback') ? '/api/auth/vk/callback' : redactInvitationTokens((req as express.Request).originalUrl ?? req.url));
  app.use(morgan('dev'));
  app.use(attachUser);
  app.use((req, _res, next) => {
    if (req.user && canConnectCommunities(req.user)) communitySession.run(req.user.id, next);
    else next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'socstat-api' });
  });

  app.use('/api/auth', authRouter);
  app.use('/api/account', accountRouter);
  app.use('/api/ad-check', adCheckRouter);
  app.use('/api/analytics', analyticsRouter);
  app.use('/api/compare', compareRouter);
  app.use('/api/competitors', competitorsRouter);
  app.use('/api/dashboard', dashboardRouter);
  app.use('/api/payments', paymentsRouter);
  app.use('/api/placements', placementsRouter);
  app.use('/api/posts', postsRouter);
  app.use('/api/content', contentRouter);
  app.use('/api/content-plan', contentPlanRouter);
  app.use('/api/content-plan-invitations', contentPlanInvitationsRouter);
  app.use('/api/push', pushRouter);
  app.use('/api/notifications', notificationsRouter);
  app.use('/api/vk', vkRouter);
  app.use('/api/youtube', youtubeRouter);
  app.use('/api/telegram', telegramRouter);
  app.use('/api/snapshots', snapshotsRouter);
  app.use('/controllers', legacyRouter);

  app.use((error: Error, req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (error instanceof DomainError) {
      res.status(error.status).json({
        success: false,
        error: error.code,
        message: error.message
      });
      return;
    }

    if (error instanceof VkApiError) {
      const userTokenRoute = /^\/api\/(?:analytics\/community|vk\/groups|posts|compare|dashboard)(?:\/|$)/.test(req.path);
      const failure = describeVkFailure(error, req.user?.id, userTokenRoute);
      res.status(failure.code === 'VK_RECONNECT_REQUIRED' ? 409 : error.status).json({
        success: false, error: failure.code, message: failure.message, vkCode: failure.vkCode
      });
      return;
    }

    console.error(error);
    res.status(500).json({ success: false, error: 'INTERNAL_SERVER_ERROR' });
  });

  app.use((_req, res) => {
    res.status(404).json({ success: false, error: 'NOT_FOUND' });
  });

  return app;
}
