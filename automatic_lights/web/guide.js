const localized = (pl,en,de,es) => ({pl,en,de,es})

export const chapters = [
  [
    localized('Pierwsze uruchomienie','First run','Erste Einrichtung','Primer inicio'),
    localized(
      'W Ustawieniach sprawdź połączenie z Home Assistant i wybierz encję słońca, jeśli planujesz reguły dnia i nocy. Przy migracji zachowaj kopię i wyłącz poprzedni flow sterujący tymi samymi lampami, zanim włączysz automatykę dodatku.',
      'In Settings, check the Home Assistant connection and select a sun entity if you need day/night rules. When migrating, save a backup and stop the old flow controlling the same lights before enabling this add-on.',
      'Prüfe unter Einstellungen die Home-Assistant-Verbindung und wähle für Tag-/Nachtregeln eine Sonnenentität. Sichere bei der Umstellung die Konfiguration und stoppe den bisherigen Ablauf für dieselben Lampen.',
      'En Ajustes, comprueba la conexión con Home Assistant y elige una entidad solar para las reglas de día y noche. Si migras, guarda una copia y detén el flujo anterior que controla las mismas luces antes de activar el complemento.'),
  ],
  [
    localized('Zbuduj i przetestuj strefę','Build and test a zone','Zone einrichten und testen','Crear y probar una zona'),
    localized(
      'W Strefach dodaj nazwę, wyjście i źródło obecności. Wyjściem może być lampa lub przełącznik. Sprawdź reakcję po zmianie stanu czujki. Jeśli czujka ma odwróconą polaryzację, zaznacz to przy jej encji. Przy strefie zależnej od kilku sygnałów sprawdź każdy osobno.',
      'In Zones, add a name, an output and a presence source. The output can be a light or a switch. Check the response when the sensor changes, use inversion for reversed sensors, and test each presence source separately.',
      'Lege unter Zonen einen Namen, einen Ausgang und eine Anwesenheitsquelle fest. Licht oder Schalter sind als Ausgang möglich. Prüfe den Zustandswechsel, aktiviere bei Bedarf die Invertierung und teste jede Quelle einzeln.',
      'En Zonas, añade un nombre, una salida y una fuente de presencia. La salida puede ser una luz o un interruptor. Comprueba los cambios del sensor, invierte su lógica si es necesario y prueba cada fuente por separado.'),
  ],
  [
    localized('Podtrzymanie i blokada automatyki','Hold time and automation pause','Nachlaufzeit und Automatikpause','Tiempo de espera y pausa'),
    localized(
      'Czas z encji duration ma pierwszeństwo przed wartością w strefie i domyślną globalną. Encja disabled osobno wstrzymuje automat. Gdy strefa ma disabled, 0 sekund oznacza brak podtrzymania po zaniknięciu sygnałów. Bez disabled ustawienie 0 przełącza strefę w tryb ręczny.',
      'The duration entity overrides the zone value and global default. A disabled entity pauses automation independently. With that entity, zero means switch off after all active signals end. Without it, zero selects manual mode.',
      'Die duration-Entität hat Vorrang vor Zonenwert und globalem Standard. Die disabled-Entität pausiert die Automatik separat. Mit ihr bedeutet null Sekunden keine Nachlaufzeit. Ohne sie schaltet null in den Handbetrieb.',
      'La entidad duration tiene prioridad sobre el valor de la zona y el valor global. La entidad disabled pausa la automatización por separado. Con ella, cero significa apagar cuando terminen las señales activas. Sin ella, cero activa el modo manual.'),
  ],
  [
    localized('Blokady i sterowanie ręczne','Blockers and manual control','Sperren und Handbetrieb','Bloqueos y control manual'),
    localized(
      'Blokada włączania zabrania tylko włączenia. Blokada zmiany stanu zatrzymuje zarówno automatyczne włączanie, jak i gaszenie. W Szybkim sterowaniu nadal możesz użyć przycisków lamp. W edytorze strefy ustaw także zasady po ręcznym zgaszeniu, np. oczekiwanie na otwarcie drzwi.',
      'A switch-on blocker stops automatic switch-on only. A state-change blocker also stops automatic switch-off. Manual controls remain available in Quick controls. The zone editor also lets you require a new door opening after manual switch-off.',
      'Eine Einschaltsperre verhindert nur automatisches Einschalten. Eine Zustandswechselsperre verhindert auch automatisches Ausschalten. Die Schnellsteuerung bleibt nutzbar. Im Zoneneditor kannst du nach manuellem Ausschalten eine neue Türöffnung verlangen.',
      'Un bloqueo de encendido impide solo el encendido automático. Un bloqueo de cambio de estado impide también el apagado automático. Puedes usar los controles rápidos manualmente y exigir una nueva apertura tras apagar la luz a mano.'),
  ],
  [
    localized('Sprawdź, dlaczego automat zadziałał','Understand an automation decision','Automatikentscheidung nachvollziehen','Entender una decisión'),
    localized(
      'Otwórz strefę i porównaj rzeczywisty stan lampy z oczekiwanym. Sprawdź ostatnią zmianę czujki, termin podtrzymania oraz blokady. W Historii strefy wyszukaj decyzję, ręczną zmianę lub błąd komendy. Historia obejmuje ostatnie 50 wpisów od uruchomienia dodatku.',
      'Open a zone and compare actual and expected light states. Check sensor changes, the hold deadline and blockers. In Zone history, search for a decision, a manual action or a command error. History holds the latest 50 entries since the add-on started.',
      'Vergleiche in der Zone tatsächlichen und erwarteten Lichtzustand. Prüfe Sensor, Nachlaufzeit und Sperren. Suche im Verlauf nach einer Entscheidung, einer manuellen Aktion oder einem Befehlsfehler. Der Verlauf enthält bis zu 50 Einträge seit dem Start.',
      'Abre una zona y compara el estado real y el esperado. Revisa cambios del sensor, el fin del tiempo de espera y los bloqueos. Busca decisiones, acciones manuales o errores en el historial, que guarda las últimas 50 entradas desde el arranque.'),
  ],
  [
    localized('Karty i kopie zapasowe','Cards and backups','Karten und Sicherungen','Tarjetas y copias'),
    localized(
      'W Kartach Home Assistant skopiuj pliki, dopisz automatic_lights: do configuration.yaml i uruchom ponownie Home Assistant. Dodaj moduły JavaScript jako zasoby dashboardu, a potem skopiuj YAML karty. W Kopiach i przykładach pobierzesz pełną konfigurację do pliku. Import pełnego pliku zastępuje konfigurację, a przykład z przewodnika otwiera tylko szkic strefy.',
      'In Home Assistant cards, copy the files, add automatic_lights: to configuration.yaml and restart Home Assistant. Register the JavaScript resources and copy the card YAML. Download the full configuration in Backups & examples. A full import replaces the configuration; a guide example opens a zone draft.',
      'Kopiere unter Home-Assistant-Karten die Dateien, ergänze automatic_lights: in configuration.yaml und starte Home Assistant neu. Füge die JavaScript-Ressourcen und das Karten-YAML hinzu. Ein vollständiger Import ersetzt die Konfiguration; ein Beispiel im Leitfaden öffnet einen Zonenentwurf.',
      'En Tarjetas de Home Assistant, copia los archivos, añade automatic_lights: a configuration.yaml y reinicia Home Assistant. Registra los recursos JavaScript y copia el YAML. Una importación completa sustituye la configuración; un ejemplo de la guía abre un borrador de zona.'),
  ],
]

