'use strict';

// Mappa Heim-appsins, svo slóðir virki líka þegar vefurinn er hýstur í undirmöppu.
const heimRoot = new URL('./', document.currentScript.src).href;

const connections = [
  {key: 'direct', label: 'RÚV → Ásvallagata', from: 'RÚV', to: 'Koma á Ásvallagötu', legs: [
    {number: '13', signs: ['Eiðisgrandi', 'Öldugrandi'], board: '90000084', exit: '90000168'}
  ]},
  {key: 'library', label: 'RÚV → Þjóðarbókhlaðan', from: 'RÚV', to: 'Koma við Þjóðarbókhlöðuna', legs: [
    {number: '11', signs: ['Seltjarnarnes', 'Eiðistorg'], board: '90000084', exit: '90000254'}
  ]},
  {key: 'grandi', label: 'Kringlan → Mýrargata', from: 'Kringlan', to: 'Koma við Mýrargötu', legs: [
    {number: '3', signs: ['Grandi'], board: '90000013', exit: '90000061'}
  ]},
  {key: 'university', label: 'Kringlan → Ráðhúsið', from: 'Kringlan', to: 'Koma við Ráðhúsið', legs: [
    {number: '6', signs: ['HÍ', 'Háskóli Íslands'], board: '90000013', exit: '90000056'}
  ]},
  {key: 'skulagata', label: 'Kringlumýrar­braut → MR', from: 'Kringlumýrar­braut', to: 'Koma við MR', legs: [
    {number: '1', signs: ['Skúlagata'], board: '90000016', exit: '90000004'}
  ]},
  {key: 'transfer', label: 'Leiti → Skeggjagata → Ásvallagata', from: 'Leiti', to: 'Koma á Ásvallagötu', legs: [
    {number: '18', signs: ['Skúlagata'], board: '90000324', exit: '90000883'},
    {number: '13', signs: ['Eiðisgrandi', 'Öldugrandi'], board: '90000883', exit: '90000168'}
  ]}
];
const minute = 60000;
const day = 1440 * minute;
const clock = new Intl.DateTimeFormat('is-IS', {
  timeZone: 'Atlantic/Reykjavik', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
});
const byId = id => document.getElementById(id);
const main = document.body.dataset.view === 'main';
let selected = new URLSearchParams(window.location.search).get('ferd');
const walkPreference = 'heim-limit-walking';
let limitWalking = false;
try {
  limitWalking = localStorage.getItem(walkPreference) === 'true';
} catch {
  // The setting still works when browser storage is unavailable.
}
let predictions;
let request;
let featured;
let nextRide;
// Ferðalisti forsíðu (eins og á Í vinnuna). Göngutímar eru grófar áætlanir út frá staðsetningu stoppa
// (beinlína × 1,3, 80 m/mín.) og eiga heima í stillingum seinna.
const workWalk = {'RÚV': 2, 'Kringlan': 11, 'Kringlumýrar\u00adbraut': 12, 'Leiti': 7};
const homeWalk = {
  'Ásvallagata': ['Ásvallagötu', null], 'Þjóðarbókhlaðan': ['Þjóðarbókhlöðunni', 11], 'Mýrargata': ['Mýrargötu', 16],
  'Ráðhúsið': ['Ráðhúsinu', 15], 'MR': ['MR', 19]
};
const listKey = 'heim-ferdalisti';
let queue;
const listView = {sort: 'departure', most: false, group: 'allt'};
try {
  const saved = JSON.parse(localStorage.getItem(listKey));
  if (saved && typeof saved === 'object') Object.assign(listView, saved);
} catch {
  // Sjálfgefin röðun gildir ef geymslan er ekki tiltæk.
}
// Leiðaval er annaðhvort „Beint“ (bara 13) eða „Allt“. Eldri vistun gat verið '' eða 'annad'.
if (listView.group !== 'beint') listView.group = 'allt';
// Í „Beint“: hve margar fyrri og seinni ferðir eru sýndar umfram fjórar næstu (ekki vistað).
const listMore = {earlier: 0, later: 0};
// Merktar heimferðir (13) fyrir ákveðinn dag: {date: 'YYYY-MM-DD', trips: [GTFS trip_id]}.
const planKey = 'heim-plan';
let nightOpen = false;
let nightLate = false;
let nextExpiry = Infinity;

