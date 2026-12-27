import { seededRandom, type SeasonId } from './seasons'

/** Paints a season's landscape on a transparent canvas: used behind the pages and behind the piano in MR. */
export function drawScenery(ctx: CanvasRenderingContext2D, w: number, h: number, id: SeasonId): void {
  ctx.clearRect(0, 0, w, h)
  PAINTERS[id](ctx, w, h)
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

function moon(ctx: Ctx, x: number, y: number, r: number, color: string) {
  const halo = ctx.createRadialGradient(x, y, r * 0.8, x, y, r * 2.2)
  halo.addColorStop(0, 'rgba(255, 240, 205, 0.35)')
  halo.addColorStop(1, 'rgba(255, 240, 205, 0)')
  ctx.fillStyle = halo
  ctx.fillRect(x - r * 2.2, y - r * 2.2, r * 4.4, r * 4.4)
  disc(ctx, x, y, r, color)
  for (const [dx, dy, s] of [[-0.35, -0.2, 0.2], [0.25, 0.3, 0.26], [0.35, -0.35, 0.12]]) disc(ctx, x + dx * r, y + dy * r, s * r, 'rgba(120, 95, 80, 0.16)')
}

function disc(ctx: Ctx, x: number, y: number, r: number, color: string) {
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.arc(x, y, r, 0, Math.PI * 2)
  ctx.fill()
}

function oval(ctx: Ctx, x: number, y: number, rx: number, ry: number, color: string, angle = 0) {
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.ellipse(x, y, rx, ry, angle, 0, Math.PI * 2)
  ctx.fill()
}

/* ---- Halloween ---- */

function bat(ctx: Ctx, x: number, y: number, s: number) {
  ctx.fillStyle = '#120a1f'
  ctx.beginPath()
  ctx.moveTo(x, y - s * 0.12)
  for (const side of [1, -1]) {
    ctx.moveTo(x, y - s * 0.12)
    ctx.quadraticCurveTo(x + side * s * 0.35, y - s * 0.5, x + side * s, y - s * 0.28)
    ctx.quadraticCurveTo(x + side * s * 0.72, y - s * 0.1, x + side * s * 0.66, y + s * 0.12)
    ctx.quadraticCurveTo(x + side * s * 0.45, y - s * 0.04, x + side * s * 0.32, y + s * 0.16)
    ctx.quadraticCurveTo(x + side * s * 0.15, y, x, y + s * 0.25)
  }
  ctx.fill()
  oval(ctx, x, y, s * 0.11, s * 0.24, '#120a1f')
  for (const side of [1, -1]) {
    ctx.beginPath()
    ctx.moveTo(x + side * s * 0.1, y - s * 0.12)
    ctx.lineTo(x + side * s * 0.08, y - s * 0.38)
    ctx.lineTo(x, y - s * 0.2)
    ctx.fill()
  }
}

function pumpkin(ctx: Ctx, x: number, ground: number, s: number, lit: boolean) {
  const y = ground - s * 0.4
  ctx.fillStyle = '#4c6b35'
  ctx.fillRect(x - s * 0.05, y - s * 0.55, s * 0.1, s * 0.2)
  for (const [dx, color] of [[-0.34, '#b4521a'], [0.34, '#b4521a'], [-0.17, '#cf6420'], [0.17, '#cf6420'], [0, '#e0752a']] as const) oval(ctx, x + dx * s, y, s * 0.24, s * 0.4, color)
  if (!lit) return
  ctx.fillStyle = '#ffe08a'
  for (const side of [1, -1]) {
    ctx.beginPath()
    ctx.moveTo(x + side * s * 0.1, y - s * 0.04)
    ctx.lineTo(x + side * s * 0.32, y - s * 0.04)
    ctx.lineTo(x + side * s * 0.21, y - s * 0.22)
    ctx.fill()
  }
  ctx.beginPath()
  ctx.moveTo(x - s * 0.34, y + s * 0.08)
  ctx.quadraticCurveTo(x, y + s * 0.42, x + s * 0.34, y + s * 0.08)
  ctx.lineTo(x + s * 0.16, y + s * 0.15)
  ctx.lineTo(x + s * 0.08, y + s * 0.09)
  ctx.lineTo(x - s * 0.08, y + s * 0.16)
  ctx.lineTo(x - s * 0.16, y + s * 0.1)
  ctx.fill()
}

function bareTree(ctx: Ctx, x: number, y: number, length: number, angle: number, rand: () => number) {
  const x2 = x + Math.cos(angle) * length
  const y2 = y + Math.sin(angle) * length
  ctx.lineWidth = Math.max(1, length * 0.13)
  ctx.beginPath()
  ctx.moveTo(x, y)
  ctx.lineTo(x2, y2)
  ctx.stroke()
  if (length < 5) return
  const branches = rand() > 0.6 ? 3 : 2
  for (let i = 0; i < branches; i++) bareTree(ctx, x2, y2, length * (0.6 + rand() * 0.16), angle + (i - (branches - 1) / 2) * 0.75 + (rand() - 0.5) * 0.3, rand)
}

function halloween(ctx: Ctx, w: number, h: number) {
  const rand = seededRandom(31)
  stars(ctx, w, h, 60, rand)
  moon(ctx, w * 0.76, h * 0.26, h * 0.13, '#f6e6bd')
  for (const [x, y, s] of [[0.68, 0.2, 0.06], [0.82, 0.36, 0.045], [0.24, 0.22, 0.05], [0.33, 0.34, 0.035], [0.15, 0.36, 0.03]]) bat(ctx, x * w, y * h, s * h)
  hill(ctx, w, h, 0.84, 0.16, 0.6, '#38255c')
  // A crooked house on the far hill.
  const hx = w * 0.4
  const hy = h * 0.76
  const u = h * 0.05
  ctx.fillStyle = '#1b1130'
  ctx.fillRect(hx - u * 1.6, hy - u * 2.6, u * 3.2, u * 4)
  ctx.fillRect(hx + u * 0.7, hy - u * 4, u * 1.3, u * 3)
  for (const [x, y, r, t] of [[0, -2.6, 2, 1.9], [1.35, -4, 1, 1.8]]) {
    ctx.beginPath()
    ctx.moveTo(hx + (x - r) * u, hy + y * u)
    ctx.lineTo(hx + (x + r) * u, hy + y * u)
    ctx.lineTo(hx + x * u, hy + (y - t) * u)
    ctx.fill()
  }
  ctx.fillStyle = '#ffd98a'
  for (const [x, y] of [[-1, -1.9], [0.1, -1.9], [1.1, -3.3], [-1, -0.6]]) ctx.fillRect(hx + x * u, hy + y * u, u * 0.5, u * 0.7)
  hill(ctx, w, h, 0.93, 0.09, 3.4, '#261743')
  ctx.strokeStyle = '#150c25'
  ctx.lineCap = 'round'
  bareTree(ctx, w * 0.07, h * 0.95, h * 0.15, -Math.PI / 2 + 0.1, rand)
  bareTree(ctx, w * 0.94, h * 0.95, h * 0.13, -Math.PI / 2 - 0.12, rand)
  hill(ctx, w, h, 0.98, 0.05, 5.4, '#170d29')
  for (const [x, s, lit] of [[0.15, 0.13, true], [0.215, 0.085, false], [0.8, 0.1, false], [0.86, 0.14, true]] as const) pumpkin(ctx, x * w, h * 0.985, s * h, lit)
}

/* ---- Valentine's Day ---- */

function heart(ctx: Ctx, x: number, y: number, s: number, color: string, angle = 0) {
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(angle)
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.moveTo(0, s * 0.5)
  ctx.bezierCurveTo(-s * 0.95, -s * 0.1, -s * 0.5, -s * 0.72, 0, -s * 0.28)
  ctx.bezierCurveTo(s * 0.5, -s * 0.72, s * 0.95, -s * 0.1, 0, s * 0.5)
  ctx.fill()
  ctx.restore()
}

function rose(ctx: Ctx, x: number, ground: number, s: number, color: string) {
  ctx.strokeStyle = '#3f7a55'
  ctx.lineWidth = s * 0.07
  ctx.beginPath()
  ctx.moveTo(x, ground)
  ctx.quadraticCurveTo(x + s * 0.1, ground - s * 0.6, x, ground - s * 1.1)
  ctx.stroke()
  oval(ctx, x + s * 0.2, ground - s * 0.5, s * 0.18, s * 0.08, '#4b8c63', -0.5)
  oval(ctx, x - s * 0.13, ground - s * 0.72, s * 0.17, s * 0.075, '#4b8c63', 0.5)
  disc(ctx, x, ground - s * 1.25, s * 0.26, color)
  ctx.strokeStyle = 'rgba(80, 8, 36, 0.45)'
  ctx.lineWidth = s * 0.035
  for (const r of [0.18, 0.1]) {
    ctx.beginPath()
    ctx.arc(x, ground - s * 1.25, s * r, r * 9, r * 9 + 4.4)
    ctx.stroke()
  }
}

function valentine(ctx: Ctx, w: number, h: number) {
  const rand = seededRandom(17)
  stars(ctx, w, h, 50, rand)
  hill(ctx, w, h, 0.86, 0.16, 2.1, '#6d2c58')
  // Heart balloons, kept to the sides so the middle stays calm.
  for (const [x, y, s, c] of [
    [0.1, 0.4, 0.17, '#e4577f'],
    [0.2, 0.24, 0.12, '#f7a8c0'],
    [0.29, 0.46, 0.09, '#c678c9'],
    [0.73, 0.4, 0.1, '#f7a8c0'],
    [0.82, 0.24, 0.14, '#d9456f'],
    [0.92, 0.42, 0.16, '#c678c9'],
  ] as const) {
    ctx.strokeStyle = 'rgba(255, 225, 235, 0.55)'
    ctx.lineWidth = h * 0.003
    ctx.beginPath()
    ctx.moveTo(x * w, (y + s * 0.5) * h)
    ctx.quadraticCurveTo(x * w + h * 0.03, (y + s * 0.5 + 0.12) * h, x * w, (y + s * 0.5 + 0.26) * h)
    ctx.stroke()
    heart(ctx, x * w, y * h, s * h, c, (rand() - 0.5) * 0.3)
    oval(ctx, x * w - s * h * 0.24, y * h - s * h * 0.24, s * h * 0.06, s * h * 0.1, 'rgba(255, 255, 255, 0.45)', 0.6)
  }
  hill(ctx, w, h, 0.95, 0.09, 4.2, '#4d1d42')
  const roses = Math.max(8, Math.round((w / h) * 7))
  for (let i = 0; i < roses; i++) rose(ctx, ((i + 0.5 + (rand() - 0.5) * 0.5) / roses) * w, h, h * (0.09 + rand() * 0.05), ['#d9365f', '#f08aa8', '#fbe0e8'][Math.floor(rand() * 3)])
}

/* ---- Easter ---- */

function egg(ctx: Ctx, x: number, ground: number, s: number, base: string, trim: string, angle: number) {
  ctx.save()
  ctx.translate(x, ground - s * 0.5)
  ctx.rotate(angle)
  ctx.beginPath()
  ctx.moveTo(0, -s * 0.62)
  ctx.bezierCurveTo(s * 0.36, -s * 0.6, s * 0.62, s * 0.5, 0, s * 0.5)
  ctx.bezierCurveTo(-s * 0.62, s * 0.5, -s * 0.36, -s * 0.6, 0, -s * 0.62)
  ctx.fillStyle = base
  ctx.fill()
  ctx.clip()
  ctx.strokeStyle = trim
  ctx.lineWidth = s * 0.09
  ctx.beginPath()
  for (let i = 0; i <= 12; i++) ctx.lineTo((i / 12 - 0.5) * s * 1.2, (i % 2 ? -0.06 : 0.06) * s)
  ctx.stroke()
  for (const y of [-0.28, 0.3]) for (let i = -2; i <= 2; i++) disc(ctx, i * s * 0.18, y * s, s * 0.045, trim)
  ctx.restore()
}

function flower(ctx: Ctx, x: number, ground: number, s: number, color: string) {
  ctx.strokeStyle = '#5f9a5c'
  ctx.lineWidth = s * 0.09
  ctx.beginPath()
  ctx.moveTo(x, ground)
  ctx.lineTo(x, ground - s)
  ctx.stroke()
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2
    disc(ctx, x + Math.cos(a) * s * 0.2, ground - s + Math.sin(a) * s * 0.2, s * 0.15, color)
  }
  disc(ctx, x, ground - s, s * 0.13, '#ffe08a')
}

