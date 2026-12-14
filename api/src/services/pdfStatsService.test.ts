import assert from 'node:assert/strict';
import test from 'node:test';
import { summarizePdfReportActivity } from './pdfStatsService.js';

const event = (userId: string, type: string, platform?: string) => ({ userId, type, platform });

test('counts unique users and clicks separately for PDF preview and print', () => {
  assert.deepEqual(summarizePdfReportActivity([
    event('a', 'pdf_report_open', 'vk'),
    event('a', 'pdf_report_print', 'vk'),
    event('b', 'pdf_report_open', 'vk'),
    event('a', 'pdf_report_open', 'youtube'),
    event('b', 'pdf_report_print', 'telegram'),
    event('c', 'login')
  ]), {
    openUsers: 2,
    opens: 3,
    printUsers: 2,
    prints: 2,
    platforms: [
      { platform: 'vk', openUsers: 2, opens: 2, printUsers: 1, prints: 1 },
      { platform: 'youtube', openUsers: 1, opens: 1, printUsers: 0, prints: 0 },
      { platform: 'telegram', openUsers: 0, opens: 0, printUsers: 1, prints: 1 }
    ]
  });
});

test('returns zeros for an empty PDF period and keeps an unknown platform last', () => {
  assert.deepEqual(summarizePdfReportActivity([]), {
    openUsers: 0,
    opens: 0,
    printUsers: 0,
    prints: 0,
    platforms: []
  });
  assert.deepEqual(summarizePdfReportActivity([
    event('a', 'pdf_report_open', 'vk'),
    event('b', 'pdf_report_open', 'other')
  ]).platforms.map((row) => row.platform), ['vk', 'other']);
});
