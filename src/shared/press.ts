import { useSyncExternalStore } from 'react'
import { SOUND_KEY, SOUND_VOLUME_KEY } from './storageRegistry'
import { reducedMotion } from './motion/countUp'

/**
 * Tryckkänsla, samma som booqy.se och Booqy Console: ett modernt, tyst
 * ett krispigt musklick som på en gamingmus (Web Audio, uträknat i förväg, inga filer) och en klämning plus
 * en prick med två bruna ringar var man än trycker, vid tryck och vid Enter eller mellanslag. Aldrig vid
 * hovring. Klämningen syns när fingret går ned och släpper när det lyfts. Ljudet är på från början och startar vid första trycket
 * (webbläsarnas regler för ljud); Inställningar, Den här enheten, Utseende och ljud stänger av det
 * ("booqy-sound" i localStorage). Minska rörelse: ringen är av, klämningen blir en kort
 * blinkning, ljudet är kvar.
 */

const TARGETS =
  "a[href], button, summary, [role='tab'], [role='button'], label[for], select, input[type='checkbox'], input[type='radio']"
const BLOCK = "button, summary, [role='tab'], [role='button'], .btn, .admin-nav-item, .stat-tile--link"
const CTA = ".btn.primary, button[type='submit']"
// Guiden (Hoppa över, Tillbaka, Nästa) klickar man igenom många gånger i rad: där är det tyst.
const SILENT = '.guide-layer'

// Ett krispigt, tätt musklick som på en gamingmus: tryck och ett snabbt släpp.
// Ljusast för länkar, lite djupare för knappar och huvudknapparna. [ton Hz, topp]
const VOICES: Record<'tick' | 'press' | 'cta', [number, number]> = {
  tick: [4536, 0.425],
  press: [4200, 0.5],
  cta: [3864, 0.56],
}


function storedSound(): boolean {
  try {
    return localStorage.getItem(SOUND_KEY) !== 'off'
  } catch {
    return true
  }
}

let on = storedSound()

/** Volymen 0-100. 40 är standardnivån, 0 är tyst. */
export const DEFAULT_VOLUME = 40
/** Förstärkningen vid 100 %: lika högt som 50 % var förut (då var full styrka för hög). */
const MAX_GAIN = 5 / 7

function storedVolume(): number {
  try {
    const raw = localStorage.getItem(SOUND_VOLUME_KEY)
    const v = Number(raw)
    return raw !== null && Number.isFinite(v) ? Math.min(100, Math.max(0, Math.round(v))) : DEFAULT_VOLUME
  } catch {
    return DEFAULT_VOLUME
  }
}

let volume = storedVolume()
let ctx: AudioContext | null = null
const listeners = new Set<() => void>()

export function soundOn(): boolean {
  return on
}

export function setSound(next: boolean) {
  on = next
  try {
    localStorage.setItem(SOUND_KEY, next ? 'on' : 'off')
  } catch {
    /* privat läge utan lagring: valet gäller tills sidan laddas om */
  }
  for (const listener of listeners) listener()
  if (next) play('press') // ett bekräftande klick när ljudet slås på
}

export function useSound(): [boolean, () => void] {
  const value = useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    soundOn,
    () => true,
  )
  return [value, () => setSound(!value)]
}

export function soundVolume(): number {
  return volume
}

/** Sparar volymen. Ett klick hörs när reglaget släpps (preview), inte medan man drar. */
export function setSoundVolume(next: number, preview = false) {
  volume = Math.min(100, Math.max(0, Math.round(next)))
  try {
    localStorage.setItem(SOUND_VOLUME_KEY, String(volume))
  } catch {
    /* privat läge utan lagring: valet gäller tills sidan laddas om */
  }
  for (const listener of listeners) listener()
  if (preview) play('press')
}

export function useSoundVolume(): number {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    soundVolume,
    () => DEFAULT_VOLUME,
  )
}

/**
 * Klicket som färdiga ljudprover: ett tätt musklick (tryck och
 * släpp). Räknas ut en gång per röst i vanlig
 * JavaScript och spelas sedan bara upp. Inga filter eller oscillatorer när man
 * klickar, så det låter likadant och fungerar även i Safari.
 */
