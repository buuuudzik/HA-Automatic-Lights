export function timeChoices(presets, current, format) {
  const values = new Map(presets.map(item => typeof item === 'number' ? [item,format(item)] : [item.value,item.label || format(item.value)]))
  if (Number.isFinite(current) && !values.has(current)) values.set(current,format(current))
  return [...values].sort(([a],[b]) => a-b).map(([value,label]) => ({value,label}))
}

const template = document.createElement('template')
template.innerHTML = `
<style>
  :host { display:block; min-width:0; max-width:100%; }
  .picker { display:grid; grid-template-columns:auto minmax(0,1fr) auto auto; gap:.3rem; align-items:center; container-type:inline-size; }
  .picker.fits { grid-template-columns:minmax(0,max-content) auto; justify-content:start; }
  .picker.fits .arrow { display:none; }
  .picker.fits .track { overflow:visible; }
  .picker.fits .track::before,.picker.fits .track::after { display:none; }
  .custom { white-space:nowrap; color:var(--green,var(--primary-color,Highlight)); }
  .custom-icon { font-weight:700; font-size:1.04em; }
  .custom-text { margin-inline-start:.26rem; }
  @container (max-width:320px) { .custom-text { display:none; } }
  form { display:flex; flex-wrap:wrap; gap:.5rem; align-items:end; margin-top:.4rem; padding:.65rem;
    background:var(--active,var(--secondary-background-color,Canvas)); border:1px solid var(--line,var(--divider-color,#aaa)); border-radius:.65rem; }
  form[hidden] { display:none; }
  label { display:grid; gap:.22rem; flex:1 1 6rem; font-size:.84em; }
  input { width:100%; min-width:0; box-sizing:border-box; padding:.4rem .5rem; border-radius:.45rem; font:inherit;
    background:var(--paper,var(--ha-card-background,Canvas)); color:inherit; border:1px solid var(--line,var(--divider-color,#aaa)); }
  button.apply { color:var(--text-primary-color,white); background:var(--accent,var(--primary-color,#285a48)); border-color:transparent; }
  .track { position:relative; display:flex; gap:.35rem; padding:.25rem 0; overflow-x:auto; overflow-y:hidden;
    scrollbar-width:thin; overscroll-behavior-x:contain; }
  .track::before,.track::after { content:''; flex:0 0 50%; pointer-events:none; }
  .track.dragging { cursor:grabbing; user-select:none; }
  button { margin:0; padding:.38rem .55rem; background:var(--paper,var(--ha-card-background,Canvas));
    color:var(--ink,var(--primary-text-color,CanvasText)); border:1px solid var(--line,var(--divider-color,#aaa));
    border-radius:.6rem; font:inherit; font-size:.84em; cursor:pointer; }
  button:focus-visible { outline:2px solid var(--green,var(--primary-color,Highlight)); outline-offset:-2px; }
  button[disabled] { opacity:.5; cursor:default; }
  .choice { flex:none; white-space:nowrap; }
  .choice[aria-pressed=true] { border-color:var(--green,var(--primary-color,Highlight));
    background:var(--active,var(--secondary-background-color,Canvas)); font-weight:700; opacity:1; }
  .arrow { min-width:1.75rem; min-height:1.75rem; padding:.15rem; }
</style>
<div class="picker">
  <button class="arrow previous" type="button">‹</button>
  <div class="track" role="group"></div>
  <button class="arrow next" type="button">›</button>
  <button class="custom" type="button" aria-expanded="false" aria-controls="custom-time">
    <span class="custom-icon" aria-hidden="true">＋</span><span class="custom-text"></span>
  </button>
</div>
<form id="custom-time" hidden>
  <label><span class="input-label"></span><input type="number" required inputmode="decimal"></label>
  <button class="apply" type="submit"></button>
  <button class="cancel" type="button"></button>
</form>`

class DurationPicker extends HTMLElement {
  constructor() {
    super()
    this.attachShadow({mode:'open'}).append(template.content.cloneNode(true))
    this.picker = this.shadowRoot.querySelector('.picker')
    this.track = this.shadowRoot.querySelector('.track')
    this.previous = this.shadowRoot.querySelector('.previous')
    this.next = this.shadowRoot.querySelector('.next')
    this.custom = this.shadowRoot.querySelector('.custom')
    this.form = this.shadowRoot.querySelector('form')
    this.input = this.form.querySelector('input')
    this.custom.addEventListener('click',() => {
      if (!this.form.hidden) {this.closeCustom();return}
      this.form.hidden = false
      this.custom.setAttribute('aria-expanded','true')
      this.input.value = Number.isFinite(this.value) ? this.value : ''
      this.input.focus()
      this.input.select()
    })
    this.form.querySelector('.cancel').addEventListener('click',() => this.closeCustom())
    this.form.addEventListener('keydown',event => {
      if (event.key === 'Escape') {event.stopPropagation();this.closeCustom()}
    })
    this.form.addEventListener('submit',event => {
      event.preventDefault()
      const value = this.input.valueAsNumber
      if (!Number.isFinite(value)) return
      this.closeCustom()
      if (value !== this.value) this.dispatchEvent(new CustomEvent('duration-select',{detail:value}))
    })
    this.previous.addEventListener('click',() => this.move(-1))
    this.next.addEventListener('click',() => this.move(1))
    this.track.addEventListener('scroll',() => this.updateArrows(),{passive:true})
    this.track.addEventListener('keydown',event => {
      if (!['ArrowLeft','ArrowRight'].includes(event.key)) return
      event.preventDefault()
      this.move(event.key === 'ArrowLeft' ? -1 : 1,true)
    })
    this.track.addEventListener('pointerdown',event => {
      if (!this.picker.classList.contains('fits') && event.pointerType === 'mouse' && event.button === 0) {
        this.drag = {x:event.clientX,left:this.track.scrollLeft}
      }
    })
    this.track.addEventListener('pointermove',event => {
      if (!this.drag || !(event.buttons & 1)) return
      const delta = event.clientX - this.drag.x
      if (Math.abs(delta) < 5 && !this.drag.active) return
      if (!this.drag.active) {
        this.drag.active = true
        this.track.classList.add('dragging')
        this.track.setPointerCapture(event.pointerId)
      }
      this.track.scrollLeft = this.drag.left - delta
    })
    for (const type of ['pointerup','pointercancel','lostpointercapture']) this.track.addEventListener(type,() => {
      this.track.classList.remove('dragging')
      this.drag = null
    })
    this.resize = new ResizeObserver(() => this.layoutChoices())
  }

