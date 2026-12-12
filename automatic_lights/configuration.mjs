import {validateOutputSchedule} from './output-schedule.mjs'
import {readFile, mkdir, rename, writeFile} from 'node:fs/promises'
import {dirname} from 'node:path'
import {validateVirtualZones} from './virtual-zones.mjs'

const entityId = /^[a-z0-9_]+\.[a-z0-9_]+$/
const key = /^[a-zA-Z0-9_.-]+$/
const reserved = new Set(['constructor', 'prototype', '__proto__'])
const record = value => Boolean(value && typeof value === 'object' && !Array.isArray(value))
const names = (value, label) => {
  if (typeof value !== 'string' || !key.test(value) || reserved.has(value)) throw new Error('Niepoprawny identyfikator: ' + label)
}
function ensure(condition, label) {
  if (!condition) throw new Error('Niepoprawna konfiguracja: ' + label)
}
const seconds = value => Number.isFinite(value) && value >= 0
const flag = value => typeof value === 'boolean'
const unique = (values, get) => new Set(values.map(get)).size === values.length

function settings(value, label) {
  ensure(record(value), label)
  for (const [name, setting] of Object.entries(value)) {
    if (['disabled', 'logging', 'canSwitchOnWhenUnlocked', 'enableBySun', 'onlyWhenSunUp', 'onlyOff', 'manualControlWhileSun',
      'turnOffAtSunrise', 'requireDoorOpeningAfterManualOff', 'treatManualSwitchOnAsPresenceTrigger'].includes(name)) ensure(flag(setting), label + '.' + name)
    if (name === 'forceTemporarilyDisabled') ensure(flag(setting) || seconds(setting), label + '.' + name)
    if (name === 'duration' || name.endsWith('Seconds')) ensure(seconds(setting), label + '.' + name)
  }
}

function color(value, label) {
  ensure(record(value), label)
  if ('brightness' in value) ensure(Number.isInteger(value.brightness) && value.brightness >= 0 && value.brightness <= 255, label + '.brightness')
  if ('color_temp_kelvin' in value) ensure(value.color_temp_kelvin === 'max' ||
    Number.isInteger(value.color_temp_kelvin) && value.color_temp_kelvin > 0, label + '.color_temp_kelvin')
  for (const [name, maxima] of Object.entries({rgb_color:[255,255,255], hs_color:[360,100], hsv_color:[360,100]})) {
    if (!(name in value)) continue
    const values = value[name]
    ensure(Array.isArray(values) && values.length === maxima.length &&
      values.every((number, i) => seconds(number) && number <= maxima[i] && (name !== 'rgb_color' || Number.isInteger(number))), label + '.' + name)
  }
}

function entities(list, label, grouped = true) {
  ensure(Array.isArray(list) && list.length <= 250, label)
  if (grouped) ensure(unique(list, item => item?.name), label + ' — powtórzona rola encji')
  for (const item of list) {
    ensure(record(item) && typeof item.name === 'string' && item.name.length > 0, label + ' — nazwa encji')
    const field = label + '.' + item.name
    if (grouped) names(item.name, field)
    if ('array' in item) {
      ensure(grouped && ['output','presenceDetectors','doorOpeningSensors','temporaryDisableResetLamps',
        'blockingChangingStateLamps','blockingSwitchingOnLamps'].includes(item.name), field + ' — lista encji')
      entities(item.array, field, false)
      continue
    }
    ensure(typeof item.id === 'string' && entityId.test(item.id), field + ' — ID encji')
    if ('motionConfirmation' in item) {
      const rule = item.motionConfirmation
      ensure(record(rule) && ['continuousSeconds','repeatSeconds','gapSeconds'].every(name =>
        seconds(rule[name]) && rule[name] <= 3600) && rule.continuousSeconds > 0 &&
        (!rule.detectorId || typeof rule.detectorId === 'string' && entityId.test(rule.detectorId)) &&
        (rule.holdDetectorIds === undefined || rule.holdDetectorIds === 'all' ||
          Array.isArray(rule.holdDetectorIds) && rule.holdDetectorIds.length <= 250 &&
          unique(rule.holdDetectorIds,value=>value) && rule.holdDetectorIds.every(id=>typeof id==='string' && entityId.test(id))),
        field + '.motionConfirmation')
    }
    if ('canSwitchOn' in item) ensure(flag(item.canSwitchOn), field + '.canSwitchOn')
    if ('inversed' in item) ensure(flag(item.inversed), field + '.inversed')
    for (const name of ['duration', 'staleSeconds']) if (name in item) ensure(seconds(item[name]), field + '.' + name)
    if ('outputMode' in item) ensure(['auto','only_on','only_off'].includes(item.outputMode), field + '.outputMode')
    if ('turnOffWhen' in item) ensure(typeof item.turnOffWhen === 'string' && entityId.test(item.turnOffWhen), field + '.turnOffWhen')
    if ('color' in item) color(item.color, field + '.color')
    if ('colorSchedule' in item) {
      ensure(Array.isArray(item.colorSchedule) && item.colorSchedule.length <= 96, field + '.colorSchedule')
      for (const entry of item.colorSchedule) {
        ensure(record(entry) && /^([01]\d|2[0-3]):[0-5]\d$/.test(entry.from), field + '.colorSchedule.from')
        color(entry.color, field + '.colorSchedule.color')
      }
    }
  }
}

