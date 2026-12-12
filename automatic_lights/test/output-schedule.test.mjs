import assert from 'node:assert/strict'
import {mkdtemp, readFile, rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import test from 'node:test'
import {scheduledOutputs, validateOutputSchedule} from '../output-schedule.mjs'
import {createRuntime} from '../runtime.mjs'

const entity = 'switch.outdoor'
const dailyOff = {entity,state:'off',enabled:true,days:[0,1,2,3,4,5,6]}
const overnight = {...dailyOff,state:'on',days:[6],from:'2026-12-12',until:'2026-12-12',start:'22:00',end:'02:00'}

test('A dated overnight rule uses its starting day and overrides an all-day rule', () => {
  const rules = [dailyOff,overnight]
  validateOutputSchedule(rules)
  const stateAt = (day,hour,minute=0) => scheduledOutputs(rules,new Date(2026,11,day,hour,minute)).get(entity)
  assert.equal(stateAt(12,21,59),'off')
  assert.equal(stateAt(12,22),'on')
  assert.equal(stateAt(13,1,59),'on')
  assert.equal(stateAt(13,2),'off')
  assert.equal(stateAt(19,22),'off')
  assert.throws(() => validateOutputSchedule([{...overnight,from:'2026-02-30'}]))
  assert.throws(() => validateOutputSchedule([{...overnight,end:overnight.start}]))
})

test('Runtime schedules one output while presence automation controls another output in the same zone', async t => {
  const dir = await mkdtemp(join(tmpdir(),'automatic-lights-schedule-'))
  t.after(() => rm(dir,{recursive:true,force:true}))
  const config = JSON.parse(await readFile(new URL('../examples/basic.json',import.meta.url)))
  const zone = config.zones[0]
  zone.settings.requireDoorOpeningAfterManualOff = false
  const output = zone.entitiesConfig.find(item => item.name === 'output')
  const scheduled = {...output,id:entity,name:'Outdoor'}
  zone.entitiesConfig[zone.entitiesConfig.indexOf(output)] = {name:'output',array:[output,scheduled]}
  const detector = zone.entitiesConfig.find(item => item.name === 'presenceDetectors').array[0]
  config.outputSchedule = [dailyOff]
  let connection
  const requests = []
  const ha = {
    connect(callbacks) {connection = callbacks; return () => {}},
    async request(service,{entity_id}) {requests.push([service,entity_id])},
  }
  const timestamp = Date.parse('2026-12-12T21:00:00Z')
  const reading = (id,state,offset=0) => ({entity_id:id,state,attributes:{},
    last_changed:new Date(timestamp + offset).toISOString()})
  const runtime = await createRuntime(join(dir,'config.json'),ha,{now:() => timestamp,tickMs:60_000})
  t.after(() => runtime.stop())
  await runtime.update({revision:0,enabled:true,config})
  runtime.start()
  connection.snapshot([reading(output.id,'off',-120_000),reading(entity,'on',-120_000),
    reading(detector.id,'on'),reading('sun.sun','below_horizon',-120_000),
    reading('binary_sensor.drzwi_wejsciowe','off',-120_000)],'Europe/Warsaw')
  assert.deepEqual(requests,[['services/switch/turn_off',entity],['services/light/turn_on',output.id]])
  assert.deepEqual(runtime.status().outputSchedule,{[entity]:'off'})
  await assert.rejects(runtime.control({zone:zone.id,entity,on:true}),/Harmonogram/)
  await runtime.update({revision:1,enabled:false,config})
  assert.deepEqual(runtime.status().outputSchedule,{})
  assert.deepEqual(runtime.configuration().config.outputSchedule,[dailyOff])
})
