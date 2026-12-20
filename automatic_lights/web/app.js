import {scheduleText} from './schedule-text.js'
import {timeChoices} from './duration-picker.js'
import {durationPresets, defaultDurationPresets} from './duration-presets.js'
import {language, preference, languages, setPreference, syncLanguage, t, decisionLabel} from './locale.js'
import {chapters, scenarios} from './guide.js'

let aboutVersion = '—'
void fetch('./api/version').then(async response => {
  if (!response.ok) return
  const {version} = await response.json()
  if (typeof version !== 'string' || !version) return
  aboutVersion = version
  for (const field of document.querySelectorAll('[data-app-version]')) field.textContent = version
}).catch(() => {})

const $ = selector => document.querySelector(selector)
const clone = value => structuredClone(value)
let saved, live, stream, view = 'zones', zoneId, editing = false, report, zoneList, overview, busy = false
let editingMode = 'form'
let exampleDraft
let refreshZoneLog
let refreshZoneControls, refreshGlobalControl
let refreshQuick, refreshSchedule
let refreshSimulation, refreshVirtualZones
let zoneQuery = '', zoneFilter = '', reportQuery = ''
const pendingLights = new Set()

const zoneStatus = {
  command:'Komenda', 'in-sync':'Zgodny', blocked:'Blokada', paused:'Wstrzymana', 'manual-off':'Wyłączona ręcznie',
  'only-off':'Tylko wyłączanie', 'automation-off':'Bez automatyki', disabled:'Wyłączona',
  'script-disabled':'Wstrzymana', 'no-output':'Bez lampy', 'not-evaluated':'Oczekuje',
}
const groups = {
  output:'Lampy', presenceDetectors:'Czujniki obecności', doorOpeningSensors:'Kontaktrony',
  blockingChangingStateLamps:'Blokady zmiany stanu', blockingSwitchingOnLamps:'Blokady włączania',
  temporaryDisableResetLamps:'Lampy znoszące pauzę',
}
const knownSettings = {
  onlyOff:'Tylko automatyczne wyłączanie', enableBySun:'Uwzględnij stan słońca', onlyWhenSunUp:'Włączaj automatycznie tylko w dzień',
  canSwitchOnWhenUnlocked:'Pozwól włączyć po ustaniu blokady', turnOffAtSunrise:'Wyłącz po wschodzie słońca',
  manualControlWhileSun:'Sterowanie ręczne za dnia', requireDoorOpeningAfterManualOff:'Wymagaj otwarcia drzwi po ręcznym wyłączeniu',
  treatManualSwitchOnAsPresenceTrigger:'Ręczne włączenie oznacza obecność',
}

function el(tag, text, attrs = {}) {
  const node = document.createElement(tag)
  if (text != null) node.textContent = text
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value)
  return node
}
function button(text, fn, className = '') {
  const node = el('button', text, {type:'button', class:className})
  node.addEventListener('click', fn)
  return node
}
function box(className, ...children) {
  const node = el('div', null, {class:className})
  node.append(...children)
  return node
}
function pill(text, tone = '') { return el('span', text, {class:'pill', 'data-tone':tone}) }
function field(label, value, attrs = {}) {
  const wrap = el('label', label)
  const input = el('input', null, attrs)
  input.value = value ?? ''
  wrap.append(input)
  return [wrap, input]
}
function selectField(label, value, choices) {
  const wrap = el('label', label,{class:'select-field'})
  const input = el('select',null,{class:'studio-select'})
  for (const [key,text] of choices) input.append(el('option', text, {value:key}))
  input.value = value ?? ''
  wrap.append(box('select-control',input))
  return [wrap,input]
}
function setField(container, label, object, key, attrs = {}) {
  const [wrap,input] = field(label,object[key],attrs)
  input.addEventListener('input', () => {
    if (!input.value) delete object[key]
    else object[key] = input.type === 'number' ? input.valueAsNumber : input.value
  })
  container.append(wrap)
  return input
}
function feedback(text, error = false) {
  const node = $('#feedback')
  node.hidden = !text
  node.dataset.tone = error ? 'error' : 'success'
  node.textContent = text
}
async function request(path, method = 'GET', body) {
  const response = await fetch('api/' + path, {method, headers: body === undefined ? undefined : {'Content-Type':'application/json'},
    body:body === undefined ? undefined : JSON.stringify(body)})
  const payload = await response.json()
  if (!response.ok) throw new Error(payload.error ?? 'HTTP ' + response.status)
  return payload
}
async function save(config, enabled = saved.enabled) {
  if (busy) return false
  busy = true
  try {
    saved = await request('config', 'PUT', {config, enabled, revision:saved.revision})
    feedback(t('Zapisano konfigurację.'))
    return true
  } catch (error) {
    feedback(error.message, true)
    return false
  } finally { busy = false }
}
function section(title, text) {
  const node = box('panel stack', el('h2', title))
  if (text) node.append(el('p', text, {class:'muted'}))
  return node
}
function withIcon(node, icon) {
  node.prepend(el('span',icon,{'aria-hidden':'true',class:'nav-icon zone-icon'}))
  return node
}
function block(title, value, detail, icon) {
  const heading = el('h3', title)
  if (icon) withIcon(heading,icon)
  const node = box('block', heading, el('p', value ?? '—'))
  if (detail) node.append(el('small', detail))
  return node
}
const stamp = value => value ? new Date(value).toLocaleString(language) : '—'
const currentZone = () => saved.config.zones.find(zone => zone.id === zoneId)
const diagnostic = id => live?.summary?.zones?.find(zone => zone.id === id)

function countdown(timestamp) {
  if (!timestamp) return document.createTextNode('—')
  return el('time', '—', {'data-countdown':timestamp, datetime:timestamp})
}
function tick() {
  for (const time of document.querySelectorAll('[data-countdown]')) {
    time.textContent = Math.max(0, Math.ceil((Date.parse(time.dataset.countdown) - Date.now()) / 1000)) + ' s'
  }
}
const normalizeSearch = value => String(value ?? '').toLocaleLowerCase().replaceAll('ł','l')
  .normalize('NFD').replace(/\p{Mark}/gu,'')
function matches(text, query) {
  const searchable = normalizeSearch(text)
  return normalizeSearch(query).trim().split(/\s+/).every(word => searchable.includes(word))
}

function zoneSearchText(zone) {
  return [zone.name, zone.id, ...(zone.presenceFromZones ?? []), ...zone.entitiesConfig.flatMap(role =>
    [role.name, role.id, ...(role.array ?? [role]).flatMap(entity => [entity.name, entity.id, entity.turnOffWhen, entity.presenceFromZone])]),
    ...(zone.detectorSwitchOnGates ?? []).flatMap(gate => [gate.id, gate.name, gate.triggerId, ...gate.detectorIds])].join(' ')
}

function zoneMatches(zone) {
  const matchingText = matches(zoneSearchText(zone),zoneQuery)
  if (!matchingText || !zoneFilter) return matchingText
  const outputs = diagnostic(zone.id)?.outputs ?? []
  if (zoneFilter === 'on') return outputs.some(output => output.state === 'on')
  if (zoneFilter === 'off') return outputs.length > 0 && outputs.every(output => output.state === 'off')
  return !outputs.length || outputs.some(output => !['on','off'].includes(output.state))
}

function zoneFilters(change) {
  const [search,input] = field(t('Szukaj stref lub encji'),zoneQuery,{type:'search'})
  const [filter,state] = selectField(t('Stan strefy'),zoneFilter,[['',t('Wszystkie strefy')],['on',t('Lampy włączone')],
    ['off',t('Lampy wyłączone')],['unavailable',t('Stan niedostępny')]])
  input.addEventListener('input', () => {zoneQuery = input.value;change()})
  state.addEventListener('change', () => {zoneFilter = state.value;change()})
  return box('filter-bar',search,filter)
}

function lightButton(zone, output) {
  const on = output.state === 'off'
  const control = button(on ? t('Włącz') : t('Wyłącz'), async () => {
    if (pendingLights.has(output.id)) return
    pendingLights.add(output.id)
    control.disabled = true
    try {await request('control','POST',{zone,entity:output.id,on})}
    catch (error) {feedback(t(error.message),true)}
    finally {
      pendingLights.delete(output.id)
      control.disabled = !live?.connected || Boolean(live?.outputSchedule?.[output.id])
      if (!control.isConnected) renderLive()
    }
  })
  control.prepend(el('span','⏻',{'aria-hidden':'true',class:'nav-icon'}))
  const scheduled = Boolean(live?.outputSchedule?.[output.id])
  control.disabled = !live?.connected || pendingLights.has(output.id) || scheduled
  if (scheduled) control.title = scheduleText('active')
  control.setAttribute('aria-label',(on ? t('Włącz: ') : t('Wyłącz: ')) + output.name)
  return control
}

function renderQuick() {
  const grid = box('quick-grid')
  const controlsById = new Map()
  let previous
  refreshQuick = () => {
    const visible = saved.config.zones.filter(zoneMatches)
    const signature = JSON.stringify([visible.map(zone => [zone.id,zone.name,diagnostic(zone.id)?.status,
      diagnostic(zone.id)?.outputs.map(output => [output.id,output.name,output.state])]),live?.connected,live?.outputSchedule,[...pendingLights]])
    for (const control of controlsById.values()) control.refresh()
    if (signature === previous) return
    previous = signature
    grid.replaceChildren(...visible.map(config => {
      const zone = diagnostic(config.id)
      const active = zone?.outputs.some(output => output.state === 'on')
      const detail = button('↗', () => {zoneId=config.id;view='zones';render()})
      detail.setAttribute('aria-label',t('Podgląd strefy') + ' · ' + config.name)
      const header = box('row spread',el('h2',config.name),detail)
      const fallback = config.entitiesConfig.find(role => role.name === 'output')
      const outputs = zone?.outputs ?? (fallback?.array ?? (fallback ? [fallback] : []))
      const list = box('quick-outputs', ...outputs.map(output => {
        const state = output.state === 'on' ? t('Włączona') : output.state === 'off' ? t('Lampa wyłączona') : t('Stan niedostępny')
        const identity = box('quick-identity',el('strong',output.name),el('small',output.id))
        const action = box('row', pill(state,output.state === 'on' ? 'green' : ''))
        if (['on','off'].includes(output.state)) action.append(lightButton(config.id,output))
        return box('row spread quick-output',identity,action)
      }))
      if (!controlsById.has(config.id)) controlsById.set(config.id,zoneControlPanel(config,true))
      return box('panel quick-card',header,pill(zone ? t(zoneStatus[zone.status] ?? zone.status) : t('Stan oczekuje'),active ? 'green' : ''),
        outputs.length ? list : el('p',t('Do tej strefy nie przypisano żadnej lampy.'),{class:'error',role:'status'}),controlsById.get(config.id).panel)
    }))
    if (!visible.length) grid.append(el('p',t('Brak pasujących stref.'),{class:'muted'}))
  }
  return box('stack',zoneFilters(refreshQuick),grid)
}

