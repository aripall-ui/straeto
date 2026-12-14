'use strict';

// Veðurspá Open-Meteo fyrir Vesturbæ. Á forsíðu Í vinnuna er flís og spjald;
// á öðrum síðum (t.d. Heim) er einingin bara notuð fyrir summary() í morgunflísinni.
const commuteWeather = (() => {
  const hour = 3600000;
  const day = 24 * hour;
  const query = new URLSearchParams({
    latitude: '64.147',
    longitude: '-21.954',
    hourly: 'temperature_2m,apparent_temperature,wind_speed_10m,wind_gusts_10m,precipitation_probability,precipitation,weather_code,is_day',
    daily: 'temperature_2m_max,temperature_2m_min',
    wind_speed_unit: 'ms',
    timezone: 'GMT',
    forecast_days: '3',
    past_days: '1'
  });
  const byId = id => document.getElementById(id);
  const card = byId('commute-weather');
  const period = byId('commute-weather-period');
  const values = byId('commute-weather-values');
  const feels = byId('commute-feels');
  const range = byId('commute-range');
  const icon = byId('commute-weather-icon');
  const condition = byId('commute-weather-condition');
  const gusts = byId('commute-gusts');
  const precipitation = byId('commute-precipitation');
  const status = byId('commute-weather-status');
  const ice = byId('commute-ice');
  const iceFlag = byId('commute-ice-flag');
  const toggle = byId('commute-weather-toggle');
  const summaryDay = byId('commute-summary-day');
  const summaryTemperature = byId('commute-summary-temperature');
  const summaryLine = byId('commute-summary-line');
  const when = byId('commute-weather-when');
  const whenNow = byId('commute-weather-now');
  const whenMorning = byId('commute-weather-morning');
  const openKey = 'i-vinnuna-weather-open';
  let open = false;
  try { open = localStorage.getItem(openKey) === '1'; } catch {}
  const decimal = new Intl.NumberFormat('is-IS', {maximumFractionDigits: 1});
  const weekdays = ['sunnudag', 'mánudag', 'þriðjudag', 'miðvikudag', 'fimmtudag', 'föstudag', 'laugardag'];
  let view;
  let showMorning = false;
  let forecast;
  let dailyForecast;
  let updated = -Infinity;
  let attempt = -Infinity;
  let pending;

  function timeKey(timestamp) {
    return new Date(timestamp).toISOString().slice(0, 16);
  }

  function value(number, unit, digits = 0) {
    return Number.isFinite(number) ? decimal.format(digits ? number : Math.round(number) || 0) + unit : '—';
  }

  // „Á morgun“ / „Á fimmtudag“ ef spáin er ekki fyrir daginn í dag, annars tómt.
  function dayLabel(at, now = Date.now()) {
    const date = timeKey(at).slice(0, 10);
    if (date === timeKey(now).slice(0, 10)) return '';
    if (date === timeKey(now + day).slice(0, 10)) return 'Á morgun';
    return 'Á ' + weekdays[new Date(at).getUTCDay()];
  }

  function iceHint(startIndex, endIndex) {
    const codes = [forecast.weather_code?.[startIndex], forecast.weather_code?.[endIndex]];
    if (codes.some(code => [56, 57, 66, 67].includes(code))) {
      return 'Aukin hálkuhætta · Spáð frostúrkomu';
    }

    // Hourly precipitation values cover the preceding hour. Check the travel
    // hour and up to six hours before it for moisture that might still be present.
    const wet = forecast.precipitation?.slice(Math.max(0, startIndex - 5), endIndex + 1)
      .some(amount => Number.isFinite(amount) && amount >= 0.1);
    const cold = [forecast.temperature_2m?.[startIndex], forecast.temperature_2m?.[endIndex]]
      .some(degrees => Number.isFinite(degrees) && degrees <= 1);
    return wet && cold ? 'Líkur á hálku · Bleyta og hiti nálægt frostmarki eða undir því' : '';
  }

  function sky(code, isDay) {
    if (code === 0) return isDay ? ['sun', '☀', 'Heiðskírt'] : ['night', '☾', 'Heiðskírt'];
    if (code === 1 || code === 2) return ['cloud', '☁', 'Ský á köflum'];
    if (code === 3) return ['cloud', '☁', 'Skýjað'];
    if (code === 45 || code === 48) return ['fog', '≋', 'Þoka'];
    if (code >= 95) return ['rain', 'ϟ', 'Þrumuveður'];
    if ((code >= 71 && code <= 77) || code === 85 || code === 86) return ['snow', '❄', 'Snjókoma'];
    if ([56, 57, 66, 67].includes(code)) return ['rain', '☂', 'Frostúrkoma'];
    if (code >= 51) return ['rain', '☂', 'Rigning'];
    return ['cloud', '', ''];
  }

  // Spáin fyrir klukkustundina sem `at` lendir í, eða null ef hún er ekki til (eða of gömul).
  function reading(at) {
    const start = Math.floor(at / hour) * hour;
    const startKey = timeKey(start);
    const endKey = timeKey(start + hour);
    const startIndex = forecast?.time.indexOf(startKey) ?? -1;
    const endIndex = forecast?.time.indexOf(endKey) ?? -1;
    if (startIndex < 0 || endIndex < 0 || Date.now() - updated > 90 * 60000) return null;
    const amount = forecast.precipitation?.[endIndex];
    return {
      startKey, endKey, startIndex, endIndex, amount,
      sky: sky(forecast.weather_code?.[startIndex], forecast.is_day?.[startIndex] === 1),
      temperature: value(forecast.temperature_2m?.[startIndex], '°'),
      wind: value(forecast.wind_speed_10m?.[startIndex], ' m/s'),
      rain: Number.isFinite(amount) && amount >= 0.1 ? value(amount, ' mm', 1) : '',
      ice: iceHint(startIndex, endIndex)
    };
  }

  function ensureFresh() {
    const now = Date.now();
    if (!pending && now - updated >= 20 * 60000 && now - attempt >= 2 * 60000) pending = refresh();
  }

  // Næsta planaða brottför (frá morgundagur.js), ef hún er ekki í dag.
  function nextMorning() {
    if (typeof morgundagur === 'undefined') return null;
    const plan = morgundagur.next();
    return plan.at != null && dayLabel(plan.at) ? plan.at : null;
  }

  function paint() {
    if (!view || !card) return;
    const morning = nextMorning();
    if (morning == null) showMorning = false;
    const at = showMorning ? morning : view.at;
    const label = dayLabel(at);
    when.hidden = morning == null;
    if (morning != null) {
      whenNow.setAttribute('aria-pressed', String(!showMorning));
      whenMorning.setAttribute('aria-pressed', String(showMorning));
      whenMorning.textContent = dayLabel(morning) + ' kl. ' + timeKey(morning).slice(11, 16);
    }
    const now = reading(at);
    period.textContent = (label ? label + ' ' : '') +
      timeKey(Math.floor(at / hour) * hour).slice(11, 13) + '–' + timeKey(Math.floor(at / hour) * hour + hour).slice(11, 13);
    toggle.hidden = !now;
    toggle.setAttribute('aria-expanded', String(open));
    values.hidden = !now || !open;
    status.hidden = Boolean(now);
    ice.hidden = true;
    iceFlag.hidden = true;
    summaryDay.hidden = !label;
    summaryDay.textContent = label;
    delete toggle.dataset.ice;
    if (!now) {
      delete card.dataset.sky;
      status.textContent = pending ? 'Sæki veðurspá…' : 'Veðurspá næst ekki fyrir þennan tíma.';
      return;
    }
    const {startIndex, endIndex, amount} = now;
    const dateIndex = dailyForecast?.time?.indexOf(now.startKey.slice(0, 10)) ?? -1;
    const [theme, symbol, description] = now.sky;
    card.dataset.sky = theme;
    icon.textContent = symbol;
    condition.textContent = description || '—';
    summaryTemperature.textContent = now.temperature;
    feels.textContent = value(forecast.apparent_temperature?.[startIndex], ' °C');
    range.textContent = value(dailyForecast?.temperature_2m_min?.[dateIndex], '') + ' / ' +
      value(dailyForecast?.temperature_2m_max?.[dateIndex], ' °C');
    gusts.textContent = value(forecast.wind_gusts_10m?.[endIndex], ' m/s');
    const chance = forecast.precipitation_probability?.[endIndex];
    precipitation.textContent = [Number.isFinite(chance) ? value(chance, '%') : '',
      Number.isFinite(amount) ? value(amount, ' mm', 1) : ''].filter(Boolean).join(' · ') || '—';
    summaryLine.textContent = ['', now.wind, now.rain].filter((part, i) => !i || part).join(' · ');
    ice.textContent = now.ice;
    ice.hidden = !now.ice;
    iceFlag.hidden = !now.ice;
    if (now.ice) toggle.dataset.ice = '';
  }

  function changed() {
    paint();
    document.dispatchEvent(new Event('vedur'));
  }

  if (card) {
    toggle.addEventListener('click', () => {
      open = !open;
      try { localStorage.setItem(openKey, open ? '1' : '0'); } catch {}
      paint();
    });
    when.addEventListener('click', event => {
      const button = event.target.closest('button');
      if (!button) return;
      showMorning = button === whenMorning;
      paint();
    });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) paint(); });
  }

  async function refresh() {
    attempt = Date.now();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch('https://api.open-meteo.com/v1/forecast?' + query, {signal: controller.signal});
      if (!response.ok) throw new Error('Forecast unavailable');
      const {hourly, daily} = await response.json();
      if (!Array.isArray(hourly?.time)) throw new Error('Invalid forecast');
      forecast = hourly;
      dailyForecast = daily;
      updated = Date.now();
    } catch {
      // Keep a recent forecast usable through a temporary connection failure.
    } finally {
      clearTimeout(timeout);
      pending = undefined;
      changed();
    }
  }

  function show(mode, at) {
    if (!card) return;
    if (!mode || !Number.isFinite(at)) {
      view = undefined;
      card.hidden = true;
      return;
    }
    view = {at};
    card.hidden = false;
    ensureFresh();
    paint();
  }

  // Stutt samantekt fyrir aðrar einingar (morgunflísin): null meðan spá vantar.
  function summary(at) {
    if (!Number.isFinite(at)) return null;
    ensureFresh();
    const result = reading(at);
    if (!result) return null;
    return {
      day: dayLabel(at), symbol: result.sky[1], temperature: result.temperature,
      wind: result.wind, rain: result.rain, ice: Boolean(result.ice)
    };
  }

  return {show, summary};
})();
document.dispatchEvent(new Event('vedur'));
