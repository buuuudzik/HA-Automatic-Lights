import {css,html,nothing} from "lit"

export const cardScrollbar = enabled => enabled ? html`
  <div class="card-scrollbar" aria-hidden="true" hidden><span></span></div>
` : nothing

export const cardScrollbarStyles = css`
  .scroll-frame { display:grid; grid-template-columns:minmax(0,1fr) auto; min-height:0; }
  .scroll-frame > [data-card-scroll] { overflow-y:auto; min-height:0; }
  .scroll-frame > [data-custom-scrollbar] { overflow:hidden; scrollbar-width:none; }
  [data-custom-scrollbar]::-webkit-scrollbar { display:none; }
  .card-scrollbar { position:relative; width:12px; margin:4px 3px; border-radius:8px;
    background:var(--divider-color,#ddd); touch-action:none; cursor:pointer; }
  @media (pointer:coarse) {
    .card-scrollbar { width:28px; padding-inline:8px; background-clip:content-box; }
    .card-scrollbar span { inset-inline:11px; }
  }
  .card-scrollbar[hidden] { display:none; }
  .card-scrollbar span { position:absolute; inset-inline:3px; border-radius:8px;
    top:var(--scroll-top); height:var(--scroll-height);
    background:var(--primary-color,#227c69); }
`

export class CardScrollbar {
  constructor(host) {
    this.host = host
    host.addController(this)
  }

  hostConnected() {
    this.input = this.host.ownerDocument.defaultView.matchMedia('(pointer: coarse) and (hover: none)')
    this.inputListener = () => this.host.requestUpdate()
    this.input.addEventListener('change',this.inputListener)
  }

  get touchOnly() {
    return this.input?.matches === true
  }

  hostUpdated() {
    const frame = this.host.renderRoot.querySelector('.scroll-frame')
    const panel = frame?.querySelector(':scope > [data-custom-scrollbar]')
    const track = frame?.querySelector(':scope > .card-scrollbar')
    if (panel !== this.panel || track !== this.track) {
      this.detach()
      if (!panel || !track) return
      this.panel = panel
      this.track = track
      this.listeners = new AbortController()
      const {signal} = this.listeners
      this.resize = new ResizeObserver(() => this.update())
      this.resize.observe(panel)
      this.resize.observe(track)
      panel.addEventListener('scroll',() => this.update(),{signal,passive:true})
      panel.addEventListener('keydown',event => {
        if (event.target !== panel || event.altKey || event.ctrlKey || event.metaKey) return
        const steps = {ArrowUp:-32,ArrowDown:32,PageUp:-panel.clientHeight,PageDown:panel.clientHeight,
          Home:-panel.scrollHeight,End:panel.scrollHeight}
        if (!Object.hasOwn(steps,event.key)) return
        const previous = panel.scrollTop
        panel.scrollTop += steps[event.key]
        if (panel.scrollTop !== previous) event.preventDefault()
      },{signal})
      track.addEventListener('touchstart',event => event.preventDefault(),{signal,passive:false})
      track.addEventListener('pointerdown',event => {
        if (event.button !== 0) return
        const rect = track.firstElementChild.getBoundingClientRect()
        this.dragOffset = event.target === track.firstElementChild ? event.clientY - rect.top : rect.height / 2
        track.setPointerCapture(event.pointerId)
        this.drag(event.clientY)
      },{signal})
      track.addEventListener('pointermove',event => {
        if (track.hasPointerCapture(event.pointerId)) this.drag(event.clientY)
      },{signal})
    }
    if (!this.panel) return
    const children = new Set(this.panel.children)
    for (const child of this.children ?? []) {
      if (!children.has(child)) this.resize.unobserve(child)
    }
    for (const child of children) {
      if (!this.children?.has(child)) this.resize.observe(child)
    }
    this.children = children
    this.update()
  }

  update() {
    const {panel,track} = this
    const range = panel.scrollHeight - panel.clientHeight
    track.hidden = panel.clientHeight === 0 || range < 1
    if (track.hidden) return
    const height = Math.min(track.clientHeight,Math.max(14,track.clientHeight * panel.clientHeight / panel.scrollHeight))
    const offset = panel.scrollTop / range * (track.clientHeight - height)
    track.style.setProperty('--scroll-height',height + 'px')
    track.style.setProperty('--scroll-top',offset + 'px')
  }

  drag(y) {
    const {panel,track} = this
    const travel = track.clientHeight - track.firstElementChild.offsetHeight
    if (travel > 0) {
      panel.scrollTop = (y - track.getBoundingClientRect().top - this.dragOffset) / travel *
        (panel.scrollHeight - panel.clientHeight)
    }
  }

  hostDisconnected() {
    this.input?.removeEventListener('change',this.inputListener)
    this.input = undefined
    this.detach()
  }

  detach() {
    this.listeners?.abort()
    this.resize?.disconnect()
    this.panel = this.track = this.children = undefined
  }
}
