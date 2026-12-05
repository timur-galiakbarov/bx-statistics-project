export type PublishingProgress = {
  phase: 'preparing' | 'uploading' | 'retrying' | 'publishing' | 'done' | 'failed';
  total: number; completed: number; current: number; attempt: number; maxAttempts: number;
};
export type PublishingProgressResult = { status: string; error: string; progress: PublishingProgress | null };

export function publishingProgressView(progress: PublishingProgress, platform: string) {
  const percent = progress.phase === 'done' ? 100 : progress.total > 0 ? Math.min(99, Math.floor(progress.completed / progress.total * 100)) : undefined;
  const photo = `Фото ${progress.current} из ${progress.total}`;
  const label = progress.phase === 'done' ? 'Публикация подтверждена'
    : progress.phase === 'failed' ? 'Публикация не завершена'
    : progress.phase === 'preparing' ? 'Подготавливаем публикацию…'
    : progress.phase === 'publishing' ? 'Публикуем запись…'
    : progress.phase === 'retrying' ? `${photo}: ожидаем повтор, попытка ${progress.attempt} из ${progress.maxAttempts}`
    : `${photo}: загружаем в ${platform}${progress.attempt > 1 ? `, попытка ${progress.attempt} из ${progress.maxAttempts}` : ''}`;
  return { label, percent, failed: progress.phase === 'failed' };
}
