import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildReportFileName, buildReportPath, sanitizeReportFileName } from './reportFile';

test('имя файла: канал и период, запрещённые символы убраны', () => {
  assert.equal(
    buildReportFileName('Мой/и твой: Воронеж?', '2026-11-01', '2026-11-30'),
    'Socstat — Мой и твой Воронеж — 01.11.2026–30.11.2026'
  );
});

test('имя файла: пробелы схлопываются, хвостовые точки не остаются', () => {
  assert.equal(sanitizeReportFileName('  Отчёт   за  месяц. .  '), 'Отчёт за месяц');
});

test('имя файла: пустое название не ломает загрузку', () => {
  assert.equal(buildReportFileName('   ', '2026-11-01', '2026-11-30'), 'Socstat — канал — 01.11.2026–30.11.2026');
});

test('слишком длинное название обрезается', () => {
  const fileName = buildReportFileName('О'.repeat(400), '2026-11-01', '2026-11-30');
  assert.ok(fileName.length <= 120);
  assert.ok(fileName.startsWith('Socstat — ООО'));
});

test('путь отчёта: VK и YouTube получают groupId, Telegram — channel', () => {
  assert.equal(
    buildReportPath({ platform: 'vk', id: '123', period: 'month' }),
    '/analytics/report?platform=vk&period=month&groupId=123'
  );
  assert.equal(
    buildReportPath({ platform: 'telegram', id: '@channel', period: 'week' }),
    '/analytics/report?platform=telegram&period=week&channel=%40channel'
  );
});

test('путь отчёта: произвольный период передаёт даты', () => {
  assert.equal(
    buildReportPath({ platform: 'youtube', id: 'UC1', period: 'custom', dateFrom: '2026-11-01', dateTo: '2026-11-20' }),
    '/analytics/report?platform=youtube&period=custom&groupId=UC1&dateFrom=2026-11-01&dateTo=2026-11-20'
  );
  assert.equal(
    buildReportPath({ platform: 'vk', id: '1', period: 'custom' }),
    '/analytics/report?platform=vk&period=custom&groupId=1'
  );
});
