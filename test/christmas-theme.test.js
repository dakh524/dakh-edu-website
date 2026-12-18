import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  CHRISTMAS_THEME_ENABLED,
  CHRISTMAS_THEME_START,
  CHRISTMAS_THEME_END,
  CHRISTMAS_THEME_TIMEZONE,
  isChristmasThemeActive
} from '../src/config/seasonalTheme.js';

test('1. Centralized Christmas theme config is active for exactly 30 days in Asia/Kolkata', () => {
  assert.equal(CHRISTMAS_THEME_ENABLED, true);
  assert.equal(CHRISTMAS_THEME_TIMEZONE, 'Asia/Kolkata');
  assert.ok(CHRISTMAS_THEME_START.endsWith('+05:30'));
  assert.ok(CHRISTMAS_THEME_END.endsWith('+05:30'));

  const startMs = new Date(CHRISTMAS_THEME_START).getTime();
  const endMs = new Date(CHRISTMAS_THEME_END).getTime();
  const diffDays = (endMs - startMs) / (1000 * 60 * 60 * 24);
  assert.equal(diffDays, 30, 'Christmas theme duration must be exactly 30 days');
});

test('2. Automatic activation and expiration boundaries work accurately in Asia/Kolkata', () => {
  // 1 second before start -> inactive
  const beforeStart = new Date(new Date(CHRISTMAS_THEME_START).getTime() - 1000);
  assert.equal(isChristmasThemeActive(beforeStart), false);

  // Exact start moment -> active
  assert.equal(isChristmasThemeActive(new Date(CHRISTMAS_THEME_START)), true);

  // Mid-window (Christmas Day IST) -> active
  assert.equal(isChristmasThemeActive(new Date('2026-12-25T12:00:00+05:30')), true);

  // 1 second before expiration -> active
  const beforeEnd = new Date(new Date(CHRISTMAS_THEME_END).getTime() - 1000);
  assert.equal(isChristmasThemeActive(beforeEnd), true);

  // Exact expiration moment -> automatically restored to original homepage
  assert.equal(isChristmasThemeActive(new Date(CHRISTMAS_THEME_END)), false);

  // After expiration -> inactive
  assert.equal(isChristmasThemeActive(new Date('2027-01-18T10:00:00+05:30')), false);
});

test('3. Manual disable switch immediately turns off theme regardless of date', () => {
  assert.equal(
    isChristmasThemeActive(new Date('2026-12-25T12:00:00+05:30'), { enabled: false }),
    false
  );
});

test('4. Optimized WebP asset exists, gift modal contains exact greeting copy, and API count remains 12', () => {
  const root = process.cwd();
  const webpPath = path.join(root, 'public', 'christmas-hero-bg.webp');
  assert.equal(fs.existsSync(webpPath), true, 'Optimized WebP Christmas backdrop must exist');
  const sizeBytes = fs.statSync(webpPath).size;
  assert.ok(sizeBytes > 10_000 && sizeBytes < 350_000, `WebP should be optimized (<350KB), got ${sizeBytes}`);

  const compSrc = fs.readFileSync(path.join(root, 'src', 'components', 'ChristmasHeroTheme.jsx'), 'utf8');
  assert.ok(compSrc.includes('Merry Christmas &amp; Happy New Year!'));
  assert.ok(compSrc.includes('May your dreams turn into achievements.'));
  assert.ok(compSrc.includes('With warm wishes,'));
  assert.ok(compSrc.includes('DAKH Edu Solutions'));
  assert.ok(compSrc.includes('Building a Better Nation'));
  assert.ok(compSrc.includes('Continue Exploring'));
  assert.ok(compSrc.includes('useReducedMotion'), 'Must respect reduced-motion preferences');
  assert.equal(compSrc.includes('<audio'), false, 'Must not auto-play audio');

  const apiFiles = fs.readdirSync(path.join(root, 'api')).filter((f) => f.endsWith('.js'));
  assert.equal(apiFiles.length, 12, 'Vercel API function count must remain strictly 12');
});
