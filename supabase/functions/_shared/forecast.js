/**
 * Open-Meteo request parameters and response parsing.
 * Shared by the app and the notification job.
 *
 * Times stay as the "YYYY-MM-DDTHH:MM" strings Open-Meteo returns, which are
 * local to the forecast location, so the viewer's own timezone never matters.
 */

const DAYS_SHOWN = 7;

export function forecastParams(latitude, longitude) {
  return new URLSearchParams({
    latitude: String(latitude),
    longitude: String(longitude),
    current: 'temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m',
    hourly: 'temperature_2m,apparent_temperature,precipitation_probability,wind_speed_10m,weather_code',
    daily: 'weather_code,precipitation_probability_max',
    temperature_unit: 'fahrenheit',
    wind_speed_unit: 'mph',
    timezone: 'auto',
    // One extra day so the last night shown runs through to morning
    forecast_days: String(DAYS_SHOWN + 1),
  });
}

/**
 * Map WMO weather codes to our condition strings
 * https://open-meteo.com/en/docs#weathervariables
 */
export function mapWeatherCode(code) {
  if (code === 0) return 'clear';
  if (code >= 1 && code <= 3) return 'partly-cloudy';
  if (code >= 45 && code <= 48) return 'cloudy'; // fog
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return 'rain';
  if ((code >= 71 && code <= 77) || (code >= 85 && code <= 86)) return 'snow';
  return 'cloudy'; // default fallback
}

function getDayName(date, index) {
  if (index === 0) return 'Today';
  // Midday avoids "YYYY-MM-DD" being read as UTC midnight
  return new Date(date + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short' });
}

/** Summarize a run of hours: worst wind and rain, warmest or coldest temperature */
function summarize(hours, pick) {
  return {
    temp: Math.round(pick(...hours.map(h => h.temp))),
    feelsLike: Math.round(pick(...hours.map(h => h.feelsLike))),
    wind: Math.round(Math.max(...hours.map(h => h.wind))),
    precipChance: Math.max(...hours.map(h => h.precipChance)),
  };
}

export function parseForecast(data) {
  const { hourly, daily } = data;
  const hours = hourly.time.map((time, i) => ({
    time,
    temp: hourly.temperature_2m[i],
    feelsLike: hourly.apparent_temperature[i],
    precipChance: hourly.precipitation_probability[i] ?? 0,
    wind: hourly.wind_speed_10m[i],
    code: hourly.weather_code[i],
  })).filter(h => h.temp !== null && h.feelsLike !== null);

  const localTime = data.current.time;
  const thisHour = localTime.slice(0, 13) + ':00';
  const currentHour = Number(localTime.slice(11, 13));
  const [today, tomorrow] = daily.time;
  const at = (date, hour) => `${date}T${String(hour).padStart(2, '0')}:00`;
  const between = (from, to) => hours.filter(h => h.time >= from && h.time <= to);
  const later = (a, b) => (a > b ? a : b);

  const upcoming = hours.filter(h => h.time >= thisHour);

  // Before 6 AM "tonight" is the night in progress; otherwise it's the coming one
  const beforeDawn = currentHour < 6;
  const tonight = summarize(
    beforeDawn
      ? between(thisHour, at(today, 6))
      : between(later(thisHour, at(today, 18)), at(tomorrow, 6)),
    Math.min
  );

  const current = {
    temp: Math.round(data.current.temperature_2m),
    feelsLike: Math.round(data.current.apparent_temperature),
    wind: Math.round(data.current.wind_speed_10m),
    humidity: Math.round(data.current.relative_humidity_2m),
    precipChance: Math.max(...upcoming.slice(0, 6).map(h => h.precipChance), 0),
    tonightLow: tonight.temp,
    condition: mapWeatherCode(data.current.weather_code),
  };

  // Temperature at the start of each block, with the block's worst wind and rain
  const block = (label, iconType, start, end) => {
    const [first] = between(at(today, start), at(today, start));
    const rest = summarize(between(at(today, start), at(today, end - 1)), Math.min);
    return {
      label,
      iconType,
      ...rest,
      temp: Math.round(first.temp),
      feelsLike: Math.round(first.feelsLike),
      current: currentHour >= start && currentHour < end,
    };
  };
  const schedule = [
    block('Morning (6 AM)', 'morning', 6, 12),
    block('Afternoon (12 PM)', 'afternoon', 12, 18),
    block('Evening (6 PM)', 'evening', 18, 21),
    {
      label: 'Overnight',
      iconType: 'overnight',
      ...(beforeDawn
        ? tonight
        : summarize(between(later(thisHour, at(today, 21)), at(tomorrow, 6)), Math.min)),
      current: beforeDawn || currentHour >= 21,
    },
  ];

  // Each day: the daytime high, then the low of the night that follows it
  const forecast = daily.time.slice(0, DAYS_SHOWN).map((date, i) => {
    const daytime = summarize(between(at(date, 6), at(date, 17)), Math.max);
    const night = summarize(between(at(date, 18), at(daily.time[i + 1], 6)), Math.min);
    return {
      day: getDayName(date, i),
      condition: mapWeatherCode(daily.weather_code[i]),
      high: daytime.temp,
      low: night.temp,
      precipChance: daily.precipitation_probability_max[i] || 0,
      daytime,
      night,
    };
  });

  return { current, schedule, forecast, tonight, localTime, next24Hours: upcoming.slice(0, 24) };
}
