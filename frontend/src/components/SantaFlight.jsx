import { useEffect, useRef, useState } from 'react'

// Santa's Christmas night: a small snowy village along the bottom of the screen and
// Santa flying over it with his reindeer, without stopping.
//
//  - The village scrolls past in three layers moving at different speeds, which is
//    what gives it depth. Houses have glowing windows, fairy lights and chimney smoke.
//  - Four reindeer gallop in front of the sleigh, Santa waves, and a trail of golden
//    sparkles follows. Now and then Santa dips towards a chimney and drops a gift in.
//  - Everything is drawn on one canvas that never catches clicks. It sits under
//    pop-ups and the sticky save bars, waits while the tab is hidden, is left out on
//    phones and for people who asked for reduced motion, and switches itself off
//    after 1 January. MainLayout turns it on and off with the snow button.

export const SANTA_HEIGHT = 210
const SCROLL = 34             // how fast the village slides past, px per second
const CELL = 300              // one house or tree group every CELL px of road
const SCALE = 0.62            // size of the sleigh and reindeer
const FALL_TIME = 0.75        // seconds a gift takes to reach the chimney
const END = new Date('2027-01-02T00:00:00+05:30')

function reducedMotion() {
  try { return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) } catch { return false }
}

export function santaSeason() {
  return new Date() < END
}

// A repeatable "random" number for a given cell, so the village looks the same every time it scrolls past.
const hash = (n) => { const v = Math.sin(n * 127.1 + 311.7) * 43758.5453; return v - Math.floor(v) }

const HOUSE_COLOURS = ['#8e3b46', '#3d5a8a', '#4f8068', '#a1693a', '#6d4c8f']

// ─── shapes ───

function limb(ctx, x1, y1, a1, len1, a2, len2) {
  const kx = x1 + Math.sin(a1) * len1
  const ky = y1 + Math.cos(a1) * len1
  const fx = kx + Math.sin(a2) * len2
  const fy = ky + Math.cos(a2) * len2
  ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(kx, ky); ctx.lineTo(fx, fy); ctx.stroke()
  return [fx, fy]
}