function secondsOfDay(value) {
  const m = /^(\d{1,2}):([0-5]\d)(?::([0-5]\d))?$/.exec(value);
  return m && Number(m[1]) < 48 ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3] ?? 0) : null;
}

function serviceTimes(leg, data, now) {
  const midnight = Math.floor(now / day) * day;
  const matches = row => String(row.routeNr) === leg.number && leg.signs.includes(row.headsign?.trim());
  const targetRows = data['s' + leg.exit]?.arrivals ?? [];
  const arrivals = new Map(targetRows.filter(row => matches(row) && row.trip?.id != null)
    .map(row => [row.trip.id, secondsOfDay(row.arrival)]));
  return (data['s' + leg.board]?.arrivals ?? []).filter(matches).flatMap(row => {
    const departure = secondsOfDay(row.arrival);
    if (departure === null) return [];
    let at = midnight + departure * 1000;
    if (departure < 86400 && at < now - 360 * minute) at += day;
    if (at > now + 1380 * minute && at - day > now - minute) at -= day;
    if (at <= now - minute) return [];
    const exit = arrivals.get(row.trip?.id);
    const offset = exit == null ? null : (exit - departure + 86400) % 86400;
    const arrival = offset !== null && offset <= 7200 ? at + offset * 1000 : null;
    return [{key: String(row.trip?.id ?? at), at, arrival, lat: row.lat, lng: row.lng}];
  }).sort((a, b) => a.at - b.at);
}

function ridesFor(connection, data, now) {
  const [first, second] = connection.legs;
  const departures = serviceTimes(first, data, now);
  const onward = second ? serviceTimes(second, data, now) : [];
  return departures.flatMap(ride => {
    const key = connection.key + ':' + ride.key;
    if (!second) return [{...ride, key, connection}];
    const missingTime = ride.arrival === null ? 'komutími 18 vantar'
      : !Array.isArray(data['s' + second.board]?.arrivals) ? 'brottfarartími 13 vantar' : '';
    if (missingTime) return [{...ride, key, connection, arrival: null, missingTime}];
    const next = onward.find(bus => bus.at >= ride.arrival + 2 * minute);
    if (!next) return [];
    return [{...ride, key, connection, arrival: next.arrival,
      transfer: next.at, wait: Math.floor((next.at - ride.arrival) / minute)}];
  });
}

function timestring(timestamp) {
  return timestamp == null ? '—' : clock.format(timestamp);
}

// Heim sýnir klukkutíma brottfarar („Fer kl. 14:38“) nema beðið sé um niðurtalningu.
const countdownKey = 'heim-nidurtalning';
let showCountdown = false;
try { showCountdown = localStorage.getItem(countdownKey) === '1'; } catch {}

function countdown(timestamp, now) {
  if (timestamp == null) return '–:––';
  if (timestamp <= now) return 'Núna';
  if (!showCountdown) return 'Fer kl. ' + timestring(timestamp);
  const seconds = Math.ceil((timestamp - now) / 1000);
  const minutes = Math.floor(seconds / 60);
  return minutes < 60 ? minutes + ':' + String(seconds % 60).padStart(2, '0') : waitLabel(minutes);
}

function minutesLabel(minutes) {
  if (minutes < 60) return minutes + ' mín.';
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return hours + ' klst.' + (remainder ? ' og ' + remainder + ' mín.' : '');
}

function waitLabel(minutes) {
  return minutes > 0 ? 'Eftir ' + minutesLabel(minutes) : 'Núna';
}

function durationLabel(ride) {
  return ride?.arrival == null ? '—' : minutesLabel(Math.round((ride.arrival - ride.at) / minute));
}

function renderCountdown(now) {
  const node = byId('countdown');
  const value = countdown(featured?.at, now);
  if (node.textContent !== value) node.textContent = value;
  node.classList.toggle('countdown-long', value.startsWith('Fer ') || value.startsWith('Eftir '));
  for (const button of document.querySelectorAll('[data-timi]')) {
    button.setAttribute('aria-pressed', String((button.dataset.timi === 'nidurtalning') === showCountdown));
  }
  const leg = featured?.connection.legs[0];
  if (main) naerkort.update(featured && {route: leg.number, board: leg.board, at: featured.at, key: featured.key,
    lat: featured.lat, lng: featured.lng});
}

