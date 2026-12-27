import { useEffect, useRef } from 'react'
import { drawScenery } from './scenery'
import { useSeason } from './seasons'

const PIECES = Array.from({ length: 26 }, (_, i) => ({
  left: (i * 37.7) % 100,
  top: (i * 23.3) % 70,
  size: 3 + (i % 4) * 1.6,
  duration: 11 + (i % 6) * 2.5,
  delay: -((i * 3.7) % 20),
}))

/** Scenery behind the menus. Not shown while playing, so nothing moves near the notes. `quiet` fades it back for pages full of text. */
export function SeasonDecor({ quiet }: { quiet: boolean }) {
  const season = useSeason()
  const ref = useRef<HTMLCanvasElement>(null)
  const id = season?.id

  useEffect(() => {
    const canvas = ref.current
    if (!canvas || !id) return
    const draw = () => {
      const ratio = Math.min(2, window.devicePixelRatio || 1)
      canvas.width = Math.max(1, Math.round(canvas.clientWidth * ratio))
      canvas.height = Math.max(1, Math.round(canvas.clientHeight * ratio))
      const ctx = canvas.getContext('2d')
      if (ctx) drawScenery(ctx, canvas.width, canvas.height, id)
    }
    const observer = new ResizeObserver(draw)
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [id])

  if (!season) return null
  return (
    <div className={`season-decor ${quiet ? 'quiet' : ''}`} aria-hidden>
      <canvas ref={ref} />
      {season.drift !== 'none' && PIECES.map((p, i) => (
        <span
          key={i}
          className={season.drift}
          style={{
            left: `${p.left}%`,
            top: season.drift === 'snow' ? undefined : `${p.top}%`,
            width: p.size,
            height: p.size,
            background: season.driftColor,
            animationDuration: `${season.drift === 'snow' ? p.duration : p.duration / 4}s`,
            animationDelay: `${p.delay}s`,
          }}
        />
      ))}
    </div>
  )
}
