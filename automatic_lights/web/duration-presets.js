export const defaultDurationPresets = Object.freeze([15,30,60,120,300,600,900])

export function durationPresets(value, {min = 0, max = null, step = null} = {}) {
  const values = value === false ? [] : value ?? defaultDurationPresets
  return values.filter(seconds => {
    const steps = step ? (seconds-min)/step : 0
    return seconds >= min && (max === null || seconds <= max) && Math.abs(steps-Math.round(steps)) <= 1e-8
  })
}