function element(tag, value, classes) {
  const node = document.createElement(tag);
  node.textContent = value;
  if (classes) node.className = classes;
  return node;
}

function routesFor(connection) {
  const group = element('span', '', 'route-group');
  for (const leg of connection.legs) {
    if (group.children.length) group.append(element('span', '→'));
    group.append(element('span', leg.number, 'route route-' + leg.number));
  }
  return group;
}

function choiceButton(ride, label, className) {
  const button = element('button', '', className);
  button.type = 'button';
  button.dataset.ride = ride.key;
  button.setAttribute('aria-pressed', String(ride.key === featured?.key));
  button.setAttribute('aria-label', label + ', brottför klukkan ' + timestring(ride.at));
  return button;
}

function transferNote(ride) {
  const wait = ride.wait + ' mín. í skipti';
  return ride.wait < 5 ? wait + ' · tæp skipti' : wait;
}

function renderRows(id, rides, showRoutes, now) {
  const rows = rides.map(ride => {
    const row = element('tr', '', ride.key === featured?.key ? 'ride-row is-chosen' : 'ride-row');
    const service = element('td', '');
    const minutes = Math.ceil((ride.at - now) / minute);
    const wait = waitLabel(minutes);
    const button = choiceButton(ride, ride.connection.label, 'board-ride-button');
    if (showRoutes) {
      button.append(routesFor(ride.connection));
      if (id === 'rides') button.append(element('span', ride.connection.from, 'meta'));
    }
    else button.textContent = wait;
    service.append(button);
    const departure = element('td', '');
    departure.append(element('span', timestring(ride.at), 'time'));
    if (showRoutes) departure.append(element('span', wait, 'meta'));
    if (ride.transfer) departure.append(element('span', 'Skipti kl. ' + timestring(ride.transfer) + ' · ' + transferNote(ride), 'meta'));
    if (ride.missingTime) departure.append(element('span', 'Skipti óviss', 'meta'));
    const arrival = element('td', '');
    arrival.append(element('span', timestring(ride?.arrival), 'time'));
    if (id === 'rides') arrival.append(element('span', ride.connection.label.split(' → ').at(-1), 'meta'));
    const duration = element('td', '', 'station-duration');
    duration.append(element('span', durationLabel(ride), 'ride-duration'));
    row.append(service, departure, duration, arrival);
    return row;
  });
  if (!rows.length) {
    const row = element('tr', '');
    const cell = element('td', predictions ? 'Engar ferðir í boði.' : 'Næ ekki sambandi við Strætó.');
    cell.colSpan = 4;
    row.append(cell);
    rows.push(row);
  }
  byId(id).replaceChildren(...rows);
}

function renderCards(choices) {
  const cards = choices.map(ride => {
    const {connection} = ride;
    const card = choiceButton(ride, connection.label, 'preview');
    if (ride.arrival != null) {
      card.setAttribute('aria-label', card.getAttribute('aria-label') +
        ', ferðatími ' + durationLabel(ride) + ', koma klukkan ' + timestring(ride.arrival));
    }
    const times = element('span', '', 'preview-times');
    const departure = element('span', '', 'preview-column');
    departure.append(element('span', 'Brottför', 'meta'), element('span', timestring(ride.at), 'preview-time'));
    const arrival = element('span', '', 'preview-column');
    arrival.append(element('span', 'Koma', 'meta'), element('span', timestring(ride.arrival), 'preview-time'));
    const duration = element('span', durationLabel(ride), 'ride-duration preview-duration');
    times.append(departure, duration, arrival);
    card.append(routesFor(connection), element('span', connection.label, 'preview-headsign'), times);
    if (ride.transfer) card.append(element('span', transferNote(ride), 'meta preview-note'));
    if (ride.missingTime) card.append(element('span', 'Skipti óviss', 'meta preview-note'));
    return card;
  });
  const message = predictions ? 'Engar ferðir í boði.' : 'Næ ekki sambandi við Strætó.';
  byId('rides').replaceChildren(...(cards.length ? cards : [element('p', message)]));
}