function bunny(ctx: Ctx, x: number, ground: number, s: number, side: 1 | -1) {
  const fur = '#f3ecf2'
  const at = (dx: number) => x + side * dx * s
  oval(ctx, at(0), ground - s * 0.3, s * 0.4, s * 0.32, fur)
  disc(ctx, at(-0.4), ground - s * 0.26, s * 0.11, '#ffffff')
  disc(ctx, at(0.32), ground - s * 0.68, s * 0.22, fur)
  oval(ctx, at(0.24), ground - s * 1.05, s * 0.075, s * 0.26, fur, side * -0.15)
  oval(ctx, at(0.4), ground - s * 1.05, s * 0.075, s * 0.26, fur, side * 0.15)
  oval(ctx, at(0.24), ground - s * 1.04, s * 0.035, s * 0.18, '#f0b3c8', side * -0.15)
  disc(ctx, at(0.4), ground - s * 0.72, s * 0.032, '#3b2a40')
  disc(ctx, at(0.53), ground - s * 0.65, s * 0.03, '#e58aa8')
  oval(ctx, at(0.22), ground - s * 0.05, s * 0.2, s * 0.07, fur)
}

function easter(ctx: Ctx, w: number, h: number) {
  const rand = seededRandom(19)
  const sun = ctx.createRadialGradient(w * 0.5, h * 0.72, 0, w * 0.5, h * 0.72, h * 0.5)
  sun.addColorStop(0, 'rgba(255, 226, 170, 0.7)')
  sun.addColorStop(1, 'rgba(255, 200, 190, 0)')
  ctx.fillStyle = sun
  ctx.fillRect(0, 0, w, h)
  hill(ctx, w, h, 0.84, 0.15, 0.4, '#54806f')
  hill(ctx, w, h, 0.92, 0.1, 2.9, '#4a7a55')
  bunny(ctx, w * 0.12, h * 0.93, h * 0.17, 1)
  bunny(ctx, w * 0.9, h * 0.93, h * 0.14, -1)
  hill(ctx, w, h, 0.99, 0.06, 5, '#3b6645')
  const flowers = Math.max(10, Math.round((w / h) * 9))
  for (let i = 0; i < flowers; i++) flower(ctx, ((i + 0.5 + (rand() - 0.5) * 0.7) / flowers) * w, h * 1.0, h * (0.06 + rand() * 0.05), ['#ffc6dc', '#fff6dd', '#d5bcf5'][Math.floor(rand() * 3)])
  for (const [x, s, base, trim, a] of [
    [0.2, 0.12, '#f6a9c4', '#fff6dd', -0.15],
    [0.26, 0.095, '#a9dcc6', '#ffffff', 0.2],
    [0.77, 0.1, '#ffe08a', '#c58be0', -0.2],
    [0.83, 0.12, '#c9b0f2', '#fff6dd', 0.12],
  ] as const) egg(ctx, x * w, h * 0.99, s * h, base, trim, a)
}

