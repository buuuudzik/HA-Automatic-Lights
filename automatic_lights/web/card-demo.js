import './cards/automatic-lights.js'
import './cards/automatic-light-zone.js'
import './cards/automatic-lights-simulation.js'

const names = {en:['Hallway','Kitchen'],pl:['Przedpokój','Kuchnia'],de:['Flur','Küche']}

function installPreviewElements() {
  if (!customElements.get('ha-card')) {
    customElements.define('ha-card', class extends HTMLElement {
      connectedCallback() { this.style.display = 'block' }
    })
  }
  if (!customElements.get('ha-icon')) {
    customElements.define('ha-icon', class extends HTMLElement {
      static observedAttributes = ['icon']
      connectedCallback() { this.setAttribute('aria-hidden','true'); this.draw() }
      attributeChangedCallback() { this.draw() }
      draw() {
        const name = this.getAttribute('icon') ?? ''
        this.textContent = [
          ['lightbulb','☼'],['door','▯'],['robot','⚙'],['shield','⛨'],
          ['chevron-up','▴'],['chevron-down','▾'],['sunny','☀'],['floor-plan','▦'],['clock','◴'],
        ].find(([prefix]) => name.includes(prefix))?.[1] ?? '•'
      }
    })
  }
}

function entity(state, attributes = {}) { return {state, attributes} }

