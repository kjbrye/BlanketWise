import { parseForecast } from '../supabase/functions/_shared/forecast.js';

/** Build an Open-Meteo response; `hour(dayIndex, hour)` overrides hourly values */
export function forecastAt(localHour, hour = () => ({})) {
  const dates = Array.from({ length: 8 }, (_, i) => `2026-01-${String(10 + i).padStart(2, '0')}`);
  const hourly = { time: [], temperature_2m: [], apparent_temperature: [], precipitation_probability: [], wind_speed_10m: [], weather_code: [] };
  dates.forEach((date, d) => {
    for (let h = 0; h < 24; h++) {
      const v = { temp: 45, rain: 0, wind: 5, code: 0, ...hour(d, h) };
      hourly.time.push(`${date}T${String(h).padStart(2, '0')}:00`);
      hourly.temperature_2m.push(v.temp);
      hourly.apparent_temperature.push(v.feels ?? v.temp);
      hourly.precipitation_probability.push(v.rain);
      hourly.wind_speed_10m.push(v.wind);
      hourly.weather_code.push(v.code);
    }
  });
  return parseForecast({
    current: { time: `2026-01-10T${String(localHour).padStart(2, '0')}:15`, temperature_2m: 45, apparent_temperature: 45, relative_humidity_2m: 50, weather_code: 0, wind_speed_10m: 5 },
    hourly,
    daily: { time: dates, weather_code: dates.map(() => 0), precipitation_probability_max: dates.map(() => 0) },
  });
}

export const settings = {
  useFeelsLike: true, rainPriority: true, tempBuffer: 0,
  liner: { includeInRecommendations: true },
  notifications: { dailySummary: false, blanketChange: false, severeWeather: false },
};
export const tucker = { id: 'h1', name: 'Tucker', coatGrowth: 50, coldTolerance: 50, shelterAccess: 'run-in' };
export const sheet = { id: 'b0', name: 'Rain Sheet', grams: 0, waterproof: true, currentlyOnHorseId: null };
export const heavy = { id: 'b3', name: 'Dover Heavy', grams: 300, waterproof: true, currentlyOnHorseId: null };
