const datePattern = /^\d{4}-\d{2}-\d{2}$/
const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/

function validDate(value) {
  if (typeof value !== 'string' || !datePattern.test(value)) return false
  const date = new Date(value)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10) === value
}

export function validateOutputSchedule(rules) {
  if (!Array.isArray(rules) || rules.length > 250) throw new Error('Invalid output schedule')
  for (const [index, rule] of rules.entries()) {
    if (!rule || typeof rule.entity !== 'string' || !/^(light|switch|input_boolean)\.[a-z0-9_]+$/.test(rule.entity) ||
        typeof rule.enabled !== 'boolean' || !['on','off'].includes(rule.state) ||
        !Array.isArray(rule.days) || !rule.days.length || new Set(rule.days).size !== rule.days.length ||
        !rule.days.every(day => Number.isInteger(day) && day >= 0 && day <= 6) ||
        (rule.from !== undefined && !validDate(rule.from)) ||
        (rule.until !== undefined && !validDate(rule.until)) ||
        (rule.from && rule.until && rule.from > rule.until) ||
        ((rule.start !== undefined || rule.end !== undefined) &&
          !(typeof rule.start === 'string' && typeof rule.end === 'string' &&
            timePattern.test(rule.start) && timePattern.test(rule.end) && rule.start !== rule.end))) {
      throw new Error('Invalid output schedule rule ' + (index + 1))
    }
  }
}

function calendarDay(date) {
  const pad = number => String(number).padStart(2,'0')
  return {
    weekday:date.getDay(),
    key:[String(date.getFullYear()).padStart(4,'0'), pad(date.getMonth() + 1), pad(date.getDate())].join('-'),
  }
}

export function scheduledOutputs(rules, timestamp) {
  const date = new Date(timestamp)
  const time = String(date.getHours()).padStart(2,'0') + ':' + String(date.getMinutes()).padStart(2,'0')
  const today = calendarDay(date)
  date.setDate(date.getDate() - 1)
  const yesterday = calendarDay(date)
  const outputs = new Map()
  for (const rule of rules) {
    if (!rule.enabled) continue
    let day = today
    if (rule.start) {
      if (rule.start < rule.end) {
        if (time < rule.start || time >= rule.end) continue
      } else if (time < rule.end) day = yesterday
      else if (time < rule.start) continue
    }
    if (rule.days.includes(day.weekday) && (!rule.from || day.key >= rule.from) && (!rule.until || day.key <= rule.until)) {
      outputs.set(rule.entity,rule.state)
    }
  }
  return outputs
}