function renderLive() {
  const connection = $('#connection')
  const label = connection.querySelector('.connection-label')
  const text = live?.connected ? t('Home Assistant połączony') : t(live?.connectionError ?? 'Łączenie…')
  connection.dataset.state = live?.connected ? 'connected' : live?.connectionError ? 'error' : 'loading'
  connection.title = text
  if (label.textContent !== text) label.textContent = text
  if (overview) {
    const active = live?.summary?.zones?.filter(zone => zone.presence?.active).length
    const lights = new Set(live?.summary?.zones?.flatMap(zone => zone.outputs.filter(output => output.state === 'on').map(output => output.id)))
    overview.replaceChildren(pill(saved.enabled ? t('Automatyka aktywna') : t('Automatyka wstrzymana'), saved.enabled ? 'green' : 'warm'),
      pill(saved.config.zones.length + t(' · strefy')), pill((active ?? '—') + t(' · obecność')),
      pill((live?.summary ? lights.size : '—') + t(' · włączone lampy')))
    if (live?.lastActionError) overview.append(pill(t('Błąd: ') + live.lastActionError.message, 'warm'))
  }
  refreshGlobalControl?.()
  refreshZoneControls?.()
  refreshQuick?.()
  refreshSimulation?.(live?.simulation)
  refreshVirtualZones?.()
  refreshSchedule?.()
  if (zoneList) {
    for (const node of zoneList.querySelectorAll('[data-zone]')) {
      const config = saved.config.zones.find(zone => zone.id === node.dataset.zone)
      node.hidden = !config || !zoneMatches(config)
      const state = diagnostic(node.dataset.zone)
      const badge = node.lastElementChild
      badge.textContent = state?.outputs.some(output => output.state === 'on') ? 'ON' : '—'
      badge.dataset.tone = badge.textContent === 'ON' ? 'green' : ''
    }
    const empty = zoneList.querySelector('[data-empty]')
    if (empty) empty.hidden = Boolean(zoneList.querySelector('[data-zone]:not([hidden])'))
  }
  if (!report || editing) return
  const zone = diagnostic(zoneId)
  if (!zone) {
    report.replaceChildren(el('p', t('Dane strefy pojawią się po synchronizacji z Home Assistant.'), {class:'muted'}))
    return
  }
  const expanded = new Set([...report.querySelectorAll('details[open]')].map(node => node.dataset.group))
  const summary = box('row', pill(t(zoneStatus[zone.status] ?? zone.status), zone.presence.active ? 'green' : ''),
    el('span', decisionLabel(zone.code, zone.reason ?? ''), {title:zone.reason ?? ''}))
  const hold = block(t('Podtrzymanie po obecności'), null, null, '◴')
  hold.querySelector('p').replaceChildren(countdown(zone.presence.holdUntil))
  const command = zone.lastCommand
  const commands = {pending:t('oczekuje na zmianę'), confirmed:t('potwierdzona'), expired:t('bez potwierdzenia')}
  const status = box('blocks',
    block(t('Obecność'), zone.presence.active ? t('Wykryta') : t('Brak'), t('Ostatnio: ') + stamp(zone.presence.lastPresenceAt), '◉'),
    hold, block(t('Ostatnia komenda'), command ? (command.command === 'on' ? t('Włącz') : t('Wyłącz')) + ' · ' + commands[command.confirmation] : '—',
      command ? command.output + ' · ' + stamp(command.at) : null, '⇄'))
  const outputs = box('blocks', ...zone.outputs.filter(output => matches(output.name + ' ' + output.id,reportQuery)).map(output => {
    const lamp = block(output.name, output.state ?? output.availability,
      [output.id, output.outputMode, output.colorControl?.manuallyOverridden ? t('ręczna jasność') : ''].filter(Boolean).join(' · '), '☼')
    if (['on','off'].includes(output.state)) lamp.append(box('row',lightButton(zone.id,output)))
    return lamp
  }))
  const protection = [
    ...(zone.guards.disabled ? [[t('Wyłączenie automatyki'), zone.guards.disabled]] : []),
    ...(zone.guards.sun ? [[t('Słońce'), zone.guards.sun]] : []),
    ...zone.guards.changeBlockers.map(guard => [t('Blokada zmiany'),guard]),
    ...zone.guards.switchOnBlockers.map(guard => [t('Blokada włączania'),guard]),
  ]
  function detail(key, icon, title, rows) {
    const node = el('details', null, {'data-group':key})
    const filtered = rows.filter(row => matches(row.textContent,reportQuery))
    node.hidden = Boolean(reportQuery.trim()) && !filtered.length
    node.open = Boolean(reportQuery.trim()) || expanded.has(key)
    node.append(withIcon(el('summary', title),icon), box('blocks', ...filtered))
    return node
  }
  report.replaceChildren(summary,status,withIcon(el('h3',t('Lampy')),'☼'),outputs)
  if (zone.detectors.length || zone.doors.length) report.append(detail('sensors', '⌁', t('Czujniki i drzwi'),
    [...zone.detectors.map(sensor => block(sensor.name, sensor.active ? t('Aktywny') : sensor.state ?? sensor.availability, sensor.id)),
      ...zone.doors.map(door => block(door.name, {open:t('Otwarte'),closed:t('Zamknięte'),unknown:t('Stan nieznany')}[door.position], door.id))]))
  if (protection.length || zone.detectorSwitchOnGates.length) report.append(detail('guards', '⛨', t('Blokady i warunki'),
    [...protection.map(([label,guard]) => block(label, guard.state ?? guard.availability, guard.id)),
      ...zone.detectorSwitchOnGates.map(gate => block(gate.name, gate.unlocked ? t('Odblokowana') : t('Zablokowana'), gate.id))]))
  tick()
}

const settingHelp = {
  duration: "Czas od ostatniej obecności do zgaszenia lamp. Pierwszeństwo ma encja czasu w strefie, potem wartość strefy, a na końcu wartość globalna. Przy encji disabled wartość 0 oznacza brak podtrzymania. Bez tej encji 0 wstrzymuje automatykę strefy.",
  onlyOff: "Automatyka może zgasić lampę po czasie, ale włączasz ją ręcznie.",
  enableBySun: "Gdy słońce jest nad horyzontem, automatyka nie włącza lamp. Korzysta z encji słońca poniżej.",
  onlyWhenSunUp: "Automatyczne włączenie wymaga słońca nad horyzontem. Sam zachód nie gasi lamp. Wymaga ustawienia encji słońca.",
  canSwitchOnWhenUnlocked: "Jeśli pomocnik czasu podtrzymania zmienił się po zmianie stanu lampy, automat może ją ponownie włączyć, gdy pozostałe warunki na to pozwalają.",
  turnOffAtSunrise: "Gdy uwzględniasz stan słońca, automat gasi lampy po wschodzie także przy wykrytej obecności.",
  manualControlWhileSun: "Gdy uwzględniasz stan słońca, lampa włączona ręcznie za dnia pozostaje pod ręczną kontrolą do zachodu.",
  requireDoorOpeningAfterManualOff: "Po ręcznym zgaszeniu przy zamkniętych drzwiach automat czeka na ponowne otwarcie drzwi przed kolejnym włączeniem.",
  treatManualSwitchOnAsPresenceTrigger: "Ręczne włączenie uruchamia podtrzymanie tak jak sygnał obecności.",
}

let helpId = 0
function describeField(control, text) {
  const hint = el('small',t(text),{class:'field-help',id:'field-help-' + ++helpId})
  control.closest('label').append(hint)
  control.setAttribute('aria-describedby',hint.id)
}

function settingsInputs(settings) {
  const node = box('fields settings-fields')
  const duration = setField(node, t('Czas podtrzymania (s)'), settings, 'duration', {type:'number', min:0, step:'any'})
  describeField(duration,settingHelp.duration)
  setField(node,t('Po ręcznym włączeniu w dzień (s)'),settings,'manualDaySeconds',{type:'number',min:0,step:'any'})
  setField(node,t('Po ręcznym włączeniu w nocy (s)'),settings,'manualNightSeconds',{type:'number',min:0,step:'any'})
  for (const [key,name] of Object.entries(knownSettings)) {
    const [wrap,input] = selectField(t(name), settings[key] === undefined ? '' : String(settings[key]),
      [['',t('Domyślnie')],['true',t('Tak')],['false',t('Nie')]])
    input.addEventListener('change', () => {
      if (!input.value) delete settings[key]
      else settings[key] = input.value === 'true'
    })
    describeField(input,settingHelp[key])
    node.append(wrap)
  }
  return node
}

function jsonEditor(label, data) {
  const wrap = el('label', label)
  const input = el('textarea', null, {spellcheck:'false', rows:12})
  input.value = JSON.stringify(data, null, 2)
  wrap.append(input)
  return [wrap,input]
}

function colorFields(color) {
  const fields = box('fields')
  setField(fields, t('Jasność (0–255)'), color, 'brightness', {type:'number', min:0, max:255})
  const toHex = rgb => rgb ? '#' + rgb.map(value => value.toString(16).padStart(2,'0')).join('') : ''
  const [hexWrap,hex] = field(t('Kolor RGB'), toHex(color.rgb_color), {placeholder:'#ffc080'})
  hex.addEventListener('change', () => {
    const value = hex.value.trim()
    if (!value) delete color.rgb_color
    else if (/^#[0-9a-f]{6}$/i.test(value)) {
      color.rgb_color = value.slice(1).match(/../g).map(channel => parseInt(channel,16))
      delete color.hs_color
      delete color.hsv_color
    } else {
      feedback(t('Użyj koloru RGB w formacie #RRGGBB.'),true)
      hex.value = toHex(color.rgb_color)
    }
  })
  const [kelvinWrap,kelvin] = field(t('Temperatura bieli (K lub max)'), color.color_temp_kelvin, {placeholder:'2700'})
  kelvin.addEventListener('input', () => {
    if (!kelvin.value.trim()) delete color.color_temp_kelvin
    else color.color_temp_kelvin = kelvin.value.trim() === 'max' ? 'max' : Number(kelvin.value)
  })
  fields.append(hexWrap,kelvinWrap)
  return fields
}

function outputSchedule(item) {
  const details = el('details',null,{class:'zone-color-schedule'})
  const rows = box('stack')
  function renderRows() {
    rows.replaceChildren()
    for (const entry of item.colorSchedule ?? []) {
      const row = box('item')
      setField(row,t('Od godziny'),entry,'from',{type:'time'})
      row.append(colorFields(entry.color),button(t('Usuń godzinę'),() => {
        item.colorSchedule = item.colorSchedule.filter(slot => slot !== entry)
        if (!item.colorSchedule.length) delete item.colorSchedule
        renderRows()
      },'danger'))
      rows.append(row)
    }
  }
  renderRows()
  details.append(el('summary',t('Harmonogram koloru i jasności')),rows,button(t('Dodaj godzinę'),() => {
    item.colorSchedule ??= []
    item.colorSchedule.push({from:'22:00',color:{}})
    renderRows()
  }))
  return details
}

function motionConfirmationFields(item,zone) {
  const panel = box('stack zone-color-settings')
  const toggle = el('input',null,{type:'checkbox'})
  toggle.checked = Boolean(item.motionConfirmation)
  const label = el('label',t('Czekaj na potwierdzenie ruchu'),{class:'check'})
  label.prepend(toggle)
  const controls = box('fields')
  function renderRule() {
    controls.replaceChildren()
    const rule = item.motionConfirmation
    controls.hidden = !rule
    if (!rule) return
    const role = zone.entitiesConfig.find(entity=>entity.name==='presenceDetectors')
    const allDetectors = (role?.array ?? (role ? [role] : [])).filter(entity=>entity.id)
    const detectors = allDetectors.filter(entity=>entity.canSwitchOn!==false)
    const choices = [['',t('Dowolna czujka włączająca światło')],...detectors.map(entity=>[entity.id,entity.name+' · '+entity.id])]
    if (rule.detectorId && !choices.some(([id])=>id===rule.detectorId)) choices.push([rule.detectorId,rule.detectorId])
    const [sensor,input] = selectField(t('Czujka rozpoczynająca odliczanie'),rule.detectorId,choices)
    input.addEventListener('change',()=>{if (input.value) rule.detectorId=input.value; else delete rule.detectorId})
    controls.append(sensor)
    const [holdMode,hold] = selectField(t('Czujki podtrzymujące ruch'),
      rule.holdDetectorIds === 'all' ? 'all' : Array.isArray(rule.holdDetectorIds) ? 'selected' : 'starter',
      [['starter',t('Tylko czujki rozpoczynające')],['all',t('Wszystkie czujki w strefie')],['selected',t('Wybrane czujki w strefie')]])
    const holdList = box('stack')
    holdList.hidden = hold.value !== 'selected'
    for (const detector of allDetectors) {
      const check = el('input',null,{type:'checkbox'})
      check.checked = Array.isArray(rule.holdDetectorIds) && rule.holdDetectorIds.includes(detector.id)
      check.addEventListener('change',()=>{
        const ids = new Set(Array.isArray(rule.holdDetectorIds) ? rule.holdDetectorIds : [])
        if (check.checked) ids.add(detector.id)
        else ids.delete(detector.id)
        rule.holdDetectorIds = [...ids]
      })
      const label = el('label',detector.name+' · '+detector.id,{class:'check'})
      label.prepend(check)
      holdList.append(label)
    }
    hold.addEventListener('change',()=>{
      if (hold.value === 'all') rule.holdDetectorIds = 'all'
      else if (hold.value === 'selected') rule.holdDetectorIds = []
      else delete rule.holdDetectorIds
      renderRule()
      controls.querySelectorAll('select')[1]?.focus()
    })
    controls.append(box('stack',holdMode,holdList))
    for (const [key,label,min] of [['continuousSeconds','Ciągły ruch (s)',1],['repeatSeconds','Okno na ponowny ruch (s)',0],['gapSeconds','Ignoruj przerwy do (s)',0]]) {
      setField(controls,t(label),rule,key,{type:'number',min,max:3600,required:''})
    }
  }
  toggle.addEventListener('change',()=>{
    if (toggle.checked) item.motionConfirmation={continuousSeconds:60,repeatSeconds:60,gapSeconds:5}
    else delete item.motionConfirmation
    renderRule()
  })
  renderRule()
  panel.append(label,el('small',t('Dotyczy tylko tej lampy. Ustaw okno ponownego ruchu na 0, aby wymagać ciągłego ruchu.'),{class:'field-help'}),controls)
  return panel
}

