import {readFile} from 'node:fs/promises'
import {saveConfiguration} from './configuration.mjs'

const retention = 14 * 86400000
const maxEvents = 12000
const maxPlaybackEvents = 3000
const dayKey = date => [date.getFullYear(),date.getMonth()+1,date.getDate()].map(value => String(value).padStart(2,'0')).join('-')
const isOutput = id => /^(light|switch)\.[a-z0-9_]+$/.test(id)
const binary = state => state === 'on' || state === 'off'
const secondsOfDay = date => date.getHours()*3600 + date.getMinutes()*60 + date.getSeconds()

const backupFormat = 'automatic-lights-simulation-history'
const isTimestamp = at => Number.isSafeInteger(at) && at >= 0 && at <= 8640000000000000
const isRecorded = event => isTimestamp(event?.at) && typeof event.zone === 'string' &&
  typeof event.entity === 'string' && isOutput(event.entity) && binary(event.state)
const isPlayback = event => isTimestamp(event?.at) && typeof event.entity === 'string' &&
  isOutput(event.entity) && binary(event.state) && Array.isArray(event.zones) &&
  event.zones.every(zone => typeof zone === 'string') && ['sent','confirmed','failed'].includes(event.result)

function mergeHistory(current, imported, limit, cutoff, key) {
  const unique = new Map()
  for (const event of [...current, ...imported]) {
    if (event.at >= cutoff) unique.set(JSON.stringify(key(event)),event)
  }
  return [...unique.values()].sort((a,b) => a.at-b.at).slice(-limit)
}

