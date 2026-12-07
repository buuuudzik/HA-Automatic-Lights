// Card-picker metadata is read outside the card instance, before hass is assigned.
// Resolve it lazily so language changes do not leave cached Polish descriptions.
export const cardMetadata = {
  'automatic-light-zone': {
    name:['Automatic Light Zone','Automatic Light Zone','Automatic Light Zone','Automatic Light Zone'],
    description:[
      'Light status, zone automation controls and hold-time shortcuts',
      'Stan światła, sterowanie automatyką strefy i skróty czasu podtrzymania',
      'Lichtstatus, Steuerung der Zonenautomatik und Nachlaufzeit-Vorgaben',
      'Estado de la luz, controles de automatización de zona y tiempos predefinidos',
    ],
  },
  'automatic-lights': {
    name:['Automatic Lights','Automatyczne światła','Automatic Lights','Automatic Lights'],
    description:[
      'Zone status, automation decisions, sensors, doors and external changes',
      'Stan stref, decyzje automatu, czujki, drzwi i zmiany zewnętrzne',
      'Zonenstatus, Automatikentscheidungen, Sensoren, Türen und externe Änderungen',
      'Estado de zonas, decisiones de automatización, sensores, puertas y cambios externos',
    ],
  },
  'automatic-lights-simulation': {
    name:['Automatic Lights: Presence simulation','Automatic Lights: Symulacja obecności',
      'Automatic Lights: Anwesenheitssimulation','Automatic Lights: Simulación de presencia'],
    description:[
      'View presence simulation status and start or stop playback.',
      'Sprawdź stan symulacji obecności oraz rozpocznij lub zatrzymaj odtwarzanie.',
      'Status der Anwesenheitssimulation anzeigen und Wiedergabe starten oder stoppen.',
      'Ver el estado de la simulación de presencia e iniciar o detener la reproducción.',
    ],
  },
};

export function metadataText(type, field, language) {
  const index = {en:0,pl:1,de:2,es:3}[language?.toLowerCase().split(/[-_]/)[0]] ?? 0;
  return cardMetadata[type][field][index];
}

export function registerCardMetadata(type) {
  const language = () => document.querySelector('home-assistant')?.hass?.locale?.language
    ?? document.querySelector('home-assistant')?.hass?.language
    ?? document.documentElement.lang;
  window.customCards ??= [];
  window.customCards.push({
    type,
    get name() { return metadataText(type, 'name', language()); },
    get description() { return metadataText(type, 'description', language()); },
  });
}