function entityFields(group, item, zone) {
  const fields = box('fields')
  const helperRole = group === 'duration' || group === 'disabled'
  const identity = helperRole ? box('stack') : fields
  const placeholder = group === 'duration' ? 'input_number.' : group === 'disabled' ? 'input_boolean.' : 'light.przyklad'
  const entity = setField(identity,t('ID encji'),item,'id',{list:'entity-list',placeholder})
  if (helperRole) {
    const create = createEntityButton(group,id => {
      if (entity.value.trim()) return
      entity.value = id
      entity.dispatchEvent(new Event('input',{bubbles:true}))
      entity.focus()
    },zone)
    const update = () => {create.hidden=Boolean(entity.value.trim())}
    entity.addEventListener('input',update)
    update()
    identity.append(box('row',create))
    fields.append(identity)
  }
  if (groups[group] && item.name !== group) setField(fields, t('Nazwa'), item, 'name')
  if (group === 'presenceDetectors') {
    setField(fields, t('Czas czujnika (s)'), item, 'duration', {type:'number', min:0, step:'any'})
    setField(fields, t('Wygaszenie starego zdarzenia (s)'), item, 'staleSeconds', {type:'number', min:0, step:'any'})
    const input = el('input',null,{type:'checkbox'})
    input.checked = item.canSwitchOn !== false
    input.addEventListener('change', () => {if (input.checked) delete item.canSwitchOn; else item.canSwitchOn = false})
    const label = el('label',t('Może włączać światło'),{class:'check'})
    label.prepend(input)
    fields.append(box('stack',label,el('small',t('Po wyłączeniu tej opcji czujka tylko podtrzymuje obecność.'),{class:'field-help'})))

  }
  if (group === 'output') {
    const [mode,input] = selectField(t('Tryb lampy'), item.outputMode ?? 'auto',
      [['auto',t('Automatyczny')],['only_on',t('Tylko włączanie')],['only_off',t('Tylko wyłączanie')]])
    input.addEventListener('change', () => { if (input.value === 'auto') delete item.outputMode; else item.outputMode = input.value })
    fields.append(mode)
    setField(fields, t('Wyłącz razem z'), item, 'turnOffWhen', {list:'entity-list'})
    const role = zone.entitiesConfig.find(entity=>entity.name==='output')
    const otherLamps = (role?.array ?? []).filter(lamp=>lamp!==item && lamp.id)
    if (otherLamps.length || item.turnOffWhenOn) {
      const choices = [['',t('Brak')],...otherLamps.map(lamp=>[lamp.id,lamp.name===lamp.id?lamp.id:lamp.name+' · '+lamp.id])]
      if (item.turnOffWhenOn && !choices.some(([id])=>id===item.turnOffWhenOn)) choices.push([item.turnOffWhenOn,item.turnOffWhenOn])
      const [wrap,linked] = selectField(t('Wyłącz, gdy inna lampa jest włączona'),item.turnOffWhenOn,choices)
      linked.addEventListener('change',()=>{if (linked.value) item.turnOffWhenOn=linked.value; else delete item.turnOffWhenOn})
      const update = () => {linked.disabled=input.value==='only_on'}
      input.addEventListener('change',update)
      update()
      fields.append(wrap)
    }

    const color = item.color ?? {}
    const colors = colorFields(color)
    colors.addEventListener('input', () => {
      if (Object.keys(color).length) item.color = color
      else delete item.color
    })
    colors.addEventListener('change', () => {
      if (Object.keys(color).length) item.color = color
      else delete item.color
    })
    return box('stack', fields, box('zone-color-settings',el('h4',t('Kolor i jasność')),colors,outputSchedule(item)),motionConfirmationFields(item,zone))
  } else {
    const wrap = el('label', t('Odwróć stan'), {class:'check'})
    const input = el('input',null,{type:'checkbox'})
    input.checked = !!item.inversed
    input.addEventListener('change', () => { if (input.checked) item.inversed = true; else delete item.inversed })
    wrap.prepend(input)
    fields.append(wrap)
  }
  return fields
}

function createEntityButton(role, assign, zone) {
  const title = role === 'sunStatus' ? t('Podepnij lub utwórz encję słońca') : t('Utwórz pomocnik')
  const control = withIcon(button(title,async () => {
    const roleLabel = {disabled:t('Blokada automatyki'),duration:t('Czas podtrzymania (s)'),simulation:t('Symulacja obecności')}
    const name = role === 'sunStatus' ? null :
      prompt(t('Nazwa nowego pomocnika'), ['Automatic Lights',zone?.name,roleLabel[role]].filter(Boolean).join(' – '))
    if (role !== 'sunStatus' && !name?.trim()) return
    control.disabled = true
    try {
      const result = await request('create-entity','POST',{role,name,zone:zone?.id})
      assign(result.entity)
      feedback(t('Encja gotowa do podpięcia. Zapisz formularz.') + ' ' + result.entity)
      inventory().catch(() => {})
    } catch (error) { feedback(t(error.message),true) }
    finally {control.disabled = false}
  }),'＋')
  return control
}

function editor(zone = currentZone()) {
  const config = clone(saved.config)
  const draft = clone(zone ?? exampleDraft ?? {id:'zone.', name:'', settings:{}, entitiesConfig:[]})
  const panel = section(zone ? t('Konfiguracja strefy') : t('Nowa strefa'))
  if (exampleDraft && !zone) panel.append(el('p',t('To szkic. Wybierz własne encje, sprawdź reguły i dopiero wtedy zapisz strefę.'),{class:'muted'}))
  let readDraft, syncDraft
  function formMode() {
    const fields = box('fields')
    setField(fields,t('ID strefy'),draft,'id',{placeholder:'zone.kuchnia'})
    setField(fields,t('Nazwa strefy'),draft,'name')
    const options = box('zone-editor-options',el('h3',t('Ustawienia automatyki')),settingsInputs(draft.settings))
    const body = box('stack', fields, options)
    const [sources, source] = field(t('Źródła obecności — ID stref oddzielone przecinkiem'),
      draft.presenceFromZones?.join(', '), {placeholder:'zone.kuchnia, zone.jadalnia'})
    source.addEventListener('input', () => {
      const ids = source.value.split(',').map(value => value.trim()).filter(Boolean)
      if (ids.length) draft.presenceFromZones = ids
      else delete draft.presenceFromZones
    })
    const selected = draft.durationPresets === false ? 'hidden' : Array.isArray(draft.durationPresets) ? 'custom' : 'default'
    const [mode,presetMode] = selectField(t('Gotowe czasy świecenia'),selected,
      [['default',t('Lista domyślna')],['custom',t('Własna lista')],['hidden',t('Ukryj gotowe czasy')]])
    const [custom,presetList] = field(t('Własna lista czasów (sekundy, oddzielone przecinkiem)'),
      (Array.isArray(draft.durationPresets) ? draft.durationPresets : defaultDurationPresets).join(', '))
    function syncPresets() {
      custom.hidden = presetMode.value !== 'custom'
      if (presetMode.value === 'hidden') draft.durationPresets = false
      else if (presetMode.value === 'default') delete draft.durationPresets
      else draft.durationPresets = presetList.value.split(',').map(value => value.trim()).filter(Boolean).map(Number)
    }
    presetMode.addEventListener('change',syncPresets)
    presetList.addEventListener('input',syncPresets)
    syncPresets()
    options.append(sources,box('fields',mode,custom))
    const inputs = box('stack zone-editor-groups')
    const [entitySearch,query] = field(t('Filtruj encje w strefie'),'',{type:'search'})
    function filterEntities() {
      for (const row of inputs.querySelectorAll('[data-entity]')) {
        row.hidden = !matches(row.dataset.entity,query.value)
        if (query.value && !row.hidden) row.closest('details').open = true
      }
    }
    query.addEventListener('input',filterEntities)
    function entities() {
      const expanded = new Map([...inputs.children].map(node => [node.dataset.group,node.open]))
      inputs.replaceChildren()
      for (const [key,label] of Object.entries({...groups,disabled:t('Pomocnik blokady'),duration:t('Pomocnik czasu podtrzymania')})) {
        const node = el('details',null,{class:'zone-editor-group','data-group':key})
        const index = draft.entitiesConfig.findIndex(item => item.name === key)
        const current = draft.entitiesConfig[index]
        const items = current?.array ?? (current ? [current] : [])
        node.open = expanded.get(key) ?? (key === 'output' || key === 'presenceDetectors' || items.length > 0)
        const summary = el('summary')
        summary.append(box('zone-group-summary',el('span',t(label)),pill(items.length)))
        const groupBody = box('stack zone-group-body')
        node.append(summary,groupBody)
        function change(replacements) {
          if (index >= 0) draft.entitiesConfig.splice(index,1)
          if (replacements.length) {
            if (groups[key] && (key !== 'output' || replacements.length > 1 || current?.array)) {
              draft.entitiesConfig.push({id:key,name:key,array:replacements})
            } else draft.entitiesConfig.push(replacements[0])
          }
          entities()
        }
        for (const item of items) {
          const heading = el('h4')
          const subtitle = el('small')
          const remove = button(t('Usuń encję'), () => change(items.filter(entry => entry !== item)), 'danger')
          const header = box('zone-entity-header',box('zone-entity-identity',heading,subtitle),remove)
          const row = box('zone-entity',header,entityFields(key,item,draft))
          function updateHeading() {
            const name = item.name && item.name !== key && item.name !== t('Encja') ? item.name : ''
            heading.textContent = name || item.id || t('Encja')
            subtitle.textContent = name && item.id ? item.id : ''
            subtitle.hidden = !subtitle.textContent
            row.dataset.entity = [item.id,item.name,item.turnOffWhen,t(label)].join(' ')
            remove.setAttribute('aria-label',t('Usuń encję') + ' · ' + heading.textContent)
          }
          updateHeading()
          row.addEventListener('input',updateHeading)
          groupBody.append(row)
        }
        const groupActions = box('row')
        if (['disabled','duration'].includes(key) && !items.length) {
          groupActions.append(createEntityButton(key,id => change([{id,name:key}]),draft))
        }
        if (groups[key] || !items.length) groupActions.append(button(t('Dodaj encję'), () => {
          change([...items, {id:'', name:groups[key] && (key !== 'output' || items.length) ? t('Encja') : key}])
        }))
        if (groupActions.childElementCount) groupBody.append(groupActions)
        inputs.append(node)
      }
      filterEntities()
    }
    entities()
    body.append(el('h3',t('Encje strefy')),entitySearch,inputs)
    readDraft = () => draft
    return body
  }
  const mode = button('', () => {
    try { syncDraft(); editingMode = editingMode === 'json' ? 'form' : 'json'; draw() }
    catch (error) { feedback(t(error.message),true) }
  })
  const container = box('stack')
  function draw() {
    mode.textContent = editingMode === 'json' ? t('Edytor pól') : t('Pełny JSON strefy')
    if (editingMode === 'form') {
      container.replaceChildren(formMode())
      syncDraft = () => {}
    } else {
      const [wrap,input] = jsonEditor(t('Konfiguracja strefy'), draft)
      container.replaceChildren(wrap)
      readDraft = () => JSON.parse(input.value)
      syncDraft = () => {
        const next = readDraft()
        if (!next?.settings || !Array.isArray(next.entitiesConfig)) throw new Error(t('Strefa wymaga settings i entitiesConfig.'))
        for (const key of Object.keys(draft)) delete draft[key]
        Object.assign(draft,next)
      }
    }
  }
  draw()
  const saveButton = button(t('Zapisz strefę'), async () => {
    try {
      const next = readDraft()
      if (zone) {
        config.zones[config.zones.findIndex(item => item.id === zone.id)] = next
        if (next.id !== zone.id) for (const item of config.zones) {
          if (item.presenceFromZones) item.presenceFromZones = item.presenceFromZones.map(id => id === zone.id ? next.id : id)
          for (const role of item.entitiesConfig) for (const entity of role.array ?? [role]) {
            if (entity.presenceFromZone === zone.id) entity.presenceFromZone = next.id
          }
        }
      } else config.zones.push(next)
      if (await save(config)) { zoneId = next.id; exampleDraft = undefined; editing = false; render() }
    } catch (error) { feedback(t(error.message),true) }
  }, 'primary')
  const actions = box('row', saveButton, button(t('Anuluj'), () => {
    if (exampleDraft) view = 'guide'
    exampleDraft = undefined
    editing = false
    render()
  }))
  if (zone) actions.append(button(t('Usuń strefę'), async () => {
    if (!confirm(t('Usunąć strefę „') + zone.name + '”?')) return
    config.zones = config.zones.filter(item => item.id !== zone.id)
    if (await save(config)) {zoneId = null; editing = false; render()}
  }, 'danger'))
  panel.append(box('row',mode), container, actions)
  return panel
}

