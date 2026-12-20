import { seededRandom, type SeasonId } from './seasons'

/** Paints a season's landscape on a transparent canvas: used behind the pages and behind the piano in MR. */
export function drawScenery(ctx: CanvasRenderingContext2D, w: number, h: number, id: SeasonId): void {
  ctx.clearRect(0, 0, w, h)
  if (id === 'christmas') christmas(ctx, w, h)
  else newYear(ctx, w, h)
}

type Ctx = CanvasRenderingContext2D

function stars(ctx: Ctx, w: number, h: number, count: number, rand: () => number) {
  for (let i = 0; i < count; i++) {
    ctx.globalAlpha = 0.3 + rand() * 0.6
    ctx.fillStyle = '#ffffff'
    ctx.beginPath()
    ctx.arc(rand() * w, rand() * h * 0.6, h * (0.0015 + rand() * 0.003), 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.globalAlpha = 1
}

function hill(ctx: Ctx, w: number, h: number, base: number, height: number, phase: number, color: string) {
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.moveTo(0, h)
  for (let i = 0; i <= 60; i++) {
    const x = i / 60
    ctx.lineTo(x * w, h * (base - height * (0.5 + 0.5 * Math.sin(x * 5 + phase))))
  }
  ctx.lineTo(w, h)
  ctx.fill()
}

function pine(ctx: Ctx, x: number, ground: number, size: number, lights: boolean, rand: () => number) {
  ctx.fillStyle = '#3a2a20'
  ctx.fillRect(x - size * 0.04, ground - size * 0.12, size * 0.08, size * 0.14)
  for (let tier = 0; tier < 4; tier++) {
    const bottom = ground - size * (0.1 + tier * 0.2)
    const half = size * (0.32 - tier * 0.065)
    const top = bottom - size * 0.34
    ctx.fillStyle = tier % 2 ? '#1f5a47' : '#194b3c'
    ctx.beginPath()
    ctx.moveTo(x - half, bottom)
    ctx.quadraticCurveTo(x, bottom + size * 0.05, x + half, bottom)
    ctx.lineTo(x, top)
    ctx.fill()
    // Snow resting on the tip of each tier.
    ctx.fillStyle = 'rgba(240, 248, 255, 0.85)'
    ctx.beginPath()
    ctx.moveTo(x, top)
    ctx.lineTo(x + half * 0.42, top + size * 0.15)
    ctx.quadraticCurveTo(x, top + size * 0.1, x - half * 0.42, top + size * 0.15)
    ctx.fill()
    if (!lights) continue
    for (let i = 0; i < 4; i++) {
      const px = x + (i / 3 - 0.5) * half * 1.4
      const py = bottom - size * 0.03 + Math.sin((i / 3) * Math.PI) * size * 0.025
      glow(ctx, px, py, size * 0.035, ['#ffe08a', '#ff8fa3', '#fff6dd'][Math.floor(rand() * 3)])
    }
  }
  if (lights) glow(ctx, x, ground - size * 1.05, size * 0.1, '#ffe08a')
}

function glow(ctx: Ctx, x: number, y: number, r: number, color: string) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r)
  g.addColorStop(0, '#ffffff')
  g.addColorStop(0.3, color)
  g.addColorStop(1, 'rgba(255, 255, 255, 0)')
  ctx.fillStyle = g
  ctx.beginPath()
  ctx.arc(x, y, r, 0, Math.PI * 2)
  ctx.fill()
}

function christmas(ctx: Ctx, w: number, h: number) {
  const rand = seededRandom(7)
  stars(ctx, w, h, 70, rand)
  hill(ctx, w, h, 0.8, 0.16, 1.2, '#33506a')
  const trees = Math.max(5, Math.round((w / h) * 4))
  for (let i = 0; i < trees; i++) pine(ctx, ((i + 0.5 + (rand() - 0.5) * 0.6) / trees) * w, h * 0.84, h * (0.22 + rand() * 0.14), false, rand)
  hill(ctx, w, h, 0.9, 0.08, 3.6, '#8fb0c9')
  for (const x of [0.07, 0.2, 0.82, 0.94]) pine(ctx, x * w, h * (0.92 + rand() * 0.03), h * (0.42 + rand() * 0.16), true, rand)
  hill(ctx, w, h, 0.97, 0.06, 5.2, '#dbe9f4')
}

function firework(ctx: Ctx, x: number, y: number, r: number, color: string) {
  ctx.strokeStyle = color
  ctx.lineCap = 'round'
  for (let ring = 1; ring <= 2; ring++) {
    const rays = ring === 1 ? 12 : 24
    for (let i = 0; i < rays; i++) {
      const a = (i / rays) * Math.PI * 2
      const from = r * (ring === 1 ? 0.12 : 0.55)
      const to = r * (ring === 1 ? 0.45 : 1)
      ctx.globalAlpha = ring === 1 ? 0.9 : 0.65
      ctx.lineWidth = r * 0.022
      ctx.beginPath()
      ctx.moveTo(x + Math.cos(a) * from, y + Math.sin(a) * from)
      ctx.lineTo(x + Math.cos(a) * to, y + Math.sin(a) * to + r * 0.06 * ring)
      ctx.stroke()
      ctx.globalAlpha = 1
      if (ring === 2) glow(ctx, x + Math.cos(a) * to, y + Math.sin(a) * to + r * 0.12, r * 0.06, color)
    }
  }
}

function newYear(ctx: Ctx, w: number, h: number) {
  const rand = seededRandom(11)
  stars(ctx, w, h, 90, rand)
  for (const [x, y, r, c] of [
    [0.12, 0.34, 0.24, '#ffd166'],
    [0.3, 0.2, 0.15, '#c9a7ff'],
    [0.7, 0.2, 0.16, '#fff3cf'],
    [0.88, 0.36, 0.25, '#c9a7ff'],
  ] as const) firework(ctx, x * w, y * h, r * h, c)
  // Two rows of city blocks, the nearer one with lit windows.
  for (const near of [false, true]) {
    let x = 0
    while (x < w) {
      const bw = h * (0.08 + rand() * 0.1)
      const bh = h * ((near ? 0.12 : 0.24) + rand() * 0.2)
      ctx.fillStyle = near ? '#171a3d' : '#2a2f62'
      ctx.fillRect(x, h - bh, bw + 1, bh)
      if (near) {
        const cell = h * 0.026
        for (let wx = x + cell * 0.6; wx < x + bw - cell; wx += cell) {
          for (let wy = h - bh + cell * 0.7; wy < h - cell; wy += cell * 1.3) {
            if (rand() > 0.45) continue
            ctx.fillStyle = rand() > 0.3 ? 'rgba(255, 224, 138, 0.75)' : 'rgba(201, 167, 255, 0.6)'
            ctx.fillRect(wx, wy, cell * 0.45, cell * 0.6)
          }
        }
      }
      x += bw
    }
  }
}