function rankAlternatives(rides) {
  const byDeparture = [...rides].sort((a, b) => a.at - b.at);
  if (!limitWalking) return byDeparture;
  const preferred = ['library', 'transfer'].flatMap(key => {
    const next = byDeparture.find(ride => ride.connection.key === key);
    return next ? [next] : [];
  });
  return [...preferred, ...byDeparture.filter(ride => !preferred.includes(ride))];
}

function readPlan() {
  try {
    const plan = JSON.parse(localStorage.getItem(planKey));
    return typeof plan?.date === 'string' && Array.isArray(plan.trips) ? plan : null;
  } catch {
    return null;
  }
}

function savePlan(plan) {
  try {
    if (plan.trips.length) localStorage.setItem(planKey, JSON.stringify(plan));
    else localStorage.removeItem(planKey);
  } catch {
    // Merkingin gildir ekki ef ekki er hægt að vista hana.
  }
}

// Strætó er hættur frá síðustu 13 frá RÚV (+1 mín.) þar til 30 mín. fyrir fyrstu ferð,
// nema einhver vagn í rauntíma fari innan 30 mín.
function serviceClosed(now, rides) {
  if (!farnar.ready) return false;
  const today = Math.floor(now / day);
  const windows = [-1, 0, 1].flatMap(offset => {
    const scheduled = farnar.on('13-heim', new Date((today + offset) * day).toISOString().slice(0, 10));
    return scheduled?.length ? [{start: scheduled[0].at - 30 * minute, end: scheduled.at(-1).at + minute}] : [];
  });
  if (!windows.length || windows.some(window => now >= window.start && now < window.end)) return false;
  return !rides.some(ride => ride.at <= now + 30 * minute);
}

function renderNight(now) {
  const date = morningPlan.planDate(now);
  const toggle = byId('plan-heim');
  toggle.setAttribute('aria-expanded', String(nightOpen));
  toggle.textContent = nightOpen ? 'Fela heimferðir' : 'Plana heimferð morgundagsins';
  byId('plan-heim-listi').hidden = !nightOpen;
  if (!nightOpen) return;
  const plan = readPlan();
  const marked = new Set(plan?.date === date ? plan.trips : []);
  const afternoon = Date.parse(date) + 14 * 60 * minute;
  const evening = afternoon + 5 * 60 * minute;
  const homeMinutes = morningPlan.homeWalk('Ásvallagata');
  const all = (farnar.on('13-heim', date) ?? []).filter(ride => ride.at >= afternoon);
  const rides = nightLate ? all : all.filter(ride => ride.at < evening || marked.has(ride.tripId));
  const more = byId('plan-heim-seinni');
  more.hidden = !nightLate && rides.length === all.length;
  more.textContent = nightLate ? 'Fela seinni ferðir' : 'Sjá seinni ferðir';
  const label = morningPlan.dateLabel(date);
  byId('plan-heim-dagur').textContent = label.charAt(0).toUpperCase() + label.slice(1);
  byId('plan-heim-ferdir').replaceChildren(...rides.map(ride => {
    const button = element('button', '', 'plan-heim-ferd');
    button.type = 'button';
    button.dataset.planFerd = ride.tripId;
    button.setAttribute('aria-pressed', String(marked.has(ride.tripId)));
    const badge = element('span', '13', 'route route-13');
    button.append(badge, element('b', timestring(ride.at)),
      element('span', ride.arrival == null ? '' : 'Heimkoma kl. ' + timestring(ride.arrival + homeMinutes * minute), 'plan-heim-koma'),
      element('span', marked.has(ride.tripId) ? '✓ Merkt' : 'Merkja', 'plan-heim-merki'));
    const item = document.createElement('li');
    item.append(button);
    return item;
  }));
}

