import {createServer} from 'node:http'
import {createHash,randomUUID} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
import {chmod, copyFile, lstat, mkdir, readdir, readFile, rename, stat, unlink, writeFile} from 'node:fs/promises'
import {createHomeAssistant} from './home-assistant.mjs'
import {enableIntegrationConfig, integrationConfigStatus} from './integration-config.mjs'
import {createRuntime} from './runtime.mjs'

const appVersion = readFile(new URL('./config.yaml', import.meta.url), 'utf8')
  .then(config => config.match(/^version:\s*["']?([\w.+-]+)/m)?.[1] ?? null)
  .catch(() => null)

const root = fileURLToPath(new URL('.', import.meta.url))
const contentTypes = {html:'text/html; charset=utf-8', js:'text/javascript; charset=utf-8', css:'text/css; charset=utf-8', json:'application/json; charset=utf-8'}
const assets = new Map([['/', 'web/index.html'], ['/app.js', 'web/app.js'], ['/style.css','web/style.css'], ['/card-demo.js','web/card-demo.js'], ['/duration-presets.js','web/duration-presets.js'], ['/duration-picker.js','web/duration-picker.js'], ['/locale.js','web/locale.js'], ['/translations.js','web/translations.js'],
  ['/guide.js','web/guide.js'], ['/schedule-text.js','web/schedule-text.js'], ['/api/examples/basic','examples/basic.json'], ['/api/examples/shared-presence','examples/shared-presence.json']])
const cardPath = /^\/cards\/(?:automatic-lights\.js|automatic-light-zone\.js|automatic-lights-simulation\.js|chunks\/[a-zA-Z0-9-]+\.js)$/
const defaultCardsDirectory = '/homeassistant/www/automatic-lights-app'
const defaultIntegrationDirectory = '/homeassistant/custom_components/automatic_lights'
const integrationSource = join(root,'custom_components/automatic_lights')
const integrationFiles = ['manifest.json','__init__.py']
const cardSource = join(root, 'web/cards')
const cardModules = ['automatic-lights.js','automatic-light-zone.js','automatic-lights-simulation.js']
const maxConfigBytes = 2 * 1024 * 1024

const dashboardLoader = file => `const response = await fetch(new URL('./version.json',import.meta.url),{cache:'no-store'})
if (!response.ok) throw new Error('Automatic Lights dashboard assets are unavailable')
const {version} = await response.json()
if (!/^[a-f0-9]{16}$/.test(version)) throw new Error('Invalid Automatic Lights dashboard version')
await import(new URL('./' + version + '/${file}',import.meta.url).href)
`

async function json(request, limit = maxConfigBytes, limitMessage = 'Konfiguracja przekracza 2 MiB.') {
  if (request.headers['content-type']?.split(';')[0] !== 'application/json') {
    throw Object.assign(new Error('Wymagany format application/json.'), {status:415})
  }
  let length = 0
  const parts = []
  for await (const part of request) {
    length += part.length
    if (length > limit) throw Object.assign(new Error(limitMessage), {status:413})
    parts.push(part)
  }
  return JSON.parse(Buffer.concat(parts, length))
}

async function cardFiles() {
  const chunks = (await readdir(join(cardSource,'chunks'))).filter(name => /^chunk-[A-Z0-9]+\.js$/.test(name)).sort()
  return [...cardModules, ...chunks.map(name => 'chunks/' + name)]
}

async function cardRelease() {
  const files = await cardFiles()
  const assets = new Map(await Promise.all(files.map(async file => [file,await readFile(join(cardSource,file))])))
  const hash = createHash('sha256')
  for (const [file,body] of assets) hash.update(file).update('\0').update(body)
  const version = hash.digest('hex').slice(0,16)
  return {
    version, assets,
    entries:new Map(cardModules.map(file => [file,Buffer.from(dashboardLoader(file))])),
  }
}

async function cardStatus(directory,integrationDirectory,probeIntegration) {
  const {version,assets,entries} = await cardRelease()
  const expectedFiles = [...entries, ...[...assets].map(([file,body]) => [join(version,file),body]),
    ['version.json',Buffer.from(JSON.stringify({version}))]]
  let present = 0
  let matches = 0
  for (const [file,expected] of expectedFiles) {
    try {
      const installed = await readFile(join(directory,file))
      present++
      if (installed.equals(expected)) matches++
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
  }
  const installed = await Promise.all(integrationFiles.map(async file => {
    try {
      const expected = await readFile(join(integrationSource,file))
      return (await readFile(join(integrationDirectory,file))).equals(expected) ? 'current' : 'outdated'
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
      return 'missing'
    }
  }))
  const integrationState = installed.every(state=>state==='current') ? 'current' :
    installed.every(state=>state==='missing') ? 'missing' : 'outdated'
  let coreState = 'unknown'
  if (probeIntegration && integrationState === 'current') {
    try {
      coreState = (await probeIntegration()).accessVersion === 2 ? 'current' : 'restart'
    } catch (error) {
      if (error.code === 'unknown_command') coreState = 'restart'
    }
  }
  return {
    integrationState,coreState,
    state:matches === expectedFiles.length ? 'current' : present ? 'outdated' : 'missing',
    resources:cardModules.map(file => '/local/automatic-lights-app/' + file),
  }
}

async function installCards(directory) {
  const {version,assets,entries} = await cardRelease()
  const destination = join(directory,version)
  await mkdir(join(destination,'chunks'),{recursive:true})
  const atomic = async (target,body) => {
    const temporary = target + '.' + randomUUID() + '.tmp'
    try {
      await writeFile(temporary,body)
      await rename(temporary,target)
    } finally {
      await unlink(temporary).catch(error => {if (error.code !== 'ENOENT') throw error})
    }
  }
  await Promise.all([...assets].map(([file,body]) => atomic(join(destination,file),body)))
  // Switch releases only once all dependencies are available.
  await atomic(join(directory,'version.json'),JSON.stringify({version}))
  await Promise.all([...entries].map(([file,body]) => atomic(join(directory,file),body)))
}

async function installIntegration(directory) {
  await mkdir(directory, {recursive:true})
  for (const file of integrationFiles) {
    await copyFile(join(integrationSource,file), join(directory,file))
  }
}

export async function refreshInstalledCards(cardsDirectory,integrationDirectory) {
  const installed = await Promise.all([cardsDirectory,integrationDirectory].map(async path=>{
    try {return (await stat(path)).isDirectory()}
    catch (error) {
      if (error.code !== 'ENOENT') throw error
      return false
    }
  }))
  if (installed.some(Boolean)) {
    await installIntegration(integrationDirectory)
    await installCards(cardsDirectory)
  }
}

export async function startCardBridge(runtime, directory) {
  await mkdir(directory, {recursive:true, mode:0o700})
  const path = join(directory,'cards.sock')
  try {
    if (!(await lstat(path)).isSocket()) throw new Error('Nieprawidłowa ścieżka gniazda kart.')
    await unlink(path)
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  const server = createServer(async (request,response) => {
    if (request.method === 'POST' && request.url === '/zone') {
      response.setHeader('Content-Type',contentTypes.json)
      try {
        await runtime.setWidgetControl(await json(request))
        response.end('{}')
      } catch {
        response.writeHead(400).end(JSON.stringify({error:'Zone control unavailable.'}))
      }
      return
    }
    if (request.method === 'POST' && request.url === '/simulation') {
      response.setHeader('Content-Type',contentTypes.json)
      try {
        const {enabled} = await json(request)
        const state = await runtime.setSimulation(enabled)
        response.end(JSON.stringify({requested:state.requested}))
      } catch (error) {
        response.writeHead(error.status ?? 400).end(JSON.stringify({error:error.message}))
      }
      return
    }
    if (request.method !== 'GET' || request.url !== '/live') {
      response.writeHead(404).end()
      return
    }
    response.writeHead(200, {'Content-Type':'application/x-ndjson'})
    let last
    const unsubscribe = runtime.subscribe(({connected, summary, simulation, widgetsAdminOnly, revision}) => {
      const current = JSON.stringify(connected && summary ? {...summary,revision,widgetsAdminOnly,simulation:{
        requested:simulation.requested,phase:simulation.phase,source:simulation.source,next:simulation.next,
      }} : null)
      if (current === last) return
      last = current
      if (response.writableNeedDrain) response.destroy()
      else response.write(current + '\n')
    })
    const heartbeat = setInterval(() => {
      if (response.writableNeedDrain) response.destroy()
      else response.write('\n')
    },20000)
    heartbeat.unref()
    response.on('close', () => {clearInterval(heartbeat); unsubscribe()})
  })
  await new Promise((resolve,reject) => {
    server.once('error',reject)
    server.listen(path,() => {server.off('error',reject); resolve()})
  })
  try {
    await chmod(path,0o600)
  } catch (error) {
    server.close()
    throw error
  }
  return server
}

export function createApp(runtime, {ingress = '172.30.32.2', cardsDirectory = defaultCardsDirectory,
  integrationDirectory = defaultIntegrationDirectory, probeIntegration,
  haConfiguration = '/homeassistant/configuration.yaml'} = {}) {
  const streams = new Set()
  let configurationWrite = Promise.resolve()
  const server = createServer(async (request, response) => {
    const {pathname, searchParams} = new URL(request.url, 'http://localhost')
    const method = request.method
    const send = (status, data, type = contentTypes.json) => {
      response.writeHead(status, {'Content-Type':type, 'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff'})
      response.end(data)
    }
    const result = (status, value) => send(status, JSON.stringify(value))
    if (request.socket.remoteAddress !== ingress) return result(403, {error:'Brak dostępu'})
    try {
      if (method === 'GET' && pathname === '/api/version') return result(200,{version:await appVersion})
      if (method === 'GET' && pathname === '/api/live') {
        if (streams.size >= 16) return result(503, {error:'Za dużo otwartych paneli'})
        response.writeHead(200, {'Content-Type':'text/event-stream','Cache-Control':'no-cache','X-Accel-Buffering':'no'})
        streams.add(response)
        let heartbeat
        const unsubscribe = runtime.subscribe(status => {
          if (response.writableLength > 512 * 1024) response.destroy()
          else response.write('data: ' + JSON.stringify(status) + '\n\n')
        })
        heartbeat = setInterval(() => response.write(': heartbeat\n\n'), 20000)
        heartbeat.unref()
        response.on('close', () => {clearInterval(heartbeat); unsubscribe(); streams.delete(response)})
        return
      }
      if (method === 'GET' && pathname === '/api/config') return result(200, runtime.configuration())
      if (pathname === '/api/presence-simulation') {
        if (method === 'GET') return result(200, runtime.simulationStatus())
        if (method === 'POST') return result(200, await runtime.setSimulation((await json(request)).enabled))
      }
      if (method === 'GET' && pathname === '/api/presence-simulation/history') {
        const day = searchParams.get('day')
        return result(200, runtime.simulationHistory(day ?? undefined))
      }
      if (pathname === '/api/presence-simulation/history/backup') {
        if (method === 'GET') {
          response.setHeader('Content-Disposition', 'attachment; filename="automatic-lights-simulation-history.json"')
          return result(200, runtime.exportSimulationHistory())
        }
        if (method === 'POST') {
          const backup = await json(request,16 * 1024 * 1024,'Kopia historii przekracza 16 MiB.')
          return result(200, await runtime.importSimulationHistory(backup))
        }
      }
      if (method === 'POST' && pathname === '/api/presence-simulation/exclusion') {
        return result(200, runtime.setSimulationExclusion(await json(request)))
      }
      if (method === 'GET' && pathname === '/api/zone-log') {
        const log = runtime.zoneLog(searchParams.get('zone'))
        return log ? result(200, log) : result(404, {error:'Nie znaleziono strefy'})
      }
      if (method === 'GET' && pathname === '/api/inventory') return result(200, runtime.inventory())
      if (method === 'GET' && pathname === '/api/backup') {
        response.setHeader('Content-Disposition', 'attachment; filename="automatic-lights-backup.json"')
        return result(200, {format:'automatic-lights', version:1, config:runtime.configuration().config})
      }
      if (method === 'PUT' && pathname === '/api/config') return result(200, await runtime.update(await json(request)))
      if (method === 'POST' && pathname === '/api/create-entity') {
        return result(200, await runtime.createEntity(await json(request)))
      }
      if (method === 'POST' && pathname === '/api/zone-control') {
        return result(200, {configuration:await runtime.setZoneControl(await json(request))})
      }
      if (method === 'POST' && pathname === '/api/control') {
        await runtime.control(await json(request))
        return result(200, {ok:true})
      }
      if (method === 'GET' && pathname === '/api/cards/status') {
        return result(200, await cardStatus(cardsDirectory,integrationDirectory,probeIntegration))
      }
      if (pathname === '/api/cards/integration-config') {
        if (method === 'GET') return result(200, await integrationConfigStatus(haConfiguration))
        if (method === 'POST') {
          await json(request)
          const write = configurationWrite.then(() => enableIntegrationConfig(haConfiguration))
          configurationWrite = write.catch(() => {})
          return result(200, await write)
        }
      }
      if (method === 'POST' && pathname === '/api/cards/install') {
        await json(request)
        await installCards(cardsDirectory)
        await installIntegration(integrationDirectory)
        return result(200, await cardStatus(cardsDirectory,integrationDirectory,probeIntegration))
      }
      const file = method === 'GET' && (assets.get(pathname) || (cardPath.test(pathname) && 'web' + pathname))
      if (file) return send(200, await readFile(join(root,file)), contentTypes[file.split('.').at(-1)])
      return result(404, {error:'Nie znaleziono'})
    } catch (error) {
      return result(error.status ?? (error.code === 'ENOENT' ? 404 : 400), {error:error.message})
    }
  })
  server.on('close', () => {for (const stream of streams) stream.end()})
  return server
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const dev = process.env.AUTOMATIC_LIGHTS_DEV === '1'
  const ha = createHomeAssistant({token:process.env.SUPERVISOR_TOKEN, core:process.env.AUTOMATIC_LIGHTS_CORE})
  const runtime = await createRuntime(process.env.AUTOMATIC_LIGHTS_CONFIG ?? (dev ? '.data/config.json' : '/data/config.json'), ha)
  let bridge
  if (!dev) {
    try {
      bridge = await startCardBridge(runtime,'/homeassistant/.automatic_lights')
    } catch (error) {
      console.warn('Automatic Lights card bridge:',error.message)
    }
    try {
      await refreshInstalledCards(defaultCardsDirectory,defaultIntegrationDirectory)
    } catch (error) {
      if (error.code !== 'ENOENT') console.warn('Automatic Lights cards:',error.message)
    }
  }
  createApp(runtime, {ingress:dev ? '127.0.0.1' : undefined,
    probeIntegration:()=>ha.call('automatic_lights/widget_info')}).listen(8099, dev ? '127.0.0.1' : '0.0.0.0')
  runtime.start()
  async function stop() { bridge?.close(); await runtime.stop(); process.exit(0) }
  process.once('SIGTERM',stop)
  process.once('SIGINT',stop)
}