const entity = (domain,id) => domain + '.automatic_lights_example_' + id
const role = (name,domain,id,options = {}) => ({name,id:entity(domain,id),...options})
const group = (name,array) => ({name,id:name,array})
const motion = (id = 'motion',options = {}) => role('Ruch','binary_sensor',id,options)
const contact = (options = {}) => role('Drzwi','binary_sensor','contact',options)
const lamp = (options = {}) => role('output','light','lamp',options)
const block = name => group(name,[role('Mocne światło','light','bright')])

export const scenarios = [
  {
    id:'door',
    title:localized('Światło od otwarcia drzwi','Light on door opening','Licht bei Türöffnung','Luz al abrir la puerta'),
    setup:localized(
      'Przypisz lampę i kontaktron. Ustaw 45 s podtrzymania. Po ręcznym zgaszeniu przy zamkniętych drzwiach następne otwarcie znosi blokadę.',
      'Assign a light and a door contact. Use a 45-second hold. After manual switch-off with the door closed, the next opening clears the lock.',
      'Weise Licht und Türkontakt zu. Nutze 45 Sekunden Nachlauf. Nach manuellem Ausschalten bei geschlossener Tür hebt die nächste Öffnung die Sperre auf.',
      'Asigna una luz y un contacto de puerta. Usa 45 segundos de espera. Tras apagar con la puerta cerrada, la siguiente apertura libera el bloqueo.'),
    test:localized('Otwórz drzwi, zamknij je i sprawdź zgaszenie po 45 s od otwarcia. Zamknięcie samo nie włącza lampy.','Open and close the door, then verify switch-off 45 seconds after opening. Closing does not switch the light on.','Öffne und schließe die Tür. Prüfe das Ausschalten 45 Sekunden nach dem Öffnen. Schließen schaltet das Licht nicht ein.','Abre y cierra la puerta y comprueba el apagado a los 45 segundos desde la apertura. El cierre no enciende la luz.'),
    settings:{duration:45,requireDoorOpeningAfterManualOff:true},
    entities:[lamp(),group('doorOpeningSensors',[contact()])],
  },
  {
    id:'door-no-hold',
    title:localized('Światło tylko przy otwartych drzwiach','Light only while the door is open','Licht nur bei offener Tür','Luz solo con la puerta abierta'),
    setup:localized('Podłącz kontaktron, lampę i pomocnik input_boolean jako disabled. Ustaw 0 s, a pomocnik pozostaw wyłączony.','Connect a contact, a light and an input_boolean as disabled. Set zero seconds and leave the helper off.','Verbinde Türkontakt, Licht und input_boolean als disabled. Stelle null Sekunden ein und lasse den Helfer aus.','Conecta un contacto, una luz y un input_boolean como disabled. Usa cero segundos y deja el ayudante apagado.'),
    test:localized('Otwórz drzwi, odczekaj kilka sekund i zamknij je. Światło pozostaje włączone przez cały czas otwarcia.','Open the door, wait a few seconds, then close it. The light stays on throughout the opening.','Öffne die Tür, warte einige Sekunden und schließe sie. Das Licht bleibt während der Öffnung an.','Abre la puerta, espera unos segundos y ciérrala. La luz permanece encendida mientras está abierta.'),
    settings:{duration:0},
    entities:[lamp(),role('disabled','input_boolean','paused'),group('doorOpeningSensors',[contact()])],
  },
  {
    id:'motion-no-hold',
    title:localized('Ruch bez podtrzymania','Motion with no hold time','Bewegung ohne Nachlauf','Movimiento sin espera'),
    setup:localized('Przypisz czujkę ruchu, lampę i encję disabled. Przy czasie 0 światło podąża za aktywnym sygnałem.','Assign a motion sensor, light and disabled helper. At zero seconds, the light follows the active signal.','Weise Bewegungsmelder, Licht und disabled-Helfer zu. Bei null Sekunden folgt das Licht dem aktiven Signal.','Asigna un sensor de movimiento, una luz y un ayudante disabled. Con cero segundos, la luz sigue la señal activa.'),
    test:localized('Sprawdź przejścia on i off czujki w Home Assistant. Jej własny czas raportowania może opóźniać przejście na off.','Watch the sensor’s on/off transitions in Home Assistant. Its own reporting delay may postpone the off state.','Prüfe die Zustände des Sensors in Home Assistant. Seine eigene Meldeverzögerung kann den Aus-Zustand verzögern.','Comprueba las transiciones on/off del sensor. Su propio retardo puede demorar el estado off.'),
    settings:{duration:0},
    entities:[lamp(),role('disabled','input_boolean','paused'),group('presenceDetectors',[motion()])],
  },
  {
    id:'daylight-blockers',
    title:localized('W dzień, gdy mocne światło obok nie świeci','Daylight only with the brighter light off','Tagsüber bei ausgeschaltetem hellen Licht','De día con la luz potente apagada'),
    setup:localized('Ustaw encję słońca w Ustawieniach. Przypisz ruch i słabszą lampę, a mocne światło dodaj do blokad zmiany stanu. W dzień automat włączy słabszą lampę tylko wtedy, gdy mocne światło jest wyłączone.','Set the sun entity in Settings. Assign a motion sensor and an accent light, then add the brighter light as a state-change blocker. Automatic switch-on requires daylight and the brighter light to be off.','Lege die Sonnenentität fest. Weise Melder und Akzentlicht zu und füge das helle Licht als Zustandswechselsperre hinzu. Automatisches Einschalten setzt Tageslicht und ausgeschaltetes helles Licht voraus.','Configura la entidad solar. Asigna un sensor y una luz tenue y añade la luz potente como bloqueo de cambio de estado. El encendido automático requiere luz diurna y que la luz potente esté apagada.'),
    test:localized('Włącz mocne światło, gdy słabsza lampa już świeci. Automat zostawi jej stan i pozwoli sterować ręcznie, dopóki blokada jest aktywna. Po zgaszeniu mocnej lampy wracają zwykłe reguły obecności. Sam zachód nie gasi lampy.','Turn on the brighter light while the accent light is on. Its state stays unchanged and manual control still works while the blocker is active. When it clears, normal presence rules resume. Sunset alone does not switch off the light.','Schalte das helle Licht ein, während das Akzentlicht brennt. Die Automatik lässt seinen Zustand unverändert und Handbetrieb bleibt möglich. Danach gelten wieder die Anwesenheitsregeln. Der Sonnenuntergang allein schaltet es nicht aus.','Enciende la luz potente mientras la tenue está encendida. La automatización conserva su estado y el control manual sigue disponible. Al quitar el bloqueo, vuelven las reglas de presencia. El atardecer por sí solo no apaga la luz.'),
    settings:{duration:90,enableBySun:false,onlyWhenSunUp:true},
    entities:[lamp(),group('presenceDetectors',[motion()]),block('blockingChangingStateLamps')],
  },
  {
    id:'night-profiles',
    title:localized('Nocne światło z profilem jasności','Night lighting with brightness profiles','Nachtlicht mit Helligkeitsprofilen','Luz nocturna con perfiles de brillo'),
    setup:localized('Podepnij encję słońca i lampę z regulacją jasności. Czujka włącza lampę po zmroku. Profil od 18:00 daje jasność 140, od 23:00 daje 35.','Connect the sun entity and a dimmable light. The sensor switches it on after dark. The profile uses brightness 140 from 18:00 and 35 from 23:00.','Verbinde Sonnenentität und dimmbares Licht. Der Sensor schaltet es nach Einbruch der Dunkelheit ein. Das Profil nutzt ab 18:00 Helligkeit 140 und ab 23:00 Helligkeit 35.','Conecta la entidad solar y una luz regulable. El sensor la enciende al anochecer. El perfil usa brillo 140 desde las 18:00 y 35 desde las 23:00.'),
    test:localized('Przetestuj oba przedziały, zmieniając godziny w edytorze profilu. Ręczne włączenie za dnia pozostaje pod kontrolą użytkownika do zachodu.','Test both periods by adjusting the times in the editor. A light switched on manually during daylight stays under manual control until sunset.','Teste beide Zeiträume, indem du die Uhrzeiten anpasst. Tagsüber manuell eingeschaltetes Licht bleibt bis Sonnenuntergang unter Handsteuerung.','Prueba ambos intervalos ajustando las horas. Una luz encendida a mano durante el día queda bajo control manual hasta el atardecer.'),
    settings:{duration:120,enableBySun:true,onlyWhenSunUp:false,manualControlWhileSun:true},
    entities:[lamp({colorSchedule:[{from:'18:00',color:{brightness:140}},{from:'23:00',color:{brightness:35}}]}),group('presenceDetectors',[motion()])],
  },
  {
    id:'only-off',
    title:localized('Ręczne włączanie, automatyczne gaszenie','Manual switch-on, automatic switch-off','Manuell einschalten, automatisch ausschalten','Encendido manual y apagado automático'),
    setup:localized('Włącz Tylko automatyczne wyłączanie i ustaw 15 minut. Ręczne zapalenie uruchamia podtrzymanie, a ruch je przedłuża.','Enable only automatic switch-off and set 15 minutes. A manual switch-on starts the hold time, and motion extends it.','Aktiviere Nur automatisch ausschalten und setze 15 Minuten. Manuelles Einschalten startet den Nachlauf, Bewegung verlängert ihn.','Activa Solo apagado automático y configura 15 minutos. El encendido manual inicia el tiempo de espera y el movimiento lo prolonga.'),
    test:localized('Wywołaj ruch przy zgaszonej lampie, a potem zapal ją ręcznie. Automat sam jej nie zapali, ale może ją zgasić po ustaniu obecności.','Trigger motion while the light is off, then switch it on manually. Automation will only turn it off once presence ends and the hold expires.','Löse bei ausgeschaltetem Licht Bewegung aus und schalte es dann manuell ein. Die Automatik schaltet es erst nach Ende der Anwesenheit und des Nachlaufs aus.','Provoca movimiento con la luz apagada y luego enciéndela a mano. La automatización la apagará cuando termine la presencia y venza el tiempo.'),
    settings:{duration:900,onlyOff:true,treatManualSwitchOnAsPresenceTrigger:true},
    entities:[lamp(),group('presenceDetectors',[motion()])],
  },
  {
    id:'shared',
    title:localized('Wspólna obecność i powiązane wyjścia','Shared presence and linked outputs','Geteilte Anwesenheit und gekoppelte Ausgänge','Presencia compartida y salidas vinculadas'),
    setup:localized('Wybierz istniejącą strefę z czujką. Dodaj lampę główną i dodatkowy LED. LED działa w trybie tylko wyłączanie i gaśnie także po wyłączeniu lampy głównej.','Choose an existing zone with a sensor. Add a main light and an accent LED. The LED is switch-off only and also switches off when the main light turns off.','Wähle eine vorhandene Zone mit Melder. Ergänze Hauptlicht und LED. Die LED ist nur zum Ausschalten vorgesehen und erlischt auch mit dem Hauptlicht.','Elige una zona existente con sensor. Añade una luz principal y un LED. El LED solo se apaga automáticamente y también se apaga cuando se apaga la luz principal.'),
    test:localized('Wywołaj obecność w strefie źródłowej. Sprawdź, że uruchamia główną lampę, a wyłączenie głównej gasi LED. Po zmianie ID lampy głównej zaktualizuj także pole Wyłącz razem z przy LED.','Trigger presence in the source zone. Verify the main light turns on and switching it off also turns off the LED. If you change the main light ID, update the LED’s linked light field too.','Löse Anwesenheit in der Quellzone aus. Das Hauptlicht sollte angehen und beim Ausschalten auch die LED ausgehen. Aktualisiere bei geänderter Hauptlicht-ID auch die LED-Verknüpfung.','Provoca presencia en la zona de origen y comprueba que enciende la luz principal. Al apagarla, debe apagarse el LED. Si cambias el ID principal, actualiza también el campo vinculado del LED.'),
    settings:{duration:120},
    entities:[group('output',[role('Lampa główna','light','main'),role('LED','light','led',{outputMode:'only_off',turnOffWhen:entity('light','main')})])],
    source:true,
  },
  {
    id:'detector-gate',
    title:localized('Czujka podtrzymuje, ale sama nie zapala','A sensor holds the light without starting it','Ein Sensor hält das Licht, ohne es einzuschalten','Un sensor mantiene la luz sin encenderla'),
    setup:localized('Przypisz czujkę wejściową i pomocniczą. Ruch przy wejściu odblokowuje pomocniczą na 30 s. Gdy bramka jest zamknięta, czujka pomocnicza może podtrzymać już włączoną lampę.','Assign entrance and secondary motion sensors. Entrance motion unlocks the secondary sensor for 30 seconds. When locked, the secondary sensor can still hold an already lit lamp.','Weise Eingangs- und Zweitmelder zu. Bewegung am Eingang entsperrt den Zweitmelder 30 Sekunden lang. Gesperrt kann er ein bereits brennendes Licht weiter halten.','Asigna sensores de entrada y auxiliar. El movimiento en la entrada desbloquea el auxiliar durante 30 segundos. Bloqueado, el auxiliar puede mantener una luz ya encendida.'),
    test:localized('Przy zgaszonej lampie zacznij od czujki pomocniczej, potem uruchom wejściową. Po podmianie ID czujek zaktualizuj je również w bramce w edytorze.','With the light off, trigger the secondary sensor first and then the entrance sensor. After changing sensor IDs, update the same IDs in the gate editor.','Löse bei ausgeschaltetem Licht zuerst den Zweitmelder und dann den Eingangsmelder aus. Ändere Sensor-IDs auch in der Sperrenkonfiguration.','Con la luz apagada, activa primero el sensor auxiliar y después el de entrada. Si cambias los ID de los sensores, actualízalos también en el bloqueo.'),
    settings:{duration:90},
    entities:[lamp(),group('presenceDetectors',[motion('entrance'),motion('secondary')])],
    detectorSwitchOnGates:[{id:'gate.entrance',name:'Bramka wejściowa',triggerId:entity('binary_sensor','entrance'),detectorIds:[entity('binary_sensor','secondary')],unlockSeconds:30}],
  },
]
