import { useEffect, useRef, useState } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import atlas from '../assets/fiscalzinho/spritesheet.png'
import manifest from '../assets/fiscalzinho/manifest.json'

const { animations, frames, defaultAnimation } = manifest
type Frame = keyof typeof frames
const idle = animations[defaultAnimation as keyof typeof animations]
const rest = idle.sequence[0].frame as Frame
const sequence = [
  ...idle.sequence, ...animations.blink.sequence,
  ...idle.sequence, ...animations['look-right'].sequence,
  ...idle.sequence, ...animations.blink.sequence,
  ...idle.sequence, ...animations['head-tilt'].sequence,
  ...idle.sequence, ...animations['look-left'].sequence,
]
const trackingSequence = [...idle.sequence, ...animations.blink.sequence]
const gazeFrames: Record<number, Frame> = { [-1]: 'f10', 0: rest, 1: 'f12' }

export function FiscalzinhoAvatar({ className, followCursor = false }: { className: string; followCursor?: boolean }) {
  const [frame, setFrame] = useState(rest)
  const [gaze, setGaze] = useState(0)
  const avatar = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
    const poses = followCursor ? trackingSequence : sequence
    let timer: number | undefined
    let index = 0

    function advance() {
      const pose = poses[index]
      setFrame(pose.frame as Frame)
      index = (index + 1) % poses.length
      timer = window.setTimeout(advance, pose.durationMs)
    }

    function update() {
      window.clearTimeout(timer)
      if (document.hidden || reduced.matches) {
        setFrame(rest)
        index = 0
      } else {
        advance()
      }
    }

    document.addEventListener('visibilitychange', update)
    reduced.addEventListener('change', update)
    update()
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', update)
      reduced.removeEventListener('change', update)
    }
  }, [followCursor])

  useEffect(() => {
    if (!followCursor) return
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
    let timer: number | undefined
    let generation = 0

    async function sample(run: number) {
      const bounds = avatar.current?.getBoundingClientRect()
      if (!bounds || document.hidden || reduced.matches) return
      const center = (bounds.left + bounds.width / 2) / window.innerWidth
      try {
        const direction = await invoke<number | null>('avatar_gaze', { center })
        if (run !== generation) return
        setGaze(direction ?? 0)
        if (direction !== null) timer = window.setTimeout(() => void sample(run), 120)
      } catch {
        // Pointer events within the widget provide a fallback.
      }
    }

    function localPointer(event: PointerEvent) {
      const bounds = avatar.current?.getBoundingClientRect()
      if (!bounds || reduced.matches || document.hidden) return
      const offset = event.clientX - (bounds.left + bounds.width / 2)
      setGaze(Math.abs(offset) < 8 ? 0 : Math.sign(offset))
    }

    function update() {
      window.clearTimeout(timer)
      generation++
      setGaze(0)
      if (isTauri() && !document.hidden && !reduced.matches) void sample(generation)
    }

    window.addEventListener('pointermove', localPointer)
    document.addEventListener('visibilitychange', update)
    reduced.addEventListener('change', update)
    update()
    return () => {
      generation++
      window.clearTimeout(timer)
      window.removeEventListener('pointermove', localPointer)
      document.removeEventListener('visibilitychange', update)
      reduced.removeEventListener('change', update)
    }
  }, [followCursor])

  const pose = frames[followCursor && frame === rest ? gazeFrames[gaze] ?? rest : frame]
  const x = pose.x / (manifest.atlas.width - pose.w) * 100
  const y = pose.y / (manifest.atlas.height - pose.h) * 100
  return <span ref={avatar} className={className} aria-hidden="true" style={{
    backgroundImage: 'url(' + atlas + ')',
    backgroundSize: (manifest.atlas.columns * 100) + '% ' + (manifest.atlas.rows * 100) + '%',
    backgroundPosition: x + '% ' + y + '%',
  }} />
}