function zoneLogView(id) {
  const panel = el('details')
  const title = withIcon(el('summary',t('Historia strefy')),'↺')
  const historyLabel = title.lastChild
  const list = el('ol',null,{class:'zone-history'})
  const status = el('p',null,{class:'muted',role:'status'})
  let pending = false
  let entries = []
  const [search, input] = field(t('Szukaj w historii'), '', {type:'search'})
  const [filter, type] = selectField(t('Typ wpisu'), '', [['',t('Wszystkie wpisy')],['decision',t('Decyzja')],
    ['manual',t('Sterowanie ręczne')],['error',t('Błąd komendy')]])
  let loadedVersion = -1
  const labels = {decision:t('Decyzja'), error:t('Błąd komendy'), manual:t('Sterowanie ręczne')}
  function showEntries() {
    const filtered = entries.filter(entry => (!type.value || entry.kind === type.value) &&
      matches([labels[entry.kind],entry.entity,entry.message,entry.outputs?.flat(),decisionLabel(entry.code,entry.message)].join(' '),input.value))
    status.textContent = filtered.length ? '' : t(entries.length ? 'Brak pasujących wpisów.' : 'Brak wpisów w bieżącej sesji.')
    list.replaceChildren(...filtered.map(entry => {
      const row = el('li')
      const detail = entry.outputs?.map(([id,state]) => id + ': ' + (state ?? '—')).join(' · ')
      row.append(box('row',el('time',stamp(entry.at),{datetime:entry.at}),pill(labels[entry.kind])),
        el('p',decisionLabel(entry.code, entry.message), {title:entry.message}),
        el('small',[entry.entity,detail].filter(Boolean).join(' · ')))
      return row
    }))
  }
  input.addEventListener('input',showEntries)
  type.addEventListener('change',showEntries)
  async function load() {
    if (!panel.isConnected || !panel.open || pending || loadedVersion === (live?.logVersion ?? 0)) return
    pending = true
    try {
      const log = await request('zone-log?' + new URLSearchParams({zone:id}))
      entries = log.entries
      loadedVersion = log.version
      historyLabel.textContent = t('Historia strefy') + ' (' + entries.length + '/' + log.limit + ')'
      showEntries()
    } catch (error) {
      status.textContent = t(error.message)
      return
    } finally {pending = false}
    if (loadedVersion < (live?.logVersion ?? 0)) void load()
  }
  refreshZoneLog = load
  panel.addEventListener('toggle',load)
  panel.append(title,box('filter-bar',search,filter),status,list)
  return panel
}

function zoneControlPanel(zone, compact = false) {
  const controlsPanel = box('zone-controls')
  const panel = compact ? el('details',null,{class:'quick-zone-controls'}) : controlsPanel
  const summary = compact ? el('summary') : null
  const currentPhase = compact ? pill('') : null
  const currentTime = compact ? el('small',null,{title:t('Czas świecenia po obecności')}) : null
  if (summary) {
    summary.append(box('row quick-zone-state',currentPhase,currentTime,el('span',t('Zmień'),{class:'quick-zone-edit'})))
    panel.append(summary,controlsPanel)
  }
  let previous, pending = false
  async function change(values) {
    if (pending) return
    pending = true
    refresh()
    try {
      const result = await request('zone-control','POST',{zone:zone.id,revision:saved.revision,...values})
      if (result.configuration) saved = result.configuration
    } catch (error) { feedback(t(error.message),true) }
    finally {pending = false;refresh()}
  }
  function refresh() {
    const currentZone = saved.config.zones.find(item => item.id === zone.id) ?? zone
    const disabledHelper = currentZone.entitiesConfig.find(item => item.name === 'disabled')?.id
    const durationHelper = currentZone.entitiesConfig.find(item => item.name === 'duration')?.id
    const liveControls = live?.zoneControls?.[zone.id]
    const controls = liveControls && live.revision === saved.revision ? liveControls : {
      disabled:disabledHelper ? null : currentZone.settings.disabled === true,
      disabledEntity:disabledHelper, durationEntity:durationHelper, durationAvailable:!durationHelper,
      seconds:currentZone.settings.duration ?? saved.config.settings.duration ?? null, min:0,max:null,step:null,
    }
    const presets = controls.presets ?? durationPresets(currentZone.durationPresets,controls)
    const key = JSON.stringify([controls,presets,live?.connected,pending])
    if (key === previous) return
    previous = key
    const action = withIcon(button(controls.disabled ? t('Włącz automatykę strefy') : t('Wstrzymaj automatykę strefy'),
      () => change({disabled:!controls.disabled})), '⚙')
    action.disabled = pending || controls.disabled === null || Boolean(controls.disabledEntity && !live?.connected)
    const phase = controls.disabled === null ? t('Stan niedostępny') : controls.disabled ? t('Automatyka wstrzymana') : t('Automatyka aktywna')
    const automation = box('stack',compact ? box('row',action) :
      box('row',pill(phase,controls.disabled === false ? 'green' : 'warm'),action))
    if (controls.disabledEntity) automation.append(el('small',controls.disabledEntity))
    const timeLabel = seconds => seconds === 0 && controls.disabledEntity ? t('Bez podtrzymania') :
      new Intl.NumberFormat(language,{style:'unit',unit:seconds >= 60 && seconds % 60 === 0 ? 'minute' : 'second'})
      .format(seconds >= 60 && seconds % 60 === 0 ? seconds / 60 : seconds)
    const editable = !pending && controls.durationAvailable && (!controls.durationEntity || live?.connected)
    const picker = el('automatic-lights-duration-picker')
    picker.options = {choices:timeChoices(presets,controls.seconds,timeLabel),value:controls.seconds,disabled:!editable,
      label:t('Czas świecenia po obecności'),previous:t('Krótsze czasy'),next:t('Dłuższe czasy'),
      custom:t('Własny czas'),inputLabel:t('Własny czas (s)'),apply:t('Ustaw czas'),cancel:t('Anuluj'),
      min:controls.min,max:controls.max,step:controls.step}
    picker.addEventListener('duration-select',event => change({duration:event.detail}))
    const time = controls.seconds === null ? '—' : timeLabel(controls.seconds)
    const duration = box('stack',withIcon(el('h3',t('Czas świecenia po obecności')),'◴'))
    if (!compact) duration.append(el('small',t('Aktualny czas: ') + time))
    duration.append(picker)
    if (controls.durationEntity) duration.append(el('small',controls.durationEntity))
    if (compact) {
      currentPhase.textContent = phase
      currentPhase.dataset.tone = controls.disabled === false ? 'green' : 'warm'
      currentTime.textContent = time
      currentTime.setAttribute('aria-label',t('Aktualny czas: ') + time)
    }
    controlsPanel.replaceChildren(automation,duration)
  }
  refresh()
  return {panel,refresh}
}

function renderZones() {
  const zones = saved.config.zones
  if (!zoneId && !editing) zoneId = zones[0]?.id
  const add = button(t('Dodaj strefę'), () => {zoneId = null; exampleDraft = undefined; editing = true; editingMode = 'form'; render()})
  zoneList = box('zone-list')
  for (const zone of zones) {
    const control = button(null, () => {zoneId = zone.id; exampleDraft = undefined; editing = false; render()})
    control.dataset.zone = zone.id
    control.setAttribute('aria-current', String(zone.id === zoneId))
    control.append(el('span',zone.name),pill('—'))
    zoneList.append(control)
  }
  zoneList.append(el('p',t('Brak pasujących stref.'),{'data-empty':'',class:'muted',hidden:''}))
  const sidebar = box('panel',box('row spread',el('h2',t('Strefy')),add),zoneFilters(renderLive),zoneList)
  if (editing) return box('layout', sidebar, editor())
  const zone = currentZone()
  if (!zone) return box('layout',sidebar, section(t('Brak stref'),t('Dodaj strefę albo zaimportuj konfigurację w Ustawieniach.')))
  const edit = withIcon(button(t('Edytuj strefę'), () => {editing = true; editingMode = 'form'; render()}),'✎')
  report = box('stack')
  const controls = zoneControlPanel(zone)
  refreshZoneControls = controls.refresh
  const [reportSearch,input] = field(t('Szukaj lamp, czujników i blokad'), reportQuery,{type:'search'})
  withIcon(reportSearch,'⌕')
  reportSearch.classList.add('zone-search')
  input.addEventListener('input', () => {reportQuery = input.value;renderLive()})
  return box('layout', sidebar, box('panel',
    box('row spread',box('',el('h2',zone.name),el('small',zone.id)),edit), controls.panel, reportSearch, report, zoneLogView(zone.id)))
}

function globalControlPanel(draft) {
  const panel = box('row')
  let pending = false, previous
  function refresh() {
    const helper = saved.config.entitiesConfig.find(item => item.name === 'disabled')?.id
    const state = helper ? live?.globalControl?.disabled ?? null : saved.config.settings.disabled === true
    const key = JSON.stringify([helper,state,pending,live?.connected])
    if (key === previous) return
    previous = key
    const control = withIcon(button(state ? t('Zdejmij blokadę globalną') : t('Włącz blokadę globalną'),async () => {
      pending = true
      refresh()
      try {
        const {configuration} = await request('zone-control','POST',{zone:null,disabled:!state,revision:saved.revision})
        if (configuration) {
          saved = configuration
          draft.settings.disabled = saved.config.settings.disabled
        }
      } catch (error) { feedback(t(error.message),true) }
      finally {pending = false;refresh()}
    }),'⛨')
    control.disabled = pending || state === null || Boolean(helper && !live?.connected)
    const source = helper ?? t('Stan zapisany w aplikacji')
    panel.replaceChildren(control,pill(state === null ? t('Stan niedostępny') : state ? t('Blokada aktywna') : t('Bez blokady'),
      state ? 'warm' : ''),el('small',source))
  }
  refreshGlobalControl = refresh
  refresh()
  return panel
}

function renderSettings() {
  const draft = clone(saved.config)
  const panel = section(t('Ustawienia automatyki'))
  const [languageField, languageSelect] = selectField(t('Język interfejsu'), preference,
    [['auto',t('Jak w Home Assistant')],...Object.entries(languages)])
  languageSelect.addEventListener('change', () => {
    setPreference(languageSelect.value)
    render()
    $('#view select')?.focus()
  })
  describeField(languageSelect,"Wybór jest zapamiętywany w tej przeglądarce. Tryb automatyczny używa obsługiwanego języka Home Assistant lub angielskiego.")
  panel.append(languageField)
  const control = button(saved.enabled ? t('Wstrzymaj automatykę') : t('Włącz automatykę'), async () => {
    if (!saved.enabled && !draft.zones.length) {feedback(t('Najpierw skonfiguruj przynajmniej jedną strefę.'),true);return}
    if (!saved.enabled && !confirm(t('Włączyć sterowanie lampami? Upewnij się, że poprzedni flow Automatic Lights w Node-RED jest wyłączony.'))) return
    if (await save(saved.config, !saved.enabled)) render()
  }, saved.enabled ? '' : 'primary')
  const helpers = box('fields settings-fields')
  const helperHelp = {
    sunStatus: "Zwykle sun.sun. Jego stan nad lub pod horyzontem jest używany przez reguły zależne od słońca.",
    disabled: "Opcjonalna encja, np. input_boolean. Gdy jest włączona, blokuje automatykę we wszystkich strefach. Puste pole pomija tę blokadę.",
  }
  for (const [role,name] of [['sunStatus',t('Encja słońca')],['disabled',t('Globalna blokada')]]) {
    const current = draft.entitiesConfig.find(item => item.name === role)
    const [wrap,input] = field(name,current?.id,{list:'entity-list'})
    const create = createEntityButton(role,id => {
      input.value = id
      input.dispatchEvent(new Event('input'))
    })
    create.hidden = Boolean(input.value)
    input.addEventListener('input', () => {
      create.hidden = Boolean(input.value.trim())
      draft.entitiesConfig = draft.entitiesConfig.filter(item => item.name !== role)
      if (input.value.trim()) draft.entitiesConfig.push({...current,id:input.value.trim(),name:role})
    })
    describeField(input, helperHelp[role])
    helpers.append(box('stack',wrap,create))
  }
  const widgetAccess = el('input',null,{type:'checkbox',id:'widgets-admin-only'})
  widgetAccess.checked = draft.widgetsAdminOnly === true
  widgetAccess.addEventListener('change',()=>{draft.widgetsAdminOnly = widgetAccess.checked})
  const widgetAccessLabel = el('label',t('Widżety tylko dla administratorów'),{class:'check'})
  widgetAccessLabel.prepend(widgetAccess)
  panel.append(widgetAccessLabel)
  describeField(widgetAccess,'Po wyłączeniu zwykli użytkownicy widzą stan lamp zgodnie z uprawnieniami Home Assistanta.')
  const action = button(t('Zapisz ustawienia'), async () => {if (await save(draft)) render()}, 'primary')
  panel.append(box('row',control),el('p',t("Zatrzymuje automatyczne komendy we wszystkich strefach. Ręczne sterowanie lampami nadal działa."),{class:'muted'}),
    el('h3',t('Ustawienia wspólne dla stref')),el('p',t("Strefy mogą nadpisać te wartości. Domyślnie pozostawia opcję nieustawioną. W strefie oznacza to dziedziczenie wartości globalnej."),{class:'muted'}),
    settingsInputs(draft.settings),helpers,globalControlPanel(draft),box('row',action))
  const advanced = el('details')
  const [wrap,input] = jsonEditor(t('Konfiguracja wszystkich stref i ustawień'),saved.config)
  describeField(input,"Edytuj wszystkie ustawienia i strefy w jednym pliku JSON, w tym opcje zaawansowane.")
  advanced.append(el('summary',t('Pełny JSON konfiguracji')),wrap,button(t('Zapisz JSON'), async () => {
    try {
      if (await save(JSON.parse(input.value))) {zoneId = null;render()}
    } catch (error) {feedback(t(error.message),true)}
  }))
  panel.append(advanced,renderConfigurationBackup(),renderSimulationBackup(),
    box('about-panel',
      el('h3',t('O aplikacji Automatic Lights')),
      box('about-version muted',el('span',t('Wersja') + ' '),el('span',aboutVersion,{'data-app-version':''})),
      el('p',t('Steruje oświetleniem na podstawie obecności, ruchu i jasności.')),
      el('p',t('Jeśli aplikacja Ci się przydaje, możesz wesprzeć jej rozwój.'),{class:'muted'}),
      el('a','Buy me a coffee',{class:'coffee-link',href:'https://buymeacoffee.com/buuuudzik',target:'_blank',rel:'noopener noreferrer'})))
  return panel
}