  connectedCallback() {
    this.resize.observe(this.picker)
    this.resize.observe(this.custom)
    this.layoutChoices()
  }

  disconnectedCallback() { this.resize.disconnect() }

  closeCustom(restoreFocus = true) {
    this.form.hidden = true
    this.input.value = ''
    this.custom.setAttribute('aria-expanded','false')
    if (restoreFocus) this.custom.focus()
  }

  set options(options) {
    const {choices, value, disabled, label, previous, next, custom, inputLabel, apply, cancel,
      min = 0, max = null, step = null} = options
    const signature = JSON.stringify(options)
    if (signature === this.signature) return
    this.signature = signature
    this.previous.setAttribute('aria-label',previous)
    this.next.setAttribute('aria-label',next)
    this.track.setAttribute('aria-label',label)
    this.value = value
    this.custom.title = custom
    this.custom.setAttribute('aria-label',custom)
    this.custom.querySelector('.custom-text').textContent = custom
    this.custom.disabled = Boolean(disabled)
    this.form.querySelector('.input-label').textContent = inputLabel
    this.form.querySelector('.apply').textContent = apply
    this.form.querySelector('.cancel').textContent = cancel
    this.input.min = min
    this.input.max = max ?? ''
    this.input.step = step ?? 'any'
    if (disabled && !this.form.hidden) this.closeCustom(false)
    this.track.replaceChildren(...choices.map(choice => {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'choice'
      button.textContent = choice.label
      button.disabled = Boolean(disabled)
      button.setAttribute('aria-pressed',String(choice.value === value))
      button.addEventListener('click',() => {
        if (choice.value !== value) this.dispatchEvent(new CustomEvent('duration-select',{detail:choice.value}))
      })
      return button
    }))
    this.layoutChoices()
  }

  layoutChoices() {
    const buttons = [...this.track.children]
    const choicesWidth = buttons.reduce((width, button) => width + button.getBoundingClientRect().width, 0)
    const trackGap = parseFloat(getComputedStyle(this.track).columnGap)
    const pickerGap = parseFloat(getComputedStyle(this.picker).columnGap)
    const required = choicesWidth + Math.max(0, buttons.length - 1) * trackGap
      + this.custom.getBoundingClientRect().width + (buttons.length ? pickerGap : 0)
    this.picker.classList.toggle('fits', Math.ceil(required) <= this.picker.clientWidth)
    this.centerSelection()
  }

  center(button, behavior = 'instant') {
    if (!button || !this.track.clientWidth) return
    const left = button.offsetLeft + (button.offsetWidth-this.track.clientWidth)/2
    if (behavior === 'smooth') this.track.scrollTo({left,behavior})
    else this.track.scrollLeft = left
  }

  centerSelection() {
    this.center(this.track.querySelector('[aria-pressed=true]') ?? this.track.firstElementChild)
    this.updateArrows()
  }

  nearest() {
    const midpoint = this.track.scrollLeft + this.track.clientWidth/2
    let index = 0, distance = Infinity
    Array.from(this.track.children).forEach((button,i) => {
      const difference = Math.abs(button.offsetLeft + button.offsetWidth/2 - midpoint)
      if (difference < distance) {distance = difference;index = i}
    })
    return index
  }

  move(direction, focus = false) {
    const active = this.shadowRoot.activeElement
    const index = focus && active?.classList.contains('choice') ? [...this.track.children].indexOf(active) : this.nearest()
    const target = this.track.children[index+direction]
    if (focus) target?.focus({preventScroll:true})
    this.center(target,matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth')
  }

  updateArrows() {
    const index = this.nearest()
    this.previous.disabled = index === 0
    this.next.disabled = index >= this.track.childElementCount-1
  }
}

if (!customElements.get('automatic-lights-duration-picker')) {
  customElements.define('automatic-lights-duration-picker',DurationPicker)
}
