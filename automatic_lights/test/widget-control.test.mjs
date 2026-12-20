import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp, readFile, writeFile, rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createRuntime} from '../runtime.mjs'

test('dashboard changes only local settings of the authorized zone revision', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'lights-'))
  t.after(() => rm(dir, {recursive:true, force:true}))
  const path = join(dir,'config.json')
  const config = JSON.parse(await readFile(new URL('../examples/basic.json',import.meta.url)))
  const zone = config.zones[0].id
  await writeFile(path, JSON.stringify({config,enabled:true,revision:0}))
  const runtime = await createRuntime(path, {
    connect({snapshot}) { snapshot([]); return () => {} },
    request() { throw new Error('Unexpected HA service call') },
  })
  runtime.start()
  t.after(() => runtime.stop())
  const change = payload => runtime.setWidgetControl({zone,...payload})
  const settings = async () => JSON.parse(await readFile(path)).config.zones[0].settings
  await change({revision:0,disabled:true})
  assert.equal((await settings()).disabled,true)
  await assert.rejects(change({revision:0,disabled:false}))
  await change({revision:1,disabled:false})
  assert.equal((await settings()).disabled,false)
  await change({revision:2,duration:45})
  assert.equal((await settings()).duration,45)
  await assert.rejects(change({revision:3,duration:-1}))
  await assert.rejects(change({revision:3,zone:null,disabled:true}))
  config.widgetsAdminOnly = true
  config.zones[0].entitiesConfig.push({name:'duration',id:'input_number.timer'})
  await runtime.update({revision:3,config,enabled:true})
  await assert.rejects(change({revision:4,disabled:true}))
  await assert.rejects(change({revision:4,admin:true,duration:50}))
  await change({revision:4,admin:true,disabled:true})
})