function drawReindeer(ctx, phase, lead) {
  // Drawn facing right, with the feet around y = 0 and the body about 34px above.
  ctx.lineCap = 'round'; ctx.lineJoin = 'round'
  const swing = (off) => Math.sin(phase + off)

  // far legs first, a little darker
  ctx.strokeStyle = '#6b3f1d'; ctx.lineWidth = 4
  limb(ctx, 14, -28, 0.9 * swing(0.9), 14, 0.9 * swing(0.9) - 0.7 - 0.3 * swing(0.4), 14)
  limb(ctx, -14, -28, 0.9 * swing(3.9), 14, 0.9 * swing(3.9) + 0.7 + 0.3 * swing(3.4), 14)

  // tail, body, chest
  ctx.fillStyle = '#f2e6d4'
  ctx.beginPath(); ctx.ellipse(-26, -40, 4, 3, -0.5, 0, Math.PI * 2); ctx.fill()
  ctx.fillStyle = '#a56a3a'
  ctx.beginPath(); ctx.ellipse(0, -34, 25, 11, -0.06, 0, Math.PI * 2); ctx.fill()
  ctx.fillStyle = '#dcbb90'
  ctx.beginPath(); ctx.ellipse(2, -29, 19, 5, -0.06, 0, Math.PI * 2); ctx.fill()

  // neck and head
  ctx.strokeStyle = '#a56a3a'; ctx.lineWidth = 9
  ctx.beginPath(); ctx.moveTo(16, -38); ctx.lineTo(30, -55); ctx.stroke()
  ctx.fillStyle = '#b57842'
  ctx.beginPath(); ctx.ellipse(37, -59, 10, 6.5, -0.35, 0, Math.PI * 2); ctx.fill()
  ctx.fillStyle = '#8a5a30'
  ctx.beginPath(); ctx.ellipse(28, -63, 3, 6, -0.5, 0, Math.PI * 2); ctx.fill()   // ear
  ctx.fillStyle = '#20150c'
  ctx.beginPath(); ctx.arc(38, -62, 1.5, 0, Math.PI * 2); ctx.fill()               // eye

  // nose, glowing on the lead reindeer
  if (lead) {
    const g = ctx.createRadialGradient(46, -58, 1, 46, -58, 16)
    g.addColorStop(0, 'rgba(255,70,50,0.95)'); g.addColorStop(1, 'rgba(255,70,50,0)')
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(46, -58, 16, 0, Math.PI * 2); ctx.fill()
  }
  ctx.fillStyle = lead ? '#ff3b2f' : '#3a2616'
  ctx.beginPath(); ctx.arc(46, -58, 3.4, 0, Math.PI * 2); ctx.fill()

  // antlers
  ctx.strokeStyle = '#6e4220'; ctx.lineWidth = 2
  ctx.beginPath()
  ctx.moveTo(33, -65); ctx.lineTo(29, -78); ctx.moveTo(29, -78); ctx.lineTo(23, -82); ctx.moveTo(30, -74); ctx.lineTo(35, -80)
  ctx.moveTo(38, -65); ctx.lineTo(37, -80); ctx.moveTo(37, -80); ctx.lineTo(31, -85); ctx.moveTo(37, -73); ctx.lineTo(43, -78)
  ctx.stroke()

  // near legs on top
  ctx.strokeStyle = '#8a5429'; ctx.lineWidth = 4.4
  limb(ctx, 14, -28, 0.9 * swing(2.3), 14, 0.9 * swing(2.3) - 0.7 - 0.3 * swing(1.8), 14)
  limb(ctx, -14, -28, 0.9 * swing(5.4), 14, 0.9 * swing(5.4) + 0.7 + 0.3 * swing(4.9), 14)
}