function clickSamples(sr: number, pitch: number, peak: number): Float32Array {
  const n = Math.ceil(sr * 0.08)
  const out = new Float32Array(n)
  // en ringande resonator (bandpass) ger det höga, krispiga plastljudet
  const w = (2 * Math.PI * pitch) / sr
  const rr = Math.exp(-w / 24)
  let seed = 7
  let y1 = 0
  let y2 = 0
  let max = 0
  for (let i = 0; i < n; i++) {
    const t = i / sr
    seed = (seed * 16807) % 2147483647
    const noise = seed / 1073741823.5 - 1
    // trycket och, 55 ms senare, släppet med halv styrka
    const hit = noise * (Math.exp(-t / 0.0004) + (t >= 0.055 ? 0.5 * Math.exp(-(t - 0.055) / 0.0004) : 0))
    const y = hit * (1 - rr) + 2 * rr * Math.cos(w) * y1 - rr * rr * y2
    y2 = y1
    y1 = y
    const body = 0.25 * Math.sin(2 * Math.PI * pitch * 0.31 * t) * Math.exp(-t / 0.002)
    out[i] = Math.min(1, t / 0.0004) * (1.7 * y + body)
    max = Math.max(max, Math.abs(out[i]))
  }
  for (let i = 0; i < n; i++) out[i] *= peak / max
  return out
}

let unlocked = false

// Safari kan lämna ljudmotorn tyst: efter viloläge, byte av ljudutgång (AirPods,
// samtal, en annan app) eller en stund i bakgrunden, ofta medan den säger att allt
// går ("running"). Därför får ett tryck efter 30 sekunders tystnad en ny motor, som
// hör till den utgång som gäller nu; likaså efter att man kommit tillbaka till
// fliken, när Safari säger att ljudet avbröts, eller när den inte vaknat en sekund
// efter att den väcktes.
let stale = false
let wokeAt = 0
let usedAt = 0
const IDLE_MS = 30_000

/** Behöver nästa tryck en ny ljudmotor (se ovan)? */
function needsNew(c: AudioContext): boolean {
  return stale || Date.now() - usedAt > IDLE_MS || c.state === 'closed' || (c.state !== 'running' && wokeAt > 0 && performance.now() - wokeAt > 1000)
}

/**
 * Ett tryck när ljudmotorn inte är redo. Safari väcker bara ljud i ett klick,
 * ett släpp eller en tangent, inte när man trycker ned, så klicket spelas när
 * fingret eller musknappen släpps (unlock) i stället för att tystna.
 */
let pending: { kind: keyof typeof VOICES; at: number } | null = null

/** Spelar ett väntande klick när motorn är igång; ett som väntat över en sekund släpps. */
function flush() {
  const c = ctx
  if (!pending || !c || c.state !== 'running') return
  const { kind, at } = pending
  pending = null
  if (performance.now() - at < 1000) sound(c, kind)
}

function audio(): AudioContext | null {
  if (ctx && needsNew(ctx)) {
    ctx.close().catch(() => {})
    ctx = null
    unlocked = false
  }
  stale = false
  if (!ctx) {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AC) return null
    const c = new AC()
    c.onstatechange = () => {
      if (c.state === 'running') wokeAt = 0
      else if ((c.state as string) === 'interrupted') stale = true
    }
    ctx = c
    wokeAt = 0
    usedAt = Date.now()
  }
  return ctx
}

function wake(c: AudioContext): Promise<void> {
  if (!wokeAt) wokeAt = performance.now()
  return c.resume()
}

const buffers = new Map<string, AudioBuffer>()

/** Rösten som ljudbuffert, byggd en gång per ljudmotor och samplingsfrekvens. */
function clickBuffer(c: AudioContext, kind: keyof typeof VOICES): AudioBuffer {
  const key = `${kind}@${c.sampleRate}`
  let buf = buffers.get(key)
  if (!buf) {
    const [pitch, peak] = VOICES[kind]
    const samples = clickSamples(c.sampleRate, pitch, peak)
    buf = c.createBuffer(1, samples.length, c.sampleRate)
    buf.getChannelData(0).set(samples)
    buffers.set(key, buf)
  }
  return buf
}

export function play(kind: keyof typeof VOICES) {
  if (!on || volume <= 0) return
  try {
    const c = ctx
    if (c && !needsNew(c) && c.state === 'running') {
      sound(c, kind)
      return
    }
    // Inte redo: klicket väntar på släppet (unlock), eller på att motorn vaknar
    // om det här redan är ett klick eller en tangent
    pending = { kind, at: performance.now() }
    const ready = c ? (needsNew(c) ? null : c) : audio()
    if (ready) wake(ready).then(flush, () => {})
  } catch {
    /* inget ljud */
  }
}