/* ---- US holidays ---- */

/**
 * A US flag on a pole to its left, `fh` tall. `drop` lowers it by that many flag heights, for
 * half-staff. The big ones fly high in the scene: in mixed reality the staff stands in front of the
 * lower part.
 */
function flag(ctx: Ctx, x: number, ground: number, poleHeight: number, fh = poleHeight * 0.3, drop = 0) {
  const fw = fh * 1.9
  const top = ground - poleHeight + fh * (0.12 + drop)
  ctx.fillStyle = '#c9ced8'
  ctx.fillRect(x - Math.max(1, fh * 0.05), ground - poleHeight, Math.max(1, fh * 0.05), poleHeight)
  disc(ctx, x, ground - poleHeight, fh * 0.07, '#e6cf8a')
  const wave = (u: number) => Math.sin(u * 5.5) * fh * 0.07 * u
  const cantonW = 0.4
  const cantonH = 7 / 13
  const slices = 60
  for (let i = 0; i < slices; i++) {
    const u = i / slices
    const sx = x + u * fw
    const sw = fw / slices + 1
    for (let s = 0; s < 13; s++) {
      if (u < cantonW && s < 7) continue
      ctx.fillStyle = s % 2 ? '#f4f1ea' : '#b3283c'
      ctx.fillRect(sx, top + wave(u) + (s / 13) * fh, sw, fh / 13 + 0.6)
    }
    if (u < cantonW) {
      ctx.fillStyle = '#2b3a72'
      ctx.fillRect(sx, top + wave(u), sw, fh * cantonH + 0.6)
    }
    // Folds in the cloth.
    ctx.fillStyle = `rgba(10, 14, 36, ${0.12 + 0.12 * Math.sin(u * 5.5 + 1.2)})`
    ctx.fillRect(sx, top + wave(u), fw / slices, fh)
  }
  // 50 stars: nine rows, six and five in turn.
  for (let row = 0; row < 9; row++) {
    const count = row % 2 ? 5 : 6
    for (let i = 0; i < count; i++) {
      const u = (cantonW * (i * 2 + 1 + (row % 2))) / 12
      disc(ctx, x + u * fw, top + wave(u) + ((row + 1) / 10) * cantonH * fh, fh * 0.014, '#ffffff')
    }
  }
}

