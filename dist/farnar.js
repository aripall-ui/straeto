'use strict';

// Nýfarnar ferðir á einni leið, fyrir „Sjá 2 fyrri ferðir“ í ferðalistanum.
// Rauntímastraumur Strætó sýnir bara ókomnar ferðir, svo farnar ferðir eru lesnar úr
// timetable.json (áætlaður tími). Taflan er aðeins sótt þegar beðið er um fyrri ferðir.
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

  return {load, before, get ready() { return loading !== undefined && schedule !== undefined; }};
})();