export function mountCardDemo(container, language, config) {
  installPreviewElements()
  const labels = names[language] ?? names.en
  const type = config.type.slice('custom:'.length)
  if (type === 'automatic-lights-simulation') {
    const card = document.createElement(type)
    const source = new Date(Date.now() - 86400000).toISOString().slice(0,10)
    let requested = true
    let listener
    const emit = () => listener({summary:{simulation:{
      requested,phase:requested ? 'running' : 'off',source:requested ? source : null,
      next:requested ? Date.now() + 1800000 : null,
    }}})
    card.setConfig(config)
    card.hass = {language,
      connection:{async subscribeMessage(callback) {
        listener = callback
        emit()
        return () => {listener = undefined}
      }},
      async callWS(message) {requested = message.enabled;emit()},
    }
    container.replaceChildren(card)
    return
  }
  const isZone = type === 'automatic-light-zone'
  const light = config.light_entity ?? 'light.demo_hall'
  const color = config.color_entity ?? light
  const secondLight = light === 'light.demo_kitchen' ? 'light.demo_second' : 'light.demo_kitchen'
  const accentLight = light === 'light.demo_accent' ? 'light.demo_additional' : 'light.demo_accent'
  const duration = config.duration_entity ?? 'input_number.demo_hold'
  const disabled = config.disabled_entity ?? 'input_boolean.demo_pause'
  const door = config.door_entity ?? 'binary_sensor.demo_door'
  const sensor = 'binary_sensor.demo_motion'
  const sun = config.sun_entity ?? 'sun.sun'
  const zoneId = config.zone_id ?? 'zone.demo_hall'
  const secondZoneId = zoneId === 'zone.demo_kitchen' ? 'zone.demo_second' : 'zone.demo_kitchen'
  const lampAttributes = {rgb_color:[255,190,115],brightness:175,color_mode:'rgb',
    supported_color_modes:['rgb','color_temp'],min_color_temp_kelvin:2200,max_color_temp_kelvin:6500}
  const states = {
    [secondLight]:entity('off'),
    [accentLight]:entity('off',{...lampAttributes,friendly_name:language === 'pl' ? 'Światło dodatkowe' : language === 'de' ? 'Zusatzlicht' : 'Accent light'}),
    [duration]:entity('90',{min:0,max:600,step:15,unit_of_measurement:'s'}),
    [disabled]:entity('off'),
    [door]:entity(config.door_open_state === 'off' ? 'on' : 'off'),
    [sensor]:entity('on'),
    [sun]:entity('below_horizon',{azimuth:245}),
    [color]:entity('on',lampAttributes),
    [light]:entity('on',light.startsWith('light.') ? {...lampAttributes} : {}),
  }
  if (config.icon_entity) {
    states[config.icon_entity] ??= entity('on')
    states[config.icon_entity].attributes.icon = 'mdi:lamp'
  }
  let kitchenSeconds = 120
  let kitchenDisabled = false
  let overrideUntil = null
  let lastCommand = null
  const card = document.createElement(type)
  card.setConfig(isZone && config.duration_presets?.length && !config.duration_entity ? {...config,duration_entity:duration} : config)

  let summary
  const subscribers = new Set()
  const connection = {
    async subscribeMessage(callback) {
      subscribers.add(callback)
      callback({summary})
      return () => subscribers.delete(callback)
    },
  }

  function update() {
    const at = new Date().toISOString()
    const reading = (id,name) => ({id,name,state:states[id].state,availability:'available',
      lastChangedAt:at,lastUpdatedAt:at})
    const pause = states[disabled].state === 'on'
    const on = states[light].state === 'on'
    const hallLamp = {...reading(light,labels[0]), outputMode:'auto', lastCommand}
    const hall = {
      id:zoneId,name:config.title || labels[0],status:pause ? 'disabled' : 'in-sync',enabled:!pause,
      automationEnabled:!pause,shouldBeOn:on,at,snapshotAt:at,evaluatedThisEvent:true,
      outputs:[hallLamp,{...reading(accentLight,states[accentLight].attributes.friendly_name),outputMode:'auto'}],
      lastCommand,output:light,outputState:states[light].state,outputDetails:hallLamp,
      presence:{active:true,source:'detector',lastPresenceAt:at},
      duration:{seconds:Number(states[duration].state),source:'entity',entity:reading(duration,'Hold time')},
      detectors:[{...reading(sensor,'PIR'),active:true}],
      doors:[{...reading(door,'Door'),position:'closed'}],
      guards:{disabled:reading(disabled,'Pause'),sunBlocksSwitchOn:isZone && config.sun_entity ? 245 >= (config.sun_azimuth_threshold ?? 0) : false,sunOverrideUntil:overrideUntil},
    }
    if ((!isZone && config.mini) || (isZone && !config.duration_presets?.length)) {
      hall.controls = {
        seconds:Number(states[duration].state), durationAvailable:true, min:0, max:600, step:15,
        presets:config.duration_presets?.map(preset => preset.value) ?? [30,90,180],
        durationEntity:config.duration_entity ?? null, disabled:pause, disabledEntity:config.disabled_entity ?? null,
      }
    }
    const kitchen = {
      id:secondZoneId,name:labels[1],status:'in-sync',enabled:!kitchenDisabled,automationEnabled:!kitchenDisabled,at,snapshotAt:at,
      outputs:[{...reading(secondLight,labels[1]),outputMode:'auto'}],presence:{active:false},guards:{},
      ...(config.mini ? {controls:{seconds:kitchenSeconds,durationAvailable:true,min:0,max:600,step:15,
        presets:[30,90,120,180],durationEntity:null,disabled:kitchenDisabled,disabledEntity:null}} : {}),
    }
    summary = {schemaVersion:1,configVersion:'demo',enabled:true,at,zones:[hall,kitchen]}
    for (const callback of subscribers) callback({summary})
    const hass = {
      connection,
      states:{...states},
      config:{time_zone:Intl.DateTimeFormat().resolvedOptions().timeZone},
      async callService(domain, service, {entity_id:id, value, ...data}) {
        if (!Object.hasOwn(states,id)) return
        const current = states[id]
        if (service === 'set_value') current.state = String(value)
        else if (['turn_on','turn_off'].includes(service)) {
          current.state = service === 'turn_on' ? 'on' : 'off'
          Object.assign(current.attributes,data)
          if (data.rgb_color) current.attributes.color_mode = 'rgb'
          if (data.color_temp_kelvin !== undefined) current.attributes.color_mode = 'color_temp'
          if (id === light) lastCommand = {command:current.state,output:light,at:new Date().toISOString(),confirmation:'confirmed'}
        }
        update()
      },
      async callApi(_method, _path, {payload}) {
        if (payload.zone_control?.zone === secondZoneId) {
          if (payload.zone_control.disabled !== undefined) kitchenDisabled = payload.zone_control.disabled
          if (payload.zone_control.duration !== undefined) kitchenSeconds = payload.zone_control.duration
        }
        else if (payload.zone_control?.disabled !== undefined) states[disabled].state = payload.zone_control.disabled ? 'on' : 'off'
        else if (payload.zone_control?.duration !== undefined) states[duration].state = String(payload.zone_control.duration)
        else overrideUntil = payload.ignore_sun ? new Date(Date.now() + payload.duration_seconds * 1000).toISOString() : null
        update()
      },
    }
    card.hass = hass
  }
  update()
  container.replaceChildren(card)
}