function drawSleigh(ctx, t) {
  ctx.lineCap = 'round'; ctx.lineJoin = 'round'

  // runner
  ctx.strokeStyle = '#f4c542'; ctx.lineWidth = 4
  ctx.beginPath(); ctx.moveTo(-6, -3); ctx.bezierCurveTo(30, 1, 110, 1, 138, -3); ctx.bezierCurveTo(148, -5, 150, -16, 143, -20); ctx.stroke()
  ctx.lineWidth = 3
  ctx.beginPath(); ctx.moveTo(34, -2); ctx.lineTo(34, -12); ctx.moveTo(108, -2); ctx.lineTo(108, -12); ctx.stroke()

  // sack of gifts at the back
  ctx.fillStyle = '#8f5a2c'
  ctx.beginPath(); ctx.moveTo(8, -26); ctx.bezierCurveTo(-4, -46, 8, -66, 26, -62); ctx.bezierCurveTo(42, -58, 44, -40, 38, -26); ctx.closePath(); ctx.fill()
  ctx.fillStyle = '#2d9cdb'; ctx.fillRect(12, -76, 15, 15)
  ctx.fillStyle = '#27ae60'; ctx.fillRect(27, -70, 13, 13)
  ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2
  ctx.beginPath(); ctx.moveTo(19.5, -76); ctx.lineTo(19.5, -61); ctx.moveTo(12, -68.5); ctx.lineTo(27, -68.5); ctx.moveTo(33.5, -70); ctx.lineTo(33.5, -57); ctx.moveTo(27, -63.5); ctx.lineTo(40, -63.5); ctx.stroke()

  // Santa: coat, belt, head, beard
  ctx.fillStyle = '#d6252f'
  ctx.beginPath(); ctx.ellipse(76, -40, 16, 17, 0, 0, Math.PI * 2); ctx.fill()
  ctx.fillStyle = '#231710'; ctx.fillRect(61, -33, 30, 5)
  ctx.fillStyle = '#f4c542'; ctx.fillRect(72, -34, 8, 7)
  ctx.fillStyle = '#f6d2b0'
  ctx.beginPath(); ctx.arc(76, -66, 10, 0, Math.PI * 2); ctx.fill()
  ctx.fillStyle = '#ffffff'
  ctx.beginPath(); ctx.moveTo(66, -66); ctx.bezierCurveTo(66, -50, 73, -48, 76, -48); ctx.bezierCurveTo(79, -48, 86, -50, 86, -66); ctx.bezierCurveTo(82, -61, 70, -61, 66, -66); ctx.fill()
  ctx.fillStyle = '#e8a090'
  ctx.beginPath(); ctx.arc(76, -62, 2.2, 0, Math.PI * 2); ctx.fill()
  ctx.fillStyle = '#20150c'
  ctx.beginPath(); ctx.arc(72, -68, 1.3, 0, Math.PI * 2); ctx.arc(80, -68, 1.3, 0, Math.PI * 2); ctx.fill()

  // hat with a swinging pompom
  const swing = Math.sin(t * 5) * 5
  ctx.fillStyle = '#d6252f'
  ctx.beginPath(); ctx.moveTo(65, -73); ctx.bezierCurveTo(66, -88, 78, -92, 90 + swing * 0.6, -82 + swing * 0.3); ctx.bezierCurveTo(84, -80, 82, -76, 87, -73); ctx.closePath(); ctx.fill()
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(64, -75, 24, 5)
  ctx.beginPath(); ctx.arc(91 + swing * 0.6, -82 + swing * 0.3, 4.3, 0, Math.PI * 2); ctx.fill()

  // waving arm and the reins hand
  const wave = Math.sin(t * 6)
  ctx.strokeStyle = '#d6252f'; ctx.lineWidth = 6
  ctx.beginPath(); ctx.moveTo(70, -50); ctx.lineTo(60 + wave * 3, -76 + wave * 2); ctx.stroke()
  ctx.fillStyle = '#ffffff'
  ctx.beginPath(); ctx.arc(60 + wave * 3, -78 + wave * 2, 4, 0, Math.PI * 2); ctx.fill()
  ctx.strokeStyle = '#d6252f'; ctx.lineWidth = 6
  ctx.beginPath(); ctx.moveTo(86, -48); ctx.lineTo(104, -44); ctx.stroke()

  // sleigh body in front of Santa
  ctx.fillStyle = '#c8202a'
  ctx.beginPath(); ctx.moveTo(4, -36); ctx.bezierCurveTo(2, -14, 20, -10, 40, -10); ctx.lineTo(112, -10); ctx.bezierCurveTo(130, -10, 138, -24, 130, -44); ctx.lineTo(112, -42); ctx.lineTo(106, -26); ctx.lineTo(34, -26); ctx.lineTo(28, -42); ctx.closePath(); ctx.fill()
  ctx.strokeStyle = '#f4c542'; ctx.lineWidth = 3
  ctx.beginPath(); ctx.moveTo(4, -36); ctx.lineTo(28, -42); ctx.lineTo(34, -26); ctx.lineTo(106, -26); ctx.lineTo(112, -42); ctx.lineTo(130, -44); ctx.stroke()
}

