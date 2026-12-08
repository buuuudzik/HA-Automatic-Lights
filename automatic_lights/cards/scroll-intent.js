const hoverDelay = 650
const touchHold = 200
const touchSlop = 5

export class ScrollIntent {
  constructor(host) {
    this.host = host
    host.addController(this)
  }

  hostUpdated() {
    const panel = this.host.renderRoot.querySelector('[data-scroll-intent]')
    if (panel === this.panel) return
    this.hostDisconnected()
    if (!panel) return

    this.panel = panel
    this.listeners = new AbortController()
    const {signal} = this.listeners
    const listen = (name, handler) => panel.addEventListener(name,handler,{signal,passive:true})
    listen('pointerenter',event => {
      if (event.pointerType === 'mouse') {
        this.mouseInside = true
        this.waitForHover()
      }
    })
    listen('pointerleave',event => {
      if (event.pointerType === 'mouse') {
        this.mouseInside = false
        this.deactivate()
      }
    })
    listen('wheel',() => {
      if (this.mouseInside && !this.active) this.waitForHover()
    })
    listen('touchstart',event => this.startTouch(event))
    panel.addEventListener('touchmove',event => this.moveTouch(event),{signal,passive:false})
    for (const name of ['touchend','touchcancel']) listen(name,() => { this.touch = null })
    panel.addEventListener('contextmenu',event => {
      if (this.touch && event.timeStamp - this.touch.started >= touchHold) event.preventDefault()
    },{signal})
    listen('focus',() => {
      if (panel.matches(':focus-visible')) this.activate()
    })
    listen('keydown',event => {
      if (event.key === 'Escape' && !event.composedPath().some(node => node.tagName === 'DIALOG')) {
        this.deactivate()
      }
    })
  }

  startTouch(event) {
    this.deactivate()
    const panel = this.panel
    this.touch = null
    if (event.touches.length !== 1 || panel.scrollHeight <= panel.clientHeight ||
        event.composedPath().some(node => node.tagName === 'DIALOG')) return
    const finger = event.touches[0]
    this.touch = {x:finger.clientX,y:finger.clientY,started:event.timeStamp,scrolling:false}
  }

  moveTouch(event) {
    const gesture = this.touch
    if (!gesture) return
    if (event.touches.length !== 1 || !event.cancelable) {
      this.touch = null
      return
    }
    const finger = event.touches[0]
    const distance = gesture.y - finger.clientY
    if (!gesture.scrolling) {
      const sideways = Math.abs(finger.clientX - gesture.x)
      if (Math.max(Math.abs(distance),sideways) < touchSlop) return

      const panel = this.panel
      const canScroll = distance > 0
        ? panel.scrollTop < panel.scrollHeight - panel.clientHeight
        : panel.scrollTop > 0
      if (event.timeStamp - gesture.started < touchHold || Math.abs(distance) <= sideways || !canScroll) {
        this.touch = null
        return
      }
      gesture.scrolling = true
    }
    // A native page pan cannot be redirected once it starts. Claim only the
    // first deliberate move, then scroll this list directly until touchend.
    event.preventDefault()
    this.panel.scrollTop += distance
    gesture.y = finger.clientY
  }

  waitForHover() {
    clearTimeout(this.timer)
    this.timer = setTimeout(() => this.activate(),hoverDelay)
  }

  activate() {
    const panel = this.panel
    if (this.active || !panel || panel.scrollHeight <= panel.clientHeight) return
    this.active = new AbortController()
    panel.setAttribute('data-scroll-active','')
    panel.ownerDocument.addEventListener('pointerdown',event => {
      if (!event.composedPath().includes(panel)) this.deactivate()
    },{capture:true,passive:true,signal:this.active.signal})
    panel.addEventListener('focusout',event => {
      if (!this.mouseInside && event.relatedTarget && !panel.contains(event.relatedTarget)) this.deactivate()
    },{signal:this.active.signal})
  }

  deactivate() {
    clearTimeout(this.timer)
    this.active?.abort()
    this.active = null
    this.panel?.removeAttribute('data-scroll-active')
  }

  hostDisconnected() {
    this.deactivate()
    this.listeners?.abort()
    this.panel = null
    this.mouseInside = false
    this.touch = null
  }
}
