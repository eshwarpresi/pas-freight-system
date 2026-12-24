import { useEffect, useRef, useState } from 'react'

// Santa in his sleigh, flying across the screen again and again.
// Each pass goes the other way round, at a slightly different height, with a short
// rest in between. It is a fixed picture layer that never catches clicks, it waits
// while the tab is hidden, and it does not show for people who have asked their
// computer for reduced motion. MainLayout turns it on and off with the snow button.

const FLIGHT_SECONDS = 16
const REST_MIN_MS = 4000
const REST_MAX_MS = 9000

function reducedMotion() {
  try { return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) } catch { return false }
}

function SantaArt() {
  return (
    <svg viewBox="0 0 330 110" width="330" height="110" role="img" aria-label="Santa in his sleigh" xmlns="http://www.w3.org/2000/svg">
      {/* reins */}
      <path d="M118 62 C150 58 175 66 205 64" stroke="#8a5a2b" strokeWidth="1.6" fill="none" />

      {/* reindeer (leading, on the right) */}
      <g transform="translate(205 0)">
        <ellipse cx="46" cy="62" rx="22" ry="11" fill="#9a6232" />
        <path d="M30 70 L27 94 M40 72 L40 96 M54 72 L55 96 M63 68 L68 92" stroke="#7a4a22" strokeWidth="4" strokeLinecap="round" />
        <path d="M62 56 L76 40" stroke="#9a6232" strokeWidth="8" strokeLinecap="round" />
        <circle cx="80" cy="38" r="9" fill="#a8693a" />
        <circle cx="88" cy="41" r="4.2" fill="#e8372c" />
        <circle cx="78" cy="35" r="1.6" fill="#2b1b10" />
        <path d="M76 30 L72 16 M72 16 L66 20 M72 16 L74 8 M82 30 L86 16 M86 16 L92 19 M86 16 L85 8" stroke="#6e4220" strokeWidth="2.2" strokeLinecap="round" fill="none" />
        <path d="M24 58 C20 54 20 50 23 47" stroke="#9a6232" strokeWidth="4" strokeLinecap="round" fill="none" />
      </g>

      {/* sleigh */}
      <path d="M22 50 C22 78 40 86 70 86 L132 86 C150 86 156 70 150 52 L132 52 L126 66 L58 66 L50 50 Z" fill="#c8202a" />
      <path d="M22 50 L50 50 L58 66 L126 66 L132 52 L150 52" fill="none" stroke="#f4c542" strokeWidth="3" strokeLinejoin="round" />
      <path d="M14 96 C34 96 120 96 150 96 C160 96 162 86 156 84" fill="none" stroke="#f4c542" strokeWidth="4" strokeLinecap="round" />
      <path d="M44 88 L44 96 M110 88 L110 96" stroke="#f4c542" strokeWidth="3" />

      {/* sack of gifts */}
      <path d="M30 52 C26 30 40 20 54 26 C66 32 66 44 62 52 Z" fill="#8f5a2c" />
      <rect x="40" y="14" width="14" height="14" rx="2" fill="#2d9cdb" /><path d="M47 14 L47 28 M40 21 L54 21" stroke="#fff" strokeWidth="2" />
      <rect x="55" y="20" width="12" height="12" rx="2" fill="#27ae60" /><path d="M61 20 L61 32 M55 26 L67 26" stroke="#fff" strokeWidth="2" />

      {/* Santa */}
      <path d="M86 66 C84 46 94 36 108 36 C122 36 130 46 128 66 Z" fill="#d6252f" />
      <circle cx="109" cy="30" r="12" fill="#f6d2b0" />
      <path d="M99 33 C99 46 106 50 109 50 C112 50 119 46 119 33 C115 38 103 38 99 33 Z" fill="#ffffff" />
      <path d="M97 24 C98 10 112 4 124 14 C118 14 112 16 108 22 Z" fill="#d6252f" />
      <path d="M96 25 C100 22 118 22 122 25 L122 29 C118 26 100 26 96 29 Z" fill="#ffffff" />
      <circle cx="126" cy="14" r="4.2" fill="#ffffff" />
      <circle cx="105" cy="29" r="1.4" fill="#2b1b10" /><circle cx="113" cy="29" r="1.4" fill="#2b1b10" />
      <circle cx="109" cy="33" r="2" fill="#e9a58b" />
      <path d="M96 62 L122 62" stroke="#2b1b10" strokeWidth="4" /><rect x="105" y="60" width="8" height="5" rx="1" fill="#f4c542" />
      <path d="M126 56 C136 54 144 52 150 54" stroke="#d6252f" strokeWidth="6" strokeLinecap="round" /><circle cx="152" cy="54" r="4" fill="#fff" />

      {/* a few sparkles behind the sleigh */}
      <g fill="#ffe9a8">
        <circle cx="6" cy="70" r="2" /><circle cx="-6" cy="82" r="1.5" /><circle cx="-14" cy="62" r="1.2" />
      </g>
    </svg>
  )
}

export default function SantaFlight({ enabled = true }) {
  const [pass, setPass] = useState(null)        // { id, leftToRight, top } while Santa is in the air
  const counter = useRef(0)
  const timer = useRef(null)

  useEffect(() => {
    if (!enabled || reducedMotion()) return undefined
    let cancelled = false

    const launch = () => {
      if (cancelled) return
      if (document.hidden) { timer.current = setTimeout(launch, 2000); return }   // wait for the tab to be looked at
      counter.current += 1
      const top = 64 + Math.round(Math.random() * Math.max(window.innerHeight * 0.28, 40))
      setPass({ id: counter.current, leftToRight: counter.current % 2 === 1, top })
    }

    timer.current = setTimeout(launch, 2500)
    window.__santaLaunch = launch
    return () => {
      cancelled = true
      clearTimeout(timer.current)
      setPass(null)
    }
  }, [enabled])

  const landed = () => {
    setPass(null)
    const rest = REST_MIN_MS + Math.random() * (REST_MAX_MS - REST_MIN_MS)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => { if (window.__santaLaunch) window.__santaLaunch() }, rest)
  }

  if (!enabled || reducedMotion() || !pass) return null

  const name = pass.leftToRight ? 'santa-ltr' : 'santa-rtl'
  return (
    <div aria-hidden="true" data-html2canvas-ignore="true" className="no-export print:hidden"
      style={{ position: 'fixed', left: 0, top: pass.top, width: '100%', height: 120, overflow: 'hidden', pointerEvents: 'none', zIndex: 36 }}>
      <style>{`
        @keyframes santa-ltr { from { transform: translateX(-380px); } to { transform: translateX(calc(100vw + 380px)); } }
        @keyframes santa-rtl { from { transform: translateX(calc(100vw + 380px)); } to { transform: translateX(-380px); } }
        @keyframes santa-bob { 0%, 100% { transform: translateY(0) rotate(-1.5deg); } 50% { transform: translateY(-14px) rotate(1.5deg); } }
      `}</style>
      <div key={pass.id} onAnimationEnd={(e) => { if (e.animationName === name) landed() }}
        style={{ width: 330, animation: `${name} ${FLIGHT_SECONDS}s linear forwards` }}>
        <div style={{ animation: 'santa-bob 2.4s ease-in-out infinite' }}>
          <div style={{ transform: pass.leftToRight ? 'none' : 'scaleX(-1)' }}>
            <SantaArt />
          </div>
        </div>
      </div>
    </div>
  )
}