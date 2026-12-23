import test from 'node:test';
import assert from 'node:assert/strict';
import { getDailySchedule, getRecommendation } from '../supabase/functions/_shared/recommendation.js';
import { forecastAt, settings, tucker, heavy } from './helpers.js';

test('rain chance covers the next six hours, not midnight to 6 AM', () => {
  const rainAt = (when) => (d, h) => ({ rain: d === 0 && h === when ? 80 : 0 });
  assert.equal(forecastAt(13, rainAt(15)).current.precipChance, 80);
  assert.equal(forecastAt(13, rainAt(3)).current.precipChance, 0);
  assert.equal(forecastAt(22, (d, h) => ({ rain: d === 1 && h === 1 ? 70 : 0 })).current.precipChance, 70);
});

test("tonight's low is the coming night, or the one in progress before dawn", () => {
  const temps = (d, h) => ({ temp: d === 0 && h === 4 ? 5 : d === 1 && h === 5 ? 15 : 45 });
  assert.equal(forecastAt(14, temps).current.tonightLow, 15);
  assert.equal(forecastAt(23, temps).current.tonightLow, 15);
  assert.equal(forecastAt(2, temps).current.tonightLow, 5);
});

test('schedule uses real hourly temperatures and highlights one block', () => {
  const temps = (d, h) => ({ temp: d === 1 && h === 3 ? 8 : 30 + h });
  const { schedule } = forecastAt(14, temps);
  assert.deepEqual(schedule.map(s => s.temp), [36, 42, 48, 8]);
  for (let h = 0; h < 24; h++) {
    assert.equal(forecastAt(h, temps).schedule.filter(s => s.current).length, 1, `hour ${h}`);
  }
  const recs = getDailySchedule(schedule, tucker, settings, [heavy]).map(s => s.recommendation);
  assert.deepEqual(recs, ['light', 'none', 'none', 'heavy']);
});

test('outlook separates a mild day from the cold night after it', () => {
  const { forecast } = forecastAt(9, (d, h) => ({ temp: h >= 6 && h < 18 ? 45 : 12 }));
  assert.equal(forecast.length, 7);
  for (const day of forecast) {
    assert.deepEqual([day.high, day.low], [45, 12]);
    assert.equal(getRecommendation(day.daytime, tucker, settings, []).weightNeeded, 'none');
    assert.equal(getRecommendation(day.night, tucker, settings, []).weightNeeded, 'heavy');
  }
});

test('combined grams adds the liner to the real blanket, and no liner when bare', () => {
  const liner = { id: 'l1', name: 'Liner', grams: 100, pairedWithBlanketId: heavy.id };
  const cold = { temp: 5, feelsLike: 5, wind: 5, precipChance: 0 };
  assert.equal(getRecommendation(cold, tucker, settings, [{ ...heavy, grams: 220 }], [liner]).combinedGrams, 320);
  const warm = { ...cold, temp: 65, feelsLike: 65 };
  assert.equal(getRecommendation(warm, tucker, settings, [heavy], [liner]).recommendedLiner, null);
});
