const URL_BASE = 'https://api.open-meteo.com/v1/forecast';

const WMO = {
  0: ['Clear', '☀️'], 1: ['Mainly clear', '🌤️'], 2: ['Partly cloudy', '⛅'], 3: ['Overcast', '☁️'],
  45: ['Fog', '🌫️'], 48: ['Freezing fog', '🌫️'],
  51: ['Light drizzle', '🌦️'], 53: ['Drizzle', '🌦️'], 55: ['Heavy drizzle', '🌧️'],
  56: ['Freezing drizzle', '🌧️'], 57: ['Freezing drizzle', '🌧️'],
  61: ['Light rain', '🌦️'], 63: ['Rain', '🌧️'], 65: ['Heavy rain', '🌧️'],
  66: ['Freezing rain', '🌧️'], 67: ['Freezing rain', '🌧️'],
  71: ['Light snow', '🌨️'], 73: ['Snow', '🌨️'], 75: ['Heavy snow', '❄️'], 77: ['Snow grains', '🌨️'],
  80: ['Rain showers', '🌦️'], 81: ['Rain showers', '🌧️'], 82: ['Violent showers', '⛈️'],
  85: ['Snow showers', '🌨️'], 86: ['Heavy snow showers', '❄️'],
  95: ['Thunderstorm', '⛈️'], 96: ['Thunderstorm, hail', '⛈️'], 99: ['Thunderstorm, hail', '⛈️'],
};

function precipitation(code) {
  if ([71, 73, 75, 77, 85, 86].includes(code)) return 'snow';
  if (code >= 51 && code <= 67) return 'rain';
  if (code >= 80 && code <= 82) return 'rain';
  if (code >= 95) return 'rain';
  return null;
}

export function startWeather({ lat, lon, onWeather, onStatus }) {
  const params = new URLSearchParams({
    latitude: lat, longitude: lon, timezone: 'Europe/Helsinki', forecast_days: 1, wind_speed_unit: 'ms',
    current: 'temperature_2m,apparent_temperature,weather_code,wind_speed_10m,wind_direction_10m,cloud_cover,precipitation,snow_depth',
    daily: 'sunrise,sunset',
  });

  async function load() {
    try {
      const res = await fetch(`${URL_BASE}?${params}`);
      if (!res.ok) throw new Error(`Open-Meteo ${res.status}`);
      const j = await res.json();
      const c = j.current;
      const [text, icon] = WMO[c.weather_code] ?? ['Unknown', '·'];
      onWeather({
        temp: c.temperature_2m, feels: c.apparent_temperature, code: c.weather_code, text, icon,
        wind: c.wind_speed_10m, windDir: c.wind_direction_10m, cloud: c.cloud_cover / 100,
        precip: c.precipitation, snowDepth: c.snow_depth ?? 0, fx: precipitation(c.weather_code),
        fog: c.weather_code === 45 || c.weather_code === 48,
        sunrise: j.daily?.sunrise?.[0]?.slice(11), sunset: j.daily?.sunset?.[0]?.slice(11),
        time: c.time,
      });
      onStatus('ok');
    } catch (e) {
      console.warn(e);
      onStatus('error');
    }
  }
  load();
  const timer = setInterval(load, 10 * 60 * 1000);
  return () => clearInterval(timer);
}