function renderVirtualZones() {
  const panel = section(t('Strefy wirtualne'),t('Połącz warunki stref w grupy AND i OR. Po zapisaniu każda strefa wirtualna pojawi się w Home Assistant jako encja binarna.'))
  const definitions = structuredClone(saved.config.virtualZones ?? [])
  const publishedDefinitions = new Set(definitions)
  const availableZones = saved.config.zones.map(({id,name}) => [id,name])
  const rules = [
    ['present','Obecność'],['absent','Brak obecności'],['lights_on','Co najmniej jedna lampa włączona'],
    ['lights_off','Wszystkie lampy wyłączone'],['automation_on','Automatyka aktywna'],['automation_off','Automatyka wstrzymana'],
  ].map(([value,label]) => [value,t(label)])
  const list = box('stack')
  const newCondition = () => ({zone:availableZones[0]?.[0] ?? '',condition:'present'})

  function renderGroup(group, depth = 0) {
    const [label,operator] = selectField(t('Operator grupy'),group.op,[
      ['and',t('AND · wszystkie warunki')],['or',t('OR · co najmniej jeden warunek')],
    ])
    operator.addEventListener('change',() => {group.op = operator.value})
    const contents = box('stack')
    function drawRules() {
      contents.replaceChildren(...group.rules.map((rule,index) => {
        const remove = button(t('Usuń'),() => {group.rules.splice(index,1);drawRules()})
        remove.disabled = group.rules.length === 1
        if (rule.rules) return box('block',renderGroup(rule,depth + 1),box('row',remove))
        const choices = availableZones.some(([id]) => id === rule.zone) || !rule.zone ? availableZones :
          [...availableZones,[rule.zone,rule.zone]]
        const [zoneLabel,zone] = selectField(t('Strefa'),rule.zone,choices)
        const [conditionLabel,condition] = selectField(t('Warunek'),rule.condition,rules)
        zone.addEventListener('change',() => {rule.zone = zone.value})
        condition.addEventListener('change',() => {rule.condition = condition.value})
        return box('block',box('fields',zoneLabel,conditionLabel),box('row',remove))
      }))
      addRule.disabled = !availableZones.length || group.rules.length >= 20
      addGroup.disabled = addRule.disabled || depth >= 7
    }
    const addRule = button(t('Dodaj warunek'),() => {group.rules.push(newCondition());drawRules()})
    const addGroup = button(t('Dodaj grupę'),() => {group.rules.push({op:'or',rules:[newCondition()]});drawRules()})
    drawRules()
    return box('stack',label,contents,box('row',addRule,addGroup))
  }

  function drawDefinitions() {
    list.replaceChildren(...definitions.map(definition => {
      const [nameLabel,name] = field(t('Nazwa'),definition.name,{maxlength:100})
      const [idLabel,id] = field(t('Identyfikator encji'),definition.id,{maxlength:60,pattern:'[a-z0-9_]+'})
      const published = publishedDefinitions.has(definition)
      id.readOnly = Boolean(published)
      const forceLabel = el('label',t('Publikuj także po aktualizacji strefy, gdy wynik jest bez zmian'),{class:'check'})
      const force = el('input',null,{type:'checkbox'})
      force.checked = definition.forceUpdate
      forceLabel.prepend(force)
      const entity = el('code',null,{'data-virtual-id':definition.id})
      const updateId = () => {
        definition.id = id.value
        entity.dataset.virtualId = id.value
        refreshVirtualZones?.()
  refreshSchedule?.()
      }
      id.addEventListener('input',() => {definition.manualId = true;updateId()})
      name.addEventListener('input',() => {
        definition.name = name.value
        if (!published && !definition.manualId) {
          id.value = name.value.normalize('NFKD').replace(/\p{Mark}/gu,'').toLowerCase().replaceAll('ł','l')
            .replace(/[^a-z0-9]+/g,'_').replace(/^_+|_+$/g,'').slice(0,60)
          updateId()
        }
      })
      force.addEventListener('change',() => {definition.forceUpdate = force.checked})
      return box('block',box('fields',nameLabel,idLabel),entity,forceLabel,renderGroup(definition.rule),
        box('row',button(t('Usuń strefę wirtualną'),() => {
          definitions.splice(definitions.indexOf(definition),1)
          drawDefinitions()
        })))
    }))
    create.disabled = !availableZones.length || definitions.length >= 50
    refreshVirtualZones?.()
  refreshSchedule?.()
  }
  refreshVirtualZones = () => {
    for (const node of list.querySelectorAll('[data-virtual-id]')) {
      const id = node.dataset.virtualId
      const status = live?.connected && live.virtualZones?.find(item => item.id === id)
      node.textContent = id ? 'binary_sensor.automatic_lights_' + id +
        (status?.error ? ' · ' + t(status.error) : status?.state ? ' · ' + status.state : '') : ''
    }
  }
  const create = button(t('Dodaj strefę wirtualną'),() => {
    definitions.push({id:'',name:'',forceUpdate:false,rule:{op:'or',rules:[newCondition()]}})
    drawDefinitions()
    list.lastElementChild.querySelector('input').focus()
  })
  const apply = button(t('Zapisz'),async () => {
    if (definitions.some(item => !item.name.trim() || !/^[a-z0-9_]{1,60}$/.test(item.id)) ||
        new Set(definitions.map(item => item.id)).size !== definitions.length) {
      feedback(t('Podaj nazwę i unikalny identyfikator każdej strefy wirtualnej.'),true)
      return
    }
    const virtualZones = definitions.map(({id,name,forceUpdate,rule}) => ({id,name:name.trim(),forceUpdate,rule}))
    if (await save({...saved.config,virtualZones})) render()
  },'primary')
  drawDefinitions()
  if (!availableZones.length) panel.append(el('p',t('Dodaj zwykłą strefę, aby utworzyć strefę wirtualną.')))
  panel.append(list,box('row',create,apply))
  return panel
}

function renderConfigurationBackup() {
  const download = el('a',t('Pobierz kopię konfiguracji'),{class:'button',href:'api/backup',download:''})
  const file = el('input',null,{type:'file',accept:'application/json,.json',hidden:''})
  const choose = button(t('Wybierz plik JSON'),()=>file.click())
  const hint = el('p',t('Przeciągnij i upuść kopię JSON tutaj.'),{class:'muted'})
  const selected = el('p',null,{role:'status',class:'muted',hidden:''})
  const drop = box('backup-drop',hint,box('row',choose),file,selected)
  let pending
  const restore = button(t('Importuj plik'),async()=>{
    if (!pending || !confirm(t('Zastąpić bieżącą konfigurację i wstrzymać automatykę?'))) return
    const input = pending
    choose.disabled = restore.disabled = true
    try {
      if (await save(JSON.parse(await input.text()),false)) {zoneId = null; view = 'zones';render()}
    } catch (error) {feedback(t(error.message),true)}
    finally {choose.disabled = restore.disabled = false}
  },'primary')
  restore.disabled = true
  function selectBackup(input) {
    if (!input || choose.disabled) return
    pending = input
    selected.textContent = input.name
    selected.hidden = false
    restore.disabled = false
  }
  file.addEventListener('change',()=>{
    selectBackup(file.files[0])
    file.value = ''
  })
  drop.addEventListener('dragover',event=>{
    if (!event.dataTransfer.types.includes('Files')) return
    event.preventDefault()
    event.dataTransfer.dropEffect = choose.disabled ? 'none' : 'copy'
    drop.classList.toggle('receiving',!choose.disabled)
  })
  drop.addEventListener('dragleave',event=>{
    if (!drop.contains(event.relatedTarget)) drop.classList.remove('receiving')
  })
  drop.addEventListener('drop',event=>{
    if (!event.dataTransfer.types.includes('Files')) return
    event.preventDefault()
    drop.classList.remove('receiving')
    if (event.dataTransfer.files.length !== 1) {feedback(t('Wybierz plik JSON.'),true);return}
    selectBackup(event.dataTransfer.files[0])
  })
  return box('block',el('h3',t('Kopia konfiguracji')),box('row',download),
    el('p',t('Przywróć kopię albo zaimportuj konfigurację Node-RED'),{class:'muted'}),drop,box('row',restore))
}

function renderConfigurationExamples() {
  const examples = el('details')
  examples.append(el('summary',t('Przykłady pełnej konfiguracji')))
  const list = box('blocks')
  for (const [id,name,text] of [['basic',t('Przedpokój'),t('Czujnik ruchu, kontaktron i różna jasność za dnia i w nocy.')],
    ['shared-presence',t('Kuchnia i jadalnia'),t('Wspólna obecność między strefami i wiele lamp.')]]) {
    const demo = block(name,text)
    demo.append(box('row',el('a',t('Pobierz JSON'),{class:'button',href:'api/examples/' + id,download:id + '.json'}),
      button(t('Wczytaj przykład'), async () => {
        if (!confirm(t('Zastąpić konfigurację przykładem i wstrzymać automatykę?'))) return
        try {
          if (await save(await request('examples/' + id),false)) {zoneId = null;view = 'zones';render()}
        } catch (error) {feedback(t(error.message),true)}
      })))
    list.append(demo)
  }
  examples.append(list)
  return examples
}

function renderGuide() {
  const panel = section(t('Przewodnik'),t('Przejdź przez konfigurację krok po kroku albo wybierz scenariusz i otwórz szkic strefy.'))
  const local = text => text[language] ?? text.en
  for (const [heading,body] of chapters) {
    const chapter = el('details')
    chapter.append(el('summary',local(heading)),el('p',local(body)))
    panel.append(chapter)
  }
  const [search,query] = field(t('Szukaj scenariuszy'),'',{type:'search'})
  const empty = el('p',t('Brak pasujących przykładów.'),{class:'muted',hidden:''})
  const examples = box('blocks')
  for (const scenario of scenarios) {
    const title = local(scenario.title)
    const [sourceLabel,source] = selectField(t('Strefa źródłowa'),'',[
      ['',t('Wybierz strefę')], ...saved.config.zones.map(zone => [zone.id,zone.name]),
    ])
    const create = button(t('Utwórz strefę z przykładu'),() => {
      const base = 'zone.example_' + scenario.id.replaceAll('-','_')
      let id = base
      for (let suffix = 2; saved.config.zones.some(zone => zone.id === id); suffix++) id = base + '_' + suffix
      exampleDraft = {
        id, name:title, settings:clone(scenario.settings), entitiesConfig:clone(scenario.entities),
        ...(scenario.source ? {presenceFromZones:[source.value]} : {}),
        ...(scenario.detectorSwitchOnGates ? {detectorSwitchOnGates:clone(scenario.detectorSwitchOnGates)} : {}),
      }
      zoneId = null
      editing = true
      editingMode = 'form'
      view = 'zones'
      render()
    },'primary')
    const example = box('block',el('h3',title),el('p',local(scenario.setup)),el('p',local(scenario.test)))
    if (scenario.source) {
      create.disabled = true
      source.addEventListener('change',() => {create.disabled = !source.value})
      example.append(sourceLabel)
      if (!saved.config.zones.length) example.append(el('small',t('Najpierw utwórz strefę źródłową z czujką.')))
    }
    example.append(create)
    examples.append(example)
  }
  query.addEventListener('input',() => {
    for (const example of examples.children) example.hidden = !matches(example.textContent,query.value)
    empty.hidden = Boolean(examples.querySelector(':scope > :not([hidden])'))
  })
  panel.append(el('h3',t('Scenariusze oświetlenia')),search,examples,empty,renderConfigurationExamples())
  return panel
}

function renderSimulationBackup(onImport) {
  const backupPath = 'presence-simulation/history/backup'
  const download = el('a',t('Pobierz kopię historii'),{class:'button',href:'api/' + backupPath,download:''})
  const [backupLabel,backupFile] = field(t('Plik kopii historii symulacji'),'',{type:'file',accept:'application/json,.json'})
  const importButton = button(t('Wczytaj historię'),async () => {
    const file = backupFile.files[0]
    if (!file) {feedback(t('Wybierz plik JSON.'),true);return}
    if (file.size > 16 * 1024 * 1024) {feedback(t('Kopia historii przekracza 16 MiB.'),true);return}
    importButton.disabled = true
    try {
      let backup
      try {backup = JSON.parse(await file.text())}
      catch {throw new Error('Nieprawidłowa kopia historii symulacji.')}
      await request(backupPath,'POST',backup)
      backupFile.value = ''
      feedback(t('Wczytano historię symulacji.'))
      await onImport?.()
    } catch (error) {
      feedback(t(error.message),true)
    } finally {
      importButton.disabled = false
    }
  })
  return box('block',el('h3',t('Kopia historii symulacji')),
    el('p',t('Wczytanie łączy nagrania i aktywność z ostatnich 14 dni z bieżącą historią.'),{class:'muted'}),
    box('row',download),backupLabel,box('row',importButton))
}

