import type { AdminContentPlanLaunchStats } from '../api/types';
import { RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { apiGet } from '../api/client';

const numberFormatter = new Intl.NumberFormat('ru-RU');
const dateFormatter = new Intl.DateTimeFormat('ru-RU', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit'
});

const modeLabels: Record<string, string> = {
  off: 'Выключен',
  admins: 'Только администраторам',
  all: 'Доступен всем'
};

const attentionLabels: Record<string, (count: number) => string> = {
  feature_off: () => 'Фича выключена — включите её в «Настройках»',
  admins_only: () => 'Фича доступна только администраторам — пользовательских данных не будет',
  no_channels: (count) => `Ни один из ${formatNumber(count)} пользователей с доступом не подключил канал — публикация невозможна`,
  channels: (count) => `${formatNumber(count)} ${plural(count, 'канал требует', 'канала требуют', 'каналов требуют')} доступа`,
  failed: (count) => `${formatNumber(count)} ${plural(count, 'публикация', 'публикации', 'публикаций')} с ошибкой`,
  no_saves: (count) => `${formatNumber(count)} открыли редактор и 0 сохранили`,
  no_connections: (count) => `${formatNumber(count)} открыли подключения и 0 попыток подключения`,
  save_blocked: (count) => `${formatNumber(count)} ${plural(count, 'сохранение заблокировано', 'сохранения заблокированы', 'сохранений заблокировано')}`,
  no_data: () => 'Пока нет ни событий, ни постов — проверьте режим фичи и доступ'
};

const blockedLabels: Record<string, string> = {
  no_channel: 'Нет канала с доступом',
  local_storage: 'Не удалось сохранить на устройстве',
  no_text: 'Пустой текст',
  too_long: 'Текст длиннее лимита',
  no_access: 'Нет действующего доступа',
  date_past: 'Дата уже прошла',
  date_required: 'Не выбрана дата',
  date_invalid: 'Неверная дата',
  validation: 'Ошибка проверки',
  server_error: 'Ошибка сервера'
};

const connectionStepLabels: Record<string, string> = {
  telegram_channel: 'Открыли подключение Telegram',
  vk_group: 'Открыли подключение ВК',
  telegram_bot: 'Открыли подключение бота',
  telegram_submit: 'Отправили канал Telegram',
  vk_submit: 'Отправили ключ ВК',
  bot_submit: 'Отправили токен бота'
};

const resultLabels: Record<string, string> = {
  manual_success: 'Ручная: опубликовано',
  manual_error: 'Ручная: ошибка',
  auto_success: 'Автоматическая: опубликовано',
  auto_error: 'Автоматическая: ошибка'
};

function formatNumber(value: number) {
  return numberFormatter.format(value);
}

