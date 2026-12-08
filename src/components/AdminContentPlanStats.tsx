import type { ContentPlanStats } from '../../api/src/models/contentPlanActivity';
import { contentPlanActionLabels, contentPlanDetailLabels } from '../../api/src/models/contentPlanActivity';

const number = new Intl.NumberFormat('ru-RU');
const platforms: Record<string, string> = { vk: 'VK', telegram: 'Telegram' };
const sections = [
  { title: 'Подключения', types: ['content_plan_channels', 'content_plan_connection'] },
  { title: 'Генерация с ИИ', types: ['content_plan_ai_text', 'content_plan_ai_image', 'content_plan_ai_insert'] },
  { title: 'Работа с планом', types: ['content_plan_view_mode', 'content_plan_editor', 'content_plan_post_save', 'content_plan_post_delete'] },
  { title: 'Публикации', types: ['content_plan_publish', 'content_plan_publish_result'] }
];

export function AdminContentPlanStats({ stats, days }: { stats: ContentPlanStats; days: number }) {
  const { funnel, rows } = stats;
  return <section className="panel activity-panel span-2">
    <div className="panel-header compact"><div><h2>Контент-план</h2>
      <p className="activity-note">За {days} дней, без администраторов. Данные появятся после установки этой версии; прошлые действия не восстанавливаются.</p>
    </div></div>
    <div className="push-stats-grid">
      <div>
        <h3>От открытия до публикации</h3>
        <ul className="activity-funnel">
          {[
            { label: 'Открыли страницу', value: funnel.viewed },
            { label: 'Начали или продолжили пост', value: funnel.started },
            { label: 'Сохранили пост', value: funnel.saved },
            { label: 'Успешно опубликовали', value: funnel.published }
          ].map(step => <li key={step.label}>
            <span>{step.label}</span><strong>{number.format(step.value)} <small>{funnel.viewed ? `${Math.round(step.value / funnel.viewed * 100)}%` : '—'}</small></strong>
            <i style={{ width: `${funnel.viewed ? step.value / funnel.viewed * 100 : 0}%` }} />
          </li>)}
        </ul>
        <p className="activity-note">Уникальные пользователи, шаги идут по времени в выбранном периоде. Сохранение включает черновики на устройстве и сохранение перед публикацией. Планирование необязательно: из начавших пост запланировали {number.format(funnel.scheduled)}.</p>
      </div>
      {sections.map(section => {
        const selected = rows.filter(row => section.types.includes(row.type));
        return <div key={section.title}><h3>{section.title}</h3>
          {selected.length === 0 ? <p className="activity-note">Событий за период нет.</p> : <div className="activity-mini-table">
            <div className="head"><span>Событие</span><span>Раз</span><span>Польз.</span></div>
            {selected.map(row => <div key={`${row.type}:${row.label}:${row.platform}`}>
              <span>{contentPlanActionLabels[row.type]}<small> · {contentPlanDetailLabels[row.label] ?? row.label}{row.platform ? ` · ${platforms[row.platform] ?? row.platform}` : ''}</small></span>
              <span>{number.format(row.count)}</span><span>{number.format(row.users)}</span>
            </div>)}
          </div>}
        </div>;
      })}
    </div>
    <p className="activity-note">«Раз» — число событий, «Польз.» — уникальные люди в каждой строке. Запрос и результат показаны отдельно. Автоматические повторы не считаются новыми действиями; ошибка автопубликации учитывается после завершения повторов. Результаты отправки и генерации не продлевают визит.</p>
  </section>;
}