function render(now) {
  const groups = connections.map(connection => predictions ? ridesFor(connection, predictions, now) : []);
  const [direct, ...other] = groups;
  const allRides = groups.flat();
  const chosen = allRides.find(ride => ride.key === selected);
  if (predictions && !chosen) selected = null;
  if (main) {
    const closed = serviceClosed(now, allRides);
    byId('heim-board').hidden = closed;
    byId('commute-feed').hidden = closed;
    byId('night-board').hidden = !closed;
    if (closed) renderNight(now);
  }
  const plan = main ? readPlan() : null;
  const planned = !chosen && plan && plan.date === morningPlan.today(now)
    ? direct.find(ride => plan.trips.includes(ride.key.slice('direct:'.length))) : undefined;
  featured = chosen ?? planned ?? direct[0] ?? other.flat().sort((a, b) => a.at - b.at)[0];
  const connection = featured?.connection ?? connections[0];
  nextExpiry = Math.min(...groups.flatMap(rides => rides.length ? [rides[0].at + minute] : []));
  byId('chosen-route').replaceChildren(routesFor(connection));
  byId('chosen').textContent = connection.label;
  byId('origin').textContent = connection.from + (featured && featured === planned ? ' · Merkt ferð' : '');
  renderCountdown(now);
  byId('departure').textContent = timestring(featured?.at);
  byId('arrival-label').textContent = connection.to;
  byId('duration').textContent = durationLabel(featured);
  byId('arrival').textContent = timestring(featured?.arrival);
  commuteStatus.showTime(featured);
  nextRide = direct[0];
  const nextRideButton = byId('next-ride');
  nextRideButton.hidden = !nextRide || nextRide.key === featured?.key;
  const transfer = byId('transfer');
  transfer.hidden = !featured?.transfer && !featured?.missingTime;
  transfer.textContent = featured?.missingTime ? 'Skipti á Skeggjagötu óviss · ' + featured.missingTime :
    featured?.transfer ? 'Skeggjagata · 13 kl. ' + timestring(featured.transfer) + ' · ' + transferNote(featured) : '';
  const active = document.activeElement?.dataset.ride;
  if (main) {
    renderTripList(allRides, now);
  } else {
    byId('back-home').href = selected ? heimRoot + '?' + new URLSearchParams({ferd: selected}) : heimRoot;
    renderRows('next-direct', direct.slice(0, 2), true, now);
    renderRows('direct-rides', direct.slice(2, 5), false, now);
    renderRows('rides', rankAlternatives(other.flatMap(rides => rides.slice(0, 2))), true, now);
  }
  if (active) {
    [...document.querySelectorAll('[data-ride]')].find(button => button.dataset.ride === active)?.focus({preventScroll: true});
  }
}

function walksFor(ride) {
  const {connection} = ride;
  const exit = connection.label.split(' → ').at(-1);
  const [exitName, minutes] = homeWalk[exit] ?? [exit, 0];
  const home = minutes ?? morningPlan.homeWalk('Ásvallagata');
  // Ganga úr vinnu að stoppi: sami tími og notandinn setti „Frá stoppi í vinnu“ (RÚV, Kringlan,
  // Kringlumýrarbraut), annars gróf áætlun hér efst.
  const saved = morningPlan.walkTimes().walking[connection.from.replace('\u00ad', '')];
  const work = saved ?? workWalk[connection.from] ?? 0;
  return {from: connection.from, work, home, exitName, total: work + home,
    atHome: ride.arrival == null ? null : ride.arrival + home * minute};
}