export function validateConfig(config) {
  ensure(record(config) && typeof config.version === 'string', 'version')
  settings(config.settings, 'settings')
  if ('outputSchedule' in config) validateOutputSchedule(config.outputSchedule)
  if ('widgetsAdminOnly' in config) ensure(typeof config.widgetsAdminOnly === 'boolean', 'widgetsAdminOnly')
  entities(config.entitiesConfig, 'entitiesConfig')
  ensure(record(config.timeTriggersIndex), 'timeTriggersIndex')
  ensure(Array.isArray(config.zones) && config.zones.length <= 200 && unique(config.zones, zone => zone?.id), 'zones')
  const ids = new Set(config.zones.map(zone => zone?.id))
  if ('virtualZones' in config) ensure(validateVirtualZones(config.virtualZones), 'virtualZones')
  if ('presenceSimulation' in config) {
    const simulation = config.presenceSimulation
    ensure(record(simulation), 'presenceSimulation')
    if ('recording' in simulation) ensure(flag(simulation.recording), 'presenceSimulation.recording')
    if ('mode' in simulation) ensure(['replay','inspired'].includes(simulation.mode), 'presenceSimulation.mode')
    if ('zones' in simulation) ensure(Array.isArray(simulation.zones) && unique(simulation.zones, id => id) &&
      simulation.zones.every(id => typeof id === 'string' && key.test(id) && !reserved.has(id)), 'presenceSimulation.zones')
    if ('switchEntity' in simulation) ensure(typeof simulation.switchEntity === 'string' &&
      /^(input_boolean|switch)\.[a-z0-9_]+$/.test(simulation.switchEntity), 'presenceSimulation.switchEntity')
    if ('awayEntity' in simulation) ensure(typeof simulation.awayEntity === 'string' && entityId.test(simulation.awayEntity) &&
      typeof simulation.awayState === 'string' && simulation.awayState.trim().length > 0 &&
      simulation.awayState.length <= 100 && !['unknown','unavailable'].includes(simulation.awayState), 'presenceSimulation.awayEntity')
    if ('sourceDay' in simulation) ensure(typeof simulation.sourceDay === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(simulation.sourceDay), 'presenceSimulation.sourceDay')
  }
  for (const zone of config.zones) {
    ensure(record(zone) && typeof zone.name === 'string' && zone.name.trim(), 'nazwa strefy')
    names(zone.id, zone.name)
    settings(zone.settings, zone.id + '.settings')
    if ('durationPresets' in zone) {
      const values = zone.durationPresets
      ensure(values === false || (Array.isArray(values) && values.length <= 20 && values.every(seconds) && unique(values, value => value)),
        zone.id + '.durationPresets — podaj do 20 unikalnych czasów w sekundach')
    }
    entities(zone.entitiesConfig, zone.id + '.entitiesConfig')
    const output = zone.entitiesConfig.find(entity => entity.name === 'output')
    const lamps = output?.array ?? (output ? [output] : [])
    const byId = new Map(lamps.map(lamp => [lamp.id,lamp]))
    for (const lamp of lamps) {
      if (!('turnOffWhenOn' in lamp)) continue
      const visited = new Set([lamp.id])
      let target = lamp.turnOffWhenOn
      do {
        ensure(typeof target === 'string' && byId.has(target) && !visited.has(target), zone.id + '.turnOffWhenOn')
        visited.add(target)
        target = byId.get(target).turnOffWhenOn
      } while (target !== undefined)
    }
    if ('presenceFromZones' in zone) {
      ensure(Array.isArray(zone.presenceFromZones) && zone.presenceFromZones.every(id => ids.has(id) && id !== zone.id), zone.id + '.presenceFromZones')
    }
    for (const field of zone.entitiesConfig) {
      for (const door of field.array ?? [field]) {
        if ('presenceFromZone' in door) ensure(ids.has(door.presenceFromZone), zone.id + '.presenceFromZone')
      }
    }
    if ('detectorSwitchOnGates' in zone) {
      ensure(Array.isArray(zone.detectorSwitchOnGates) && unique(zone.detectorSwitchOnGates, gate => gate?.id), zone.id + '.detectorSwitchOnGates')
      for (const gate of zone.detectorSwitchOnGates) {
        ensure(record(gate) && typeof gate.name === 'string' && typeof gate.triggerId === 'string' &&
          entityId.test(gate.triggerId) && seconds(gate.unlockSeconds) &&
          (!('resetAfterOutputOffSeconds' in gate) || seconds(gate.resetAfterOutputOffSeconds)) &&
          Array.isArray(gate.detectorIds) && gate.detectorIds.every(id => typeof id === 'string' && entityId.test(id)), zone.id + '.detectorSwitchOnGates')
        names(gate.id, zone.id + '.detectorSwitchOnGates')
      }
    }
  }
  const entitiesConfig = config.entitiesConfig.filter(entity => entity.name !== 'state')
  return {...config, entitiesConfig}
}

export const emptyConfig = () => ({version:'1', settings:{}, entitiesConfig:[], zones:[], timeTriggersIndex:{}})

export async function readConfiguration(path) {
  try {
    const data = JSON.parse(await readFile(path, 'utf8'))
    return {config:validateConfig(data.config), enabled:Boolean(data.enabled), revision:data.revision ?? 0}
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    return {config:emptyConfig(), enabled:false, revision:0}
  }
}

export async function saveConfiguration(path, data) {
  await mkdir(dirname(path), {recursive:true, mode:0o700})
  await writeFile(path + '.tmp', JSON.stringify(data, null, 2) + '\n', {mode:0o600})
  await rename(path + '.tmp', path)
}

export function restoreConfig(input) {
  if (!record(input)) throw new Error('Wybierz prawidłowy plik JSON.')
  if (input.format === 'automatic-lights') {
    ensure(input.version === 1, 'wersja kopii zapasowej')
    return validateConfig(input.config)
  }
  return validateConfig(input)
}
