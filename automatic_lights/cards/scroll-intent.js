const hoverDelay = 650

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
    listen('pointerdown',event => {
      this.pointerType = event.pointerType
    })
    listen('click',() => {
      if (this.pointerType === 'touch') this.activate()
    })
    listen('focus',() => {
      if (panel.matches(':focus-visible')) this.activate()
    })
    listen('keydown',event => {
      if (event.key === 'Escape' && !event.composedPath().some(node => node.tagName === 'DIALOG')) {
        this.deactivate()
      }
    })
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
    this.pointerType = null
  }
}