const playbackResults = {
  planned:'Zaplanowano',sent:'Wysłano polecenie',confirmed:'Potwierdzono zmianę stanu',failed:'Polecenie nie powiodło się',
}

function simulationChart({rows,end}, hidden) {
  const graph = box('simulation-chart')
  const clock = second => String(Math.floor(second/3600)).padStart(2,'0') + ':' + String(Math.floor(second/60)%60).padStart(2,'0')
  const percent = second => Math.max(0,Math.min(100,second/864)) + '%'
  const visible = rows.filter(row => !hidden.has(row.zone))
  if (!visible.length) return el('p',t('Brak danych dla wybranych stref i dnia.'),{class:'muted'})
  const ticks = Array.from({length:7},(_,i) => el('span',clock(i*14400)))
  graph.append(box('simulation-chart-row',el('span'),box('simulation-axis',...ticks)))
  for (const row of visible) {
    const name = box('simulation-chart-label',el('strong',row.name),el('small',row.entity))
    const track = box('simulation-track')
    const values = el('ul',null,{class:'simulation-events'})
    const details = el('details')
    details.append(el('summary',t('Przełączenia') + ' · ' + row.name + ' · ' + row.entity),values)
    let start
    function interval(from,to,open = false) {
      if (to <= from) return
      const bar = el('span',null,{class:'simulation-interval'+(open?' pending':''),
        style:'--start:'+percent(from)+';--end:'+percent(to),title:clock(from)+'–'+clock(to)})
      track.append(bar)
    }
    for (const {second,state} of row.events) {
      if (state === 'on') start ??= second
      else if (start !== undefined) {interval(start,second);start = undefined}
      else track.append(el('span',null,{class:'simulation-marker recording',style:'--start:'+percent(second),title:t('Wyłącz')+' · '+clock(second)}))
      values.append(el('li',clock(second)+' · '+t(state === 'on' ? 'Włącz' : 'Wyłącz')+' · '+t('Nagranie')))
    }
    if (start !== undefined) interval(start,end,true)
    for (const {second,state,result} of row.simulation) {
      const label = clock(second)+' · '+t(state === 'on' ? 'Włącz' : 'Wyłącz')+' · '+t(playbackResults[result])
      track.append(el('span',null,{class:'simulation-marker '+result,style:'--start:'+percent(second),title:label}))
      values.append(el('li',label))
    }
    graph.append(box('simulation-chart-row',name,track),details)
  }
  return graph
}

function renderSimulation() {
  const panel = section(t('Symulacja obecności'),
    t('Po włączeniu symulacja odtwarza rzeczywiste cykle włączenia i wyłączenia lamp. Włącz ją, gdy dom jest pusty.'))
  const spec = saved.config.presenceSimulation ?? {}
  const status = el('p',t('Wczytywanie historii symulacji…'),{role:'status'})
  const history = el('small')
  const issue = el('p',null,{role:'status',class:'error',hidden:''})
  const excluded = box('simulation-exclusions')
  const hiddenZones = new Set()
  const [chartLabel,chartDay] = selectField(t('Dzień na wykresie'),'',[])
  const chartFilters = box('row simulation-chart-filters')
  const chart = box('simulation-chart-scroll')
  const chartLegend = box('row simulation-legend',...[
    ['recording','Nagranie'],...Object.entries(playbackResults),
  ].map(([kind,label]) => el('span',t(label),{'data-kind':kind})))
  const activity = el('ol',null,{class:'zone-history simulation-activity'})
  let chartData, chartRequest = 0, lastChartRevision
  const dayFormat = new Intl.DateTimeFormat(language,{weekday:'long',day:'numeric',month:'short',timeZone:'UTC'})
  function drawChart() {
    chart.replaceChildren(simulationChart(chartData,hiddenZones))
  }
  function drawHistory(result) {
    chartData = result
    chartDay.replaceChildren(...result.days.map(value => el('option',dayFormat.format(new Date(value+'T12:00:00Z')),{value})))
    chartDay.value = result.day
    const available = new Map(result.rows.map(row => [row.zone,row.name]))
    chartFilters.replaceChildren(...[...available].map(([zone,name]) => {
      const label = el('label',name,{class:'check'})
      const check = el('input',null,{type:'checkbox'})
      check.checked = !hiddenZones.has(zone)
      check.addEventListener('change',() => {
        if (check.checked) hiddenZones.delete(zone)
        else hiddenZones.add(zone)
        drawChart()
      })
      label.prepend(check)
      return label
    }))
    drawChart()
    activity.replaceChildren(...result.latest.map(event => {
      const row = el('li')
      row.append(el('time',stamp(event.at),{datetime:new Date(event.at).toISOString()}),
        el('p',t(event.state === 'on' ? 'Włącz' : 'Wyłącz')+' · '+event.entity+' · '+t(playbackResults[event.result])),
        el('small',event.names.join(', ')))
      return row
    }))
    if (!result.latest.length) activity.append(el('li',t('Brak przełączeń wykonanych przez symulację.')))
  }
  async function loadChart() {
    const sequence = ++chartRequest
    const params = chartDay.value ? '?' + new URLSearchParams({day:chartDay.value}) : ''
    try {
      const result = await request('presence-simulation/history' + params)
      if (sequence === chartRequest) drawHistory(result)
    } catch (error) {
      if (sequence === chartRequest) chart.replaceChildren(el('p',t(error.message),{role:'status',class:'error'}))
    }
  }
  chartDay.addEventListener('change',loadChart)
  const exclusions = new Map(saved.config.zones.map(zone => {
    const label = el('label',zone.name,{class:'check'})
    const check = el('input',null,{type:'checkbox','aria-label':t('Wyklucz z odtwarzania')+' · '+zone.name})
    check.disabled = true
    check.addEventListener('change',async () => {
      check.disabled = true
      try {show(await request('presence-simulation/exclusion','POST',{zone:zone.id,excluded:check.checked}))}
      catch (error) {feedback(t(error.message),true);show(current)}
    })
    label.prepend(check)
    excluded.append(label)
    return [zone.id,check]
  }))
  const playback = button(t('Włącz symulację'),async () => {
    playback.disabled = true
    try {show(await request('presence-simulation','POST',{enabled:!current.requested}))}
    catch (error) {feedback(t(error.message),true);show(current)}
  },'primary')
  playback.disabled = true
  const [modeLabel,mode] = selectField(t('Sposób odtwarzania'),spec.mode ?? 'replay',[
    ['replay',t('Odtwórz o tych samych porach')],['inspired',t('Zmieniaj pory o maksymalnie 10 minut')],
  ])
  const [dayLabel,day] = selectField(t('Dzień z historii'),spec.sourceDay ?? '',[
    ['',t('Ostatni dzień z pełnymi cyklami')], ...(spec.sourceDay ? [[spec.sourceDay,spec.sourceDay]] : []),
  ])
  const [switchLabel,switchInput] = field(t('Encja sterująca symulacją'),spec.switchEntity,{
    list:'entity-list',placeholder:'input_boolean.symulacja_obecnosci',
  })
  const [awayLabel,away] = field(t('Opcjonalna encja nieobecności'),spec.awayEntity,{list:'entity-list',placeholder:'group.domownicy'})
  const [stateLabel,awayState] = field(t('Stan oznaczający pusty dom'),spec.awayState ?? 'not_home')
  const recordLabel = el('label',t('Nagrywaj włączenia i wyłączenia lamp'),{class:'check'})
  const record = el('input',null,{type:'checkbox'})
  record.checked = spec.recording !== false
  recordLabel.prepend(record)
  const zones = el('fieldset',null,{class:'simulation-zones'})
  zones.append(el('legend',t('Strefy symulacji')))
  const selected = new Set(spec.zones ?? saved.config.zones.map(zone => zone.id))
  const selections = saved.config.zones.map(zone => {
    const label = el('label',zone.name,{class:'check'})
    const check = el('input',null,{type:'checkbox',value:zone.id})
    check.checked = selected.has(zone.id)
    label.prepend(check)
    zones.append(label)
    return check
  })
  if (!selections.length) zones.append(el('p',t('Brak stref'),{class:'muted'}))
  const apply = button(t('Zapisz ustawienia'),async () => {
    const config = clone(saved.config)
    const targets = selections.filter(check => check.checked).map(check => check.value)
    config.presenceSimulation = {
      recording:record.checked, mode:mode.value,
      ...(targets.length === selections.length ? {} : {zones:targets}),
      ...(day.value ? {sourceDay:day.value} : {}),
      ...(switchInput.value.trim() ? {switchEntity:switchInput.value.trim()} : {}),
      ...(away.value.trim() ? {awayEntity:away.value.trim(),awayState:awayState.value.trim()} : {}),
    }
    if (await save(config)) render()
  },'primary')
  let current
  function show(state) {
    if (!state) return
    current = state
    status.textContent = t({
      offline:'Brak połączenia z Home Assistant',off:'Symulacja wyłączona',occupied:'Oczekiwanie na potwierdzenie nieobecności',
      'no-zones':'Brak wybranych stref z lampami', 'no-history':'Brak pełnych cykli z poprzednich dni',
      running:'Symulacja aktywna',
    }[state.phase])
    if (state.source) status.append(' · ',t('Dzień z historii'), ' ',state.source)
    if (state.next) status.append(' · ', t('Następne przełączenie'), ' ',stamp(state.next))
    playback.disabled = false
    playback.textContent = t(state.requested ? 'Wyłącz symulację' : 'Włącz symulację')
    issue.hidden = !state.error
    issue.textContent = state.error ? t(state.error) : ''
    const disabledZones = new Set(state.excludedZones ?? [])
    for (const [zone,check] of exclusions) {
      check.checked = disabledZones.has(zone)
      check.disabled = false
    }
    const chartRevision = JSON.stringify([state.historyRevision,state.activityRevision,state.next,state.phase,state.excludedZones])
    if (lastChartRevision !== chartRevision) {
      lastChartRevision = chartRevision
      void loadChart()
    }
    if (state.days) {
      const desired = day.value
      day.replaceChildren(el('option',t('Ostatni dzień z pełnymi cyklami'),{value:''}),
        ...state.days.map(item => el('option',item.day + ' · ' + item.cycles,{value:item.day})))
      if (desired && !state.days.some(item => item.day === desired)) day.append(el('option',desired,{value:desired}))
      day.value = desired ?? ''
      history.textContent = t('Zapisane przełączenia') + ' · ' + state.events
    }
  }
  const reload = async () => {
    try {show(await request('presence-simulation'));await loadChart()}
    catch (error) {issue.hidden = false;issue.textContent = t(error.message)}
  }
  refreshSimulation = show
  void reload()
  inventory().catch(() => {})
  panel.append(box('block',el('h3',t('Odtwarzanie')),status,history,issue,
    box('row',playback,button(t('Odśwież historię'),reload))),
    box('block',el('h3',t('Tymczasowo wyklucz strefy z odtwarzania')),
      el('p',t('Wykluczenie obowiązuje do ponownego włączenia strefy lub restartu dodatku. Nagrywanie wykluczonych stref nadal działa zgodnie z ustawieniami.')),excluded),
    box('block',el('h3',t('Wykres historii oświetlenia')),chartLabel,chartFilters,
      el('p',t('Paski pokazują nagrany czas świecenia. Znaczniki pokazują osobno zaplanowane przełączenia i polecenia symulacji.'),{class:'muted'}),
      chartLegend,chart,el('h3',t('Ostatnia aktywność symulacji')),activity),
    renderSimulationBackup(reload),
    box('block',el('h3',t('Ustawienia symulacji')),recordLabel,
      el('small',t('Historia obejmuje do 14 dni. Dane pozostają w dodatku, a symulowane przełączenia nie trafiają do nagrania.')),
      el('p',t('Wybierz lampy, których używasz także bez ruchu, np. oświetlenie salonu. Lampy zewnętrzne, które zwykle reagują na ruch, pomiń lub nagrywaj osobno. Jeśli z zewnątrz widać pusty podjazd, ich nagłe włączenie może wyglądać nienaturalnie.')),
      box('fields',modeLabel,dayLabel,switchLabel,awayLabel,stateLabel),
      box('row',createEntityButton('simulation',id => {switchInput.value = id})),zones,box('row',apply)))
  return panel
}

