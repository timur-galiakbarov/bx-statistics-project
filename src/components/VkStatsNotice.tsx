export function VkStatsNotice() {
  return (
    <div className="span-2 form-message" role="status">
      ВКонтакте временно ограничил доступ к расширенной статистике. Показываем доступные данные.
      После паузы Socstat снова запросит статистику при следующей загрузке отчёта.
    </div>
  );
}