function sound(c: AudioContext, kind: keyof typeof VOICES) {
  try {
    const src = c.createBufferSource()
    src.buffer = clickBuffer(c, kind)
    const gain = c.createGain()
    gain.gain.value = (volume / 100) * MAX_GAIN
    src.connect(gain)
    gain.connect(c.destination)
    src.start(0)
    usedAt = Date.now()
  } catch {
    /* inget ljud: det synliga räcker */
  }
}

function kindOf(el: Element): keyof typeof VOICES {
  if (el.matches(CTA)) return 'cta'
  if (el.matches("button, summary, [role='tab'], [role='button'], .btn, select, input, label")) return 'press'
  return 'tick'
}

/** Var och när det senaste trycket hände (dialoger och menyer växer därifrån). */
let last: { x: number; y: number; at: number } | null = null

/** Senaste trycket, om det var nyss (inom `withinMs`). */
export function lastPress(withinMs = 1000): { x: number; y: number } | null {
  if (!last || performance.now() - last.at > withinMs) return null
  return { x: last.x, y: last.y }
}

/** Kortaste tid klämningen syns, så att ett snabbt tryck ändå märks. */
export const PRESS_MIN_MS = 100
/** Hur länge släppet får sin egen (lite längre) övergång. */
const RELEASE_MS = 160

function pressClass(el: Element): string {
  return el.matches(BLOCK) ? 'is-pressed' : 'is-pressed-text'
}

/** Elementets egen inline-transition innan trycket rörde den. */
const ownInline = new WeakMap<HTMLElement, string>()
const E_OUT = 'cubic-bezier(0.16, 1, 0.3, 1)'

/**
 * Lägger klämningens övergång till elementets egna, inline. En klass räcker
 * inte: många knappar (.btn, rätterna, borden) har en egen transition som
 * vinner i kaskaden, och då hoppade klämningen i stället för att glida.
 */
function addTransition(el: Element, prop: 'scale' | 'opacity', ms: number) {
  if (!(el instanceof HTMLElement) || typeof getComputedStyle !== 'function') return
  if (!ownInline.has(el)) ownInline.set(el, el.style.transition)
  el.style.transition = ownInline.get(el) ?? ''
  const own = getComputedStyle(el).transition ?? ''
  const keep = /^\s*(all 0s|none)\b/.test(own) && !own.includes(',')
    ? []
    : own.split(/,(?![^(]*\))/).map((p) => p.trim()).filter((p) => p && !p.startsWith(`${prop} `))
  el.style.transition = [...keep, `${prop} ${ms}ms ${E_OUT}`].join(', ')
}

function dropTransition(el: Element) {
  if (!(el instanceof HTMLElement) || !ownInline.has(el)) return
  el.style.transition = ownInline.get(el) ?? ''
  ownInline.delete(el)
}

/**
 * Klämningen: på när fingret eller musknappen går ned, av när den släpps
 * (minst PRESS_MIN_MS), med en mjuk återgång. Returnerar släppet.
 */
export function pressIn(el: Element): () => void {
  const cls = pressClass(el)
  const prop = cls === 'is-pressed' ? 'scale' : 'opacity'
  const at = performance.now()
  el.classList.remove('is-released')
  addTransition(el, prop, PRESS_MIN_MS)
  el.classList.add(cls)
  let released = false
  return () => {
    if (released) return
    released = true
    const out = () => {
      addTransition(el, prop, 140)
      el.classList.remove(cls)
      el.classList.add('is-released')
      window.setTimeout(() => {
        if (el.classList.contains(cls)) return // ett nytt tryck har tagit över
        el.classList.remove('is-released')
        dropTransition(el)
      }, RELEASE_MS)
    }
    const wait = PRESS_MIN_MS - (performance.now() - at)
    if (wait > 0) window.setTimeout(out, wait)
    else out()
  }
}

