// Translate authored backend messages at the display boundary. Captured entity
// IDs and user names are opaque; only explicitly marked nested reasons recurse.
const templates = [
  ['skrypt wyłączony (script disabled)', 'Automation disabled (script disabled)'],
  ['strefa nie została jeszcze oceniona', 'Zone has not been evaluated yet'],
  ['skrypt aktywny; warunki sterowania są oceniane osobno dla każdej strefy', 'Automation active; control conditions are evaluated separately for each zone'],
  ['skrypt wyłączony przez encję disabled; brak automatycznych komend', 'Automation disabled by the disabled entity; no automatic commands'],
  ['stan {0}; obecna logika interpretuje czujkę jako {1} (odwrócona polaryzacja)', 'State {0}; current logic interprets the sensor as {1} (inverted polarity)', [1]],
  ['stan {0}; obecna logika interpretuje czujkę jako {1}', 'State {0}; current logic interprets the sensor as {1}', [1]],
  ['aktywną', 'active'], ['nieaktywną', 'inactive'],
  [' (odwrócona polaryzacja)', ' (inverted polarity)'],
  ['czujka aktywna{0}; podtrzymuje obecność', 'Sensor active{0}; holds presence', [0]],
  ['czujka nieaktywna; ostatnia obecność = last_changed minus {0} s opóźnienia', 'Sensor inactive; last presence = last_changed minus {0} s reporting delay'],
  ['symulacja obecności steruje oświetleniem', 'Presence simulation controls lighting'],
  ['zlecam wyłączenie {0}: wyłączono automat strefy; oczekuję na zmianę stanu wyjścia', 'Requesting switch-off of {0}: zone automation disabled; waiting for output state change'],
  ['wyłączono automat strefy; zlecono wyłączenie {0} wyjść', 'Zone automation disabled; requested switch-off of {0} outputs'],
  ['strefa wyłączona przez encję disabled', 'Zone disabled by the disabled entity'],
  ['duration = 0: automat wyłączony, sterowanie ręczne', 'duration = 0: automation disabled, manual control'],
  ['nie steruję: brak wiarygodnej obecności w {0}', 'No control action: no reliable presence in {0}'],
  ['ręczne sterowanie w dzień: automat wróci po zachodzie słońca', 'Manual daylight control: automation resumes after sunset'],
  ['ręczne sterowanie w dzień: automat wróci po zachodzie', 'Manual daylight control: automation resumes after sunset'],
  ['przywracam przypadkowe wyłączenie po automatycznym włączeniu', 'Recovering accidental switch-off after automatic switch-on'],
  ['otwarcie drzwi przy obecności w {0}', 'Door opened with presence in {0}'],
  ['słońce nad horyzontem: wyłączanie po wschodzie', 'Sun above horizon: switching off after sunrise'],
  ['koniec testu: słońce blokuje światło włączone podczas testu', 'Test ended: sun blocks the light switched on during the test'],
  ['zlecam wyłączenie {0}: {1} jest wyłączone', 'Requesting switch-off of {0}: {1} is off'],
  ['outputMode only_off: nie włączam {0} ({1})', 'outputMode only_off: not switching on {0} ({1})', [1]],
  ['outputMode only_on: nie wyłączam {0}', 'outputMode only_on: not switching off {0}'],
  ['światło {0} zgodnie z oczekiwaniem ({1})', 'Light {0} as expected ({1})', [0,1]],
  ['włączone', 'on'], ['wyłączone', 'off'], ['nieznany', 'unknown'], ['brak', 'none'],
  ['brak komendy: stan wyjścia {0} jest interpretowany przez automat jako {1}; brak potwierdzenia fizycznego stanu światła ({2})', 'No command: output state {0} is interpreted as {1}; physical light state is unconfirmed ({2})', [2]],
  ['zdarzenie drzwi bez otwarcia: nie włączam światła; zamknięcie, zmiana atrybutów i odzyskanie dostępności nie są intencją włączenia', 'Door event without opening: not switching on; closing, attribute changes and restored availability do not request switch-on'],
  ['ręczne wyłączenie przy zamkniętych drzwiach: czekam na ich otwarcie', 'Manual switch-off with doors closed: waiting for opening'],
  ['onlyOff: automat tylko wyłącza, nie włącza światła ({0})', 'onlyOff: automation only switches off, not on ({0})', [0]],
  ['zmiana zablokowana: lampa {0} jest włączona ({1})', 'Change blocked: light {0} is on ({1})', [1]],
  ['włączenie zablokowane: lampa {0} jest włączona', 'Switch-on blocked: light {0} is on'],
  ['ręczne wyłączenie: automat wstrzymany do {0} ({1}s)', 'Manual switch-off: automation paused until {0} ({1}s)'],
  ['wyłączone ręcznie po ostatniej obecności: czekam na nową obecność', 'Manually switched off after last presence: waiting for new presence'],
  ['zlecam {0} {1}: {2}; zmiana duration odblokowała włączenie; oczekuję na zmianę stanu wyjścia', 'Requesting {0} {1}: {2}; duration change unlocked switch-on; waiting for output state change', [0,2]],
  ['zlecam {0} {1}: {2}; oczekuję na zmianę stanu wyjścia', 'Requesting {0} {1}: {2}; waiting for output state change', [0,2]],
  ['włączenie', 'switch-on'], ['wyłączenie', 'switch-off'],
  ['; zmiana duration odblokowała włączenie', '; duration change unlocked switch-on'],
  ['onlyOff: nie gaszę ({0})', 'onlyOff: not switching off ({0})', [0]],
  ['zlecam wyłączenie {0}: {1}', 'Requesting switch-off of {0}: {1}', [1]],
  ['zlecam wyłączenie wyjść powiązanych z wyłączonym światłem', 'Requesting switch-off of outputs linked to the light that is off'],
  ['zlecam wyłączenie {0} wyjść: {1}', 'Requesting switch-off of {0} outputs: {1}', [1]],
  ['brak włączonych wyjść do wyłączenia', 'No active outputs to switch off'],
  ['włączenie zablokowane: {0}', 'Switch-on blocked: {0}'],
  ['ręczne wyłączenie: automat wstrzymany do {0}', 'Manual switch-off: automation paused until {0}'],
  ['aktualizuję profil {0} ({1})', 'Updating profile for {0} ({1})', [1]],
  ['zlecam włączenie {0}: {1}', 'Requesting switch-on of {0}: {1}', [1]],
  ['{0} jest wyłączone', '{0} is off'], ['słońce nad horyzontem', 'Sun above horizon'],
  ['wysłano {0} komend dla: {1}', 'Sent {0} commands for: {1}'],
  ['wyjścia zgodne z obecnością ({0})', 'Outputs match presence ({0})', [0]],
  ['włączenie działa tylko w dzień: brak potwierdzenia, że słońce jest nad horyzontem', 'Switch-on is daylight-only: sun above horizon is unconfirmed'],
  ['włączenie zablokowane przez słońce (enableBySun, słońce nad horyzontem)', 'Switch-on blocked by sun (enableBySun, sun above horizon)'],
  ['skrypt wyłączony', 'Automation disabled'], ['strefa wyłączona', 'Zone disabled'],
  ['duration = 0 (tryb ręczny)', 'duration = 0 (manual mode)'],
  ['otwarcie drzwi: nowy sygnał obecności i intencja włączenia', 'Door opened: new presence signal and switch-on intent'],
  ['otwarcie drzwi bez sygnału obecności: {0}', 'Door opened without presence signal: {0}', [0]],
  ['otwarcie drzwi z obecnością w strefie źródłowej: sprawdzam reguły włączenia', 'Door opened with source-zone presence: checking switch-on rules'],
  ['zamknięcie drzwi: nie jest nową obecnością', 'Door closed: not new presence'],
  ['brak zmiany stanu: nie jest nową obecnością', 'No state change: not new presence'],
  ['brak potwierdzonego przejścia zamknięte → otwarte: nie jest nową obecnością', 'No confirmed closed → open transition: not new presence'],
  ['brak poprawnej strefy źródłowej', 'No valid source zone'],
  ['brak aktywnej obecności w {0}', 'No active presence in {0}'],
  ['aktywna obecność w strefie docelowej', 'Active presence in target zone'],
  ['brak potwierdzenia, że światło docelowe jest wyłączone', 'Target light is not confirmed off'],
  ['nieprawidłowa konfiguracja blokady; włączanie chronionymi czujkami zablokowane', 'Invalid gate configuration; protected sensors cannot switch on'],
  ['reset po {0} s wyłączonego wyjścia; wymagany nowy ruch {1} (przejście brak ruchu → ruch)', 'Reset after output off for {0} s; new motion required from {1} (no motion → motion)'],
  ['brak wiarygodnego stanu czujki odblokowującej', 'No reliable state for unlocking sensor'],
  ['ruch aktywny w {0}; odliczanie rozpocznie się po ustaniu ruchu', 'Motion active in {0}; countdown starts when motion clears'],
  ['brak poprawnego czasu ustania ruchu', 'No valid motion-clear time'],
  ['odblokowane do {0} po ustaniu ruchu w {1}', 'Unlocked until {0} after motion cleared in {1}'],
  ['minęło {0} s od ustania ruchu w {1}', '{0} s since motion cleared in {1}'],
  ['wykryto obecność: {0}', 'Presence detected: {0}'],
  ['brak obecności, ostatnia nieznana', 'No presence; last presence unknown'],
  ['ostatnia obecność {0}s temu ({1}: {2}), zostało {3}s z {4}s', 'Last presence {0}s ago ({1}: {2}), {3}s remaining of {4}s'],
  ['brak obecności od {0}s ({1}: {2}), duration={3}s minął', 'No presence for {0}s ({1}: {2}), duration={3}s expired'],
  ['Niepoprawny identyfikator: {0}', 'Invalid identifier: {0}'],
  ['Niepoprawna konfiguracja: {0}', 'Invalid configuration: {0}'],
  ['Wybierz prawidłowy plik JSON.', 'Choose a valid JSON file.'],
  ['Encja o tym identyfikatorze już istnieje w Home Assistant.', 'An entity with this ID already exists in Home Assistant.'],
  ['Nie udało się odczytać historii symulacji.', 'Could not read simulation history.'],
  ['Nie udało się zapisać historii symulacji.', 'Could not save simulation history.'],
  ['Nieprawidłowa kopia historii symulacji.', 'Invalid simulation history backup.'],
  ['Brak połączenia z Home Assistant', 'No connection to Home Assistant'],
  ['Home Assistant odrzucił uwierzytelnienie', 'Home Assistant rejected authentication'],
  ['Zamknięto połączenie z Home Assistant', 'Connection to Home Assistant closed'],
  ['Przerwano połączenie z Home Assistant', 'Connection to Home Assistant interrupted'],
  ['Home Assistant: błąd WebSocket', 'Home Assistant: WebSocket error'],
  ['Brak dostępu', 'Access denied'], ['Za dużo otwartych paneli', 'Too many open panels'],
  ['Nieprawidłowa ścieżka gniazda kart.', 'Invalid card socket path.'],
  ['Brak danych automatyki strefy.', 'No automation data for this zone.'],
  ['Nie można odczytać składni configuration.yaml.', 'Cannot parse configuration.yaml.'],
  ['configuration.yaml nie zawiera bezpośredniej mapy ustawień.', 'configuration.yaml does not contain a direct settings mapping.'],
  ['configuration.yaml nie jest zwykłym plikiem.', 'configuration.yaml is not a regular file.'],
  ['Dodaj wpis ręcznie w configuration.yaml. Ten plik używa składni wymagającej ręcznej edycji.', 'Add the entry manually to configuration.yaml. This file uses syntax that requires manual editing.'],
  ['Nie można dodać wpisu na głównym poziomie configuration.yaml.', 'Cannot add a top-level entry to configuration.yaml.'],
  ['configuration.yaml zmienił się podczas zapisu. Spróbuj ponownie.', 'configuration.yaml changed while saving. Try again.'],
];

