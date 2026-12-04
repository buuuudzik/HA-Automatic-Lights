const prefix = 'binary_sensor.automatic_lights_'
const owner = 'automatic_lights_virtual_zone'
const conditions = new Set(['present','absent','lights_on','lights_off','automation_on','automation_off'])

export const virtualZoneEntity = id => prefix + id
const owned = state => state?.attributes?.[owner] === true
export const isVirtualZoneEntity = id => id.startsWith(prefix)

export function validateVirtualZones(zones) {
  function validRule(rule, depth = 0) {
    if (!rule || depth > 8) return false
    if (rule.op === 'and' || rule.op === 'or') {
      return Array.isArray(rule.rules) && rule.rules.length > 0 && rule.rules.length <= 20 &&
        rule.rules.every(child => validRule(child,depth + 1))
    }
    return !('rules' in Object(rule)) && !('op' in Object(rule)) && typeof rule.zone === 'string' && /^[a-zA-Z0-9_.-]+$/.test(rule.zone) && conditions.has(rule.condition)
  }
  if (!Array.isArray(zones) || zones.length > 50) return false
  return new Set(zones.map(zone => zone?.id)).size === zones.length && zones.every(zone =>
    typeof zone?.id === 'string' && /^[a-z0-9_]{1,60}$/.test(zone.id) &&
    typeof zone.name === 'string' && zone.name.trim() && zone.name.length <= 100 &&
    typeof zone.forceUpdate === 'boolean' && validRule(zone.rule))
}

function resultOf(rule, zones) {
  if (rule.rules) {
    const values = rule.rules.map(child => resultOf(child,zones))
    const decisive = rule.op === 'or'
    return values.includes(decisive) ? decisive : values.includes(null) ? null : !decisive
  }
  const zone = zones.get(rule.zone)
  if (!zone) return null
  let value
  switch (rule.condition) {
    case 'present': case 'absent':
      value = zone.presence?.active
      break
    case 'lights_on': case 'lights_off':
      value = zone.outputs?.some(output => output.state === 'on') ? true :
        zone.outputs?.length && zone.outputs.every(output => output.state === 'off') ? false : null
      break
    case 'automation_on': case 'automation_off':
      value = zone.automationEnabled
      break
  }
  if (typeof value !== 'boolean') return null
  return ['absent','lights_off','automation_off'].includes(rule.condition) ? !value : value
}

const matchesZone = (rule, ids) => rule.rules ? rule.rules.some(child => matchesZone(child,ids)) : ids.has(rule.zone)

export function createVirtualZonePublisher(ha, {current, remember, changed}) {
  const pending = new Map()
  const forced = new Set()
  const errors = new Map()

  function reconcile({definitions, summary, states, signal, evaluated = []}) {
    const zones = new Map((summary?.zones ?? []).map(zone => [zone.id,zone]))
    const updated = new Set(evaluated)
    const expected = new Set(definitions.map(({id}) => virtualZoneEntity(id)))

    function send(entity, operation) {
      if (pending.has(entity)) return
      const task = operation().catch(error => {
        if (!signal.aborted) errors.set(entity,error.message)
      }).finally(() => {
        pending.delete(entity)
        changed()
      })
      pending.set(entity,task)
    }

    for (const definition of definitions) {
      const entity = virtualZoneEntity(definition.id)
      if (definition.forceUpdate && matchesZone(definition.rule,updated)) forced.add(entity)
      if (!definition.forceUpdate) forced.delete(entity)
      if (pending.has(entity)) continue
      const previous = states[entity]
      if (previous && !owned(previous)) {
        errors.set(entity,'Encja o tym identyfikatorze już istnieje w Home Assistant.')
        continue
      }
      const result = resultOf(definition.rule,zones)
      const state = result === null ? 'unavailable' : result ? 'on' : 'off'
      if (!forced.has(entity) && previous?.state === state &&
          previous.attributes.friendly_name === definition.name && !errors.has(entity)) continue
      const forceUpdate = forced.delete(entity)
      send(entity,async () => {
        try {
          const reading = await ha.request('states/' + entity,{state,force_update:forceUpdate,
            attributes:{friendly_name:definition.name,[owner]:true}},signal)
          if (!signal.aborted) {
            remember(entity,reading)
            errors.delete(entity)
          }
        } catch (error) {
          if (forceUpdate && !signal.aborted) forced.add(entity)
          throw error
        }
      })
    }

    for (const [entity, state] of Object.entries(states)) {
      if (!isVirtualZoneEntity(entity) || !owned(state) || expected.has(entity)) continue
      send(entity,async () => {
        await ha.removeState(entity,signal)
        if (!signal.aborted && current(entity) === state) remember(entity,null)
      })
    }

    for (const entity of errors.keys()) if (!expected.has(entity)) errors.delete(entity)
    for (const entity of forced) if (!expected.has(entity)) forced.delete(entity)
  }

  return {reconcile,
    status: definitions => definitions.map(({id}) => {
      const entity = virtualZoneEntity(id)
      const state = current(entity)
      return {id,state:owned(state) ? state.state : null,error:errors.get(entity) ?? null}
    }),
    flush: () => Promise.all(pending.values()),
  }
}