function drawHouse(ctx, x, groundY, cell, time) {
  const w = 54 + hash(cell + 3) * 20
  const h = 30 + hash(cell + 5) * 10
  const colour = HOUSE_COLOURS[Math.floor(hash(cell + 7) * HOUSE_COLOURS.length)]
  const left = x - w / 2
  const top = groundY - h

  // chimney first, so the roof overlaps it
  const chX = left + w * 0.7
  ctx.fillStyle = '#5b3a2e'; ctx.fillRect(chX, top - 24, 9, 22)
  ctx.fillStyle = '#ffffff'; ctx.fillRect(chX - 1.5, top - 27, 12, 4)

  ctx.fillStyle = colour; ctx.fillRect(left, top, w, h)
  ctx.fillStyle = 'rgba(0,0,0,0.18)'; ctx.fillRect(left, groundY - 6, w, 6)

  // roof with snow on top
  ctx.fillStyle = '#34283f'
  ctx.beginPath(); ctx.moveTo(left - 6, top + 2); ctx.lineTo(x, top - 22); ctx.lineTo(left + w + 6, top + 2); ctx.closePath(); ctx.fill()
  ctx.fillStyle = '#f4f7ff'
  ctx.beginPath(); ctx.moveTo(left - 6, top + 2); ctx.lineTo(x, top - 22); ctx.lineTo(left + w + 6, top + 2); ctx.lineTo(left + w + 6, top - 3); ctx.lineTo(x, top - 27); ctx.lineTo(left - 6, top - 3); ctx.closePath(); ctx.fill()

  // warm windows with a glow, and a door
  const flicker = 0.82 + 0.18 * Math.sin(time * 2.2 + cell * 1.7)
  const glowAt = (wx, wy) => {
    const g = ctx.createRadialGradient(wx + 5, wy + 5, 1, wx + 5, wy + 5, 20)
    g.addColorStop(0, `rgba(255,205,100,${0.5 * flicker})`); g.addColorStop(1, 'rgba(255,205,100,0)')
    ctx.fillStyle = g; ctx.fillRect(wx - 16, wy - 16, 42, 42)
    ctx.fillStyle = `rgba(255,214,120,${flicker})`; ctx.fillRect(wx, wy, 10, 10)
    ctx.fillStyle = 'rgba(80,50,20,0.7)'; ctx.fillRect(wx + 4.5, wy, 1, 10); ctx.fillRect(wx, wy + 4.5, 10, 1)
  }
  glowAt(left + 8, top + 8)
  if (w > 62) glowAt(left + w - 20, top + 8)
  ctx.fillStyle = '#3b2616'; ctx.fillRect(x - 5, groundY - 15, 10, 15)

  // fairy lights along the roof edge
  for (let i = 0; i < 6; i += 1) {
    const lx = left - 4 + (i / 5) * (w + 8)
    const ly = top + 2 - Math.abs(lx - x) * 0.4 - 1
    const on = Math.sin(time * 3 + i * 1.3 + cell) > -0.2
    ctx.fillStyle = on ? ['#ff5a5a', '#ffd23f', '#5ad1ff', '#7dff7a'][(i + cell) % 4] : 'rgba(255,255,255,0.25)'
    ctx.beginPath(); ctx.arc(lx, ly + 3, 1.8, 0, Math.PI * 2); ctx.fill()
  }
  return { chimneyX: chX + 4.5, chimneyTop: top - 27 }
}

function drawTree(ctx, x, groundY, cell) {
  for (let i = 0; i < 2; i += 1) {
    const tx = x + (i === 0 ? -14 : 12)
    const s = i === 0 ? 1 : 0.72 + hash(cell + 11) * 0.2
    ctx.fillStyle = '#4a3322'; ctx.fillRect(tx - 2, groundY - 6, 4, 6)
    ctx.fillStyle = '#17583c'
    ctx.beginPath(); ctx.moveTo(tx, groundY - 52 * s); ctx.lineTo(tx - 15 * s, groundY - 16 * s); ctx.lineTo(tx + 15 * s, groundY - 16 * s); ctx.fill()
    ctx.fillStyle = '#1f7a4d'
    ctx.beginPath(); ctx.moveTo(tx, groundY - 38 * s); ctx.lineTo(tx - 19 * s, groundY - 4 * s); ctx.lineTo(tx + 19 * s, groundY - 4 * s); ctx.fill()
    ctx.fillStyle = 'rgba(255,255,255,0.88)'
    ctx.beginPath(); ctx.moveTo(tx, groundY - 52 * s); ctx.lineTo(tx - 6 * s, groundY - 40 * s); ctx.lineTo(tx + 6 * s, groundY - 40 * s); ctx.fill()
  }
}