function plural(count: number, one: string, few: string, many: string) {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

function formatMoment(value: string | null) {
  return value ? dateFormatter.format(new Date(value)) : '—';
}

function formatShare(part: number, total: number) {
  return total > 0 ? `${Math.round(part / total * 100)}%` : '—';
}

export function AdminContentPlanStats({ days }: { days: number }) {
  const [stats, setStats] = useState<AdminContentPlanLaunchStats | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  const load = async () => {
    setIsLoading(true);
    setError(null);
    try {
      setStats(await apiGet<AdminContentPlanLaunchStats>(`/api/account/admin/content-plan/stats?days=${days}`));
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : 'Не удалось загрузить запуск контент-плана');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [days]);

  const mode = stats?.mode ?? 'off';
  const activation = stats?.activation;
  const posts = stats?.posts;
  const channels = stats?.channels;
  const funnel = [
    { label: 'Открыли план', value: activation?.viewers ?? 0, hint: `${formatNumber(activation?.views ?? 0)} просмотров, входов: ${formatNumber(activation?.entries ?? 0)}` },
    { label: 'Открыли редактор нового поста', value: activation?.editorStarts ?? 0, hint: 'Уникальные пользователи' },
    { label: 'Сохранили пост', value: activation?.savedUsers ?? 0, hint: `${formatNumber(activation?.savedEvents ?? 0)} сохранений` },
    { label: 'Опубликовали', value: posts?.authorsPublished ?? 0, hint: `${formatNumber(posts?.published ?? 0)} публикаций из постов` }
  ];
  const maxFunnel = Math.max(1, ...funnel.map((step) => step.value));
  const connectionFunnel = [
    { label: 'Открыли подключения', value: activation?.connectionOpens ?? 0 },
    { label: 'Начали подключение', value: activation?.connectionAttempts ?? 0 },
    { label: 'Подключили', value: activation?.connectionSuccesses ?? 0 }
  ];
  const maxConnection = Math.max(1, ...connectionFunnel.map((step) => step.value));

  return (
    <section className="panel activity-panel span-2 cp-launch">
      <div className="panel-header compact">
        <div>
          <h2>Контент-план: запуск</h2>
          <p className="activity-note">
            {stats
              ? `Режим: ${modeLabels[stats.mode] ?? stats.mode}. ${stats.trackingSince ? `События: ${formatNumber(stats.eventDays)} дн. с ${formatMoment(stats.trackingSince)}.` : 'Событий ещё нет.'} Публикации: ${stats.historySince ? `с ${formatMoment(stats.historySince)}` : 'истории нет'}.`
              : 'Загрузка…'}
          </p>
        </div>
        <button className="secondary-button inline" type="button" onClick={() => void load()} disabled={isLoading}>
          <RefreshCw className={isLoading ? 'spin' : undefined} size={18} />
          Обновить
        </button>
      </div>

      {error && <div className="debug-error">{error}</div>}
      {stats && !error && <>
        <div className="cp-launch-badges">
          <span className={`cp-launch-badge ${mode === 'all' ? 'ok' : mode === 'admins' ? 'warn' : 'err'}`}>{modeLabels[mode] ?? mode}</span>
          <span className="cp-launch-badge">Право публикации: {formatNumber(stats.preconditions.publishCapableUsers)} польз.</span>
          <span className="cp-launch-badge">Каналы: {formatNumber(stats.preconditions.connectedChannels)} подключено</span>
          <span className="cp-launch-badge">Генерация изображений: {modeLabels[stats.imageMode] ?? stats.imageMode}</span>
          {stats.historySince && <span className="cp-launch-badge">Посты: с {formatMoment(stats.historySince)}</span>}
        </div>

        {stats.attention.length > 0 && (
          <div className="cp-launch-attention">
            <strong>Требует внимания</strong>
            <ul>
              {stats.attention.map((item) => (
                <li key={item.kind} className={item.kind === 'feature_off' || item.kind === 'failed' ? 'danger' : ''}>
                  {attentionLabels[item.kind]?.(item.count) ?? item.kind}
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="activity-hero cp-launch-pulse">
          <div><span>Зрители</span><strong>{formatNumber(activation?.viewers ?? 0)}</strong><small>{formatNumber(activation?.visits ?? 0)} визитов, {formatNumber(activation?.entries ?? 0)} входов</small></div>
          <div><span>Открыли редактор</span><strong>{formatNumber(activation?.editorStarts ?? 0)}</strong><small>{formatShare(activation?.editorStarts ?? 0, activation?.viewers ?? 0)} от зрителей</small></div>
          <div><span>Сохранили</span><strong>{formatNumber(activation?.savedUsers ?? 0)}</strong><small>{formatNumber(activation?.savedEvents ?? 0)} сохранений</small></div>
          <div><span>Подключили канал</span><strong>{formatNumber(activation?.connectionSuccesses ?? 0)}</strong><small>{formatNumber(activation?.connectionAttempts ?? 0)} начали, {formatNumber(activation?.connectionOpens ?? 0)} открыли окно</small></div>
          <div><span>Опубликовали</span><strong>{formatNumber(posts?.authorsPublished ?? 0)}</strong><small>{formatNumber(posts?.published ?? 0)} публикаций</small></div>
        </div>

        <div className="push-stats-grid cp-launch-columns">
          <div>
            <h3>Путь до публикации</h3>
            {activation && activation.editorStarts > 0 && activation.savedUsers === 0 ? (
              <div className="cp-launch-callout">Люди открывают редактор, но не сохраняют. Проверьте, не блокируется ли сохранение: нет канала, нет доступа, ошибка.</div>
            ) : null}
            <ul className="activity-funnel">
              {funnel.map((step) => (
                <li key={step.label}>
                  <span>{step.label}<small>{step.hint}</small></span>
                  <strong>{formatNumber(step.value)} {funnel[0].value > 0 && <small>{formatShare(step.value, funnel[0].value)}</small>}</strong>
                  {step.value > 0 && <i style={{ width: `${Math.min(1, step.value / maxFunnel) * 100}%` }} />}
                </li>
              ))}
            </ul>
            {activation && activation.saveBlocked.length > 0 && (
              <>
                <h3 className="activity-subheading">Почему не сохранилось</h3>
                <div className="activity-mini-table two">
                  <div className="head"><span>Причина</span><span>Раз</span></div>
                  {activation.saveBlocked.map((row) => (
                    <div key={row.label}><span>{blockedLabels[row.label] ?? row.label}</span><span>{formatNumber(row.count)}</span></div>
                  ))}
                </div>
              </>
            )}
          </div>
          <div>
            <h3>Подключение каналов</h3>
            <ul className="activity-funnel">
              {connectionFunnel.map((step) => (
                <li key={step.label}>
                  <span>{step.label}</span>
                  <strong>{formatNumber(step.value)} {connectionFunnel[0].value > 0 && <small>{formatShare(step.value, connectionFunnel[0].value)}</small>}</strong>
                  {step.value > 0 && <i style={{ width: `${Math.min(1, step.value / maxConnection) * 100}%` }} />}
                </li>
              ))}
            </ul>
            {activation && activation.connectionSteps.length > 0 && (
              <>
                <h3 className="activity-subheading">Шаги в окне</h3>
                <div className="activity-mini-table two">
                  <div className="head"><span>Шаг</span><span>Раз</span></div>
                  {activation.connectionSteps.map((row) => (
                    <div key={row.label}><span>{connectionStepLabels[row.label] ?? row.label}</span><span>{formatNumber(row.count)}</span></div>
                  ))}
                </div>
              </>
            )}
            {activation && activation.connectionOpens > 0 && activation.connectionAttempts === 0 && (
              <div className="cp-launch-callout">Окно открывают, но подключение не начинают. Проблема в подключении, а не в публикации.</div>
            )}
          </div>
        </div>

        <div className="push-stats-grid cp-launch-columns">
          <div>
            <h3>Результат из постов</h3>
            <div className="activity-kpis cp-launch-kpis">
              <div><span>Создано за период</span><strong>{formatNumber(posts?.created ?? 0)}</strong></div>
              <div><span>Опубликовано</span><strong>{formatNumber(posts?.published ?? 0)}</strong></div>
              <div><span>Ошибки сейчас</span><strong>{formatNumber(posts?.failed ?? 0)}</strong></div>
              <div><span>Черновики</span><strong>{formatNumber(posts?.drafts ?? 0)}</strong></div>
            </div>
            <div className="activity-note" style={{ marginTop: 8 }}>
              Запланировано: {formatNumber(posts?.scheduled ?? 0)} · авторов создали: {formatNumber(posts?.authorsCreated ?? 0)} · последняя публикация: {formatMoment(posts?.lastPublishedAt ?? null)}
            </div>
            {posts && posts.byPlatform.length > 0 && (
              <div className="activity-mini-table four" style={{ marginTop: 8 }}>
                <div className="head"><span>Площадка</span><span>Опубл.</span><span>Ошибки</span><span>Черновики</span></div>
                {posts.byPlatform.map((row) => (
                  <div key={row.platform}><span>{row.platform === 'vk' ? 'ВКонтакте' : 'Telegram'}</span><span>{formatNumber(row.published)}</span><span>{formatNumber(row.failed)}</span><span>{formatNumber(row.drafts)}</span></div>
                ))}
              </div>
            )}
            {posts && (posts.draftsAged.over7 > 0 || posts.draftsAged.over14 > 0 || posts.draftsAged.over30 > 0) && (
              <div className="activity-note" style={{ marginTop: 6 }}>
                Черновики старше 7 дней: {formatNumber(posts.draftsAged.over7)}, старше 14: {formatNumber(posts.draftsAged.over14)}, старше 30: {formatNumber(posts.draftsAged.over30)}.
              </div>
            )}
          </div>
          <div>
            <h3>Каналы</h3>
            <div className="activity-kpis cp-launch-kpis">
              <div><span>Подключено</span><strong>{formatNumber(channels?.connected ?? 0)}</strong></div>
              <div><span>Требуют доступа</span><strong>{formatNumber(channels?.needsAttention ?? 0)}</strong></div>
              <div><span>Новые за период</span><strong>{formatNumber(channels?.newInPeriod ?? 0)}</strong></div>
              <div><span>Пользователей с каналами</span><strong>{formatNumber(stats.preconditions.usersWithChannels)}</strong></div>
            </div>
            {channels && channels.byPlatform.length > 0 && (
              <div className="activity-mini-table four" style={{ marginTop: 8 }}>
                <div className="head"><span>Площадка</span><span>Подключено</span><span>Требуют</span><span /></div>
                {channels.byPlatform.map((row) => (
                  <div key={row.platform}><span>{row.platform === 'vk' ? 'ВКонтакте' : 'Telegram'}</span><span>{formatNumber(row.connected)}</span><span>{formatNumber(row.needsAttention)}</span><span /></div>
                ))}
              </div>
            )}
            {activation && activation.publishResults.length > 0 && (
              <>
                <h3 className="activity-subheading">Результаты публикаций</h3>
                <div className="activity-mini-table two">
                  <div className="head"><span>Результат</span><span>Раз</span></div>
                  {activation.publishResults.map((row) => (
                    <div key={row.label}><span>{resultLabels[row.label] ?? row.label}</span><span>{formatNumber(row.count)}</span></div>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>

        <p className="activity-note" style={{ marginTop: 14 }}>
          «Создано» и «опубликовано» — за выбранный период; ошибки, черновики и запланированные — текущее состояние.
          Администраторы исключены. {stats.trackingSince ? `События собираются с ${formatMoment(stats.trackingSince)}.` : 'События ещё не собирались.'} Пока покрытие меньше периода, проценты по малым числам нестабильны.
        </p>
      </>}
    </section>
  );
}
