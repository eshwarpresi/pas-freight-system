import { useEffect, useRef } from 'react'

// Soft snow that drifts down behind the work, reacts to the mouse and whirls
// when a new shipment is started.
//
//  - It lives on one canvas that never catches clicks or typing (pointer-events: none).
//  - Moving the mouse stirs the flakes near the cursor, so they swirl out of the way.
//  - snowSwirl() sends a quick whirl across the screen with a light veil, as if the
//    old page were wiped clean. MainLayout calls it on "New shipment", and
//    CreateShipment calls it when the form is cleared.
//  - It is not drawn into anything that is exported or printed, and it stands down
//    for people who have asked their computer for reduced motion.

const SWIRL_EVENT = 'pas:swirl'
const SWIRL_MS = 1200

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
    let frame = 0
    let last = performance.now()
    const pointer = { x: -9999, y: -9999, vx: 0, vy: 0, seen: 0 }
    let swirl = null                               // { x, y, start } while a whirl is playing

    const targetCount = () => Math.max(30, Math.min(110, Math.round((width * height) / 18000)))

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      width = window.innerWidth
      height = window.innerHeight
      canvas.width = Math.round(width * dpr)
      canvas.height = Math.round(height * dpr)
      canvas.style.width = `${width}px`
      canvas.style.height = `${height}px`
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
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