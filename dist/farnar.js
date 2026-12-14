'use strict';

// Nýfarnar ferðir á einni leið, fyrir „Sjá 2 fyrri ferðir“ í ferðalistanum.
// Rauntímastraumur Strætó sýnir bara ókomnar ferðir, svo farnar ferðir eru lesnar úr
// timetable.json (áætlaður tími). Taflan er sótt þegar beðið er um fyrri ferðir, og á Heim
// líka strax til að vita hvenær strætó er hættur að ganga og til að plana heimferð.
const farnar = (() => {
  const root = new URL('./', document.currentScript.src).href;
  const day = 86400000;
  let schedule;
  let loading;

  function load() {
    loading ??= fetch(root + 'timetable.json')
      .then(response => response.ok ? response.json() : null)
      .catch(() => null)
      .then(data => { schedule = data; return data; });
    return loading;
  }

  // Áætlaðar brottfarir á leiðinni `key` (lykill í timetable.json) síðasta sólarhring fyrir `now`,
  // nýjasta fyrst. Ferðir sem enn eru í rauntímastraumnum (`liveIds`) eru ekki taldar farnar.
  // Skilar null þar til taflan hefur verið sótt.
  function before(key, now, liveIds = new Set()) {
    const trips = schedule?.routes?.[key];
    if (!trips) return null;
    const today = Math.floor(now / day);
    const past = [];
    for (const [tripId, entries] of Object.entries(trips)) {
      if (liveIds.has(tripId)) continue;
      for (const [seconds, service, exitSeconds] of entries) {
        for (let serviceDay = today - 1; serviceDay <= today; serviceDay++) {
          if (!schedule.services[service]?.includes(serviceDay)) continue;
          const at = serviceDay * day + seconds * 1000;
          if (at >= now || at < now - day) continue;
          past.push({tripId, at, arrival: exitSeconds == null ? null : serviceDay * day + exitSeconds * 1000});
        }
      }
    }
    return past.sort((a, b) => b.at - a.at);
  }

  // Áætlaðar brottfarir á leiðinni `key` á þjónustudeginum `date` (YYYY-MM-DD), elsta fyrst.
  // GTFS-tímar yfir 24:00 tilheyra þeim degi. Skilar null þar til taflan hefur verið sótt.
  function on(key, date) {
    const trips = schedule?.routes?.[key];
    if (!trips) return null;
    const serviceDay = Math.floor(Date.parse(date) / day);
    const rides = [];
    for (const [tripId, entries] of Object.entries(trips)) {
      for (const [seconds, service, exitSeconds] of entries) {
        if (!schedule.services[service]?.includes(serviceDay)) continue;
        rides.push({tripId, at: serviceDay * day + seconds * 1000,
          arrival: exitSeconds == null ? null : serviceDay * day + exitSeconds * 1000});
      }
    }
    return rides.sort((a, b) => a.at - b.at);
  }

  return {load, before, on, get ready() { return loading !== undefined && schedule !== undefined; }};
})();
