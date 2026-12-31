import { roleAvatar, type Costume } from '../../../shared/index.js'

export type Sheet = { source: HTMLImageElement; frames: number }
export function tile(frames: number, frame: number) {
  const columns = frames === 1 ? 1 : frames <= 4 ? 2 : 4
  const size = 160 / columns
  return { size, x: (frame % columns) * size, y: Math.floor(frame / columns) * size }
}

// Input is a single picture or a horizontal strip. Draw onto a fresh bounded
// atlas to discard file metadata and prevent arbitrary URLs reaching a canvas.
export async function upload(file: File, frames: number): Promise<Costume> {
  if (
    !['image/png', 'image/webp'].includes(file.type) ||
    file.size > 8 * 1024 * 1024 ||
    !Number.isInteger(frames) ||
    frames < 1 ||
    frames > 8
  )
    throw Error('Invalid image')
  const bitmap = await createImageBitmap(file)
  try {
    if (bitmap.width % frames || bitmap.width * bitmap.height > 16_777_216) throw Error('Invalid frame size')
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 160
    const ctx = canvas.getContext('2d')!
    const sw = bitmap.width / frames,
      sh = bitmap.height
    for (let i = 0; i < frames; i++) {
      const { size, x, y } = tile(frames, i)
      const scale = size / Math.max(sw, sh)
      const w = Math.round(sw * scale),
        h = Math.round(sh * scale)
      if (!w || !h) throw Error('Empty frame')
      ctx.imageSmoothingEnabled = scale < 1
      ctx.drawImage(bitmap, i * sw, 0, sw, sh, x + Math.floor((size - w) / 2), y + size - h, w, h)
    }
    return { frames, image: roleAvatar.parse(canvas.toDataURL('image/png')) }
  } finally {
    bitmap.close()
  }
}