// signalen: en prick och två ringar där man trycker, som i Booqy Console,
// överallt i appen (även på tom yta och i öppna dialoger). Ringen visas som
// en popover så att den hamnar i webbläsarens översta lager, ovanför
// modaler som öppnats med showModal().
export function signal(x: number, y: number) {
  if (reducedMotion() || typeof document === 'undefined') return
  const ripple = document.createElement('span')
  ripple.className = 'press-ripple'
  ripple.setAttribute('aria-hidden', 'true')
  ripple.style.left = `${x}px`
  ripple.style.top = `${y}px`
  const top = typeof ripple.showPopover === 'function'
  if (top) ripple.popover = 'manual'
  document.body.appendChild(ripple)
  if (top) {
    try {
      ripple.showPopover()
    } catch {
      /* utan översta lagret syns ringen ändå på sidan */
    }
  }
  window.setTimeout(() => ripple.remove(), 620)
}

let installed = false

/** Det trycket gäller, eller null (tom yta, avstängd knapp). */
function targetOf(t: EventTarget | null): Element | null {
  const el = (t as Element | null)?.closest?.(TARGETS) ?? null
  if (!el || (el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true') return null
  return el
}

/**
 * Pekskärmar: klämningen syns direkt när fingret går ned (svar inom 100 ms),
 * men ljudet och ringen väntar tills fingret lyfts utan att ha rört sig, så
 * att ett tryck som blir en rullning är tyst; rullningen släpper klämningen.
 * Musen ger allt direkt.
 */
function onTap(fire: (e: PointerEvent) => void) {
  let pending: { id: number; x: number; y: number; down: PointerEvent; release: (() => void) | null } | null = null
  const SLOP = 10
  const drop = () => {
    pending?.release?.()
    pending = null
  }
  document.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return
    last = { x: e.clientX, y: e.clientY, at: performance.now() }
    drop()
    const el = targetOf(e.target)
    const release = el ? pressIn(el) : null
    if (e.pointerType === 'mouse') {
      fire(e)
      pending = { id: e.pointerId, x: e.clientX, y: e.clientY, down: e, release }
      return
    }
    pending = { id: e.pointerId, x: e.clientX, y: e.clientY, down: e, release }
  }, { passive: true })
  document.addEventListener('pointermove', (e) => {
    if (pending && e.pointerId === pending.id && Math.hypot(e.clientX - pending.x, e.clientY - pending.y) > SLOP) drop()
  }, { passive: true })
  document.addEventListener('pointercancel', drop, { passive: true })
  document.addEventListener('scroll', drop, { capture: true, passive: true })
  document.addEventListener('pointerup', (e) => {
    if (!pending || e.pointerId !== pending.id) return
    const { down, release } = pending
    pending = null
    release?.()
    if (down.pointerType !== 'mouse') fire(down)
  }, { passive: true })
}

export function installPress() {
  if (installed || typeof document === 'undefined') return
  installed = true
  // Safari only lets audio start inside a click or key press, so the first
  // one also wakes the audio up for the presses that follow
  const unlock = () => {
    if (!on) return
    try {
      const c = audio()
      if (!c) return
      if (c.state !== 'running') wake(c).then(flush, () => {})
      if (!unlocked) {
        const silent = c.createBufferSource()
        silent.buffer = c.createBuffer(1, 1, c.sampleRate)
        silent.connect(c.destination)
        silent.start(0)
        unlocked = true
      }
      flush()
    } catch {
      /* no audio */
    }
  }
  for (const type of ['pointerup', 'click', 'touchend', 'keydown']) document.addEventListener(type, unlock, { capture: true, passive: true })
  // tillbaka till fliken: nästa tryck får en ny ljudmotor
  document.addEventListener('visibilitychange', () => {
    if (ctx && document.visibilityState === 'visible') stale = true
  })
  onTap((e) => {
    signal(e.clientX, e.clientY)
    const el = targetOf(e.target)
    if (!el) return
    if (!el.closest(SILENT)) play(kindOf(el))
  })
  document.addEventListener('keydown', (e) => {
    if (e.repeat || (e.key !== 'Enter' && e.key !== ' ')) return
    const el = document.activeElement
    if (!el || !el.matches(TARGETS) || el.matches("input[type='text'], input[type='email'], input[type='tel'], input[type='search'], input[type='password'], textarea")) return
    if (e.key === ' ' && el.matches('a[href]')) return
    const r = el.getBoundingClientRect()
    last = { x: r.left + r.width / 2, y: r.top + r.height / 2, at: performance.now() }
    if (!el.closest(SILENT)) play(kindOf(el))
    signal(last.x, last.y)
    window.setTimeout(pressIn(el), PRESS_MIN_MS)
  })
}
