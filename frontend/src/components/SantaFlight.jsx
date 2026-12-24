import { useEffect, useRef, useState } from 'react'

// Santa's road. A thin snowy road with gentle hills runs along the bottom of the
// screen, and Santa's sleigh follows it all day without stopping: up the hills,
// down the other side, off the right edge and straight back in from the left.
//
// It is one fixed strip that never catches clicks, it sits under the pop-ups and the
// top bar, it waits while the tab is hidden, and it is skipped for people who have asked
// their computer for reduced motion. MainLayout switches it with the snow button.

const SPEED = 70            // pixels per second
const STRIP_HEIGHT = 150
const SLEIGH_SCALE = 0.62

function reducedMotion() {
  try { return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) } catch { return false }
}

// Height of the road at a given x. Two slow waves added together look like real hills.
function roadY(x) {
  return 104 + Math.sin(x / 150) * 13 + Math.sin(x / 61 + 1.3) * 4
}

function roadPath(width) {
  const pts = []
  for (let x = -20; x <= width + 20; x += 8) pts.push(`${x},${roadY(x).toFixed(1)}`)
  return `M${pts.join(' L')}`
}

// The sleigh, the reindeer and Santa, drawn in a 330 x 110 box with the runners at y = 96.
function SleighShapes() {
  return (
    <g>
      <path d="M118 62 C150 58 175 66 205 64" stroke="#8a5a2b" strokeWidth="1.6" fill="none" />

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

      <path d="M22 50 C22 78 40 86 70 86 L132 86 C150 86 156 70 150 52 L132 52 L126 66 L58 66 L50 50 Z" fill="#c8202a" />
      <path d="M22 50 L50 50 L58 66 L126 66 L132 52 L150 52" fill="none" stroke="#f4c542" strokeWidth="3" strokeLinejoin="round" />
      <path d="M14 96 C34 96 120 96 150 96 C160 96 162 86 156 84" fill="none" stroke="#f4c542" strokeWidth="4" strokeLinecap="round" />
      <path d="M44 88 L44 96 M110 88 L110 96" stroke="#f4c542" strokeWidth="3" />

      <path d="M30 52 C26 30 40 20 54 26 C66 32 66 44 62 52 Z" fill="#8f5a2c" />
      <rect x="40" y="14" width="14" height="14" rx="2" fill="#2d9cdb" /><path d="M47 14 L47 28 M40 21 L54 21" stroke="#fff" strokeWidth="2" />
      <rect x="55" y="20" width="12" height="12" rx="2" fill="#27ae60" /><path d="M61 20 L61 32 M55 26 L67 26" stroke="#fff" strokeWidth="2" />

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
    </g>
  )
}

function Tree({ x }) {
  const y = roadY(x) - 6
  return (
    <g transform={`translate(${x} ${y})`}>
      <rect x="-2" y="-4" width="4" height="8" fill="#6b4a2b" />
      <path d="M0 -40 L-12 -16 L12 -16 Z" fill="#1f7a4d" />
      <path d="M0 -28 L-15 -4 L15 -4 Z" fill="#26925b" />
      <path d="M0 -40 L-5 -32 L5 -32 Z" fill="#ffffff" opacity="0.85" />
    </g>
  )
}

export default function SantaFlight({ enabled = true }) {
  const [width, setWidth] = useState(() => (typeof window === 'undefined' ? 1200 : window.innerWidth))
  const [onPhone, setOnPhone] = useState(() => (typeof window === 'undefined' ? false : window.innerWidth < 1024))
  const sleighRef = useRef(null)

  useEffect(() => {
    if (!enabled || reducedMotion()) return undefined
    const onResize = () => { setWidth(window.innerWidth); setOnPhone(window.innerWidth < 1024) }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [enabled])

  useEffect(() => {
    if (!enabled || reducedMotion()) return undefined
    const sleighWidth = 330 * SLEIGH_SCALE
    let x = -sleighWidth                       // starts just off the left edge, then rolls in
    let tilt = 0
    let last = performance.now()
    let frame = 0

    const tick = (now) => {
      const dt = Math.min(now - last, 60) / 1000
      last = now
      x += SPEED * dt
      if (x > window.innerWidth + sleighWidth) x = -sleighWidth

      // Santa sits on the road under the middle of the sleigh and leans with the slope.
      const centre = x + sleighWidth / 2
      const slope = (roadY(centre + 6) - roadY(centre - 6)) / 12
      const wanted = Math.atan(slope) * (180 / Math.PI) * 0.75
      tilt += (wanted - tilt) * Math.min(dt * 6, 1)
      const bounce = Math.sin(now / 260) * 1.6

      const node = sleighRef.current
      if (node) {
        const y = roadY(centre) - 96 * SLEIGH_SCALE - 2 + bounce
        node.setAttribute('transform', `translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${tilt.toFixed(2)} ${(165 * SLEIGH_SCALE).toFixed(1)} ${(96 * SLEIGH_SCALE).toFixed(1)}) scale(${SLEIGH_SCALE})`)
      }
      frame = window.requestAnimationFrame(tick)
    }
    frame = window.requestAnimationFrame(tick)
    return () => window.cancelAnimationFrame(frame)
  }, [enabled])

  if (!enabled || reducedMotion()) return null

  const treeXs = []
  for (let x = 90; x < width; x += 260) treeXs.push(x + ((x * 7) % 60))

  return (
    <div aria-hidden="true" data-html2canvas-ignore="true" className="no-export print:hidden"
      style={{ position: 'fixed', left: 0, bottom: onPhone ? 62 : 0, width: '100%', height: STRIP_HEIGHT, pointerEvents: 'none', zIndex: 25, overflow: 'hidden' }}>
      <svg width={width} height={STRIP_HEIGHT} viewBox={`0 0 ${width} ${STRIP_HEIGHT}`} style={{ display: 'block' }}>
        {/* snow bank under the road, then the road itself with a dashed gold centre line */}
        <path d={`${roadPath(width)} L${width + 20},${STRIP_HEIGHT} L-20,${STRIP_HEIGHT} Z`} fill="#eaf0ff" opacity="0.9" />
        <path d={roadPath(width)} fill="none" stroke="#c9d3f2" strokeWidth="14" strokeLinecap="round" />
        <path d={roadPath(width)} fill="none" stroke="#7d86b8" strokeWidth="10" strokeLinecap="round" opacity="0.55" />
        <path d={roadPath(width)} fill="none" stroke="#f4c542" strokeWidth="1.6" strokeDasharray="10 12" strokeLinecap="round" />
        {treeXs.map((tx) => <Tree key={tx} x={tx} />)}
        <g ref={sleighRef} transform={`translate(${-330 * SLEIGH_SCALE} 0) scale(${SLEIGH_SCALE})`}>
          <SleighShapes />
        </g>
      </svg>
    </div>
  )
}