function renderTripList(rides, now) {
  // Ferð sem ekki næst lengur (komið fram yfir „Út úr vinnu“) er merkt „Of seint“ en helst í listanum
  // þar til vagninn fer: notandinn getur enn náð honum með því að flýta sér.
  const leaveAt = ride => ride.at - walksFor(ride).work * minute;
  const upcomingRides = rides.filter(ride => ride.at >= now).sort((a, b) => a.at - b.at);
  for (const ride of upcomingRides) {
    const leave = leaveAt(ride);
    nextExpiry = Math.min(nextExpiry, (leave >= now ? leave : ride.at) + 1);
  }
  // Ferðir í biðröð fara efst, óháð leiðavali og klukkustundarglugga.
  queue?.prune(now);
  const queued = upcomingRides.filter(ride => queue?.has(ride.key));
  const rest = upcomingRides.filter(ride => !queued.includes(ride));
  const beint = listView.group === 'beint';
  let shown;
  let earlier = [];
  let moreEarlier = false;
  let moreLater = false;
  if (beint) {
    // Fjórar næstu ferðir á 13, tvær í viðbót fyrir hvern smell á „Sjá 2 seinni ferðir“.
    const direct = rest.filter(ride => ride.connection.key === 'direct');
    shown = direct.slice(0, 4 + listMore.later);
    moreLater = direct.length > shown.length;
    const past = earlierDirect(rides, upcomingRides, now);
    moreEarlier = !past || past.length > listMore.earlier;
    earlier = (past ?? []).slice(0, listMore.earlier).reverse();
  } else {
    const soon = rest.filter(ride => ride.at <= now + 60 * minute);
    shown = soon.length >= 4 ? soon : rest.slice(0, 4);
  }
  const info = new Map([...queued, ...earlier, ...shown].map(ride => [ride, walksFor(ride)]));
  const direction = listView.most ? -1 : 1;
  const order = {
    departure: (a, b) => a.at - b.at,
    arrival: (a, b) => (info.get(a).atHome ?? Infinity) - (info.get(b).atHome ?? Infinity) || a.at - b.at,
    walk: (a, b) => direction * (info.get(a).total - info.get(b).total) ||
      info.get(a).from.localeCompare(info.get(b).from, 'is') || a.at - b.at
  }[listView.sort] ?? ((a, b) => a.at - b.at);
  shown.sort(order);

  for (const button of document.querySelectorAll('[data-list-sort]')) {
    button.setAttribute('aria-pressed', String(button.dataset.listSort === listView.sort));
  }
  document.querySelector('[data-list-sort="walk"]').textContent =
    listView.sort !== 'walk' ? 'Labb' : listView.most ? 'Mest labb ↓' : 'Minnst labb ↑';
  for (const button of document.querySelectorAll('[data-list-group]')) {
    button.setAttribute('aria-pressed', String(button.dataset.listGroup === listView.group));
  }

  const items = [];
  let previousStop;
  const addRow = (ride, inQueue) => {
    const {from, work, home, exitName, atHome} = info.get(ride);
    const chosen = ride.key === featured?.key;
    if (!inQueue && from !== previousStop) {
      const band = element('li', '', 'ferd-bordi');
      band.append(element('span', from), element('span', work + ' mín. ganga', 'ferd-bordi-ganga'));
      items.push(band);
      previousStop = from;
    }
    const item = document.createElement('li');
    const late = now > ride.at - work * minute;
    const button = choiceButton(ride, ride.connection.label,
      'ferd' + (ride.connection.key === 'direct' && listView.group !== 'beint' ? ' ferd-13' : '') + (late ? ' ferd-sein' : ''));
    const minutes = Math.ceil((ride.at - now) / minute);
    const departure = element('span', '', 'ferd-timi ferd-brott');
    departure.append(element('span', timestring(ride.at)), element('small', 'Brottför'));
    const arrival = element('span', '', 'ferd-timi ferd-koma');
    arrival.append(element('span', timestring(atHome)), element('small', 'Heima'));
    const wait = element('span', late ? 'Of seint' : minutes > 0 ? minutes + ' mín.' : 'Núna', 'ferd-bid');
    if (inQueue) wait.append(element('small', from, 'ferd-stopp'));
    button.append(routesFor(ride.connection), wait, departure, arrival);
    if (chosen) {
      const details = element('span', '', 'ferd-nanar');
      const leave = element('span', 'Út úr vinnu');
      leave.append(element('b', timestring(ride.at - work * minute), 'ferd-nanar-timi'));
      const end = element('span', 'Ganga heim', 'ferd-nanar-endi');
      end.append(element('b', home + ' mín. frá ' + exitName));
      details.append(leave, end);
      if (ride.transfer) details.append(element('span', 'Skipti á Skeggjagötu kl. ' + timestring(ride.transfer) + ' · ' + transferNote(ride), 'ferd-nanar-skipti'));
      button.append(details);
    }
    item.append(button);
    bidrod.decorate(item, button, ride.key, ride.at, inQueue);
    items.push(item);
  };
  const addPastRow = ride => {
    const {from, work, atHome} = info.get(ride);
    if (from !== previousStop) {
      const band = element('li', '', 'ferd-bordi');
      band.append(element('span', from), element('span', work + ' mín. ganga', 'ferd-bordi-ganga'));
      items.push(band);
      previousStop = from;
    }
    const row = element('div', '', 'ferd ferd-farin');
    const departure = element('span', '', 'ferd-timi ferd-brott');
    departure.append(element('span', timestring(ride.at)), element('small', 'Brottför'));
    const arrival = element('span', '', 'ferd-timi ferd-koma');
    arrival.append(element('span', timestring(atHome)), element('small', 'Heima'));
    row.append(routesFor(ride.connection), element('span', ride.departed ? 'Farinn' : 'Of seint', 'ferd-bid'), departure, arrival);
    const item = document.createElement('li');
    item.append(row);
    items.push(item);
  };
  if (queued.length) {
    const band = element('li', '', 'ferd-bordi ferd-bordi-bidrod');
    band.append(element('span', 'Í biðröð'), element('span', queued.length + (queued.length === 1 ? ' ferð' : ' ferðir'), 'ferd-bordi-ganga'));
    items.push(band);
    queued.forEach(ride => addRow(ride, true));
  }
  if (beint && predictions) items.push(moreButtons('fyrri', moreEarlier, listMore.earlier > 0));
  earlier.forEach(addPastRow);
  shown.forEach(ride => addRow(ride, false));
  if (beint && predictions) items.push(moreButtons('seinni', moreLater, listMore.later > 0));
  const empty = element('li', predictions ? 'Engar ferðir í boði.' : 'Næ ekki sambandi við Strætó.', 'ferd-tomt');
  byId('ferdalisti').replaceChildren(...(shown.length || queued.length || earlier.length ? items : [empty]));
}