function july4(ctx: Ctx, w: number, h: number) {
  const rand = seededRandom(13)
  stars(ctx, w, h, 80, rand)
  for (const [x, y, r, c] of [
    [0.42, 0.22, 0.17, '#ff7f8c'],
    [0.52, 0.4, 0.1, '#ffffff'],
    [0.64, 0.38, 0.13, '#9dbcff'],
    [0.76, 0.22, 0.2, '#ffffff'],
    [0.95, 0.3, 0.15, '#ff7f8c'],
  ] as const) firework(ctx, x * w, y * h, r * h, c)
  hill(ctx, w, h, 0.86, 0.12, 1.4, '#26386a')
  hill(ctx, w, h, 0.93, 0.08, 3.8, '#1b2a54')
  flag(ctx, w * 0.15, h * 0.97, h * 0.87, h * 0.18)
  hill(ctx, w, h, 0.99, 0.05, 5.6, '#121e40')
}

function veterans(ctx: Ctx, w: number, h: number) {
  const rand = seededRandom(29)
  stars(ctx, w, h, 50, rand)
  hill(ctx, w, h, 0.82, 0.18, 0.9, '#4a5a86')
  hill(ctx, w, h, 0.9, 0.1, 3.1, '#364670')
  flag(ctx, w * 0.15, h * 0.97, h * 0.87, h * 0.2)
  // A quiet row of small flags along the near hill.
  const flags = Math.max(5, Math.round((w / h) * 4))
  for (let i = 0; i < flags; i++) flag(ctx, w * (0.36 + (0.52 * i) / flags), h * 0.985, h * 0.2)
  hill(ctx, w, h, 0.99, 0.04, 5, '#25325a')
}

