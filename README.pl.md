# Automatic Lights

[English](README.md) · **Polski** · [Deutsch](README.de.md) · [Español](README.es.md)

[![Dodaj repozytorium aplikacji do My Home Assistant](https://my.home-assistant.io/badges/supervisor_add_addon_repository.svg)](https://my.home-assistant.io/redirect/supervisor_add_addon_repository/?repository_url=https%3A%2F%2Fgithub.com%2Fbuuuudzik%2FHA-Automatic-Lights)

[![Buy me a coffee](https://img.shields.io/badge/Buy%20me%20a%20coffee-FFDD00?style=for-the-badge&logo=buymeacoffee&logoColor=black)](https://buymeacoffee.com/buuuudzik)

**Automatyczne oświetlenie, którego decyzje możesz sprawdzić.** Automatic Lights to dodatek do Home Assistanta, który steruje lampami na podstawie ruchu, obecności, drzwi i pory dnia. Każda strefa ma własne reguły. W panelu zobaczysz, co wykryła czujka, kiedy światło powinno zgasnąć i która blokada wstrzymała polecenie.

![Panel Automatic Lights z podglądem strefy, obecności, lampy i ostatniego polecenia](screenshots/zones.png)

## Co możesz zautomatyzować

| Scenariusz | Zachowanie |
| --- | --- |
| **Światło od otwarcia drzwi** | Kontaktron zapala lampę. Możesz ustawić czas podtrzymania albo, przy osobnej encji blokady i czasie 0 s, gasić po zamknięciu drzwi. |
| **Dyskretne światło obok mocnej lampy** | Słabsza lampa włącza się automatycznie za dnia, kiedy mocna lampa obok jest zgaszona. Po włączeniu mocnej lampy automat zachowuje bieżący stan słabszej, którą nadal możesz obsługiwać ręcznie. |
| **Delikatne światło w nocy** | Po zmroku czujka włącza lampę. Harmonogram może ustawić większą jasność wieczorem i niższą w środku nocy. |
| **Ręcznie zapal, automatycznie zgaś** | Lampę włączasz samodzielnie. Automat może ją zgasić po ustaniu obecności i upływie ustawionego czasu. |
| **Wspólna obecność** | Czujka w jednej strefie może podtrzymywać światło w drugiej. Wyjścia tej samej strefy mogą mieć osobne tryby, np. główna lampa działa automatycznie, a dodatkowy LED tylko automatycznie gaśnie. |

## Strefy wirtualne

W panelu **Strefy wirtualne** połącz warunki obecności, stanu lamp lub automatyki w zagnieżdżone grupy AND i OR. Zapisanie reguły tworzy encję `binary_sensor.automatic_lights_<id>`. Opcja publikacji przy aktualizacji strefy pozwala przesłać do Home Assistant również wynik, który się nie zmienił.

![Strefa wirtualna z zagnieżdżonymi grupami AND i OR](screenshots/virtual-zones.png)

## Pierwsze uruchomienie

Dodatek działa w **Home Assistant OS** i instalacjach z Supervisorem.

1. Kliknij **Dodaj repozytorium aplikacji** i potwierdź w Home Assistant.
2. Zainstaluj **Automatic Lights** ze sklepu aplikacji, uruchom i wybierz **Otwórz interfejs WWW**.
3. W **Przewodniku** wybierz scenariusz i kliknij **Utwórz strefę z przykładu**. Podmień przykładowe identyfikatory lamp i czujników, sprawdź reguły i zapisz strefę.
4. W **Ustawieniach** włącz automatykę i przetestuj jedną strefę. Jeśli migrujesz z Node-RED, najpierw zatrzymaj poprzedni flow sterujący tymi samymi lampami.

Nowa instalacja i konfiguracja przywrócona z kopii zaczynają z wstrzymaną automatyką. W panelu i przewodniku dostępne są polski, angielski, niemiecki i hiszpański. Domyślnie panel dopasowuje język do Home Assistanta.

### Przewodnik i przykłady

Przewodnik zawiera instrukcję uruchomienia, testowania i diagnozowania stref oraz osiem gotowych scenariuszy. Każdy opisuje konfigurację i podpowiada, co sprawdzić po jej zapisaniu. Otwarcie przykładu tworzy szkic nowej strefy obok istniejących. W **Ustawieniach** możesz pobrać lub przywrócić kopie konfiguracji i historii symulacji oraz zaimportować konfigurację Node-RED. Przewodnik zawiera też przykłady pełnej konfiguracji. Import pełnego pliku zastępuje bieżącą konfigurację.

![Przewodnik ze scenariuszami i przyciskami tworzenia stref z przykładów](screenshots/guide.png)

![Kopie konfiguracji i historii symulacji w Ustawieniach](screenshots/settings.png)

## Obsługa i diagnostyka

W zakładce **Dashboard** zobaczysz stan wszystkich stref i ręcznie przełączysz lampy. Rozwiń **Zmień** w strefie, aby wstrzymać automatykę lub zmienić czas świecenia. Filtry pomagają znaleźć włączone lampy lub niedostępne encje. Ręczne przełączniki działają również przy wstrzymanej automatyce.

![Dashboard ze stanem lamp, automatyki i aktualnym czasem świecenia](screenshots/quick.png)

W zakładce **Strefy** sprawdzisz bieżącą decyzję, stan czujników i blokady. **Historia strefy** pokazuje ostatnie 50 decyzji, ręcznych poleceń i błędów od uruchomienia dodatku. Edytor umożliwia ustawienie osobnych trybów, kolorów i harmonogramów dla lamp. Bardziej zaawansowane reguły, takie jak bramki czujników, możesz zmieniać w pełnym JSON-ie strefy.

![Edytor strefy z ustawieniami lampy, koloru, jasności i osobną grupą czujników](screenshots/editor.png)

Czas z encji `duration` ma pierwszeństwo przed wartością ustawioną w strefie i domyślną wartością globalną. Przy skonfigurowanej encji `disabled` wartość `0` oznacza **bez podtrzymania**. Bez tej encji wartość `0` wstrzymuje automatykę strefy.

## Harmonogram wyjść

W zakładce **Harmonogram** wybierz lampę, przełącznik lub pomocnik logiczny i ustaw **Włącz na stałe** albo **Wyłącz na stałe**. Zaznacz dni tygodnia i opcjonalnie podaj godziny oraz datę początkową lub końcową. Puste godziny oznaczają całą dobę. Harmonogram korzysta ze strefy czasowej Home Assistant, a przedział przez północ należy do dnia, w którym się zaczyna.

Gdy reguły się nakładają, obowiązuje najniższa pasująca reguła na liście. Aby automatycznie gasić światło po upływie godzin włączenia, umieść całodobową regułę **Wyłącz na stałe** nad regułą **Włącz na stałe**. Poza pasującymi regułami wyjście wraca do zwykłego sterowania. Wstrzymanie automatyki wstrzymuje też harmonogram. Kopia konfiguracji zawiera reguły harmonogramu.

## Symulacja obecności

Wybierz strefy do nagrywania. Dodatek zapisuje lokalnie momenty włączenia i wyłączenia lamp przez maksymalnie 14 dni. Po zebraniu pełnego cyklu z poprzedniego dnia możesz odtworzyć go o tych samych porach lub przesunąć dzienny plan o maksymalnie 10 minut. Symulację włączysz w panelu albo własną encją, np. `input_boolean.symulacja_obecnosci`.

Opcjonalna encja nieobecności pozwala uzależnić odtwarzanie od stanu pustego domu, np. `not_home`. Na wykresie wybierzesz dzień i strefy oraz sprawdzisz nagrania, zaplanowane przełączenia i potwierdzone działania symulacji. Strefę możesz tymczasowo wykluczyć z odtwarzania i nadal nagrywać jej przełączenia. Przy wyborze stref warto zacząć od świateł używanych też bez ruchu, np. lampy w salonie.

![Wykres nagranej historii oświetlenia z filtrami stref i potwierdzonymi przełączeniami symulacji](screenshots/simulation.png)

## Karty na dashboardzie Home Assistanta

1. W panelu **Widżety** zainstaluj pliki kart i integracji.
2. Kliknij **Dopisz do configuration.yaml** lub ręcznie dodaj `automatic_lights:` na głównym poziomie pliku. Zrestartuj Home Assistant, aby włączyć integrację. Ta jednorazowa konfiguracja udostępnia kartom dane przez WebSocket. Konta bez uprawnień administratora widzą strefy i lampy zgodnie ze swoimi uprawnieniami w Home Assistant. Szczegółowa diagnostyka i sterowanie symulacją są dostępne dla administratorów.
3. Dodaj podane adresy z sekcji **Zasoby** jako moduły JavaScript. Następnie wklej YAML wygenerowany w panelu lub użyj jednego z przykładów poniżej.

**Karta symulacji obecności** pokazuje stan odtwarzania, dzień nagrania i godzinę następnego przełączenia. Administrator może włączyć lub wyłączyć symulację. Po aktualizacji sprawdź zakładkę **Widżety**. Pokazuje stan plików oraz wersji integracji wczytanej przez Core. Jeśli wymaga wczytania, zrestartuj Home Assistant Core.

```yaml
type: custom:automatic-lights-simulation
```

![Podgląd widżetów strefy, przeglądu stref i symulacji obecności](screenshots/cards.png)

**Przegląd stref** pokazuje stan, filtry i diagnostykę. Opcjonalny `max_height` w pikselach ogranicza wysokość karty.

```yaml
type: custom:automatic-lights
max_height: 600
```

**Karta strefy** daje sterowanie pojedynczą lampą lub wszystkimi wyjściami naraz. Jeśli pominiesz `zone_id` i `light_entity`, pojawią się wszystkie strefy w przewijanej liście z wyszukiwarką.

```yaml
type: custom:automatic-light-zone
zone_id: zone.przedpokoj
```

Dodaj `mini: true` w konfiguracji karty strefy albo całego systemu. Wiersz pokazuje nazwę strefy, do dwóch lamp lub przełączników, blokadę automatyki i czas świecenia. Kliknij czas, aby otworzyć wybór w osobnym oknie. Dostępność sterowania zależy od uprawnień użytkownika Home Assistant.

Dodaj `show-output-names: true` obok `mini: true`, aby pokazać małe podpisy pod ikonami lamp i przełączników.

Na urządzeniu obsługiwanym głównie dotykiem ustaw `scrollbar: true` w karcie systemu lub liście stref, aby pokazać przeciągany pasek. Przesunięcie palcem po treści karty przewija dashboard. Limit ustawisz przez `max_height` w pikselach. Domyślnie pasek dotykowy korzysta z limitu 320 px. Na komputerze działa natywne przewijanie.

Dodatek instaluje nowe pliki kart przy starcie. Po odświeżeniu dashboard pobiera bieżącą wersję pod tymi samymi adresami. Jeśli zasoby nadal mają końcówkę `?v=…`, podmień ich adresy jednorazowo na stałe adresy z zakładki **Widżety**, a potem odśwież dashboard. Każdy zasób karty zarejestruj tylko raz.

## Pliki i uruchomienie lokalne

- [Przykładowy przedpokój](automatic_lights/examples/basic.json) — ruch, kontaktron i dwa profile jasności.
- [Przykładowa kuchnia i jadalnia](automatic_lights/examples/shared-presence.json) — współdzielona obecność i wiele wyjść.

Panel uruchomisz lokalnie z Node.js 24:

```sh
cd automatic_lights
npm ci
npm run build
AUTOMATIC_LIGHTS_DEV=1 node server.mjs
```

Panel lokalny jest dostępny pod `http://127.0.0.1:8099`. Aby połączyć go z instancją testową, użyj zmiennych `AUTOMATIC_LIGHTS_CORE` i `SUPERVISOR_TOKEN`. Dodatek w Home Assistant korzysta z Ingress i połączenia WebSocket z Home Assistantem. Silnik wywodzi się z Automatic Lights 1.42 dla Node-RED.
