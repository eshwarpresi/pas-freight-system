import { useEffect, useRef } from 'react'

// Soft snow that drifts down over the work, settles at the bottom of the screen,
// reacts to the mouse and whirls when a new shipment is started.
//
//  - It lives on one canvas that never catches clicks or typing (pointer-events: none).
//  - Moving the mouse stirs the flakes near the cursor, so they swirl out of the way.
//  - Flakes that reach the bottom settle into a soft drift. Push the cursor through the
//    drift and it ploughs the snow aside into a ridge and kicks up a little powder.
//  - snowSwirl() sends a quick whirl across the screen with a light veil, as if the
//    old page were wiped clean. MainLayout calls it on "New shipment", and
//    CreateShipment calls it when the form is cleared.
//  - It is not drawn into anything that is exported or printed, and it stands down
//    for people who have asked their computer for reduced motion.

const SWIRL_EVENT = 'pas:swirl'
const SWIRL_MS = 1200
const COL = 6            // width in px of one column of the settled drift
const REPOSE = 3         // steepest step between neighbouring columns before snow slides down
const PLOUGH = 46        // how far either side of the cursor the plough reaches

// Call this from anywhere to play the whirl. Nothing happens if the snow is switched off.
export function snowSwirl() {
  try { window.dispatchEvent(new Event(SWIRL_EVENT)) } catch { /* no window, nothing to animate */ }
}

export function prefersReducedMotion() {
  try { return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) } catch { return false }
}

function makeFlake(width, height, anywhere) {
  const size = 1.4 + Math.random() * 3.4          // bigger flakes are nearer: they fall faster and look stronger
  return {
    x: Math.random() * width,
    y: anywhere ? Math.random() * height : -10 - Math.random() * 40,
    size,
    fall: 0.35 + size * 0.22,                      // px per frame at 60fps
    sway: Math.random() * Math.PI * 2,
    swaySpeed: 0.008 + Math.random() * 0.014,
    swayAmount: 0.25 + Math.random() * 0.45,
    alpha: 0.35 + size * 0.13,
    ex: 0, ey: 0,                                  // extra push from the mouse and the whirl
  }
}

