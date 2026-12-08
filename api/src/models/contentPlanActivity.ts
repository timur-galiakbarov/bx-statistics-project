/** Только служебные метки. Тексты постов, адреса каналов и секреты сюда не передаются. */
export const contentPlanEventTypes = [
  'content_plan_view', 'content_plan_editor', 'content_plan_view_mode', 'content_plan_channels',
  'content_plan_connection', 'content_plan_post_save', 'content_plan_post_delete',
  'content_plan_ai_text', 'content_plan_ai_image', 'content_plan_ai_insert',
  'content_plan_publish', 'content_plan_publish_result'
] as const;
export type ContentPlanEventType = typeof contentPlanEventTypes[number];

// Только эти события разрешено присылать из браузера. Результаты операций пишет сервер.
export const contentPlanUiLabels = {
  content_plan_view: ['open'],
  content_plan_editor: ['new', 'edit', 'resume', 'published'],
  content_plan_view_mode: ['calendar', 'list', 'drafts'],
  content_plan_channels: ['open'],
  content_plan_ai_insert: ['text', 'image'],
  content_plan_ai_text: ['blocked'],
  content_plan_ai_image: ['blocked'],
  content_plan_post_save: ['local_draft'],
  content_plan_post_delete: ['local_draft']
} as const;

export const contentPlanActionLabels: Record<ContentPlanEventType, string> = {
  content_plan_view: 'Открыл контент-план',
  content_plan_editor: 'Открыл редактор контент-плана',
  content_plan_view_mode: 'Сменил вид контент-плана',
  content_plan_channels: 'Открыл подключения контент-плана',
  content_plan_connection: 'Подключение в контент-плане',
  content_plan_post_save: 'Сохранил пост контент-плана',
  content_plan_post_delete: 'Удалил пост контент-плана',
  content_plan_ai_text: 'Генерация текста контент-плана',
  content_plan_ai_image: 'Генерация изображения контент-плана',
  content_plan_ai_insert: 'Вставил результат ИИ в пост',
  content_plan_publish: 'Нажал опубликовать пост',
  content_plan_publish_result: 'Результат публикации контент-плана'
};

export const contentPlanDetailLabels: Record<string, string> = {
  open: 'Открытие', new: 'Новый пост', edit: 'Редактирование', resume: 'Восстановление поста', published: 'Просмотр публикации',
  calendar: 'Календарь', list: 'Список', drafts: 'Черновики',
  start: 'Запрос', success: 'Успешно', error: 'Ошибка', limit: 'Лимит исчерпан', blocked: 'Увидел нулевой остаток',
  refine_start: 'Запрос доработки', refine_success: 'Доработка готова',
  bot_start: 'Запрос подключения бота', bot_success: 'Бот подключён', bot_error: 'Ошибка подключения бота', bot_disconnect: 'Бот отключён',
  channel_start: 'Запрос подключения канала', channel_success: 'Канал подключён', channel_error: 'Ошибка подключения канала', channel_disconnect: 'Канал отключён',
  draft: 'Черновик', scheduled: 'Запланирован', local_draft: 'Черновик на устройстве',
  local: 'Только из Соцстата', all: 'Из соцсети и Соцстата',
  text: 'Текст', image: 'Изображение',
  manual_success: 'Ручная: опубликовано', manual_error: 'Ручная: ошибка',
  auto_success: 'Автоматическая: опубликовано', auto_error: 'Автоматическая: окончательная ошибка'
};

export type ContentPlanStats = {
  funnel: { viewed: number; started: number; saved: number; scheduled: number; published: number };
  rows: Array<{ type: ContentPlanEventType; label: string; platform: string; count: number; users: number }>;
};
