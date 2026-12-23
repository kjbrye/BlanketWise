/**
 * Decides which pushes a user is due right now. No I/O, so it can be tested.
 *
 * Each returned push has the state rows to save once it has been delivered.
 * `clear` lists state keys to delete because the advice has been followed.
 */
import { getRecommendation, getSuggestableBlankets } from './recommendation.js';

const MORNING_CHECK_HOUR = 7;
const EVENING_CHECK_HOUR = 16;
const QUIET_BEFORE_HOUR = 6;
const QUIET_FROM_HOUR = 21;
const SEVERE_REPEAT_MS = 24 * 60 * 60 * 1000;
// Beyond this many grams from ideal, name the weight needed instead of a blanket
const MAX_GRAMS_OFF = 150;

const weightNames = {
  none: 'no blanket',
  sheet: 'rain sheet',
  light: 'lightweight',
  medium: 'medium weight',
  heavy: 'heavyweight',
};

/** "6:00 AM" -> 6 */
export function parseSummaryHour(time) {
  const match = /^(\d{1,2}):\d{2} (AM|PM)$/.exec(time || '6:00 AM');
  if (!match) return 6;
  return (Number(match[1]) % 12) + (match[2] === 'PM' ? 12 : 0);
}

function advise(conditions, horse, { settings, horses, blankets, liners }) {
  const rec = getRecommendation(
    conditions, horse, settings, getSuggestableBlankets(blankets, horses, horse.id), liners
  );
  const weight = weightNames[rec.weightNeeded];
  if (rec.weightNeeded === 'none') return { id: 'none', blanketId: null, text: weight };

  const fits = rec.recommendedBlanket
    && Math.abs(rec.combinedGrams - rec.gramsNeeded) <= MAX_GRAMS_OFF;
  if (!fits) return { id: rec.weightNeeded, blanketId: undefined, text: weight };

  const liner = rec.recommendedLiner ? ` + ${rec.recommendedLiner.name}` : '';
  return {
    id: rec.recommendedBlanket.id,
    blanketId: rec.recommendedBlanket.id,
    text: `${rec.recommendedBlanket.name}${liner}`,
  };
}

function findSevereWeather(hours) {
  const coldest = Math.round(Math.min(...hours.map(h => h.feelsLike)));
  const hottest = Math.round(Math.max(...hours.map(h => h.feelsLike)));
  const wind = Math.round(Math.max(...hours.map(h => h.wind)));
  const hasCode = (...codes) => hours.some(h => codes.includes(h.code));

  return [
    hasCode(95, 96, 99) && { type: 'thunderstorm', text: 'thunderstorms' },
    hasCode(56, 57, 66, 67) && { type: 'ice', text: 'freezing rain' },
    hasCode(75, 86) && { type: 'snow', text: 'heavy snow' },
    wind >= 40 && { type: 'wind', text: `${wind} mph winds` },
    coldest <= 0 && { type: 'cold', text: `feels-like temperatures down to ${coldest}°F` },
    hottest >= 100 && { type: 'heat', text: `feels-like temperatures up to ${hottest}°F` },
  ].filter(Boolean);
}

/**
 * @param {object} user - { settings, horses, blankets, liners } in app format
 * @param {object} weather - result of parseForecast()
 * @param {Map<string, {value: string, sentAt: number}>} state - what was already sent
 * @param {number} now - current time in ms
 */
export function planNotifications(user, weather, state, now) {
  const { settings, horses, blankets } = user;
  const hour = Number(weather.localTime.slice(11, 13));
  const date = weather.localTime.slice(0, 10);
  const today = weather.forecast[0];
  const pushes = [];
  const clear = [];

  if (settings.notifications.dailySummary
      && horses.length > 0
      && hour === parseSummaryHour(settings.dailySummaryTime)
      && state.get('summary')?.value !== date) {
    pushes.push({
      title: `Today's blankets: high ${today.high}°F, low ${today.low}°F`,
      body: horses.map(horse =>
        `${horse.name}: ${advise(today.daytime, horse, user).text} by day, ${advise(today.night, horse, user).text} tonight`
      ).join('\n'),
      tag: 'daily-summary',
      state: [{ key: 'summary', value: date }],
    });
  }

  // The daily summary already covers the morning
  const morningCheck = hour === MORNING_CHECK_HOUR && !settings.notifications.dailySummary;
  const eveningCheck = hour === EVENING_CHECK_HOUR;
  if (settings.notifications.blanketChange && (morningCheck || eveningCheck)) {
    const changes = [];
    for (const horse of horses) {
      const key = `change:${horse.id}`;
      const advice = advise(eveningCheck ? today.night : today.daytime, horse, user);
      const worn = blankets.find(b => b.currentlyOnHorseId === horse.id);
      if ((worn?.id ?? null) === advice.blanketId) {
        // Already right, so the next change is news again
        if (state.has(key)) clear.push(key);
      } else if (state.get(key)?.value !== advice.id) {
        changes.push({
          text: `${horse.name}: change from ${worn?.name ?? 'no blanket'} to ${advice.text}`,
          state: { key, value: advice.id },
        });
      }
    }
    if (changes.length > 0) {
      pushes.push({
        title: eveningCheck
          ? `Blanket change for tonight (low ${today.low}°F)`
          : `Blanket change for today (high ${today.high}°F)`,
        body: changes.map(c => c.text).join('\n'),
        tag: 'blanket-change',
        state: changes.map(c => c.state),
      });
    }
  }

  if (settings.notifications.severeWeather && hour >= QUIET_BEFORE_HOUR && hour < QUIET_FROM_HOUR) {
    const events = findSevereWeather(weather.next24Hours).filter(({ type }) => {
      const sent = state.get(`severe:${type}`);
      return !sent || now - sent.sentAt >= SEVERE_REPEAT_MS;
    });
    if (events.length > 0) {
      pushes.push({
        title: 'Severe weather in the next 24 hours',
        body: `Expect ${events.map(e => e.text).join(', ')}. Check on your horses and their shelter.`,
        tag: 'severe-weather',
        state: events.map(e => ({ key: `severe:${e.type}`, value: e.type })),
      });
    }
  }

  return { pushes, clear };
}