export default function SnowEffect({ enabled = true }) {
  const canvasRef = useRef(null)

  useEffect(() => {
    if (!enabled || prefersReducedMotion()) return undefined
    const canvas = canvasRef.current
    if (!canvas) return undefined
    const ctx = canvas.getContext('2d')
    if (!ctx) return undefined

    let width = 0
    let height = 0
    let flakes = []
    let drift = new Float32Array(0)                // settled snow: height in px for every COL-wide column
    let frame = 0
    let last = performance.now()
    const pointer = { x: -9999, y: -9999, vx: 0, vy: 0, seen: 0 }
    let swirl = null                               // { x, y, start } while a whirl is playing

    const targetCount = () => Math.max(30, Math.min(110, Math.round((width * height) / 18000)))
    const driftCap = () => (width < 1024 ? 14 : 44)   // the drift stays low so it never hides the page

    const addSnow = (x, amount, ceiling) => {
      const c = Math.floor(x / COL)
      const parts = [[c - 1, 0.25], [c, 0.5], [c + 1, 0.25]]
      for (const [i, share] of parts) {
        if (i >= 0 && i < drift.length) drift[i] = Math.min(drift[i] + amount * share, ceiling)
      }
    }

    // Steep piles slide: the higher column hands a little snow to its lower neighbour.
    const relaxDrift = () => {
      for (let pass = 0; pass < 2; pass += 1) {
        for (let i = 0; i < drift.length - 1; i += 1) {
          const diff = drift[i] - drift[i + 1]
          if (Math.abs(diff) > REPOSE) {
            const move = (Math.abs(diff) - REPOSE) * 0.25
            if (diff > 0) { drift[i] -= move; drift[i + 1] += move } else { drift[i] += move; drift[i + 1] -= move }
          }
        }
      }
    }

    // The cursor ploughs through the drift: snow in its path is lifted off and dropped
    // as a ridge on the side it is heading to, with a little powder thrown up.
    const plough = () => {
      if (pointer.x < -9000 || !drift.length) return
      const speed = Math.min(Math.hypot(pointer.vx, pointer.vy), 25)
      let carried = 0
      const first = Math.max(0, Math.floor((pointer.x - PLOUGH) / COL))
      const lastCol = Math.min(drift.length - 1, Math.ceil((pointer.x + PLOUGH) / COL))
      for (let i = first; i <= lastCol; i += 1) {
        const dist = Math.abs(i * COL - pointer.x)
        if (dist >= PLOUGH || pointer.y < height - drift[i] - 14) continue
        const take = drift[i] * 0.2 * (1 - dist / PLOUGH) * (0.35 + speed * 0.04)
        drift[i] -= take
        carried += take
        if (take > 0.25 && Math.random() < 0.35 && flakes.length < targetCount() + 40) {
          const puff = makeFlake(width, height, false)
          puff.x = i * COL
          puff.y = height - drift[i] - 2
          puff.size = 1 + Math.random() * 1.2
          puff.alpha = 0.7
          puff.ex = (Math.random() - 0.5) * 2.4 + pointer.vx * 0.05
          puff.ey = -(0.8 + Math.random() * 1.8)
          flakes.push(puff)
        }
      }
      if (carried <= 0) return
      const ridgeCeiling = driftCap() * 1.6
      if (speed > 3) {
        const heading = pointer.vx >= 0 ? 1 : -1
        addSnow(pointer.x + heading * (PLOUGH + 8), carried * 0.9, ridgeCeiling)
      } else {
        addSnow(pointer.x - (PLOUGH + 8), carried * 0.45, ridgeCeiling)
        addSnow(pointer.x + (PLOUGH + 8), carried * 0.45, ridgeCeiling)
      }
    }

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      width = window.innerWidth
      height = window.innerHeight
      canvas.width = Math.round(width * dpr)
      canvas.height = Math.round(height * dpr)
      canvas.style.width = `${width}px`
      canvas.style.height = `${height}px`
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      // Keep the settled snow when the window changes size: resample it across the new width.
      const columns = Math.ceil(width / COL) + 2
      if (columns !== drift.length) {
        const next = new Float32Array(columns)
        for (let i = 0; i < columns && drift.length; i += 1) next[i] = drift[Math.min(drift.length - 1, Math.floor((i / columns) * drift.length))]
        drift = next
      }
      const want = targetCount()
      while (flakes.length < want) flakes.push(makeFlake(width, height, true))
      if (flakes.length > want) flakes.length = want
    }

    const onMove = (e) => {
      const now = performance.now()
      if (pointer.seen) {
        const dt = Math.max(now - pointer.seen, 1)
        pointer.vx = ((e.clientX - pointer.x) / dt) * 16
        pointer.vy = ((e.clientY - pointer.y) / dt) * 16
      }
      pointer.x = e.clientX
      pointer.y = e.clientY
      pointer.seen = now
    }
    const onLeave = () => { pointer.x = -9999; pointer.y = -9999; pointer.seen = 0 }

    const onSwirl = () => {
      const hasPointer = pointer.x > -9000
      swirl = { x: hasPointer ? pointer.x : width / 2, y: hasPointer ? pointer.y : height / 3, start: performance.now() }
    }

    const draw = (now) => {
      const dt = Math.min(now - last, 50) / 16.67
      last = now
      const dark = document.documentElement.classList.contains('dark')
      const rgb = dark ? '255,255,255' : '125,140,225'   // white on dark, soft indigo on light so it shows on a white page

      ctx.clearRect(0, 0, width, height)

      // How strong the whirl is right now: eases in, then fades out.
      let whirl = 0
      if (swirl) {
        const t = (now - swirl.start) / SWIRL_MS
        if (t >= 1) swirl = null
        else whirl = Math.sin(Math.PI * Math.min(t, 1))
      }

      const stirRadius = 120
      const speed = Math.min(Math.hypot(pointer.vx, pointer.vy), 40)

      for (let i = 0; i < flakes.length; i += 1) {
        const f = flakes[i]

        // The mouse pushes nearby flakes away and drags them a little along its path.
        if (pointer.x > -9000) {
          const dx = f.x - pointer.x
          const dy = f.y - pointer.y
          const dist = Math.hypot(dx, dy)
          if (dist < stirRadius && dist > 0.5) {
            const power = (1 - dist / stirRadius) * (0.5 + speed * 0.06)
            f.ex += (dx / dist) * power * 0.9 + pointer.vx * 0.03 * (1 - dist / stirRadius)
            f.ey += (dy / dist) * power * 0.9 + pointer.vy * 0.03 * (1 - dist / stirRadius)
          }
        }

        // The whirl spins every flake around the spot that was clicked and flings it outward.
        if (whirl > 0) {
          const dx = f.x - swirl.x
          const dy = f.y - swirl.y
          const dist = Math.max(Math.hypot(dx, dy), 30)
          const reach = Math.max(0.25, 1 - dist / (Math.max(width, height) * 0.9))
          f.ex += (-dy / dist) * 1.7 * whirl * reach * dt
          f.ey += (dx / dist) * 1.7 * whirl * reach * dt
          f.ex += (dx / dist) * 0.35 * whirl * reach * dt
          f.ey += (dy / dist) * 0.35 * whirl * reach * dt
        }

        f.sway += f.swaySpeed * dt
        f.x += (Math.sin(f.sway) * f.swayAmount + f.ex) * dt
        f.y += (f.fall + f.ey) * dt
        const damping = Math.pow(0.93, dt)
        f.ex *= damping
        f.ey *= damping

        // A flake that reaches the drift joins it, then a new one starts at the top.
        const col = Math.floor(f.x / COL)
        if (col >= 0 && col < drift.length && f.y + f.size >= height - drift[col]) {
          if (drift[col] < driftCap()) addSnow(f.x, f.size * f.size * 1.2 / COL * 3, driftCap())
          flakes[i] = makeFlake(width, height, false)
          continue
        }

        // Back to the top (or the other side) once a flake leaves the screen.
        if (f.y > height + 10 || f.x < -30 || f.x > width + 30) {
          flakes[i] = makeFlake(width, height, false)
          continue
        }

        ctx.beginPath()
        ctx.fillStyle = `rgba(${rgb},${Math.min(f.alpha, 0.9).toFixed(2)})`
        ctx.arc(f.x, f.y, f.size, 0, Math.PI * 2)
        ctx.fill()
      }

      // The drift: eased by the whirl, shaped by the cursor, then drawn as one soft hill.
      if (whirl > 0) {
        const melt = Math.pow(1 - 0.04 * whirl, dt)
        for (let i = 0; i < drift.length; i += 1) drift[i] *= melt
      }
      plough()
      relaxDrift()
      let tallest = 0
      for (let i = 0; i < drift.length; i += 1) if (drift[i] > tallest) tallest = drift[i]
      if (tallest > 0.6) {
        ctx.beginPath()
        ctx.moveTo(0, height)
        ctx.lineTo(0, height - drift[0])
        for (let i = 1; i < drift.length; i += 1) {
          const midX = (i - 0.5) * COL
          const midY = height - (drift[i - 1] + drift[i]) / 2
          ctx.quadraticCurveTo((i - 1) * COL, height - drift[i - 1], midX, midY)
        }
        ctx.lineTo(width, height - drift[drift.length - 1])
        ctx.lineTo(width, height)
        ctx.closePath()
        const fill = ctx.createLinearGradient(0, height - Math.max(tallest, 12), 0, height)
        if (dark) { fill.addColorStop(0, 'rgba(255,255,255,0.92)'); fill.addColorStop(1, 'rgba(188,203,255,0.85)') }
        else { fill.addColorStop(0, 'rgba(255,255,255,0.98)'); fill.addColorStop(1, 'rgba(206,217,255,0.95)') }
        ctx.fillStyle = fill
        ctx.fill()
        if (!dark) { ctx.strokeStyle = 'rgba(125,140,225,0.5)'; ctx.lineWidth = 1; ctx.stroke() }
      }

      // A light veil while the whirl plays, so the page looks wiped before the new form appears.
      if (whirl > 0) {
        ctx.fillStyle = dark ? `rgba(14,18,54,${(whirl * 0.28).toFixed(3)})` : `rgba(255,255,255,${(whirl * 0.32).toFixed(3)})`
        ctx.fillRect(0, 0, width, height)
      }

      // Mouse speed settles on its own when the pointer stops.
      pointer.vx *= 0.85
      pointer.vy *= 0.85

      frame = window.requestAnimationFrame(draw)
    }

    resize()
    window.addEventListener('resize', resize)
    window.addEventListener('pointermove', onMove, { passive: true })
    document.addEventListener('pointerleave', onLeave)
    window.addEventListener(SWIRL_EVENT, onSwirl)
    frame = window.requestAnimationFrame(draw)

    return () => {
      window.cancelAnimationFrame(frame)
      window.removeEventListener('resize', resize)
      window.removeEventListener('pointermove', onMove)
      document.removeEventListener('pointerleave', onLeave)
      window.removeEventListener(SWIRL_EVENT, onSwirl)
    }
  }, [enabled])

  if (!enabled || prefersReducedMotion()) return null

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      data-html2canvas-ignore="true"
      className="no-export print:hidden"
      style={{ position: 'fixed', inset: 0, width: '100%', height: '100%', pointerEvents: 'none', zIndex: 35 }}
    />
  )
}