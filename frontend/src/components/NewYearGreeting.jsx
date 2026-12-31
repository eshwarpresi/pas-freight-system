// frontend/src/components/NewYearGreeting.jsx
//
// New Year wishes inside the DSR. Two parts:
//   <NewYearGreeting />  a full-screen greeting with fireworks, shown once a day per person
//   <NewYearStrip />     a slim line at the top of the page for the rest of that day
//
// Both only appear from 31 Dec 2026 to 2 Jan 2027 (India date) and switch themselves off after that.
// People who prefer less motion get the same greeting without the fireworks.

import { useEffect, useRef, useState } from 'react'
import { Sparkles, X } from 'lucide-react'

const SHOW_DAYS = ['2026-12-31', '2027-01-01', '2027-01-02']
const AUTO_CLOSE_MS = 15000
const COLORS = ['#fb923c', '#fbbf24', '#818cf8', '#a5b4fc', '#ffffff', '#34d399', '#f472b6']

// Today's date in India, as YYYY-MM-DD.
function istToday() {
  return new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10)
}

function seenToday(key) {
  try { return localStorage.getItem(key) === '1' } catch { return false }
}

function markSeen(key) {
  try { localStorage.setItem(key, '1') } catch { /* private mode: it just shows again next time */ }
}

function wantsLessMotion() {
  try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches } catch { return false }
}

function firstName(user) {
  const full = user?.name || user?.email?.split('@')[0] || ''
  const first = full.trim().split(/\s+/)[0] || ''
  return first ? first.charAt(0).toUpperCase() + first.slice(1) : ''
}

// ─── Fireworks: rockets rise, burst into sparks, the sparks fall and fade ───
function Fireworks() {
  const ref = useRef(null)

  useEffect(() => {
    const canvas = ref.current
    const ctx = canvas && canvas.getContext ? canvas.getContext('2d') : null
    if (!canvas || !ctx) return undefined

    let w = 0
    let h = 0
    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      w = canvas.clientWidth
      h = canvas.clientHeight
      canvas.width = w * dpr
      canvas.height = h * dpr
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    resize()
    window.addEventListener('resize', resize)

    const rockets = []
    const sparks = []
    let lastLaunch = 0
    let frame = 0

    const launch = () => {
      rockets.push({
        x: w * (0.15 + Math.random() * 0.7),
        y: h + 10,
        vy: -(h * 0.011 + Math.random() * 2.2),
        burstAt: h * (0.18 + Math.random() * 0.3),
        color: COLORS[Math.floor(Math.random() * COLORS.length)],
      })
    }

    const burst = (x, y, color) => {
      const count = 46 + Math.floor(Math.random() * 24)
      for (let i = 0; i < count; i++) {
        const angle = (Math.PI * 2 * i) / count
        const speed = 1.4 + Math.random() * 2.6
        sparks.push({
          x, y,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          life: 1,
          decay: 0.011 + Math.random() * 0.012,
          color: Math.random() < 0.25 ? '#ffffff' : color,
        })
      }
    }

    const tick = (now) => {
      // a soft trail: paint a see-through dark layer instead of clearing the frame
      ctx.globalCompositeOperation = 'destination-out'
      ctx.fillStyle = 'rgba(0,0,0,0.22)'
      ctx.fillRect(0, 0, w, h)
      ctx.globalCompositeOperation = 'lighter'

      if (now - lastLaunch > 650) { launch(); lastLaunch = now }

      for (let i = rockets.length - 1; i >= 0; i--) {
        const r = rockets[i]
        r.y += r.vy
        ctx.beginPath()
        ctx.arc(r.x, r.y, 2, 0, Math.PI * 2)
        ctx.fillStyle = r.color
        ctx.fill()
        if (r.y <= r.burstAt) { burst(r.x, r.y, r.color); rockets.splice(i, 1) }
      }

      for (let i = sparks.length - 1; i >= 0; i--) {
        const s = sparks[i]
        s.x += s.vx
        s.y += s.vy
        s.vy += 0.035
        s.vx *= 0.99
        s.life -= s.decay
        if (s.life <= 0) { sparks.splice(i, 1); continue }
        ctx.globalAlpha = Math.max(s.life, 0)
        ctx.beginPath()
        ctx.arc(s.x, s.y, 1.8, 0, Math.PI * 2)
        ctx.fillStyle = s.color
        ctx.fill()
      }
      ctx.globalAlpha = 1
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)

    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('resize', resize)
    }
  }, [])

  return <canvas ref={ref} className="absolute inset-0 w-full h-full" aria-hidden="true" />
}

function Logo() {
  const [failed, setFailed] = useState(false)
  if (failed) return <span className="text-lg font-extrabold tracking-tight text-indigo-900">PAS<span className="text-orange-500"> Freight</span></span>
  return <img src="/pas-logo.png" alt="PAS Freight Services" onError={() => setFailed(true)} className="h-9 w-auto" />
}