const cardDrafts = new Map()
const miniCardField = ['mini','Tryb mini','Kompaktowa karta z lampami, blokadą i czasem świecenia.',{choices:[['','Domyślnie'],['true','Tak']]}]
const outputNamesCardField = ['show-output-names','Nazwy wyjść','Pokaż nazwy lamp i przełączników pod ikonami w trybie mini.',{choices:[['','Domyślnie'],['true','Tak']]}]
const scrollbarCardField = ['scrollbar','Pasek przewijania','Na ekranie dotykowym pokaż pasek, gdy lista się nie mieści.',{choices:[['','Domyślnie'],['true','Tak']]}]
const cardFields = {
  'automatic-lights-simulation': [
    ['title','Tytuł','Nagłówek karty. Puste pole używa domyślnego tytułu.'],
  ],
  'automatic-lights': [
    miniCardField,
    scrollbarCardField,
    outputNamesCardField,
    ['title','Tytuł','Nagłówek karty. Puste pole używa domyślnego tytułu.'],
    ['max_height','Maksymalna wysokość karty (px)','Opcjonalny limit wysokości karty. Zawartość pod nagłówkiem przewija się po przekroczeniu limitu.',{type:'number',min:1,step:'any'}],
    ['time_zone','Strefa czasowa','Strefa IANA używana do wyświetlania czasu. Domyślnie strefa Home Assistanta.',{suggest:'time-zones'}],
    ['stale_after_seconds','Ostrzeżenie po (s)','Po ilu sekundach bez publikacji wyróżnić wiek danych. Puste pole wyłącza próg.',{type:'number',step:'any',min:0}],
    ['white_background','Białe tło','Użyj jasnego tła niezależnie od motywu Home Assistanta.',{choices:[['','Domyślnie'],['true','Tak'],['false','Nie']]}],
  ],
  'automatic-light-zone': [
    miniCardField,
    scrollbarCardField,
    outputNamesCardField,
    ['zone_id','ID strefy','Wybierz strefę lub pozostaw puste ID strefy i lampy, aby pokazać wszystkie strefy.',{suggest:'zones'}],
    ['light_entity','Lampa lub przełącznik','Opcjonalnie wskaż lampę. Bez ID strefy karta dopasuje strefę po lampie.',{domains:['light','switch']}],
    ['max_height','Maksymalna wysokość listy (px)','Opcjonalny limit wysokości przewijanej listy wszystkich stref.',{type:'number',min:1,step:'any'}],
    ['title','Tytuł','Nagłówek karty. Domyślnie nazwa strefy.'],
    ['door_entity','Kontaktron','Wybierz inny kontaktron. Domyślnie pierwszy kontaktron strefy.',{domains:['binary_sensor']}],
    ['door_open_state','Stan otwartych drzwi','Opcjonalne nadpisanie stanu otwartych drzwi. Karta domyślnie używa polaryzacji strefy.',{choices:[['','Domyślnie'],['on','on'],['off','off']]}],
    ['sun_entity','Encja słońca','Encja słońca używana do wyświetlenia blokady włączania.',{domains:['sun']}],
    ['sun_azimuth_threshold','Próg azymutu (°)','Próg dla odczytu azymutu przy braku danych strefy. Domyślnie 0°.',{type:'number',step:'any'}],
    ['duration_entity','Encja czasu podtrzymania','Pomocnik liczbowy używany przy braku danych strefy. Wartość w sekundach.',{domains:['input_number','number']}],
    ['disabled_entity','Encja blokady automatyki','Przełącznik blokady używany przy braku danych strefy.',{domains:['input_boolean','switch']}],
    ['color_entity','Encja koloru','Lampa używana do sterowania kolorem i jasnością. Domyślnie główna encja.',{domains:['light']}],
    ['icon_entity','Encja ikony','Pobiera ikonę z atrybutu icon wskazanej encji.',{domains:[]}],
    ['icon','Ikona','Domyślna ikona lampy. Możesz wpisać własny identyfikator mdi:.',{suggest:'icons'}],
    ['icon_on','Ikona włączonej lampy','Opcjonalna ikona zastępująca domyślną, gdy lampa jest włączona.',{suggest:'icons'}],
    ['icon_off','Ikona wyłączonej lampy','Opcjonalna ikona zastępująca domyślną, gdy lampa jest wyłączona.',{suggest:'icons'}],
  ],
}
const iconSuggestions = ['mdi:lightbulb','mdi:lightbulb-outline','mdi:lightbulb-on','mdi:lamp','mdi:floor-lamp',
  'mdi:ceiling-light','mdi:led-strip-variant','mdi:outdoor-lamp','mdi:wall-sconce-flat']

function zoneOutputs(id) {
  const zone = saved.config.zones.find(item => item.id === id)
  const output = zone?.entitiesConfig.find(item => item.name === 'output')
  return output?.array?.map(item => item.id) ?? [output?.id].filter(Boolean)
}

function cardYaml(config) {
  const scalar = value => typeof value === 'string' ? JSON.stringify(value) : String(value)
  return Object.entries(config).flatMap(([key,value]) => Array.isArray(value) ? [
    key + ':',
    ...value.flatMap(({value,label}) => ['  - value: ' + value, ...(label ? ['    label: ' + scalar(label)] : [])]),
  ] : [key + ': ' + (key === 'type' ? value : scalar(value))]).join('\n')
}

function yamlOutput(code) {
  const pre = el('pre',code,{tabindex:'0','aria-label':'YAML'})
  const copy = button(t('Kopiuj YAML'), async () => {
    try {await navigator.clipboard.writeText(pre.textContent);feedback(t('Skopiowano YAML.'))}
    catch {
      const selection = window.getSelection()
      const range = document.createRange()
      range.selectNodeContents(pre)
      selection.removeAllRanges()
      selection.addRange(range)
      pre.focus()
      feedback(t('Zaznacz i skopiuj kod z przykładu.'),true)
    }
  })
  return {pre,copy}
}

function cardBuilder(type, title, entityLists) {
  const isZone = type === 'automatic-light-zone'
  const firstZone = currentZone() ?? saved.config.zones[0]
  if (!cardDrafts.has(type)) cardDrafts.set(type,isZone && firstZone ? {zone_id:firstZone.id} : {})
  const draft = cardDrafts.get(type)
  const fields = box('fields card-fields')
  const controls = new Map()
  const {pre,copy} = yamlOutput('')
  const invalid = el('p',null,{role:'status',class:'muted',hidden:''})
  const canvas = box('demo-cards')
  const status = el('p',null,{role:'status',class:'muted',hidden:''})
  const preview = el('div',null,{class:'card-preview',id:'demo-' + type,hidden:''})
  const toggle = button(t('Pokaż demo'),showDemo)
  toggle.setAttribute('aria-controls',preview.id)
  toggle.setAttribute('aria-expanded','false')
  preview.append(status,canvas)
  let mountDemo, loadingDemo = false, renderedCode
  function updateDemo(config, code) {
    if (preview.hidden || !mountDemo || code === renderedCode) return
    if (config) mountDemo(canvas,language,config)
    else canvas.replaceChildren()
    renderedCode = code
  }
  function update() {
    const config = {type:'custom:' + type}
    const invalidFields = []
    for (const [key,input] of controls) {
      const value = input.value.trim()
      let valid = input.validity.valid
      if (key === 'stale_after_seconds' && value) valid &&= input.valueAsNumber > 0
      if (key === 'time_zone' && value) {
        try { new Intl.DateTimeFormat('en',{timeZone:value}) } catch { valid = false }
      }
      input.setAttribute('aria-invalid',String(!valid))
      if (!valid) invalidFields.push(key)
      if (value) config[key] = input.type === 'number' ? input.valueAsNumber :
        ['white_background','mini','show-output-names','scrollbar'].includes(key) ? value === 'true' : value
      draft[key] = input.value
    }
    const presets = [...presetRows.children].map(row => {
      const [seconds,label] = row.querySelectorAll('input')
      const valid = seconds.validity.valid
      seconds.setAttribute('aria-invalid',String(!valid))
      if (!valid) invalidFields.push('duration_presets')
      return {value:seconds.valueAsNumber, ...(label.value.trim() ? {label:label.value.trim()} : {})}
    })
    draft.duration_presets = presets
    if (presets.length) config.duration_presets = presets
    const code = invalidFields.length ? '' : cardYaml(config)
    pre.textContent = code
    pre.hidden = copy.disabled = !code
    invalid.hidden = Boolean(code)
    invalid.textContent = code ? '' : t('Sprawdź pola konfiguracji') + ' · ' + [...new Set(invalidFields)].join(', ')
    updateDemo(code ? config : null, code)
  }

  for (const [key,label,hint,options = {}] of cardFields[type]) {
    const {choices,domains,suggest,...attrs} = options
    const list = domains ? entityLists(domains) : suggest ? 'card-' + suggest : null
    if (domains) {
      attrs.pattern = (domains.length ? '(?:' + domains.join('|') + ')' : '[a-zA-Z0-9_]+') + '\\.[a-zA-Z0-9_]+'
    }
    const [wrap,input] = choices ? selectField(t(label), draft[key], choices.map(([value,text]) => [value,t(text)])) :
      field(t(label),draft[key],{...attrs,...(list ? {list,autocomplete:'off'} : {})})
    wrap.prepend(el('code',key,{class:'card-field-key'}))
    fields.append(wrap)
    describeField(input,hint)
    controls.set(key,input)
  }

  const presetRows = box('card-presets')
  const appendPreset = (preset = {}) => {
    const [seconds,valueInput] = field(t('Sekundy'),Number.isFinite(preset.value) ? preset.value : '',{type:'number',min:0,step:'any',required:''})
    const [label,labelInput] = field(t('Etykieta opcjonalna'),preset.label,{placeholder:'1.5 min'})
    const remove = button(t('Usuń'), () => { row.remove();update() })
    const row = box('card-preset',seconds,label,remove)
    valueInput.addEventListener('input',update)
    labelInput.addEventListener('input',update)
    presetRows.append(row)
    return valueInput
  }
  if (isZone) {
    for (const preset of draft.duration_presets ?? []) appendPreset(preset)
    const zoneInput = controls.get('zone_id')
    const suggestOutputs = () => {
      const outputs = zoneOutputs(zoneInput.value.trim())
      entityLists(['light','switch'],outputs)
      controls.get('light_entity').placeholder = outputs[0] ?? 'light.przyklad'
    }
    suggestOutputs()
    zoneInput.addEventListener('input',suggestOutputs)
  }
  fields.addEventListener('input',update)
  async function showDemo() {
    preview.hidden = !preview.hidden
    toggle.setAttribute('aria-expanded',String(!preview.hidden))
    toggle.textContent = t(preview.hidden ? 'Pokaż demo' : 'Ukryj demo')
    if (preview.hidden) return
    if (mountDemo) {update();return}
    if (loadingDemo) return
    loadingDemo = true
    status.hidden = false
    status.textContent = t('Wczytywanie kart…')
    try {
      mountDemo = (await import('./card-demo.js')).mountCardDemo
      if (preview.isConnected) {status.hidden = true;update()}
    } catch {status.textContent = t('Nie udało się wczytać podglądu kart.')}
    finally {loadingDemo = false}
  }
  const builder = box('block card-builder',el('h3',title),fields)
  if (isZone) builder.append(box('stack',
    box('stack',el('code','duration_presets'),el('small',t('Opcjonalne czasy w sekundach używane przed odebraniem ustawień strefy.'),{class:'field-help'})),
    presetRows,box('row',button(t('Dodaj czas'), () => { appendPreset().focus();update() }))))
  const demoHelp = el('p',t('Demo działa na danych przykładowych. Karta na dashboardzie wymaga jednorazowego włączenia integracji w configuration.yaml i restartu Home Assistanta.'),{class:'muted'})
  demoHelp.append(' ',el('a',t('Instrukcja uruchomienia karty'),{href:'#card-setup'}))
  builder.append(invalid,pre,box('row',copy,toggle),demoHelp,preview)
  update()
  return builder
}