// ─── the component ───

export default function SantaFlight({ enabled = true }) {
  const canvasRef = useRef(null)
  const [wide, setWide] = useState(() => (typeof window !== 'undefined' && window.innerWidth >= 1024))
  const active = enabled && wide && santaSeason() && !reducedMotion()

  useEffect(() => {
    const onResize = () => setWide(window.innerWidth >= 1024)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  useEffect(() => {
    if (!active) return undefined
    const canvas = canvasRef.current
    if (!canvas) return undefined
    const ctx = canvas.getContext('2d')
    if (!ctx) return undefined

    const H = SANTA_HEIGHT
    let width = 0
    let dpr = 1
    let frame = 0
    let last = performance.now()
    let lastDraw = 0
    let scroll = 0
    let counter = 0
    let leftEdge = 0
    let sy = 72
    let pitch = 0
    const gifts = []
    const dropped = new Set()
    const sparks = []
    const smoke = []

    const measure = () => {
      const aside = document.querySelector('aside[aria-label="Main menu"]')
      leftEdge = aside ? Math.max(0, aside.getBoundingClientRect().right) : 0
    }
    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 1.5)
      width = window.innerWidth
      canvas.width = Math.round(width * dpr)
      canvas.height = Math.round(H * dpr)
      canvas.style.width = `${width}px`
      canvas.style.height = `${H}px`
      measure()
    }

    const hillY = (x, base, amp, f) => {
      const u = x + scroll * f
      return base - amp * (0.55 * Math.sin(u / 230) + 0.3 * Math.sin(u / 97 + 2) + 0.15 * Math.sin(u / 41 + 0.7))
    }
    const groundYAt = (x) => hillY(x, H - 24, 4, 1)

    const drawHills = (base, amp, f, colour, rim) => {
      ctx.beginPath(); ctx.moveTo(0, H)
      for (let x = 0; x <= width + 8; x += 8) ctx.lineTo(x, hillY(x, base, amp, f))
      ctx.lineTo(width + 8, H); ctx.closePath()
      ctx.fillStyle = colour; ctx.fill()
      if (rim) {
        ctx.beginPath()
        for (let x = 0; x <= width + 8; x += 8) { const y = hillY(x, base, amp, f); if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y) }
        ctx.strokeStyle = rim; ctx.lineWidth = 1.5; ctx.stroke()
      }
    }

    const draw = (now) => {
      frame = window.requestAnimationFrame(draw)
      if (now - lastDraw < 20) return          // about 50 frames a second at most
      const dt = Math.min(now - last, 60) / 1000
      last = now; lastDraw = now
      const t = now / 1000
      scroll += SCROLL * dt
      counter += 1
      if (counter % 40 === 1) measure()

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, width, H)

      // evening haze: clear at the top, a deep blue night near the village
      const sky = ctx.createLinearGradient(0, 0, 0, H)
      sky.addColorStop(0, 'rgba(14,18,54,0)'); sky.addColorStop(0.45, 'rgba(14,18,54,0.10)'); sky.addColorStop(1, 'rgba(14,18,54,0.62)')
      ctx.fillStyle = sky; ctx.fillRect(0, 0, width, H)

      // a few stars in the haze
      for (let i = 0; i < 46; i += 1) {
        const sx = hash(i * 3.1) * width
        const sy2 = 80 + hash(i * 5.7) * 70
        const a = 0.25 + 0.5 * Math.abs(Math.sin(t * (0.8 + hash(i) * 1.5) + i))
        ctx.fillStyle = `rgba(255,255,255,${a.toFixed(2)})`
        ctx.fillRect(sx, sy2, 1.6, 1.6)
      }

      // hills, far to near
      drawHills(H - 92, 18, 0.12, '#1a2760', 'rgba(150,170,255,0.25)')
      drawHills(H - 62, 14, 0.32, '#26397f', 'rgba(190,205,255,0.35)')
      drawHills(H - 34, 6, 1, '#dbe5ff', '#ffffff')
      ctx.fillStyle = '#c3d0f5'; ctx.fillRect(0, H - 10, width, 10)

      // Santa's place: in the clear part of the screen, right of the menu
      const originX = leftEdge + (width - leftEdge) * 0.18
      const sleighX = originX + 70 * SCALE                 // where gifts leave the sleigh

      // houses and trees, scrolling with the near layer
      const first = Math.floor((scroll - 120) / CELL)
      const lastCell = Math.ceil((scroll + width + 120) / CELL)
      let wantDip = 0
      for (let c = first; c <= lastCell; c += 1) {
        const worldX = c * CELL + hash(c) * 90
        const x = worldX - scroll
        const gy = groundYAt(x)
        const slot = ((c % 4) + 4) % 4            // 3 houses and 1 tree group in every 4, a gift house every 4th
        if (slot !== 1) {
          const gift = slot === 2
          const info = drawHouse(ctx, x, gy, c, t)
          // smoke from every chimney
          if (counter % 7 === 0 && x > -50 && x < width + 50) smoke.push({ wx: info.chimneyX + scroll, y: info.chimneyTop, age: 0, r: 3 })
          if (gift && !dropped.has(c)) {
            const chimneyScreen = info.chimneyX
            const dx = sleighX - chimneyScreen
            wantDip = Math.max(wantDip, Math.exp(-Math.pow(dx / 130, 2)))
            // release the gift early enough that it lands right on the chimney
            const landingLead = SCROLL * FALL_TIME
            if (dx >= -landingLead && chimneyScreen < width + 50 && chimneyScreen > sleighX - 20) {
              dropped.add(c)
              gifts.push({ t: 0, x0: sleighX + scroll, y0: sy + 4, cx: info.chimneyX + scroll, y1: info.chimneyTop - 2, colour: ['#e74c3c', '#2d9cdb', '#f1c40f', '#27ae60'][c & 3] })
            }
          }
        } else {
          drawTree(ctx, x, gy, c)
        }
      }
      if (dropped.size > 40) { const keep = [...dropped].slice(-12); dropped.clear(); keep.forEach((k) => dropped.add(k)) }

      // chimney smoke
      for (let i = smoke.length - 1; i >= 0; i -= 1) {
        const p = smoke[i]
        p.age += dt; p.r += dt * 4; p.y -= dt * 11
        const a = Math.max(0, 0.42 - p.age * 0.16)
        if (a <= 0) { smoke.splice(i, 1); continue }
        ctx.fillStyle = `rgba(235,238,250,${a.toFixed(2)})`
        ctx.beginPath(); ctx.arc(p.wx - scroll + Math.sin(p.age * 2 + p.wx) * 3 + p.age * 5, p.y, p.r, 0, Math.PI * 2); ctx.fill()
      }

      // gifts in the air
      for (let i = gifts.length - 1; i >= 0; i -= 1) {
        const g = gifts[i]
        g.t += dt
        const p = Math.min(g.t / FALL_TIME, 1)
        const gx = g.x0 + (g.cx - g.x0) * p - scroll
        const gyy = g.y0 + (g.y1 - g.y0) * p * p
        ctx.save(); ctx.translate(gx, gyy); ctx.rotate(p * 5)
        ctx.fillStyle = g.colour; ctx.fillRect(-5, -5, 10, 10)
        ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5
        ctx.beginPath(); ctx.moveTo(0, -5); ctx.lineTo(0, 5); ctx.moveTo(-5, 0); ctx.lineTo(5, 0); ctx.stroke()
        ctx.restore()
        if (p >= 1) {
          for (let k = 0; k < 14; k += 1) sparks.push({ wx: g.cx, y: g.y1, vx: (Math.random() - 0.5) * 70, vy: -20 - Math.random() * 50, life: 0, max: 0.7 + Math.random() * 0.5, size: 1.4 + Math.random() * 1.8 })
          gifts.splice(i, 1)
        }
      }

      // Santa's height: gentle sway, dipping towards a chimney that is about to be passed
      const sway = Math.sin(t * 1.1) * 4
      const target = 72 + sway + 36 * wantDip
      const before = sy
      sy += (target - sy) * Math.min(dt * 3, 1)
      pitch += (Math.max(-0.14, Math.min(0.14, (sy - before) * 0.9)) - pitch) * Math.min(dt * 5, 1)

      // the golden trail behind the sleigh
      if (counter % 2 === 0) {
        sparks.push({ wx: originX + scroll - 6 * SCALE, y: sy - 10 + (Math.random() - 0.5) * 8, vx: -10 - Math.random() * 14, vy: (Math.random() - 0.5) * 12, life: 0, max: 1.4 + Math.random() * 0.9, size: 1.2 + Math.random() * 2.2, trail: true })
      }
      for (let i = sparks.length - 1; i >= 0; i -= 1) {
        const p = sparks[i]
        p.life += dt
        if (p.life >= p.max) { sparks.splice(i, 1); continue }
        p.wx += p.vx * dt; p.y += p.vy * dt
        if (!p.trail) p.vy += 90 * dt
        const k = 1 - p.life / p.max
        ctx.fillStyle = `rgba(255,${p.trail ? 214 : 190},${p.trail ? 110 : 80},${(k * 0.9).toFixed(2)})`
        ctx.beginPath(); ctx.arc(p.wx - scroll, p.y, p.size * (0.5 + k * 0.6), 0, Math.PI * 2); ctx.fill()
        ctx.fillStyle = `rgba(255,255,255,${(k * 0.7).toFixed(2)})`
        ctx.beginPath(); ctx.arc(p.wx - scroll, p.y, p.size * 0.35, 0, Math.PI * 2); ctx.fill()
      }

      // sleigh and the reindeer team
      ctx.save()
      ctx.translate(originX, sy)
      ctx.rotate(pitch)
      ctx.scale(SCALE, SCALE)
      const gallop = t * 9
      const team = [{ x: 190, y: -4, off: 0 }, { x: 262, y: -9, off: 1.6 }, { x: 334, y: -14, off: 0.8 }, { x: 406, y: -19, off: 2.4 }]
      ctx.strokeStyle = '#7a4a22'; ctx.lineWidth = 2
      ctx.beginPath(); ctx.moveTo(138, -20); ctx.lineTo(190, -36)
      for (let i = 0; i < team.length - 1; i += 1) { ctx.moveTo(team[i].x + 4, team[i].y - 36); ctx.lineTo(team[i + 1].x - 4, team[i + 1].y - 36) }
      ctx.stroke()
      team.forEach((r, i) => {
        ctx.save(); ctx.translate(r.x, r.y + Math.sin(gallop + r.off) * 3); drawReindeer(ctx, gallop + r.off, i === team.length - 1); ctx.restore()
      })
      drawSleigh(ctx, t)
      ctx.restore()

      // snow on the ground in front of the village
      const fg = ctx.createLinearGradient(0, H - 12, 0, H)
      fg.addColorStop(0, 'rgba(255,255,255,0)'); fg.addColorStop(1, 'rgba(255,255,255,0.35)')
      ctx.fillStyle = fg; ctx.fillRect(0, H - 12, width, 12)
    }

    resize()
    window.addEventListener('resize', resize)
    frame = window.requestAnimationFrame(draw)
    return () => {
      window.cancelAnimationFrame(frame)
      window.removeEventListener('resize', resize)
    }
  }, [active])

  if (!active) return null

  return (
    <canvas ref={canvasRef} aria-hidden="true" data-html2canvas-ignore="true" className="no-export print:hidden"
      style={{ position: 'fixed', left: 0, bottom: 0, height: SANTA_HEIGHT, pointerEvents: 'none', zIndex: 15 }} />
  )
}