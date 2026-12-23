import test from 'node:test';
import assert from 'node:assert/strict';
import { planNotifications, parseSummaryHour } from '../supabase/functions/_shared/notifications.js';
import { forecastAt, settings, tucker, sheet, heavy } from './helpers.js';

const NOW = Date.parse('2026-01-10T20:00:00Z');
const coldNight = (d, h) => ({ temp: h >= 6 && h < 18 ? 45 : 12 });
const user = (on, blankets = [sheet, heavy], extra = {}) => ({
  settings: { ...settings, ...extra, notifications: { ...settings.notifications, ...on } },
  horses: [tucker], blankets, liners: [],
});
const plan = (u, weather, state = {}) => planNotifications(u, weather, new Map(Object.entries(state)), NOW);

test('summary goes out once, at the chosen local hour', () => {
  assert.deepEqual(['5:00 AM', '12:00 AM', '12:00 PM', undefined].map(parseSummaryHour), [5, 0, 12, 6]);
  const u = user({ dailySummary: true }, undefined, { dailySummaryTime: '7:00 AM' });
  const [push] = plan(u, forecastAt(7, coldNight)).pushes;
  assert.equal(push.body, 'Tucker: no blanket by day, Dover Heavy tonight');
  assert.equal(plan(u, forecastAt(6, coldNight)).pushes.length, 0);
  assert.equal(plan(u, forecastAt(7, coldNight), { summary: { value: '2026-01-10', sentAt: NOW } }).pushes.length, 0);
});

test('change alert compares with what the horse is wearing and does not repeat', () => {
  const on = { blanketChange: true };
  const weather = forecastAt(16, coldNight);
  const [push] = plan(user(on), weather).pushes;
  assert.equal(push.body, 'Tucker: change from no blanket to Dover Heavy');
  const told = { 'change:h1': { value: 'b3', sentAt: NOW } };
  assert.equal(plan(user(on), weather, told).pushes.length, 0);
  const wearing = plan(user(on, [sheet, { ...heavy, currentlyOnHorseId: 'h1' }]), weather, told);
  assert.deepEqual(wearing, { pushes: [], clear: ['change:h1'] });
});

test('never names a blanket far from the weight needed', () => {
  const [push] = plan(user({ blanketChange: true }, [sheet]), forecastAt(16, coldNight)).pushes;
  assert.match(push.body, /to heavyweight$/);
});

test('severe weather alerts by day, once per event per 24 hours', () => {
  const storm = (d, h) => ({ code: d === 0 && h === 20 ? 95 : 0 });
  const u = user({ severeWeather: true });
  assert.match(plan(u, forecastAt(14, storm)).pushes[0].body, /thunderstorms/);
  assert.equal(plan(u, forecastAt(3, storm)).pushes.length, 0);
  const sentAt = (hoursAgo) => ({ 'severe:thunderstorm': { value: 'thunderstorm', sentAt: NOW - hoursAgo * 3600000 } });
  assert.equal(plan(u, forecastAt(14, storm), sentAt(3)).pushes.length, 0);
  assert.equal(plan(u, forecastAt(14, storm), sentAt(25)).pushes.length, 1);
  assert.equal(plan(user({}), forecastAt(14, storm)).pushes.length, 0);
});
