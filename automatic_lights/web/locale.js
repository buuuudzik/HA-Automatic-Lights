import {decisions, messages} from './translations.js'
import {diagnosticText} from './diagnostic-text.js'

export const languages = {en:'English', pl:'Polski', de:'Deutsch', es:'Español'}
const key = 'automatic-lights:language'
export let preference = 'auto'
export let language = 'en'
try {
  const saved = localStorage.getItem(key)
  if (Object.hasOwn(languages, saved)) preference = saved
} catch {}

export function resolveLanguage(choice, homeAssistantLanguage) {
  if (Object.hasOwn(languages, choice)) return choice
  const code = typeof homeAssistantLanguage === 'string' ? homeAssistantLanguage.toLowerCase().split(/[-_]/)[0] : ''
  return Object.hasOwn(languages, code) ? code : 'en'
}

export function syncLanguage() {
  let homeLanguage
  try {
    if (window.parent !== window) {
      const parent = window.parent.document
      homeLanguage = parent.querySelector('home-assistant')?.hass?.locale?.language || parent.documentElement.lang
    }
  } catch {}
  const next = resolveLanguage(preference, homeLanguage)
  const changed = language !== next
  language = next
  document.documentElement.lang = language
  return changed
}

export function setPreference(value) {
  preference = Object.hasOwn(languages, value) ? value : 'auto'
  try {
    if (preference === 'auto') localStorage.removeItem(key)
    else localStorage.setItem(key, preference)
  } catch {}
  syncLanguage()
}

const translated = values => values?.[{en:0,de:1,es:2}[language]] ?? values?.[0]

export const t = value => language === 'pl' ? value : translated(messages[value]) ?? diagnosticText(value, language)

export function decisionLabel(code, detail) {
  if (language === 'pl') return detail
  const text = diagnosticText(detail, language)
  return text !== detail ? text : translated(decisions[code]) ?? t(detail)
}
