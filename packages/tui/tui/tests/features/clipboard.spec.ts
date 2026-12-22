import { afterEach, describe, expect, it, vi } from 'vitest'
import type { NativeClipboard } from '@earendil-works/pi-tui'
import { detectImageMediaType, imageMediaTypeForPath, readClipboard, readClipboardImage } from '../../src/clipboard.ts'

vi.mock('@earendil-works/pi-tui', async importOriginal => ({
  ...await importOriginal<Record<string, unknown>>(),
  getNativeClipboard: vi.fn(() => undefined),
}))

/** A PNG signature followed by one payload byte. */
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00])
/** A JPEG signature followed by one payload byte. */
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0])
/** A GIF signature followed by one payload byte. */
const GIF = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61])
/** A WebP signature with its format marker. */
const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x1a, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56])

/** @returns a clipboard double resolving one image or file-path read. */
function clipboardDouble(
  getImage: () => Promise<Uint8Array | null | undefined>,
  getFilePaths?: () => Promise<string[] | null | undefined>,
): NativeClipboard {
  return {
    getText: async () => undefined,
    getImage,
    ...(getFilePaths === undefined ? {} : { getFilePaths }),
  }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('detectImageMediaType', () => {
  it.each([
    ['PNG', PNG, 'image/png'],
    ['JPEG', JPEG, 'image/jpeg'],
    ['GIF', GIF, 'image/gif'],
    ['WebP', WEBP, 'image/webp'],
  ] as const)('detects %s bytes', (_label, bytes, expected) => {
    expect(detectImageMediaType(bytes)).toBe(expected)
  })

  it.each([
    ['empty', new Uint8Array()],
    ['a one-byte prefix', new Uint8Array([0x89])],
    ['a truncated PNG', PNG.slice(0, 4)],
    ['a RIFF container that is not WebP', new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x41, 0x56, 0x49, 0x20])],
    ['unknown bytes', new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])],
  ])('returns undefined for %s', (_label, bytes) => {
    expect(detectImageMediaType(bytes)).toBeUndefined()
  })
})

describe('imageMediaTypeForPath', () => {
  it.each([
    ['photo.png', 'image/png'],
    ['photo.JPG', 'image/jpeg'],
    ['photo.jpeg', 'image/jpeg'],
    ['animation.gif', 'image/gif'],
    ['image.webp', 'image/webp'],
  ] as const)('maps %s to %s', (path, expected) => {
    expect(imageMediaTypeForPath(path)).toBe(expected)
  })

  it.each(['notes.md', 'archive.tar.gz', 'photo.bmp', 'png'])('does not treat %s as a supported image', (path) => {
    expect(imageMediaTypeForPath(path)).toBeUndefined()
  })
})

describe('readClipboardImage', () => {
  it('reports an unavailable clipboard when the helper is absent', async () => {
    await expect(readClipboardImage(undefined)).resolves.toEqual({ kind: 'unavailable' })
    await expect(readClipboardImage()).resolves.toEqual({ kind: 'unavailable' })
  })

  it('reports unavailable when the helper returns undefined', async () => {
    await expect(readClipboardImage(clipboardDouble(async () => undefined))).resolves.toEqual({ kind: 'unavailable' })
  })

  it('reports none when the clipboard holds no image', async () => {
    await expect(readClipboardImage(clipboardDouble(async () => null))).resolves.toEqual({ kind: 'none' })
  })

  it('reports none when the bytes are an unsupported format', async () => {
    await expect(readClipboardImage(clipboardDouble(async () => new Uint8Array([9, 9, 9]))))
      .resolves.toEqual({ kind: 'none' })
  })

  it.each([
    ['PNG', PNG, 'image/png', 'clipboard.png'],
    ['JPEG', JPEG, 'image/jpeg', 'clipboard.jpg'],
    ['GIF', GIF, 'image/gif', 'clipboard.gif'],
    ['WebP', WEBP, 'image/webp', 'clipboard.webp'],
  ] as const)('returns %s bytes with a clipboard name', async (_label, bytes, mediaType, name) => {
    await expect(readClipboardImage(clipboardDouble(async () => bytes))).resolves.toEqual({
      kind: 'image',
      bytes,
      mediaType,
      name,
    })
  })

  it.each([
    ['an Error', new Error('clipboard unavailable'), 'clipboard unavailable'],
    ['a non-Error', 'clipboard unavailable', 'clipboard unavailable'],
  ] as const)('reports a read failure thrown as %s', async (_label, failure, message) => {
    await expect(readClipboardImage(clipboardDouble(async () => { throw failure }))).resolves.toEqual({
      kind: 'failed',
      message,
    })
  })
})

describe('readClipboard', () => {
  it('prefers copied files over an image representation', async () => {
    const clipboard = clipboardDouble(
      async () => PNG,
      async () => ['/workspace/photo.png', '/workspace/photo.png', '', '/workspace/notes.md'],
    )

    await expect(readClipboard(clipboard)).resolves.toEqual({
      kind: 'files',
      paths: ['/workspace/photo.png', '/workspace/notes.md'],
    })
  })

  it.each([
    ['absent', undefined],
    ['empty', async (): Promise<string[] | null | undefined> => []],
    ['null', async (): Promise<string[] | null | undefined> => null],
    ['undefined', async (): Promise<string[] | null | undefined> => undefined],
  ] as const)('falls back to the clipboard image when file paths are %s', async (_label, getFilePaths) => {
    const clipboard = clipboardDouble(async () => PNG, getFilePaths)
    await expect(readClipboard(clipboard)).resolves.toMatchObject({ kind: 'image', mediaType: 'image/png' })
  })

  it('reports a file-path read failure', async () => {
    const clipboard = clipboardDouble(async () => PNG, async () => { throw new Error('file list unavailable') })
    await expect(readClipboard(clipboard)).resolves.toEqual({ kind: 'failed', message: 'file list unavailable' })
  })

  it('reports an unavailable clipboard when no helper is mounted', async () => {
    await expect(readClipboard(undefined)).resolves.toEqual({ kind: 'unavailable' })
  })
})