export async function createPresenceSimulation(path, {now, configuration, currentState}) {
  let events = []
  let playback = []
  let problem = null
  try {
    const {events:stored, playback:storedPlayback} = JSON.parse(await readFile(path,'utf8'))
    if (Array.isArray(stored)) events = stored.filter(isRecorded).slice(-maxEvents)
    if (Array.isArray(storedPlayback)) playback = storedPlayback.filter(isPlayback).slice(-maxPlaybackEvents)
  } catch (error) {
    if (error.code !== 'ENOENT') problem = 'Nie udało się odczytać historii symulacji.'
  }
  let outputs = new Map()
  let spec
  let manual = false
  let running = null
  let playbackSession = new AbortController()
  let dirty = false
  let pending
  let write = Promise.resolve()
  let historyVersion = 0
  let attempted
  let profile
  let prunedDay
  let activityRevision = 0
  const excludedZones = new Set()

  function prune() {
    const next = events.filter(event => event.at >= now() - retention).slice(-maxEvents)
    if (next.length !== events.length) { events = next; dirty = true; historyVersion++ }
    const recent = playback.filter(event => event.at >= now() - retention)
    if (recent.length !== playback.length) { playback = recent; dirty = true; activityRevision++ }
  }

  function flush() {
    clearTimeout(pending)
    pending = undefined
    write = write.then(async () => {
      if (!dirty) return
      dirty = false
      try {
        await saveConfiguration(path,{events,playback})
        problem = null
      } catch {
        problem = 'Nie udało się zapisać historii symulacji.'
        dirty = true
      }
    })
    return write
  }

  function scheduleWrite() {
    if (!pending) {
      pending = setTimeout(flush,1500)
      pending.unref()
    }
  }

  function stopPlayback() {
    attempted = undefined
    if (!running) return
    running = null
    playbackSession.abort()
    playbackSession = new AbortController()
  }

  function configure() {
    const config = configuration()
    spec = {recording:true, mode:'replay', ...config.presenceSimulation}
    const selected = spec.zones ? new Set(spec.zones) : null
    outputs = new Map()
    for (const zone of config.zones) {
      if (selected && !selected.has(zone.id)) continue
      const role = zone.entitiesConfig.find(entity => entity.name === 'output')
      for (const {id} of role?.array ?? (role ? [role] : [])) {
        if (!isOutput(id) || id === spec.switchEntity || id === spec.awayEntity) continue
        if (!outputs.has(id)) outputs.set(id,new Set())
        outputs.get(id).add(zone.id)
      }
    }
    const nextProfile = JSON.stringify([spec,[...outputs].map(([id,zones]) => [id,[...zones]])])
    if (profile !== nextProfile) stopPlayback()
    profile = nextProfile
  }

  function eligible(event) {
    return outputs.get(event.entity)?.has(event.zone)
  }

  function available(id) {
    const zones = outputs.get(id)
    if (!zones) return false
    for (const zone of zones) if (!excludedZones.has(zone)) return true
    return false
  }

  function controls(id) {
    return Boolean(running?.outputs.has(id) && available(id))
  }

  function zonesFor(id) {
    return [...(outputs.get(id) ?? [])].filter(zone => !excludedZones.has(zone))
  }

  function recordedDays(today) {
    const days = new Map()
    for (const event of events) {
      if (!eligible(event)) continue
      const day = dayKey(new Date(event.at))
      if (day >= today) continue
      if (!days.has(day)) days.set(day,[])
      days.get(day).push(event)
    }
    return days
  }

  function cycles(history) {
    const started = new Map()
    const result = []
    for (const event of history) {
      if (event.state === 'on') {
        if (!started.has(event.entity)) started.set(event.entity,event)
      } else if (started.has(event.entity)) {
        result.push({on:started.get(event.entity),off:event})
        started.delete(event.entity)
      }
    }
    return result
  }

  function reason(connected) {
    if (!connected) return 'offline'
    if (!(spec.switchEntity ? currentState(spec.switchEntity) === 'on' : manual)) return 'off'
    if (spec.awayEntity && currentState(spec.awayEntity) !== spec.awayState) return 'occupied'
    if (![...outputs.keys()].some(available)) return 'no-zones'
    return null
  }

  function plan(today, date) {
    const days = recordedDays(today)
    const sources = spec.sourceDay ? [spec.sourceDay] : [...days.keys()].sort().reverse()
    for (const source of sources) {
      const completed = cycles(days.get(source) ?? [])
      if (!completed.length) continue
      const variation = spec.mode === 'inspired' ? (Math.floor(Math.random()*21)-10)*60 : 0
      function step(event, cycle) {
        const original = new Date(event.at)
        const seconds = Math.min(86399,Math.max(0,secondsOfDay(original) + variation))
        const at = new Date(date.getFullYear(),date.getMonth(),date.getDate(),0,0,seconds).getTime()
        return {entity:event.entity,state:event.state,at,cycle}
      }
      const steps = completed.flatMap(({on,off}) => {
        const cycle = today + ':' + on.at
        const start = step(on,cycle)
        const end = step(off,cycle)
        return start.at >= date.getTime()-1000 && end.at > start.at ? [start,end] : []
      })
      steps.sort((left,right) => left.at-right.at)
      return {day:today,source,steps,outputs:new Set(completed.map(({on}) => on.entity)),index:0}
    }
    return null
  }

  function tick(connected) {
    const previous = running
    const current = now()
    const date = new Date(current)
    const today = dayKey(date)
    if (prunedDay !== today) {
      prunedDay = today
      prune()
      if (dirty) scheduleWrite()
    }
    if (reason(connected)) {
      stopPlayback()
      return {changed:previous !== running, due:[]}
    }
    const attempt = today + ':' + historyVersion
    if ((!running || running.day !== today) && attempt !== attempted) {
      attempted = attempt
      running = plan(today,date)
      if (running) while (running.index < running.steps.length && running.steps[running.index].at < current-1000) running.index++
    }
    const due = []
    while (running && running.index < running.steps.length && running.steps[running.index].at <= current) {
      const step = running.steps[running.index++]
      if (step.at >= current-30000 && available(step.entity)) due.push(step)
    }
    return {changed:previous !== running, due}
  }

  function record(id, oldState, state) {
    if (!spec.recording || controls(id) || !binary(oldState) || !binary(state) || oldState === state || !outputs.has(id)) return
    events = [...events, ...[...outputs.get(id)].map(zone => ({at:now(),zone,entity:id,state}))]
    historyVersion++
    prune()
    dirty = true
    scheduleWrite()
  }

  function status(connected, includeDays = false) {
    const date = new Date(now())
    const waiting = reason(connected)
    let next
    if (running) {
      for (let index = running.index; index < running.steps.length; index++) {
        const step = running.steps[index]
        if (available(step.entity)) {next = step; break}
      }
    }
    return {
      requested:spec.switchEntity ? currentState(spec.switchEntity) === 'on' : manual,
      phase:waiting ?? (running ? 'running' : 'no-history'),
      source:running?.source ?? null,
      next:next?.at ?? null,
      settings:spec,
      error:problem,
      excludedZones:[...excludedZones],
      activityRevision,
      historyRevision:historyVersion,
      ...(includeDays ? {
        days:[...recordedDays(dayKey(date))].sort(([a],[b]) => b.localeCompare(a))
          .map(([day,history]) => ({day,cycles:cycles(history).length})).filter(item => item.cycles),
        events:events.filter(eligible).length,
      } : {}),
    }
  }

  function history(day) {
    const date = new Date(now())
    const today = dayKey(date)
    const cutoff = date.getTime() - retention
    const recorded = events.filter(event => event.at >= cutoff)
    const execution = playback.filter(event => event.at >= cutoff)
    const days = Array.from({length:14},(_,index) => dayKey(new Date(date.getFullYear(),date.getMonth(),date.getDate()-index,12)))
    const latestDay = recorded.length ? dayKey(new Date(recorded.at(-1).at)) : today
    const selected = days.includes(day) ? day : running ? today : latestDay
    const zones = new Map(configuration().zones.map(zone => [zone.id,zone.name]))
    const rows = new Map()
    function rowFor(zone,entity) {
      const key = zone + ':' + entity
      if (!rows.has(key)) rows.set(key,{
        zone, name:zones.get(zone) ?? zone, entity, events:[], simulation:[],
      })
      return rows.get(key)
    }
    for (const event of recorded) {
      const time = new Date(event.at)
      if (dayKey(time) === selected) rowFor(event.zone,event.entity).events.push({second:secondsOfDay(time),state:event.state})
    }
    for (const event of execution) {
      const time = new Date(event.at)
      if (dayKey(time) !== selected) continue
      for (const zone of event.zones) rowFor(zone,event.entity).simulation.push({second:secondsOfDay(time),state:event.state,result:event.result})
    }
    if (selected === today && running) {
      for (const step of running.steps.slice(running.index)) {
        for (const zone of zonesFor(step.entity)) rowFor(zone,step.entity).simulation.push({
          second:secondsOfDay(new Date(step.at)),state:step.state,result:'planned',
        })
      }
    }
    const latest = execution.slice(-30).reverse().map(event => ({...event,names:event.zones.map(zone => zones.get(zone) ?? zone)}))
    return {days,day:selected,end:selected === today ? secondsOfDay(date) : 86400,rows:[...rows.values()],latest}
  }

  function exportHistory() {
    const cutoff = now() - retention
    return {format:backupFormat,version:1,
      events:events.filter(event => event.at >= cutoff),
      playback:playback.filter(event => event.at >= cutoff)}
  }

  async function importHistory(backup) {
    if (backup?.format !== backupFormat || backup.version !== 1 ||
        !Array.isArray(backup.events) || backup.events.length > maxEvents || !backup.events.every(isRecorded) ||
        !Array.isArray(backup.playback) || backup.playback.length > maxPlaybackEvents || !backup.playback.every(isPlayback) ||
        [...backup.events,...backup.playback].some(event => event.at > now())) {
      throw new Error('Nieprawidłowa kopia historii symulacji.')
    }
    const recorded = backup.events.map(({at,zone,entity,state}) => ({at,zone,entity,state}))
    const executed = backup.playback.map(({at,entity,state,zones,result}) => ({at,entity,state,zones,result}))
    const transaction = write.then(async () => {
      const cutoff = now() - retention
      const merge = () => ({
        events:mergeHistory(events,recorded,maxEvents,cutoff,({at,zone,entity,state}) => [at,zone,entity,state]),
        playback:mergeHistory(playback,executed,maxPlaybackEvents,cutoff,
          ({at,entity,state,zones,result}) => [at,entity,state,[...zones].sort(),result]),
      })
      const before = [events,playback]
      const snapshot = merge()
      try {
        await saveConfiguration(path,snapshot)
      } catch {
        throw Object.assign(new Error('Nie udało się zapisać historii symulacji.'),{status:500})
      }
      const changedDuringSave = events !== before[0] || playback !== before[1]
      const merged = changedDuringSave ? merge() : snapshot
      events = merged.events
      playback = merged.playback
      dirty = changedDuringSave
      if (dirty) scheduleWrite()
      problem = null
      historyVersion++
      activityRevision++
    })
    write = transaction.catch(() => {})
    await transaction
  }

  function logPlayback({entity,state,zones},result) {
    playback = [...playback,{at:now(),entity,state,zones,result}].slice(-maxPlaybackEvents)
    activityRevision++
    dirty = true
    scheduleWrite()
  }

  function setExcluded(zone, excluded) {
    if (excluded) excludedZones.add(zone)
    else excludedZones.delete(zone)
    if (!running) attempted = undefined
  }

  prune()
  if (dirty) scheduleWrite()
  configure()
  return {configure,record,tick,status,stopPlayback,flush,history,exportHistory,importHistory,setExcluded,controls,zonesFor,logPlayback,
    setManual:enabled => { manual = enabled },
    signal:() => playbackSession.signal}
}