const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const compiled = templates.map(([source, english, nested = []]) => {
  const slots = [];
  const parts = source.split(/(\{\d+\})/g).map(part => {
    const match = /^\{(\d+)\}$/.exec(part);
    if (!match) return escape(part);
    slots.push(Number(match[1]));
    return '([\\s\\S]*?)';
  });
  return {source, english, nested, slots, pattern:new RegExp('^' + parts.join('') + '$')};
});

export function diagnosticText(value, language = 'en', depth = 0) {
  if (typeof value !== 'string' || language === 'pl' || depth > 8) return value;
  // These reasons embed a list of named gates, not just another sentence.
  const blockerPrefix = 'włączenie zablokowane: ';
  if (value.startsWith(blockerPrefix)) {
    const tail = '; pomijam te czujki tylko przy włączaniu, podtrzymanie zapalonego światła pozostaje aktywne';
    const hasTail = value.endsWith(tail);
    const body = value.slice(blockerPrefix.length, hasTail ? -tail.length : undefined);
    const gates = body.split('; ').map(item => {
      // Split only at a known reason boundary, preserving the entire gate name.
      for (let at = item.indexOf(': '); at !== -1; at = item.indexOf(': ', at + 2)) {
        const reason = item.slice(at + 2);
        const translated = diagnosticText(reason, language, depth + 1);
        if (translated !== reason) return item.slice(0, at + 2) + translated;
      }
      return item;
    }).join('; ');
    if (hasTail || gates !== body) return 'Switch-on blocked: ' + gates + (hasTail ? '; these sensors are excluded only for switch-on; holding an already lit light remains active' : '');
  }
  for (const entry of compiled) {
    const match = entry.pattern.exec(value);
    if (!match) continue;
    const values = {};
    entry.slots.forEach((slot, index) => {
      values[slot] = entry.nested.includes(slot) ? diagnosticText(match[index + 1], language, depth + 1) : match[index + 1];
      if (entry.source === 'Niepoprawna konfiguracja: {0}') values[slot] = validationLabel(values[slot]);
    });
    return entry.english.replace(/\{(\d+)\}/g, (_, slot) => values[slot]);
  }
  return value;
}

function validationLabel(value) {
  const labels = {
    'nazwa strefy':'zone name', 'wersja kopii zapasowej':'backup version',
    ' — powtórzona rola encji':' — duplicate entity role', ' — nazwa encji':' — entity name',
    ' — lista encji':' — entity list', ' — ID encji':' — entity ID',
    '.durationPresets — podaj do 20 unikalnych czasów w sekundach':'.durationPresets — provide up to 20 unique durations in seconds',
  };
  if (labels[value]) return labels[value];
  for (const [suffix, english] of Object.entries(labels)) {
    if (suffix.startsWith(' —') || suffix.startsWith('.durationPresets')) {
      if (value.endsWith(suffix)) return value.slice(0, -suffix.length) + english;
    }
  }
  return value;
}
