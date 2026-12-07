import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(join(dir, 'planner.src.html'), 'utf8');
const cyr = readFileSync(join(dir, 'fonts/golos-cyr.woff2')).toString('base64');
const lat = readFileSync(join(dir, 'fonts/golos-lat.woff2')).toString('base64');
const out = src.replaceAll('__GOLOS_CYR__', cyr).replaceAll('__GOLOS_LAT__', lat);
if (out.includes('__GOLOS')) throw new Error('font placeholders left');
writeFileSync(join(dir, 'planner.html'), out);
console.log('planner.html', out.length, 'bytes');
