import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import test from 'node:test'
import {AutomaticLights,generateIndexedConfig,useEntityStates} from '../core.mjs'

for (const grouped of [false,true]) {
  test(`${grouped?'grouped':'single'} output works with and without motion confirmation`,async()=>{
    const base = Date.parse('2026-12-06T18:00:00Z')
    const config = JSON.parse(await readFile(new URL('../examples/basic.json',import.meta.url)))
    const zone = config.zones[0]
    zone.settings.requireDoorOpeningAfterManualOff = false
    const output = zone.entitiesConfig.find(entity=>entity.name==='output')
    if (grouped) zone.entitiesConfig[zone.entitiesConfig.indexOf(output)] = {name:'output',array:[output]}
    const detector = zone.entitiesConfig.find(entity=>entity.name==='presenceDetectors').array[0]
    const state = (value,at) => ({state:value,attributes:{},last_changed:new Date(at).toISOString()})
    useEntityStates({
      [output.id]:state('off',base-120000),
      [detector.id]:state('on',base),
      'sun.sun':state('below_horizon',base-120000),
      'binary_sensor.drzwi_wejsciowe':state('off',base-120000),
    })

    let now = base
    const normal = new AutomaticLights(generateIndexedConfig(config),()=>now)
    assert.deepEqual(normal.onInit().map(command=>command.payload.data.entity_id),[output.id])

    output.motionConfirmation = {continuousSeconds:60,repeatSeconds:60,gapSeconds:5}
    const delayed = new AutomaticLights(generateIndexedConfig(config),()=>now)
    assert.deepEqual(delayed.onInit(),[])
    now += 60_000
    assert.deepEqual(delayed.onScheduleEvent().map(command=>command.payload.data.entity_id),[output.id])
  })
}

test('hold-only detectors can confirm motion but cannot start a new window',async()=>{
  const base = Date.parse('2026-12-06T18:00:00Z')
  const config = JSON.parse(await readFile(new URL('../examples/basic.json',import.meta.url)))
  const zone = config.zones[0]
  zone.settings.requireDoorOpeningAfterManualOff = false
  zone.settings.duration = 0.1
  const output = zone.entitiesConfig.find(entity=>entity.name==='output')
  const detectors = zone.entitiesConfig.find(entity=>entity.name==='presenceDetectors').array
  const starter = detectors[0].id
  const holder = 'binary_sensor.hall_hold'
  detectors.push({id:holder,name:'Holder',canSwitchOn:false})
  for (const holdDetectorIds of ['all',[holder]]) {
    output.motionConfirmation = {detectorId:starter,holdDetectorIds,continuousSeconds:30,repeatSeconds:30,gapSeconds:5}
    let now = base
    const engine = new AutomaticLights(generateIndexedConfig(config),()=>now)
    function tick(seconds,start,hold) {
      now = base+seconds*1000
      const state = (value,at) => ({state:value,attributes:{},last_changed:new Date(at).toISOString()})
      useEntityStates({
        [output.id]:state('off',base-60_000),
        [starter]:state(start,base),
        [holder]:state(hold,now),
        'sun.sun':state('below_horizon',base-120_000),
        'binary_sensor.drzwi_wejsciowe':state('off',base-120_000),
      })
      return engine.onScheduleEvent().map(command=>command.payload.data.entity_id)
    }
    assert.deepEqual(tick(0,'off','on'),[])
    assert.deepEqual(tick(40,'off','on'),[])
    assert.deepEqual(tick(50,'on','off'),[])
    assert.deepEqual(tick(60,'off','on'),[])
    assert.deepEqual(tick(79,'off','on'),[])
    assert.deepEqual(tick(80,'off','on'),[output.id])
    assert.deepEqual(tick(100,'off','off'),[])
    assert.deepEqual(tick(105,'off','on'),[output.id])
    assert.deepEqual(tick(110,'off','off'),[])
    assert.deepEqual(tick(116,'off','on'),[output.id])
    assert.deepEqual(tick(120,'off','off'),[])
    assert.deepEqual(tick(151,'off','on'),[])
    assert.deepEqual(tick(190,'off','on'),[])
  }
})
