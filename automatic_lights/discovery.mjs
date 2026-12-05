// Supervisor retains discovery messages and replays them when Home Assistant starts.
export function createDiscovery({token, fetcher = fetch, retryMs = 30000,
  onError = error => console.warn('Automatic Lights discovery:', error.message)} = {}) {
  let pending, timer, stopped = false, announced = false
  const controller = new AbortController()
  async function announce() {
    if (!token || stopped || announced) return
    if (pending) return pending
    clearTimeout(timer)
    pending = (async () => {
      try {
        const response = await fetcher('http://supervisor/discovery', {
          method:'POST', redirect:'error',
          headers:{Authorization:'Bearer ' + token,'Content-Type':'application/json'},
          body:JSON.stringify({service:'automatic_lights',config:{}}),
          signal:AbortSignal.any([controller.signal,AbortSignal.timeout(6000)]),
        })
        if (!response.ok) throw new Error('Supervisor HTTP ' + response.status)
        const result = await response.json()
        if (result.result !== 'ok' || typeof result.data?.uuid !== 'string') {
          throw new Error('Supervisor rejected discovery registration')
        }
        announced = true
      } catch (error) {
        if (stopped) return
        onError(error)
        timer = setTimeout(() => {void announce()},retryMs)
        timer.unref?.()
      } finally {pending = undefined}
    })()
    return pending
  }
  return {announce, stop() {stopped = true;clearTimeout(timer);controller.abort()}}
}
