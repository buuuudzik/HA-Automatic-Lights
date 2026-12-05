import {LitElement, css, html, nothing} from 'lit';
import {LiveDiagnostics} from './live-diagnostics.mjs';

const messages = {
  en: {
    title: 'Presence simulation', running: 'Replaying', off: 'Off', occupied: 'Waiting for an empty home',
    'no-zones': 'No lights available', 'no-history': 'Waiting for recorded cycles', offline: 'Unavailable',
    source: 'Source day', next: 'Next switch', enable: 'Enable simulation', disable: 'Disable simulation',
    unavailable: 'Waiting for Automatic Lights', failure: 'Could not change simulation state.',
  },
  pl: {
    title: 'Symulacja obecności', running: 'Odtwarzanie', off: 'Wyłączona', occupied: 'Oczekiwanie na pusty dom',
    'no-zones': 'Brak dostępnych lamp', 'no-history': 'Oczekiwanie na nagrane cykle', offline: 'Niedostępna',
    source: 'Dzień z historii', next: 'Następne przełączenie', enable: 'Włącz symulację', disable: 'Wyłącz symulację',
    unavailable: 'Oczekiwanie na Automatic Lights', failure: 'Nie udało się zmienić stanu symulacji.',
  },
  de: {
    title: 'Anwesenheitssimulation', running: 'Wiedergabe', off: 'Aus', occupied: 'Wartet auf ein leeres Haus',
    'no-zones': 'Keine Lampen verfügbar', 'no-history': 'Wartet auf aufgezeichnete Schaltzyklen', offline: 'Nicht verfügbar',
    source: 'Aufzeichnungstag', next: 'Nächster Schaltvorgang', enable: 'Simulation einschalten', disable: 'Simulation ausschalten',
    unavailable: 'Wartet auf Automatic Lights', failure: 'Der Simulationsstatus konnte nicht geändert werden.',
  },
  es: {
    title: 'Simulación de presencia', running: 'Reproduciendo', off: 'Desactivada', occupied: 'Esperando a que la casa esté vacía',
    'no-zones': 'No hay luces disponibles', 'no-history': 'Esperando ciclos grabados', offline: 'No disponible',
    source: 'Día de origen', next: 'Próximo cambio', enable: 'Activar simulación', disable: 'Desactivar simulación',
    unavailable: 'Esperando a Automatic Lights', failure: 'No se pudo cambiar el estado de la simulación.',
  },
};

class AutomaticLightsSimulation extends LitElement {
  static properties = {hass: {}, config: {state: true}, pending: {state: true}, error: {state: true}};

  live = new LiveDiagnostics(this);

  static getStubConfig() { return {}; }

  setConfig(config) { this.config = config; }

  getCardSize() { return 3; }

  async toggle(enabled) {
    this.pending = true;
    this.error = false;
    try {
      await this.hass.callWS({type: 'automatic_lights/set_simulation', enabled});
    } catch {
      this.error = true;
    } finally {
      this.pending = false;
    }
  }

  render() {
    const locale = this.hass?.locale?.language ?? this.hass?.language ?? 'en';
    const labels = messages[locale.split('-')[0]] ?? messages.en;
    const state = this.live.summary?.simulation;
    const source = state?.source && new Intl.DateTimeFormat(locale, {
      dateStyle: 'medium', timeZone: 'UTC',
    }).format(new Date(state.source + 'T12:00:00Z'));
    const next = state?.next != null && new Intl.DateTimeFormat(locale, {
      timeStyle: 'short', timeZone: this.hass?.config?.time_zone,
    }).format(state.next);
    return html`
      <ha-card>
        <div class="card">
          <h2><ha-icon icon="mdi:home-clock-outline" aria-hidden="true"></ha-icon>${this.config?.title || labels.title}</h2>
          <p role="status" class=${state?.phase === 'running' ? 'running' : ''}>
            ${state ? labels[state.phase] ?? labels.offline : this.live.error || labels.unavailable}
          </p>
          ${source || next ? html`<dl>
            ${source ? html`<dt>${labels.source}</dt><dd>${source}</dd>` : nothing}
            ${next ? html`<dt>${labels.next}</dt><dd>${next}</dd>` : nothing}
          </dl>` : nothing}
          ${state && this.hass?.user?.is_admin && this.hass?.callWS ? html`
            <button type="button" ?disabled=${this.pending || state.phase === 'offline'}
              @click=${() => this.toggle(!state.requested)}>
              ${state.requested ? labels.disable : labels.enable}
            </button>` : nothing}
          ${this.error ? html`<p class="error" role="alert">${labels.failure}</p>` : nothing}
        </div>
      </ha-card>`;
  }

  static styles = css`
    .card { padding: 16px; }
    h2 { display: flex; align-items: center; gap: 8px; margin: 0; font-size: 1.15rem; }
    h2 ha-icon { color: var(--primary-color, #0277bd); }
    p { margin: 8px 0; color: var(--secondary-text-color); }
    .running { color: var(--success-color, #188038); }
    .error { color: var(--error-color, #b3261e); }
    dl { display: grid; grid-template-columns: 1fr auto; gap: 4px 12px; margin: 12px 0; }
    dd { margin: 0; }
    button { min-height: 44px; margin-top: 4px; padding: 6px 12px; font: inherit; color: var(--primary-text-color);
      background: var(--secondary-background-color, #eee); border: 1px solid var(--divider-color, #ccc);
      border-radius: 8px; cursor: pointer; }
    button:disabled { opacity: .6; cursor: default; }
    button:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; }
  `;
}

customElements.define('automatic-lights-simulation', AutomaticLightsSimulation);
window.customCards ??= [];
window.customCards.push({
  type: 'automatic-lights-simulation',
  name: 'Automatic Lights: Presence simulation',
  description: 'View presence simulation status and start or stop playback.',
});
