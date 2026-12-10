import { createApp } from './app.js';
import { env } from './config/env.js';
import { connectDatabase } from './db/database.js';
import { backfillPaymentPaidAt, backfillTelegramSnapshotSources, migratePlacementShortlistChannels, migrateTelegramPeerAccounts } from './db/migrations.js';
import { seedDevelopmentData } from './db/seed.js';
import { connectRedis } from './services/redis.js';
import { startContentPlanScheduler } from './services/contentPlanScheduler.js';
import { startPushReminderScheduler } from './services/pushReminders.js';
import { startSnapshotScheduler } from './services/snapshotService.js';
import { startWeeklyReportScheduler } from './services/vkReports.js';

async function bootstrap() {
  await connectDatabase();
  await backfillPaymentPaidAt();
  await migrateTelegramPeerAccounts();
  await backfillTelegramSnapshotSources();
  await migratePlacementShortlistChannels();
  // Redis protects the shared Telegram session, but an outage must not take down
  // unrelated API routes and turn the whole site into a 502.
  void connectRedis().then(
    () => console.log('Redis connected'),
    (error) => console.error('Redis is unavailable; Telegram analytics is disabled until it reconnects.', error)
  );

  if (env.nodeEnv !== 'production') {
    await seedDevelopmentData();
  }

  createApp().listen(env.port, () => {
    console.log(`Socstat API listening on http://localhost:${env.port}`);
  });

  startSnapshotScheduler();
  startPushReminderScheduler();
  startWeeklyReportScheduler();
  startContentPlanScheduler();
}

bootstrap().catch((error) => {
  console.error('Failed to start Socstat API', error);
  process.exit(1);
});
