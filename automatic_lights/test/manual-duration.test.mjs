import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {AutomaticLights,generateIndexedConfig,useEntityStates,STATE_CHANGED_EVENT} from '../core.mjs'
import {restoreConfig} from '../configuration.mjs'

for (const [sun,seconds] of [['above_horizon',300],['below_horizon',120],['unknown',900]]) {
  test('manual hold in an off-only zone with sun ' + sun,async () => {
    const config = restoreConfig(JSON.parse(await readFile(new URL('../examples/basic.json',import.meta.url))))
    const zone = config.zones[0]
    zone.settings = {onlyOff:true,treatManualSwitchOnAsPresenceTrigger:true,manualDaySeconds:300,manualNightSeconds:120}
    zone.entitiesConfig.push({name:'duration',id:'input_number.duration'})
    const id = zone.entitiesConfig.find(item => item.name === 'output').id
    let now = Date.parse('2026-12-06T12:00:00Z')
    const state = value => ({state:value,attributes:{},last_changed:new Date(now).toISOString()})
    const states = {[id]:state('off'),'sun.sun':state(sun),'input_number.duration':state('900')}
    useEntityStates(states)
    const engine = new AutomaticLights(generateIndexedConfig(config),()=>now)
    assert.deepEqual(engine.onInit(),[])
    const event = {old_state:states[id],new_state:state('on'),entity_id:id}
    states[id] = event.new_state
    useEntityStates(states)
    assert.deepEqual(engine.onStateChangedEvent({topic:STATE_CHANGED_EVENT,
      payload:{entity_id:id,event_type:'state_changed',event}}),[])
    states['sun.sun'] = state('below_horizon')
    now += seconds*1000 - 1
    assert.deepEqual(engine.onScheduleEvent(),[])
    now++
    assert.deepEqual(engine.onScheduleEvent().map(c=>c.payload.data.entity_id),[id])
  })
}