export default function NewYearGreeting({ user }) {
  const today = istToday()
  const key = `pas_newyear_2027_${user?.id || user?.email || 'user'}_${today}`
  const [open, setOpen] = useState(() => SHOW_DAYS.includes(today) && !seenToday(key))
  const calm = wantsLessMotion()
  const buttonRef = useRef(null)

  const close = () => { markSeen(key); setOpen(false) }

  useEffect(() => {
    if (!open) return undefined
    const timer = setTimeout(close, AUTO_CLOSE_MS)
    const onKey = (e) => { if (e.key === 'Escape') close() }
    window.addEventListener('keydown', onKey)
    if (buttonRef.current) buttonRef.current.focus()
    return () => { clearTimeout(timer); window.removeEventListener('keydown', onKey) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  if (!open) return null
  const name = firstName(user)

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center px-4 print:hidden" role="dialog" aria-modal="true" aria-label="Happy New Year 2027">
      <style>{`
        @keyframes ny-rise { from { opacity: 0; transform: translateY(18px) scale(.97) } to { opacity: 1; transform: none } }
        @keyframes ny-glow { 0%, 100% { filter: drop-shadow(0 0 10px rgba(251,146,60,.35)) } 50% { filter: drop-shadow(0 0 22px rgba(251,191,36,.7)) } }
      `}</style>

      <div className="absolute inset-0 bg-gradient-to-b from-[#0B0F2E] via-[#141A4A] to-[#27206B]" onClick={close} aria-hidden="true" />
      {!calm && <Fireworks />}

      <div
        className="relative w-full max-w-md rounded-3xl border border-white/15 bg-white/[0.08] px-6 py-8 text-center text-white shadow-2xl backdrop-blur-md sm:px-9 sm:py-10"
        style={calm ? undefined : { animation: 'ny-rise .6s ease-out both' }}
      >
        <span className="mx-auto mb-5 inline-flex rounded-xl bg-white px-3 py-1.5 shadow-lg"><Logo /></span>

        <p className="text-xs font-semibold uppercase tracking-[0.3em] text-indigo-200">Happy New Year</p>
        <p
          className="mt-1 text-7xl font-black leading-none tracking-tight bg-gradient-to-r from-orange-300 via-amber-200 to-orange-400 bg-clip-text text-transparent sm:text-8xl"
          style={calm ? undefined : { animation: 'ny-glow 3s ease-in-out infinite' }}
        >
          2027
        </p>

        <p className="mt-6 text-lg font-semibold">{name ? `Dear ${name},` : 'Dear team,'}</p>
        <p className="mt-2 text-sm leading-relaxed text-indigo-100">
          Thank you for every shipment you moved and every customer you looked after this year.
          Wishing you and your family good health, happiness and a wonderful 2027.
        </p>
        <p className="mt-2 text-sm leading-relaxed text-indigo-100">Let us make it our best year yet.</p>

        <p className="mt-5 text-xs font-semibold tracking-wide text-orange-200">PAS Freight Services Pvt Ltd</p>

        <button
          ref={buttonRef}
          onClick={close}
          className="mt-6 inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-orange-500 px-7 text-sm font-bold text-white shadow-lg shadow-orange-500/30 hover:bg-orange-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
        >
          <Sparkles size={16} /> Start the day
        </button>
      </div>
    </div>
  )
}

// A thin line at the top of the page, for the rest of the day after the full greeting.
export function NewYearStrip() {
  const today = istToday()
  const key = `pas_newyear_strip_${today}`
  const [open, setOpen] = useState(() => SHOW_DAYS.includes(today) && !seenToday(key))
  if (!open) return null

  return (
    <div className="mb-4 flex items-center gap-3 rounded-xl border border-orange-200/70 bg-gradient-to-r from-orange-50 via-amber-50 to-indigo-50 px-4 py-2.5 dark:border-orange-500/20 dark:from-orange-500/10 dark:via-amber-500/5 dark:to-indigo-500/10" role="status">
      <Sparkles size={17} className="flex-shrink-0 text-orange-500" aria-hidden="true" />
      <p className="flex-1 text-sm font-semibold text-slate-800 dark:text-slate-100">
        Happy New Year 2027 from all of us at PAS Freight.
        <span className="ml-1 hidden font-normal text-slate-500 dark:text-slate-400 sm:inline">Wishing you a great year ahead.</span>
      </p>
      <button
        onClick={() => { markSeen(key); setOpen(false) }}
        aria-label="Close the New Year message"
        className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-black/5 dark:text-slate-300 dark:hover:bg-white/10"
      >
        <X size={16} />
      </button>
    </div>
  )
}