// Nýfarnar beinar ferðir (úr tímatöflunni), nýjasta fyrst. Skilar null á meðan taflan er ósótt.
function earlierDirect(rides, upcomingRides, now) {
  const liveIds = new Set(rides.filter(ride => ride.connection.key === 'direct').map(ride => ride.key.split(':')[1]));
  const departed = farnar.before('13-heim', now, liveIds);
  if (!departed) return farnar.ready ? [] : null;
  return [...departed.map(trip => ({key: 'farin:' + trip.tripId, at: trip.at, arrival: trip.arrival,
    connection: connections[0], departed: true}))];
}

function moreButtons(kind, canShow, canHide) {
  const item = element('li', '', 'ferd-meira');
  if (canShow) {
    const show = element('button', 'Sjá 2 ' + kind + ' ferðir');
    show.type = 'button';
    show.dataset.meira = kind;
    item.append(show);
  }
  if (canHide) {
    const hide = element('button', 'Fela');
    hide.type = 'button';
    hide.dataset.meira = 'fela-' + kind;
    item.append(hide);
  }
  item.hidden = !canShow && !canHide;
  return item;
}

async function refresh() {
  request?.abort();
  const controller = new AbortController();
  request = controller;
  const stops = [...new Set(connections.flatMap(connection => connection.legs.flatMap(leg => [leg.board, leg.exit])))];
  const query = '{' + stops.map(id => 's' + id + ':BusLocationByStop(stopId:"' + id +
    '"){arrivals{arrival routeNr headsign lat lng trip{id}}}').join(' ') + '}';
  const timeout = setTimeout(() => controller.abort(), 8000);
  let data;
  try {
    const response = await fetch('https://api.straeto.is/graphql', {
      method: 'POST', headers: {'Content-Type': 'application/json'}, signal: controller.signal,
      body: JSON.stringify({query})
    });
    if (response.ok) ({data} = await response.json());
  } catch {
    // The board will retry automatically.
  } finally {
    clearTimeout(timeout);
  }
  if (request !== controller) return;
  const validStops = stops.filter(id => Array.isArray(data?.['s' + id]?.arrivals));
  predictions = validStops.length ? Object.fromEntries(validStops.map(id => ['s' + id, data['s' + id]])) : undefined;
  commuteStatus.recordRefresh(validStops.length === stops.length ? 'ok' : validStops.length ? 'partial' : 'failed');
  render(Date.now());
}