function memorial(ctx: Ctx, w: number, h: number) {
  const rand = seededRandom(37)
  const dawn = ctx.createRadialGradient(w * 0.55, h * 0.8, 0, w * 0.55, h * 0.8, h * 0.6)
  dawn.addColorStop(0, 'rgba(255, 214, 170, 0.6)')
  dawn.addColorStop(1, 'rgba(255, 190, 170, 0)')
  ctx.fillStyle = dawn
  ctx.fillRect(0, 0, w, h)
  hill(ctx, w, h, 0.84, 0.13, 2.4, '#4a5668')
  flag(ctx, w * 0.15, h * 0.95, h * 0.9, h * 0.155, 1)
  hill(ctx, w, h, 0.93, 0.08, 4.4, '#3a4c4a')
  // Poppies, for remembrance.
  const rows = [0.92, 0.96, 1]
  rows.forEach((y, row) => {
    const count = Math.round((w / h) * (16 - row * 3))
    for (let i = 0; i < count; i++) {
      const s = h * (0.022 + row * 0.01)
      const x = ((i + rand()) / count) * w
      const py = h * (y - 0.03 + rand() * 0.02)
      ctx.strokeStyle = '#56705a'
      ctx.lineWidth = s * 0.14
      ctx.beginPath()
      ctx.moveTo(x, py)
      ctx.lineTo(x + s * 0.2, py + s * 2.4)
      ctx.stroke()
      oval(ctx, x - s * 0.35, py, s * 0.55, s * 0.45, '#a92c36', -0.3)
      oval(ctx, x + s * 0.35, py, s * 0.55, s * 0.45, '#c23a42', 0.3)
      disc(ctx, x, py, s * 0.2, '#231820')
    }
  })
}

const PAINTERS: Record<SeasonId, (ctx: Ctx, w: number, h: number) => void> = {
  valentine,
  easter,
  memorial,
  july4,
  halloween,
  veterans,
  christmas,
  newyear: newYear,
}