function renderCards() {
  const panel = section(t('Widżety'))
  const installation = el('p',t('Sprawdzanie zainstalowanych kart…'),{role:'status',class:'muted'})
  const resourceYaml = resources => resources.map(url => '- url: ' + url + '\n  type: module').join('\n')
  const {pre:resources,copy:copyResources} = yamlOutput(resourceYaml(
    ['automatic-lights.js','automatic-light-zone.js','automatic-lights-simulation.js'].map(file => '/local/automatic-lights-app/' + file)))
  const integrationStatus = el('p',null,{role:'status',class:'muted'})
  function showCardStatus({state,integrationState,coreState,resources:urls}) {
    installation.textContent = t({
      current:'Zainstalowane pliki kart są aktualne.',
      outdated:'Zainstalowane pliki kart są nieaktualne lub niekompletne.',
      missing:'Pliki kart nie są jeszcze zainstalowane.',
    }[state])
    integrationStatus.textContent = t({
      missing:'Zainstaluj pliki integracji Automatic Lights.',
      outdated:'Zaktualizuj pliki integracji Automatic Lights.',
      current:coreState === 'current' ? 'Home Assistant używa aktualnej integracji Automatic Lights.' :
        coreState === 'restart' ? 'Sprawdź wpis automatic_lights: w configuration.yaml i zrestartuj Home Assistant Core, aby wczytać integrację.' :
          'Nie udało się potwierdzić wersji integracji uruchomionej w Home Assistant.',
    }[integrationState] ?? '')
    integrationStatus.classList.toggle('error',integrationState === 'outdated' || coreState === 'restart')
    installation.classList.toggle('error',state === 'outdated')
    install.textContent = t(state === 'outdated' || integrationState === 'outdated' ? 'Zaktualizuj karty' :
      state === 'current' && integrationState === 'current' ? 'Zainstaluj ponownie' : 'Zainstaluj karty i integrację')
    resources.textContent = resourceYaml(urls)
  }
  const install = button(t('Zainstaluj karty i integrację'), async () => {
    install.disabled = true
    try {
      showCardStatus(await request('cards/install','POST',{}))
      feedback(t('Zainstalowano karty i integrację Automatic Lights.'))
    } catch (error) {feedback(t(error.message),true)}
    finally {install.disabled = false}
  },'primary')
  const refreshStatus = button(t('Sprawdź wersję kart'), async () => {
    refreshStatus.disabled = install.disabled = true
    try {showCardStatus(await request('cards/status'))}
    catch {
      installation.classList.add('error')
      installation.textContent = t('Nie udało się sprawdzić plików kart.')
    } finally {refreshStatus.disabled = install.disabled = false}
  })
  const lists = new Map()
  let availableEntities = []
  const fillList = ({node,domains,preferred = []}) => {
    const choices = new Map(availableEntities.filter(({id}) => !domains.length || domains.includes(id.split('.')[0]))
      .map(({id,name}) => [id,name]))
    const ids = new Set([...preferred, ...choices.keys()])
    node.replaceChildren(...[...ids].map(id => el('option',null,{value:id,label:choices.get(id) ?? id})))
  }
  const entityLists = (domains, preferred) => {
    const id = 'card-entities-' + (domains.join('-') || 'all')
    if (!lists.has(id)) {
      const entry = {node:el('datalist',null,{id}),domains}
      lists.set(id,entry)
      panel.append(entry.node)
    }
    const entry = lists.get(id)
    if (preferred) entry.preferred = preferred.filter(id => domains.includes(id.split('.')[0]))
    fillList(entry)
    return id
  }
  request('inventory').then(entries => {
    availableEntities = entries
    for (const list of lists.values()) fillList(list)
  }).catch(() => {})
  const suggestions = (id, entries) => {
    const list = el('datalist',null,{id})
    for (const [value,label] of entries) list.append(el('option',null,{value,label}))
    return list
  }
  const timeZones = [Intl.DateTimeFormat().resolvedOptions().timeZone,'UTC',...(Intl.supportedValuesOf?.('timeZone') ?? [])]
  panel.append(suggestions('card-zones',saved.config.zones.map(({id,name}) => [id,name])),
    suggestions('card-icons',iconSuggestions.map(icon => [icon,icon])),
    suggestions('card-time-zones',[...new Set(timeZones)].map(zone => [zone,zone])))
  const yaml = (title,code) => {
    const {pre,copy} = yamlOutput(code)
    return box('block',el('h3',title),pre,copy)
  }
  const integrationYaml = yaml(t('Włącz integrację w Home Assistant'),'automatic_lights:')
  const configStatus = el('p',t('Sprawdzanie configuration.yaml…'),{role:'status',class:'muted'})
  function showIntegrationConfig({configured, changed}) {
    configStatus.classList.remove('error')
    configStatus.textContent = t(changed ? 'Dopisano wpis z komentarzem. Zrestartuj Home Assistant, aby włączyć integrację.' :
      configured ? 'Wpis jest już w configuration.yaml. Jeśli został właśnie dodany, zrestartuj Home Assistant.' :
        'W configuration.yaml brakuje wpisu Automatic Lights.')
    addIntegration.disabled = configured
  }
  const addIntegration = button(t('Dopisz do configuration.yaml'), async () => {
    addIntegration.disabled = true
    try {showIntegrationConfig(await request('cards/integration-config','POST',{}))}
    catch (error) {
      configStatus.classList.add('error')
      configStatus.textContent = t(error.message)
      addIntegration.disabled = false
    }
  },'primary')
  addIntegration.disabled = true
  request('cards/integration-config').then(showIntegrationConfig).catch(() => {
    configStatus.classList.add('error')
    configStatus.textContent = t('Nie udało się sprawdzić configuration.yaml. Możesz dodać wpis ręcznie.')
  })
  integrationYaml.querySelector('h3').after(el('p',t('Dopisz wpis przyciskiem lub skopiuj go do głównego poziomu configuration.yaml. Po dodaniu zrestartuj Home Assistant. Widżety udostępniają strefy zgodnie z uprawnieniami konta Home Assistant.')),configStatus,box('row',addIntegration))
  const setup = el('section',null,{id:'card-setup','aria-label':t('Instrukcja uruchomienia karty')})
  const steps = el('ol',null,{class:'card-setup'})
  const installStep = el('li')
  installStep.append(box('block',el('h3',t('Skopiuj pliki kart i integracji')),box('row',install,refreshStatus),installation,integrationStatus))
  const integrationStep = el('li')
  integrationStep.append(integrationYaml)
  const resourcesStep = el('li')
  resourcesStep.append(box('block',el('h3',t('Dodaj zasoby dashboardu')),
    el('p',t('W ustawieniach zasobów dashboardu dodaj podane adresy jako moduły JavaScript. Następnie dodaj kartę z YAML-u wygenerowanego poniżej.')),
    resources,copyResources,el('p',t('Po aktualizacji podmień adresy istniejących zasobów na powyższe i odśwież dashboard.'),{class:'muted'})))
  steps.append(installStep,integrationStep,resourcesStep)
  setup.append(steps)
  panel.append(setup,
    cardBuilder('automatic-lights',t('Przegląd stref'),entityLists),
    cardBuilder('automatic-light-zone',t('Jedna strefa'),entityLists),
    cardBuilder('automatic-lights-simulation',t('Symulacja obecności'),entityLists))
  refreshStatus.click()
  return panel
}

function renderSchedule() {
  const panel = section(scheduleText('title'),scheduleText('help'))
  const rules = clone(saved.config.outputSchedule ?? [])
  const rows = box('stack')
  const active = box('row')
  refreshSchedule = () => {
    const outputs = Object.entries(live?.outputSchedule ?? {})
    active.hidden = !outputs.length
    const signature = JSON.stringify(outputs)
    if (signature === active.dataset.outputs) return
    active.dataset.outputs = signature
    active.replaceChildren(...outputs.map(([id,state]) => pill(id + ' · ' + scheduleText(state),state === 'on' ? 'green' : '')))
  }
  const form = el('form',null,{class:'stack'})
  const weekdays = [1,2,3,4,5,6,0]
  const weekdayFormat = new Intl.DateTimeFormat(language,{weekday:'short',timeZone:'UTC'})
  const add = button(scheduleText('add'), () => {
    rules.push({enabled:true,entity:'',state:'on',days:[...weekdays]})
    draw()
    rows.lastElementChild?.querySelector('input[list]')?.focus()
  })
  const submit = el('button',scheduleText('save'),{type:'submit',class:'primary'})
  function draw() {
    rows.replaceChildren()
    add.disabled = rules.length >= 250
    for (const [index, rule] of rules.entries()) {
      const row = box('panel stack')
      const controls = box('fields')
      const [outputField,output] = field(scheduleText('output'),rule.entity,
        {list:'entity-list',required:'',pattern:'(light|switch|input_boolean)\\.[a-z0-9_]+'})
      output.addEventListener('input', () => {rule.entity = output.value.trim()})
      const [actionField,action] = selectField(scheduleText('action'),rule.state,
        [['on',scheduleText('on')],['off',scheduleText('off')]])
      action.addEventListener('change', () => {rule.state = action.value})
      controls.append(outputField,actionField)
      for (const [key,label,type] of [['start','start','time'],['end','end','time'],
          ['from','from','date'],['until','until','date']]) {
        setField(controls,scheduleText(label),rule,key,{type})
      }
      const days = el('fieldset')
      days.append(el('legend',scheduleText('days')))
      const choices = box('row')
      for (const day of weekdays) {
        const input = el('input',null,{type:'checkbox'})
        input.checked = rule.days.includes(day)
        input.addEventListener('change', () => {
          rule.days = [...choices.querySelectorAll('input')].flatMap((node,i) => node.checked ? [weekdays[i]] : [])
        })
        const label = el('label',null,{class:'row'})
        label.append(input,weekdayFormat.format(Date.UTC(2024,0,7 + day)))
        choices.append(label)
      }
      days.append(choices)
      const enabled = el('input',null,{type:'checkbox'})
      enabled.checked = rule.enabled
      enabled.addEventListener('change', () => {rule.enabled = enabled.checked})
      const enabledLabel = el('label',null,{class:'row'})
      enabledLabel.append(enabled,scheduleText('enabled'))
      const move = offset => {
        const other = index + offset
        rules.splice(index,1)
        rules.splice(other,0,rule)
        draw()
        rows.children[other].querySelector(offset < 0 ? '.schedule-up' : '.schedule-down')?.focus()
      }
      const up = button('↑', () => move(-1),'schedule-up')
      const down = button('↓', () => move(1),'schedule-down')
      up.disabled = index === 0
      down.disabled = index === rules.length - 1
      for (const [node,key] of [[up,'up'],[down,'down']]) {
        node.title = scheduleText(key)
        node.setAttribute('aria-label',node.title)
      }
      const remove = button(scheduleText('remove'), () => {rules.splice(index,1);draw()})
      row.append(controls,days,box('row',enabledLabel,up,down,remove))
      rows.append(row)
    }
  }
  form.addEventListener('submit',async event => {
    event.preventDefault()
    if (rules.some(rule => !rule.days.length || Boolean(rule.start) !== Boolean(rule.end) ||
      (rule.start && rule.start === rule.end) || (rule.from && rule.until && rule.from > rule.until))) {
      feedback(scheduleText('invalid'),true)
      return
    }
    if (await save({...saved.config,outputSchedule:rules}) && view === 'schedule') render()
  })
  draw()
  form.append(rows,box('row',add,submit))
  panel.append(el('p',scheduleText('timing'),{class:'muted'}),el('p',scheduleText('fallback'),{class:'muted'}),active,form)
  return panel
}

const navigation = {
  schedule:['Schedule','◷'],
  virtualZones:['Strefy wirtualne','◇'],
  zones:['Strefy','▤'], quick:['Dashboard','⚡'], cards:['Widżety','▦'],
  simulation:['Symulacja obecności','◴'], settings:['Ustawienia','⚙'], guide:['Przewodnik','?'],
}
function render() {
  $('nav').setAttribute('aria-label',t('Widoki'))
  zoneList = report = refreshZoneLog = refreshQuick = refreshZoneControls = refreshGlobalControl = refreshSimulation = refreshVirtualZones = refreshSchedule = null
  for (const nav of document.querySelectorAll('[data-view]')) {
    const [label, icon] = navigation[nav.dataset.view]
    nav.replaceChildren(el('span',icon,{'aria-hidden':'true',class:'nav-icon'}))
    if (nav.dataset.view === 'guide') {
      nav.setAttribute('aria-label',t(label))
      nav.title = t(label)
    } else nav.append(nav.dataset.view === 'schedule' ? scheduleText('title') : t(label))
    if (nav.dataset.view === view) nav.setAttribute('aria-current','page')
    else nav.removeAttribute('aria-current')
  }
  overview = box('row')
  $('#overview').replaceChildren(el('h1',{schedule:scheduleText('title'),zones:t('Sterowanie światłem'),quick:t('Dashboard'),settings:t('Ustawienia'),cards:t('Widżety'),guide:t('Przewodnik'),simulation:t('Symulacja obecności'),virtualZones:t('Strefy wirtualne')}[view]),overview)
  $('#view').replaceChildren(({schedule:renderSchedule,zones:renderZones,quick:renderQuick,settings:renderSettings,cards:renderCards,guide:renderGuide,simulation:renderSimulation,virtualZones:renderVirtualZones})[view]())
  renderLive()
}

async function inventory() {
  const entries = await request('inventory')
  $('#entity-list').replaceChildren(...entries.map(({id,name}) => el('option',name,{value:id})))
}

function openStream() {
  stream?.close()
  stream = new EventSource('api/live')
  stream.onmessage = event => {
    const wasConnected = live?.connected
    live = JSON.parse(event.data)
    if (!editing && syncLanguage()) render()
    if (live.connected && !wasConnected) inventory().catch(() => {})
    renderLive()
    refreshZoneLog?.()
  }
  stream.onerror = () => {
    live = {...live,connected:false,outputSchedule:{},connectionError:t('Ponawianie połączenia z panelem…')}
    renderLive()
  }
}

for (const tab of document.querySelectorAll('[data-view]')) tab.addEventListener('click', () => {
  if (!saved) return
  editing = false
  exampleDraft = undefined
  view = tab.dataset.view
  feedback('')
  render()
})
syncLanguage()
try {
  saved = await request('config')
  render()
  openStream()
} catch (error) {feedback(t(error.message),true)}
setInterval(tick,1000)
window.addEventListener('pagehide', () => stream?.close())
window.addEventListener('pageshow', event => {if (event.persisted && saved) openStream()})