for (const id of main ? ['ferdalisti'] : ['next-direct', 'rides', 'direct-rides']) {
  byId(id).addEventListener('click', event => {
    const more = event.target.closest('[data-meira]');
    if (more) {
      const kind = more.dataset.meira;
      if (kind === 'fyrri') {
        listMore.earlier += 2;
        farnar.load().then(() => render(Date.now()));
      }
      if (kind === 'seinni') listMore.later += 2;
      if (kind === 'fela-fyrri') listMore.earlier = 0;
      if (kind === 'fela-seinni') listMore.later = 0;
      render(Date.now());
      return;
    }
    const button = event.target.closest('[data-ride]') ?? event.target.closest('tr')?.querySelector('[data-ride]');
    if (!button) return;
    selected = button.dataset.ride;
    render(Date.now());
  });
}
const walkButtons = document.querySelectorAll('[data-walk-mode]');
function renderWalkMode() {
  walkButtons.forEach(button => {
    button.setAttribute('aria-pressed', String((button.dataset.walkMode === 'less') === limitWalking));
  });
}

renderWalkMode();
walkButtons.forEach(button => {
  button.addEventListener('click', () => {
    const nextPreference = button.dataset.walkMode === 'less';
    if (nextPreference === limitWalking) return;
    limitWalking = nextPreference;
    renderWalkMode();
    try {
      localStorage.setItem(walkPreference, String(limitWalking));
    } catch {
      // The choice remains active for this page.
    }
    if (predictions) render(Date.now());
  });
});

byId('refresh').addEventListener('click', refresh);
document.querySelector('.timi-val')?.addEventListener('click', event => {
  const button = event.target.closest('[data-timi]');
  if (!button) return;
  showCountdown = button.dataset.timi === 'nidurtalning';
  try { localStorage.setItem(countdownKey, showCountdown ? '1' : '0'); } catch {}
  renderCountdown(Date.now());
});
if (main) {
  farnar.load().then(() => render(Date.now()));
  byId('plan-heim').addEventListener('click', () => {
    nightOpen = !nightOpen;
    render(Date.now());
  });
  byId('plan-heim-seinni').addEventListener('click', () => {
    nightLate = !nightLate;
    render(Date.now());
  });
  byId('plan-heim-ferdir').addEventListener('click', event => {
    const button = event.target.closest('[data-plan-ferd]');
    if (!button) return;
    const date = morningPlan.planDate(Date.now());
    const plan = readPlan();
    const trips = new Set(plan?.date === date ? plan.trips : []);
    if (trips.has(button.dataset.planFerd)) trips.delete(button.dataset.planFerd);
    else trips.add(button.dataset.planFerd);
    savePlan({date, trips: [...trips]});
    render(Date.now());
    byId('plan-heim-ferdir').querySelector('[data-plan-ferd="' + button.dataset.planFerd + '"]')?.focus({preventScroll: true});
  });
}
if (main) queue = bidrod.create({storageKey: 'heim-bidrod', list: byId('ferdalisti'), onChange: () => render(Date.now())});
document.querySelector('.ferdir-tools')?.addEventListener('click', event => {
  const sort = event.target.closest('[data-list-sort]');
  const group = event.target.closest('[data-list-group]');
  if (!sort && !group) return;
  if (sort) {
    listView.most = sort.dataset.listSort === 'walk' && listView.sort === 'walk' ? !listView.most : false;
    listView.sort = sort.dataset.listSort;
  }
  if (group) {
    listView.group = group.dataset.listGroup;
    listMore.earlier = 0;
    listMore.later = 0;
  }
  try {
    localStorage.setItem(listKey, JSON.stringify(listView));
  } catch {
    // Röðunin gildir í þessum flipa þótt ekki sé hægt að vista hana.
  }
  render(Date.now());
});
byId('next-ride').addEventListener('click', () => {
  selected = nextRide?.key ?? null;
  render(Date.now());
});
setInterval(() => {
  const now = Date.now();
  commuteStatus.paintFeed(now);
  if (now >= nextExpiry) render(now);
  else renderCountdown(now);
}, 1000);
setInterval(() => { if (!document.hidden) refresh(); }, 30000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
refresh();
