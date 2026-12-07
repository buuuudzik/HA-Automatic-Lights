# Automatic Lights

[English](README.md) · [Polski](README.pl.md) · **Deutsch** · [Español](README.es.md)

[![App-Repository zu My Home Assistant hinzufügen](https://my.home-assistant.io/badges/supervisor_add_addon_repository.svg)](https://my.home-assistant.io/redirect/supervisor_add_addon_repository/?repository_url=https%3A%2F%2Fgithub.com%2Fbuuuudzik%2FHA-Automatic-Lights)

[![Buy me a coffee](https://img.shields.io/badge/Buy%20me%20a%20coffee-FFDD00?style=for-the-badge&logo=buymeacoffee&logoColor=black)](https://buymeacoffee.com/buuuudzik)

**Automatische Beleuchtung mit nachvollziehbaren Entscheidungen.** Automatic Lights ist ein Home-Assistant-Add-on, das Licht anhand von Bewegung, Anwesenheit, Türen und Tageslicht steuert. Jede Zone hat ihre eigenen Regeln. Im Panel siehst du die Sensormeldungen, den vorgesehenen Ausschaltzeitpunkt und die Bedingungen, die einen Befehl blockieren.

![Zonenübersicht mit Anwesenheit, Lichtzustand und letztem Befehl](screenshots/zones.png)

## Beispiele für Automatisierungen

| Szenario | Verhalten |
| --- | --- |
| **Licht bei Türöffnung** | Ein Türkontakt schaltet das Licht ein. Stelle eine Nachlaufzeit ein oder nutze mit separater `disabled`-Entität null Sekunden, damit das Licht beim Schließen ausgeht. |
| **Akzentlicht neben einer helleren Lampe** | Das Akzentlicht schaltet sich tagsüber ein, wenn die hellere Lampe aus ist. Schaltet sich diese ein, bleibt das Akzentlicht in seinem aktuellen Zustand und von Hand steuerbar. |
| **Sanftes Nachtlicht** | Bewegung schaltet das Licht nach Einbruch der Dunkelheit ein. Abends kann es heller und nachts schwächer leuchten. |
| **Manuell einschalten, automatisch ausschalten** | Du schaltest das Licht ein. Die Automatik kann es nach Ende der Anwesenheit und Ablauf der Nachlaufzeit ausschalten. |
| **Geteilte Anwesenheit** | Ein Melder in einer Zone kann das Licht in einer anderen Zone eingeschaltet halten. Ausgänge derselben Zone können unterschiedliche Modi verwenden. |

## Erste Schritte

1. Klicke auf **App-Repository hinzufügen** und bestätige in Home Assistant.
2. Installiere **Automatic Lights** aus dem App-Store, starte die App und öffne die Weboberfläche.
3. Wähle im **Leitfaden** ein Szenario und klicke auf **Zone aus Beispiel erstellen**. Ersetze die Beispiel-IDs durch deine Licht- und Sensorentitäten, prüfe die Regeln und speichere die Zone.
4. Aktiviere die Automatik unter **Einstellungen** und teste eine Zone. Bei einem Wechsel von Node-RED stoppe zuerst den bisherigen Ablauf für dieselben Lampen.

Bei einer neuen Installation und nach dem Wiederherstellen einer Konfiguration ist die Automatik zunächst pausiert. Das Panel und der Leitfaden sind auf Deutsch, Englisch, Polnisch und Spanisch verfügbar. Standardmäßig übernimmt das Panel die Sprache von Home Assistant.

### Leitfaden und Beispiele

Der Leitfaden erklärt Einrichtung, Tests und Fehlersuche. Für acht Szenarien gibt es Anleitungen und einen Test. Ein Beispiel öffnet einen Zonenentwurf neben den vorhandenen Zonen. In den **Einstellungen** kannst du Konfiguration und Simulationsverlauf sichern oder wiederherstellen und eine Node-RED-Konfiguration importieren. Ein vollständiger Import ersetzt die aktuelle Konfiguration.

![Leitfaden mit Beleuchtungsszenarien und Aktionen zum Erstellen von Zonenentwürfen](screenshots/guide.png)

## Steuerung und Diagnose

Im **Dashboard** siehst du alle Zonen und kannst Lampen manuell schalten. Über **Ändern** kannst du die Automatik einer Zone pausieren oder ihre Nachlaufzeit ändern. Filter helfen, eingeschaltete oder nicht verfügbare Lampen zu finden. Manuelles Schalten bleibt auch bei pausierter Automatik möglich.

![Dashboard mit Lichtzuständen, Automatikstatus und aktuellen Nachlaufzeiten](screenshots/quick.png)

Unter **Zonen** kannst du die aktuelle Entscheidung, Sensormeldungen und Sperren prüfen. Der Zonenverlauf enthält die letzten 50 Entscheidungen, manuellen Befehle und Fehler seit dem Start. Der Editor bietet pro Lampe Steuermodus, Farbe und Zeitplan. Erweiterte Regeln wie Meldersperren findest du im vollständigen JSON der Zone.

![Zoneneditor mit Licht-, Farb- und Helligkeitseinstellungen und eigener Sensorgruppe](screenshots/editor.png)

Eine `duration`-Entität hat Vorrang vor den Zonen- und globalen Einstellungen. Mit konfigurierter `disabled`-Entität bedeutet `0` **keine Nachlaufzeit**. Ohne sie pausiert `0` die Automatik der Zone.

## Anwesenheitssimulation

Wähle die aufzuzeichnenden Zonen. Das Add-on speichert Schaltvorgänge bis zu 14 Tage lokal. Nach einem vollständigen Zyklus an einem früheren Tag kannst du die ursprünglichen Uhrzeiten wiedergeben oder den Tagesplan um bis zu zehn Minuten verschieben. Starte die Simulation im Panel oder über eine Entität wie `input_boolean.anwesenheitssimulation`.

Eine optionale Abwesenheitsentität erlaubt es, auf einen leeren Haushalt zu warten, etwa beim Zustand `not_home`. Das Diagramm zeigt Aufzeichnungen, geplante Aktionen und bestätigte Schaltvorgänge. Wähle einen Tag, filtere Zonen oder schließe eine Zone vorübergehend von der Wiedergabe aus, während sie weiter aufgezeichnet wird. Beginne mit Lampen, die auch unabhängig von Bewegung genutzt werden, etwa im Wohnzimmer.

![Diagramm des Lichtverlaufs mit Zonenfiltern und bestätigten Simulationsaktionen](screenshots/simulation.png)

## Karten für das Home-Assistant-Dashboard

1. Installiere unter **Widgets** die Karten- und Integrationsdateien.
2. Starte Home Assistant nach der Installation der Integrationsdateien einmal neu. Bestätige unter **Einstellungen → Geräte & Dienste** die entdeckte Integration **Automatic Lights**. Alternativ: **Integration hinzufügen → Automatic Lights**. YAML und Zugangsdaten sind nicht erforderlich. Bestehende YAML-Konfiguration wird automatisch importiert; der alte Eintrag kann danach manuell entfernt werden. Konten ohne Administratorrechte sehen Zonen mit lesbaren Lampen; die vollständige Diagnose ist Administratoren vorbehalten.
3. Der Installer registriert die drei JavaScript-Module automatisch und aktualisiert ihre versionierten URLs ohne Duplikate. Aktualisiere das Dashboard und füge das Karten-YAML aus dem Panel oder einem Beispiel ein. Für YAML-verwaltete Ressourcen oder Registrierungsfehler gibt es **Manuelle Ressourceneinrichtung**. Dashboard-Layouts werden nicht verändert.

Die **Karte für die Anwesenheitssimulation** zeigt den Status, den Aufzeichnungstag und den nächsten Schaltvorgang. Administratoren können die Simulation ein- und ausschalten. Prüfe nach dem Update den Tab für Dashboard-Karten. Starte Home Assistant Core neu, wenn die Integration neu geladen werden muss.

```yaml
type: custom:automatic-lights-simulation
```

![Vorschau der Widgets für Zone, Zonenübersicht und Anwesenheitssimulation](screenshots/cards.png)

Die **Zonenübersicht** zeigt Zustand, Filter und Diagnose. Mit `max_height` kannst du optional die Höhe in Pixeln begrenzen.

```yaml
type: custom:automatic-lights
max_height: 600
```

Mit der **Zonenkarte** steuerst du einzelne Lampen oder alle Ausgänge. Lasse `zone_id` und `light_entity` weg, um alle Zonen mit Suchfeld anzuzeigen.

```yaml
type: custom:automatic-light-zone
zone_id: zone.przedpokoj
```

Das Add-on aktualisiert installierte Kartendateien beim Start. Installiere sie nach Updates im Panel erneut, um die Ressourcen-URLs automatisch zu aktualisieren, und lade das Dashboard neu. Bei Fehlern prüfe die Verbindung und wiederhole die Installation oder verwende die manuelle Anleitung.

## Beispieldateien und lokale Entwicklung

- [Flur](automatic_lights/examples/basic.json) — Bewegung, Türkontakt und zwei Helligkeitsprofile.
- [Küche und Esszimmer](automatic_lights/examples/shared-presence.json) — geteilte Anwesenheit und mehrere Ausgänge.

Starte das Panel lokal mit Node.js 24:

```sh
cd automatic_lights
npm ci
npm run build
AUTOMATIC_LIGHTS_DEV=1 node server.mjs
```

Das lokale Panel erreichst du unter `http://127.0.0.1:8099`. Nutze `AUTOMATIC_LIGHTS_CORE` und `SUPERVISOR_TOKEN` zum Verbinden einer Testinstanz. In Home Assistant nutzt das Add-on Ingress und WebSocket. Die Steuerlogik stammt aus Automatic Lights 1.42 für Node-RED.
