import {scheduledOutputs} from './output-schedule.mjs'
import {AutomaticLights, generateIndexedConfig, publicationFingerprint,
  SCRIPT_COMMAND_EVENT, STATE_CHANGED_EVENT, SUMMARY_KEY, useEntityStates} from './core.mjs'
import {readConfiguration, restoreConfig, saveConfiguration} from './configuration.mjs'
import {durationPresets} from './web/duration-presets.js'
import {createPresenceSimulation} from './presence-simulation.mjs'
import {createVirtualZonePublisher, isVirtualZoneEntity} from './virtual-zones.mjs'

const zoneLogLimit = 50
const pausedEntity = 'automatic_lights.internal_pause'

export async function createRuntime(path, ha, {tickMs = 1000, now = Date.now} = {}) {
  let data = await readConfiguration(path)
  let states = Object.create(null)
  let indexed, engine, summary, connected = false, connectionError = null
  let lastActionError = null, fingerprint
  let stopConnection, stopTimer
  let commands = []
  let scheduled = new Map()
  const scheduleAttempts = new Map()
  const activeOutputs = new Set()
  const simulationReplies = new Map()
  const simulatedOn = new Map()
  let session = new AbortController()
  let writes = Promise.resolve()
  let entityCreation = Promise.resolve()
  const listeners = new Set()
  const zoneLogs = new Map()
  let logVersion = 0
  const memory = new Map()
  const store = {
    get: key => memory.get(key),
    set(key, value) {
      if (value === undefined) memory.delete(key)
      else memory.set(key, value)
    },
  }
  const simulation = await createPresenceSimulation(path + '.presence.json',{
    now, configuration:() => data.config, currentState:id => states[id]?.state,
  })

  const virtualZones = createVirtualZonePublisher(ha,{
    current:id => states[id], remember:updateState, changed:publish,
  })

  function syncVirtualZones(evaluated) {
    if (connected) virtualZones.reconcile({
      definitions:data.config.virtualZones ?? [],summary,states,signal:session.signal,evaluated,
    })
  }

  function zoneControls(zone) {
    const disabled = zone.entitiesConfig.find(item => item.name === 'disabled')
    const duration = zone.entitiesConfig.find(item => item.name === 'duration')
    const disabledState = states[disabled?.id]?.state
    const reading = states[duration?.id]
    const attributes = reading?.attributes ?? {}
    const seconds = Number(reading?.state)
    const controls = {
      disabled:disabled ? ['on','off'].includes(disabledState) ? (disabledState === 'on') !== Boolean(disabled.inversed) : null
        : zone.settings.disabled === true,
      disabledEntity:disabled?.id ?? null,
      disabledInversed:Boolean(disabled?.inversed),
      durationEntity:duration?.id ?? null,
      durationAvailable:!duration || Boolean(reading?.state?.trim() && Number.isFinite(seconds)),
      seconds:duration && reading?.state?.trim() && Number.isFinite(seconds) ? seconds : zone.settings.duration ?? data.config.settings.duration ?? null,
      min:Number.isFinite(attributes.min) ? Math.max(0,attributes.min) : 0,
      max:Number.isFinite(attributes.max) ? attributes.max : null,
      step:Number.isFinite(attributes.step) && attributes.step > 0 ? attributes.step : null,
    }
    return {...controls,presets:durationPresets(zone.durationPresets,controls)}
  }

  function status() {
    return {connected, enabled:data.enabled, revision:data.revision, connectionError,
      widgetsAdminOnly:data.config.widgetsAdminOnly === true,
      outputSchedule:Object.fromEntries(scheduled), lastActionError, summary, logVersion, simulation:simulation.status(connected),
      virtualZones:virtualZones.status(data.config.virtualZones ?? []),
      globalControl:zoneControls(data.config),
      zoneControls:Object.fromEntries(data.config.zones.map(zone => [zone.id,zoneControls(zone)]))}
  }

  function publish(force = false) {
    const current = status()
    const next = JSON.stringify([connected, data.enabled, data.revision, connectionError, lastActionError, logVersion,
      publicationFingerprint(summary), current.zoneControls, current.globalControl, current.simulation, current.virtualZones, current.outputSchedule])
    if (!force && next === fingerprint) return
    fingerprint = next
    for (const listener of listeners) listener(current)
  }

  function appendLog(id, entry) {
    const log = zoneLogs.get(id)
    const at = new Date(now()).toISOString()
    log.entries.push({...entry, at, message:String(entry.message ?? '').slice(0, 500)})
    if (log.entries.length > zoneLogLimit) log.entries.shift()
    logVersion++
  }

  function logDecisions() {
    for (const zone of summary?.zones ?? []) {
      if (!zone.evaluatedThisEvent) continue
      const log = zoneLogs.get(zone.id)
      const outputs = zone.outputs.map(({id, state}) => [id, state])
      const decision = JSON.stringify([zone.code, zone.presence.active, zone.shouldBeOn, outputs,
        zone.lastCommand?.at, zone.lastCommand?.confirmation])
      if (log.decision === decision) continue
      log.decision = decision
      appendLog(zone.id, {kind:'decision', message:zone.reason, code:zone.code,
        entity:zone.trigger?.entityId, outputs})
    }
  }

  function prepare() {
    session.abort()
    session = new AbortController()
    commands = []
    lastActionError = null
    const config = data.enabled ? data.config : {
      ...data.config,
      entitiesConfig: [...data.config.entitiesConfig.filter(item => item.name !== 'disabled'),
        {id:pausedEntity, name:'disabled'}],
    }
    states[pausedEntity] = {state:'on'}
    const ids = new Set(config.zones.map(zone => zone.id))
    for (const id of zoneLogs.keys()) if (!ids.has(id)) zoneLogs.delete(id)
    for (const id of ids) if (!zoneLogs.has(id)) zoneLogs.set(id, {entries:[], decision:null})
    indexed = generateIndexedConfig(config)
    engine = new AutomaticLights(indexed, now, store, zone => {
      const output = zone.entitiesConfig.find(item => item.name === 'output')
      return (output?.array ?? (output ? [output] : [])).some(item => simulation.controls(item.id))
    }, id => scheduled.has(id))
    summary = null
  }

  function clearChangedZones(next) {
    const byId = new Map(next.zones.map(zone => [zone.id, zone]))
    const untouched = data.config.zones
      .filter(zone => JSON.stringify(zone) === JSON.stringify(byId.get(zone.id)))
      .map(zone => 'automaticLights.' + zone.id + '.')
    const previous = data.config.zones.map(zone => 'automaticLights.' + zone.id + '.')
      .sort((a,b) => b.length - a.length)
    const preserved = new Set(untouched)
    for (const key of memory.keys()) {
      if (!preserved.has(previous.find(prefix => key.startsWith(prefix)))) memory.delete(key)
    }
  }

  function sendCommands() {
    while (activeOutputs.size < 4 && commands.length && connected) {
      const index = commands.findIndex(({data: payload}) => !activeOutputs.has(payload.entity_id))
      if (index < 0) return
      const [{action, data: payload, simulated, cycle, scheduledState}] = commands.splice(index, 1)
      const id = payload.entity_id
      if (scheduledState) {
        if (scheduled.get(id) !== scheduledState || states[id]?.state === scheduledState ||
            !['on','off'].includes(states[id]?.state)) continue
        scheduleAttempts.set(id,{state:scheduledState,at:now()})
      } else if (scheduled.has(id) || (simulated ? !simulation.controls(id) : !data.enabled || simulation.controls(id))) continue
      const signal = simulated ? simulation.signal() : session.signal
      const [domain, service] = action.split('.')
      let replay
      if (simulated) {
        if (service === 'turn_on') {
          if (states[id]?.state !== 'off') continue
          simulatedOn.set(id,cycle)
        } else {
          if (simulatedOn.get(id) !== cycle) continue
          simulatedOn.delete(id)
        }
        replay = {entity:id,state:service === 'turn_on' ? 'on' : 'off',zones:simulation.zonesFor(id),until:now()+30000}
        simulationReplies.set(id,replay)
        simulation.logPlayback(replay,'sent')
      }
      activeOutputs.add(id)
      ha.request('services/' + domain + '/' + service, payload, signal).then(() => {
        if (signal.aborted || lastActionError?.entity !== id) return
        lastActionError = null
        publish()
      }, error => {
        if (simulated && simulatedOn.get(id) === cycle) simulatedOn.delete(id)
        if (signal.aborted) return
        if (replay && simulationReplies.get(id) === replay) {
          simulationReplies.delete(id)
          simulation.logPlayback(replay,'failed')
        }
        lastActionError = {action, entity:id, message:error.message, at:new Date(now()).toISOString()}
        for (const zone of summary?.zones ?? []) {
          if (zone.outputs.some(output => output.id === id)) appendLog(zone.id, {kind:'error', entity:id, message:error.message})
        }
        publish()
      }).finally(() => {
        activeOutputs.delete(id)
        sendCommands()
      })
    }
  }

  function syncSchedules() {
    scheduled = connected && data.enabled && zoneControls(data.config).disabled !== true
      ? scheduledOutputs(data.config.outputSchedule ?? [],now()) : new Map()
    for (const id of scheduleAttempts.keys()) {
      if (scheduled.get(id) !== scheduleAttempts.get(id).state || states[id]?.state === scheduled.get(id)) {
        scheduleAttempts.delete(id)
      }
    }
    commands = commands.filter(command => !command.scheduledState && !scheduled.has(command.data.entity_id))
    for (const [id,state] of scheduled) {
      if (!['on','off'].includes(states[id]?.state) || states[id].state === state ||
          activeOutputs.has(id) || now() - (scheduleAttempts.get(id)?.at ?? -Infinity) < 5000) continue
      commands.push({action:id.split('.')[0] + '.turn_' + state, data:{entity_id:id}, scheduledState:state})
    }
    sendCommands()
  }

  function syncSimulation() {
    const {changed,due} = simulation.tick(connected)
    if (changed) commands = commands.filter(({simulated,scheduledState,data:payload}) =>
      scheduledState || (!simulated && !simulation.controls(payload.entity_id)))
    for (const {entity,state,cycle} of due) {
      if (!['on','off'].includes(states[entity]?.state)) continue
      commands.push({action:entity.split('.')[0] + (state === 'on' ? '.turn_on' : '.turn_off'),
        data:{entity_id:entity}, simulated:true, cycle})
    }
    sendCommands()
  }

  function evaluate(operation, sourceEntity) {
    if (!connected) return
    try {
      useEntityStates(states)
      const actions = operation()
      const lastSummary = summary
      summary = store.get(SUMMARY_KEY) ?? null
      if (summary && summary !== lastSummary) {
        const controls = new Map(data.config.zones.map(zone => [zone.id,zoneControls(zone)]))
        summary = {...summary,zones:summary.zones.map(zone => ({...zone,controls:controls.get(zone.id)}))}
        store.set(SUMMARY_KEY,summary)
        logDecisions()
      }
      const evaluated = summary !== lastSummary && sourceEntity && !isVirtualZoneEntity(sourceEntity)
        ? summary?.zones.filter(zone => zone.evaluatedThisEvent).map(zone => zone.id) : undefined
      syncVirtualZones(evaluated)
      if (actions.length && data.enabled) {
        commands.push(...actions.map(command => command.payload))
        void sendCommands()
      }
      publish()
    } catch (error) {
      lastActionError = {message:error.message, at:new Date(now()).toISOString()}
      publish()
    }
  }

  function updateState(id, state) {
    if (state && Date.parse(state.last_updated) < Date.parse(states[id]?.last_updated)) return false
    if (state) states[id] = state
    else delete states[id]
    return true
  }

  function receive(message) {
    if (message?.event_type === SCRIPT_COMMAND_EVENT) {
      const target = message.data?.script_name
      const control = message.data?.payload?.zone_control
      if (target === 'automatic-lights' && control) {
        const zone = data.config.zones.find(item => item.id === control.zone)
        const role = control.disabled !== undefined ? 'disabled' : 'duration'
        if (zone && !zone.entitiesConfig.some(item => item.name === role)) {
          void api.setZoneControl({...control,revision:data.revision}).catch(error => {
            appendLog(zone.id,{kind:'error',message:error.message})
            publish()
          })
        }
        return
      }
      if (!data.enabled || (target !== 'automatic-lights' &&
          (target !== undefined || typeof message.data?.payload?.ignore_sun !== 'boolean'))) return
      evaluate(() => engine.onEvent({topic:SCRIPT_COMMAND_EVENT, payload:message.data}))
      return
    }
    if (message?.event_type !== 'state_changed') return
    const event = message.data
    const id = event?.entity_id
    const before = states[id]?.state
    if (!id || !updateState(id, event.new_state)) return
    syncSchedules()
    const after = event.new_state?.state
    const expected = simulationReplies.get(id)
    const simulated = expected && before !== after && expected.state === after && expected.until >= now()
    if (expected && (simulated || expected.until < now())) simulationReplies.delete(id)
    if (simulated) simulation.logPlayback(expected,'confirmed')
    if (!simulated && !scheduled.has(id)) simulation.record(id,before,after)
    const settings = simulation.status(connected).settings
    if (id === settings.switchEntity || id === settings.awayEntity) {
      syncSimulation()
      evaluate(() => engine.onScheduleEvent())
    }
    if (!indexed.entitiesIndexed.ids.has(id)) return
    evaluate(() => engine.onStateChangedEvent({topic:STATE_CHANGED_EVENT,
      payload:{entity_id:id, event_type:'state_changed', event}, original_msg:message}),id)
  }

  prepare()
  const api = {
    status,
    configuration: () => data,
    simulationStatus: () => simulation.status(connected,true),
    simulationHistory: day => simulation.history(day),
    exportSimulationHistory: () => simulation.exportHistory(),
    async importSimulationHistory(backup) {
      await simulation.importHistory(backup)
      publish()
      return {ok:true}
    },
    setSimulationExclusion({zone,excluded}) {
      if (typeof excluded !== 'boolean' || !data.config.zones.some(item => item.id === zone)) {
        throw new Error('Nieprawidłowe wykluczenie strefy z symulacji.')
      }
      simulation.setExcluded(zone,excluded)
      commands = commands.filter(({simulated,data:payload}) => !simulated || simulation.controls(payload.entity_id))
      for (const id of simulatedOn.keys()) if (!simulation.controls(id)) simulatedOn.delete(id)
      syncSimulation()
      evaluate(() => engine.onScheduleEvent())
      publish()
      return simulation.status(connected,true)
    },
    async setSimulation(enabled) {
      if (typeof enabled !== 'boolean') throw new Error('Nieprawidłowy stan symulacji obecności.')
      const {settings} = simulation.status(connected)
      if (settings.switchEntity) {
        if (!connected || !['on','off'].includes(states[settings.switchEntity]?.state)) {
          throw new Error('Encja sterująca symulacją jest niedostępna.')
        }
        await ha.request('services/' + settings.switchEntity.split('.')[0] + '/' + (enabled ? 'turn_on' : 'turn_off'),
          {entity_id:settings.switchEntity},session.signal)
      } else {
        simulation.setManual(enabled)
        syncSimulation()
        evaluate(() => engine.onScheduleEvent())
        publish()
      }
      return simulation.status(connected,true)
    },
    zoneLog(id) {
      const log = zoneLogs.get(id)
      return log && {limit:zoneLogLimit, version:logVersion, entries:log.entries.slice().reverse()}
    },
    inventory: () => Object.values(states).filter(item => item.entity_id).map(item =>
      ({id:item.entity_id, name:item.attributes?.friendly_name ?? item.entity_id})).sort((a,b) => a.id.localeCompare(b.id)),
    subscribe(listener) {
      listeners.add(listener)
      listener(status())
      return () => listeners.delete(listener)
    },
    start() {
      stopConnection = ha.connect({
        snapshot(readings, timezone) {
          states = Object.assign(Object.create(null), Object.fromEntries(readings.map(state => [state.entity_id,state])))
          states[pausedEntity] = {state:'on'}
          if (timezone) {
            try { new Intl.DateTimeFormat('en', {timeZone:timezone}); process.env.TZ = timezone } catch {}
          }
          connected = true
          connectionError = null
          syncSchedules()
          syncSimulation()
          evaluate(() => engine.onInit())
          publish(true)
        },
        event:receive,
        connection(live, problem) {
          connected = live
          connectionError = problem
          session.abort()
          session = new AbortController()
          commands = []
          if (!live) simulation.stopPlayback()
          syncSchedules()
          publish(true)
        },
      }, SCRIPT_COMMAND_EVENT)
      stopTimer = setInterval(() => {
        syncSchedules()
        syncSimulation()
        if (connected && data.config.zones.length) evaluate(() => engine.onScheduleEvent())
        else {syncVirtualZones();publish()}
      }, tickMs)
      stopTimer.unref()
    },
    update({revision, enabled, config}) {
      const result = writes.then(async () => {
        if (revision !== data.revision) {
          const error = new Error('Konfiguracja została zmieniona. Odśwież panel przed zapisem.')
          error.status = 409
          throw error
        }
        if (typeof enabled !== 'boolean') throw new Error('Brak stanu automatyki.')
        const next = {enabled, revision:revision + 1, config:restoreConfig(config)}
        await saveConfiguration(path, next)
        clearChangedZones(next.config)
        data = next
        simulation.configure()
        prepare()
        syncSchedules()
        syncSimulation()
        evaluate(() => engine.onInit())
        publish(true)
        return data
      })
      writes = result.catch(() => {})
      return result
    },
    createEntity({role, name, zone}) {
      const result = entityCreation.then(async () => {
        if (!connected) throw new Error('Brak połączenia z Home Assistant')
        if (role === 'sunStatus') {
          const known = Object.keys(states).filter(id => id.startsWith('sun.'))
          if (known.includes('sun.sun')) return {entity:'sun.sun'}
          if (known.length === 1) return {entity:known[0]}
          if (known.length > 1) throw new Error('Wybierz istniejącą encję słońca.')
          const flow = await ha.request('config/config_entries/flow',{handler:'sun'},session.signal)
          if (flow.type !== 'form' || flow.step_id !== 'user' || typeof flow.flow_id !== 'string') {
            throw new Error('Dodaj lub włącz integrację Słońce w Home Assistant.')
          }
          const created = await ha.request('config/config_entries/flow/' + encodeURIComponent(flow.flow_id),{},session.signal)
          if (created.type !== 'create_entry') throw new Error('Dodaj lub włącz integrację Słońce w Home Assistant.')
          const readings = await ha.request('states',undefined,session.signal)
          const sun = readings.find(item => item.entity_id === 'sun.sun') ?? readings.find(item => item.entity_id.startsWith('sun.'))
          if (!sun) throw new Error('Dodaj lub włącz integrację Słońce w Home Assistant.')
          return {entity:sun.entity_id}
        }
        if (!['disabled','duration','simulation'].includes(role) || typeof name !== 'string' || !name.trim() || name.length > 100) {
          throw new Error('Podaj nazwę pomocnika (maks. 100 znaków).')
        }
        const label = name.trim()
        const normalized = value => String(value ?? '').normalize('NFKD').replace(/\p{Mark}/gu,'')
          .toLowerCase().replaceAll('ł','l').replace(/[^a-z0-9]+/g,'_').replace(/^_+|_+$/g,'')
        const id = normalized(label)
        const domain = role === 'duration' ? 'input_number' : 'input_boolean'
        const [helpers, registry] = await Promise.all([ha.call(domain + '/list'),ha.call('config/entity_registry/list')])
        const expected = domain + '.' + id
        if (!id || Object.hasOwn(states,expected) || helpers.some(item => item.id === id || normalized(item.name) === id) ||
            registry.some(item => item.entity_id === expected || (item.platform === domain && normalized(item.name || item.original_name) === id))) {
          throw new Error('Pomocnik o tej nazwie już istnieje. Wybierz inną nazwę lub podepnij istniejącą encję.')
        }
        const owner = zone == null ? data.config : data.config.zones.find(item => item.id === zone)
        const seconds = Math.round(owner?.settings.duration ?? data.config.settings.duration ?? 120)
        const fields = role === 'duration' ? {min:0,max:Math.max(3600,seconds),step:1,mode:'box',unit_of_measurement:'s'} : {}
        const created = await ha.call(domain + '/create',{name:label,...fields})
        const updated = await ha.call('config/entity_registry/list')
        const previousIds = new Set(registry.map(item => item.entity_id))
        const candidates = updated.filter(item => item.platform === domain && item.entity_id.startsWith(domain + '.') &&
          !previousIds.has(item.entity_id))
        const matches = candidates.filter(item => normalized(item.name || item.original_name) === id)
        const entity = candidates.find(item => item.unique_id && item.unique_id === created.id)?.entity_id ??
          candidates.find(item => item.entity_id === domain + '.' + created.id)?.entity_id ??
          (matches.length === 1 ? matches[0].entity_id : undefined)
        if (!entity) throw new Error('Pomocnik został utworzony, ale Home Assistant nie zwrócił jego encji.')
        if (role === 'duration' || (role === 'disabled' && owner?.settings.disabled === true)) {
          const service = role === 'duration' ? 'set_value' : 'turn_on'
          const payload = role === 'duration' ? {entity_id:entity,value:seconds} : {entity_id:entity}
          await ha.request('services/' + domain + '/' + service,payload,session.signal)
        }
        return {entity}
      })
      entityCreation = result.catch(() => {})
      return result
    },
    async setWidgetControl({zone, revision, disabled, duration, admin}) {
      const current = data.config.zones.find(item => item.id === zone)
      const role = disabled !== undefined ? 'disabled' : 'duration'
      // Helpers must be changed through the user's own HA service call.
      if (!connected || !current || revision !== data.revision ||
          (data.config.widgetsAdminOnly && admin !== true) ||
          current.entitiesConfig.some(item => item.name === role)) {
        throw new Error('Zone control unavailable')
      }
      await this.setZoneControl({zone, revision, disabled, duration})
    },
    async setZoneControl({zone:id, disabled, duration, revision}) {
      const zone = id == null ? data.config : data.config.zones.find(item => item.id === id)
      if (!zone) throw new Error('Nie znaleziono strefy')
      if ((disabled !== undefined) === (duration !== undefined) ||
          (id == null && disabled === undefined) ||
          (disabled !== undefined && typeof disabled !== 'boolean') ||
          (duration !== undefined && (!Number.isFinite(duration) || duration < 0))) {
        throw new Error('Nieprawidłowe ustawienie strefy.')
      }
      const controls = zoneControls(zone)
      const role = disabled !== undefined ? 'disabled' : 'duration'
      const helper = zone.entitiesConfig.find(item => item.name === role)
      if (!helper) {
        const config = structuredClone(data.config)
        const target = id == null ? config : config.zones.find(item => item.id === id)
        target.settings[role] = disabled ?? duration
        return this.update({revision, enabled:data.enabled, config})
      }
      const {id:entity, inversed} = helper
      const domain = entity.split('.')[0]
      if (!connected || (role === 'disabled' ? controls.disabled === null || !['input_boolean','switch'].includes(domain)
          : !controls.durationAvailable || !['input_number','number'].includes(domain))) {
        throw new Error('Pomocnik strefy jest niedostępny.')
      }
      if (role === 'disabled') {
        const on = disabled !== Boolean(inversed)
        await ha.request('services/' + domain + '/' + (on ? 'turn_on' : 'turn_off'), {entity_id:entity}, session.signal)
      } else {
        const steps = controls.step ? (duration - controls.min) / controls.step : 0
        if (duration < controls.min || (controls.max !== null && duration > controls.max) ||
            Math.abs(steps - Math.round(steps)) > 1e-8) throw new Error('Czas nie pasuje do zakresu lub kroku pomocnika.')
        await ha.request('services/' + domain + '/set_value', {entity_id:entity,value:duration}, session.signal)
      }
      return null
    },
    async control({zone, entity, on}) {
      const config = data.config.zones.find(item => item.id === zone)
      const output = config?.entitiesConfig.find(item => item.name === 'output')
      if (!output || !(output.array ?? [output]).some(item => item.id === entity) || typeof on !== 'boolean') {
        throw new Error('Wybierz lampę skonfigurowaną w tej strefie.')
      }
      if (scheduled.has(entity)) throw new Error('Harmonogram steruje tym wyjściem.')
      if (!connected || !['on','off'].includes(states[entity]?.state)) throw new Error('Lampa jest niedostępna.')
      const domain = entity.split('.')[0]
      await ha.request('services/' + domain + '/' + (on ? 'turn_on' : 'turn_off'), {entity_id:entity}, session.signal)
      if (zoneLogs.has(zone)) {
        appendLog(zone, {kind:'manual', entity, message:on ? 'Ręczne włączenie lampy' : 'Ręczne wyłączenie lampy'})
        publish()
      }
    },
    async stop() {
      connected = false
      simulation.stopPlayback()
      session.abort()
      stopConnection?.()
      clearInterval(stopTimer)
      await writes
      await simulation.flush()
      await virtualZones.flush()
    },
  }
  return api
}
