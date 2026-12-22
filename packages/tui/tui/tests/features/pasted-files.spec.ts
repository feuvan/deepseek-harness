import { resolve as resolvePath } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { AttachmentId } from '@deepseek-ai/dsh-attachment'
import type {
  AdmittedPromptContentPart, AttachmentAdmissionPart, ImageAttachmentLimits,
} from '@deepseek-ai/dsh-attachment'
import { FsTargetKey, FsVersion } from '@deepseek-ai/dsh-fs'
import type { FsInfo, FsTarget } from '@deepseek-ai/dsh-fs'
import { copy } from '../../src/copy.ts'
import { parsePastedPaths, resolvePastedFiles } from '../../src/pasted-files.ts'
import type { MentionRoute } from '../../src/mentions.ts'
import { testContext } from '../support/fakes.ts'

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00])

const LIMITS: ImageAttachmentLimits = {
  maxImageBytes: 1024,
  maxImagesPerMessage: 4,
  maxMessageImageBytes: 4096,
  maxImagePixels: 1_000_000,
  maxImageDimension: 4096,
  mediaTypes: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'],
}

interface FakeFile {
  readonly type: 'file' | 'directory'
  readonly size?: number
  readonly bytes?: Uint8Array
}

interface FileHarnessOptions {
  readonly limits?: Partial<ImageAttachmentLimits>
  readonly attachments?: false
  readonly modality?: readonly ('text' | 'image')[]
  readonly admitError?: unknown
  readonly route?: MentionRoute | undefined
  readonly pendingImageCount?: number
}

function fileHarness(files: Record<string, FakeFile>, options: FileHarnessOptions = {}) {
  const resolved: string[] = []
  const reads: string[] = []
  const admitted: AttachmentAdmissionPart[][] = []
  const limits = { ...LIMITS, ...options.limits }
  const fs = {
    resolve: async (path: string, opts?: { cwd?: string }): Promise<FsTarget> => {
      resolved.push(path)
      const absolute = resolvePath(opts?.cwd ?? '/workspace', path)
      return { targetKey: FsTargetKey(absolute), displayPath: absolute }
    },
    processPath: (target: FsTarget): string => String(target.targetKey),
    stat: async (target: FsTarget): Promise<FsInfo | undefined> => {
      const file = files[String(target.targetKey)]
      if (file === undefined) return undefined
      return { version: FsVersion('v1'), type: file.type, ...(file.size === undefined ? {} : { size: file.size }) }
    },
    readBytes: async (target: FsTarget, _signal?: AbortSignal, maxBytes = Infinity): Promise<Uint8Array> => {
      const key = String(target.targetKey)
      reads.push(key)
      const file = files[key]
      if (file?.bytes === undefined) throw new Error('missing bytes')
      if (file.bytes.length > maxBytes) throw new Error('too large')
      return file.bytes
    },
  }
  const attachments = options.attachments === false ? undefined : {
    imageLimits: limits,
    admitPromptContent: async (content: readonly AttachmentAdmissionPart[]): Promise<readonly AdmittedPromptContentPart[]> => {
      admitted.push([...content])
      if (options.admitError !== undefined) throw options.admitError
      return content.flatMap((part): AdmittedPromptContentPart[] => {
        if (part.type !== 'image' || !('data' in part)) return []
        return [{
          type: 'image',
          attachment: {
            attachmentId: AttachmentId('attachment-1'),
            mediaType: part.mediaType,
            bytes: 3,
            width: 1,
            height: 1,
            ...(part.name === undefined ? {} : { name: part.name }),
          },
        }]
      })
    },
  }
  const llm = {
    resolveModelInfo: vi.fn(async (provider: string, model: string) => ({
      provider,
      id: model,
      name: model,
      ...(options.modality === undefined ? {} : { inputModalities: options.modality }),
    })),
  }
  const ctx = testContext({
    fs,
    ...(attachments === undefined ? {} : { attachments }),
    llm,
  })
  const route = 'route' in options ? options.route : { provider: 'test', model: 'test' }
  return {
    resolve: (paths: readonly string[]) => resolvePastedFiles({
      ctx,
      cwd: () => '/workspace',
      route: () => route,
      pendingImageCount: options.pendingImageCount ?? 0,
    }, paths),
    resolved,
    reads,
    admitted,
    llm,
  }
}

describe('parsePastedPaths', () => {
  it('recognizes single, escaped, quoted, and line-separated paths', () => {
    expect(parsePastedPaths('/workspace/photo.png')).toEqual(['/workspace/photo.png'])
    expect(parsePastedPaths('/workspace/my\\ photo.png')).toEqual(['/workspace/my photo.png'])
    expect(parsePastedPaths("'/workspace/my photo.png'")).toEqual(['/workspace/my photo.png'])
    expect(parsePastedPaths('"/workspace/my photo.png"')).toEqual(['/workspace/my photo.png'])
    expect(parsePastedPaths('/workspace/my photo.png')).toEqual(['/workspace/my photo.png'])
    expect(parsePastedPaths('/workspace/a.png /workspace/b.png')).toEqual(['/workspace/a.png', '/workspace/b.png'])
    expect(parsePastedPaths('/workspace/a.png\n/workspace/b.png')).toEqual(['/workspace/a.png', '/workspace/b.png'])
    expect(parsePastedPaths('file:///workspace/my%20photo.png')).toEqual(['/workspace/my photo.png'])
    expect(parsePastedPaths('~/photo.png')).toEqual(['~/photo.png'])
    expect(parsePastedPaths('C:\\Users\\me\\photo.png')).toEqual(['C:\\Users\\me\\photo.png'])
    expect(parsePastedPaths('"C:\\Users\\me\\my photo.png"')).toEqual(['C:\\Users\\me\\my photo.png'])
  })

  it.each([
    ['ordinary prose', 'please inspect the attached implementation'],
    ['relative paths', 'src/index.ts'],
    ['an unterminated quote', '"/workspace/unfinished'],
    ['empty text', '   \n '],
    ['a bare root slash', '/'],
    ['a bare home alias', '~'],
  ])('leaves %s as ordinary text', (_label, text) => {
    expect(parsePastedPaths(text)).toBeUndefined()
  })
})

describe('resolvePastedFiles', () => {
  it('attaches image files and references other files and directories', async () => {
    const harness = fileHarness({
      '/workspace/photo.png': { type: 'file', size: PNG.length, bytes: PNG },
      '/workspace/notes.md': { type: 'file', size: 10 },
      '/workspace/folder': { type: 'directory' },
    })

    const result = await harness.resolve(['/workspace/photo.png', '/workspace/notes.md', '/workspace/folder'])

    expect(result.matched).toBe(3)
    expect(result.images.map(image => image.name)).toEqual(['photo.png'])
    expect(result.references).toEqual(['@notes.md', '@folder/'])
    expect(result.notices).toEqual([])
    expect(harness.admitted).toHaveLength(1)
  })

  it('reports missing paths and still resolves existing siblings', async () => {
    const harness = fileHarness({
      '/workspace/photo.png': { type: 'file', size: PNG.length, bytes: PNG },
    })

    const result = await harness.resolve(['/workspace/missing.md', '/workspace/photo.png'])

    expect(result.matched).toBe(1)
    expect(result.images).toHaveLength(1)
    expect(result.notices).toEqual([copy.clipboard.missingFile('/workspace/missing.md')])
  })

  it('falls back to a reference when the model does not accept images', async () => {
    const harness = fileHarness({
      '/workspace/photo.png': { type: 'file', size: PNG.length, bytes: PNG },
    }, { modality: ['text'] })

    const result = await harness.resolve(['/workspace/photo.png'])

    expect(result.images).toEqual([])
    expect(result.references).toEqual(['@photo.png'])
    expect(result.notices).toEqual([copy.mention.unsupportedModel('test')])
    expect(harness.admitted).toEqual([])
  })

  it('falls back to references without an attachment store', async () => {
    const harness = fileHarness({
      '/workspace/photo.png': { type: 'file', size: PNG.length, bytes: PNG },
      '/workspace/notes.md': { type: 'file', size: 1 },
    }, { attachments: false })

    const result = await harness.resolve(['/workspace/photo.png', '/workspace/notes.md'])

    expect(result.references).toEqual(['@photo.png', '@notes.md'])
    expect(result.notices).toEqual([copy.mention.noAttachments])
  })

  it('falls back to references for oversized, over-limit, and rejected images', async () => {
    const oversized = fileHarness({
      '/workspace/big.png': { type: 'file', size: 5000, bytes: PNG },
    }, { limits: { maxImageBytes: 2 } })
    const oversizedResult = await oversized.resolve(['/workspace/big.png'])
    expect(oversizedResult.references).toEqual(['@big.png'])
    expect(oversizedResult.notices).toEqual([copy.mention.tooLarge('/workspace/big.png', 2)])
    expect(oversized.reads).toEqual([])

    const overLimit = fileHarness({
      '/workspace/photo.png': { type: 'file', size: PNG.length, bytes: PNG },
    }, { limits: { maxImagesPerMessage: 1 }, pendingImageCount: 1 })
    const overLimitResult = await overLimit.resolve(['/workspace/photo.png'])
    expect(overLimitResult.references).toEqual(['@photo.png'])
    expect(overLimitResult.notices).toEqual([copy.mention.tooMany(1)])

    const rejected = fileHarness({
      '/workspace/photo.png': { type: 'file', size: PNG.length, bytes: PNG },
    }, { admitError: new Error('admission failed') })
    const rejectedResult = await rejected.resolve(['/workspace/photo.png'])
    expect(rejectedResult.references).toEqual(['@photo.png'])
    expect(rejectedResult.notices).toEqual([copy.mention.failed('/workspace/photo.png', 'admission failed')])
  })

  it('references a .png path whose bytes are not a supported image', async () => {
    const harness = fileHarness({
      '/workspace/fake.png': { type: 'file', size: 4, bytes: new Uint8Array([1, 2, 3, 4]) },
    })

    const result = await harness.resolve(['/workspace/fake.png'])

    expect(result.images).toEqual([])
    expect(result.references).toEqual(['@fake.png'])
    expect(result.notices).toEqual([])
  })

  it('reports unrepresentable paths and missing filesystem services', async () => {
    const quoted = fileHarness({
      '/workspace/a"b.txt': { type: 'file', size: 1 },
    })
    const quotedResult = await quoted.resolve(['/workspace/a"b.txt'])
    expect(quotedResult.references).toEqual([])
    expect(quotedResult.notices).toEqual([copy.clipboard.unsupportedPath('/workspace/a"b.txt')])

    const ctx = testContext({})
    const result = await resolvePastedFiles({
      ctx,
      cwd: () => '/workspace',
      route: () => undefined,
      pendingImageCount: 0,
    }, ['/workspace/photo.png'])
    expect(result.notices).toEqual([copy.clipboard.noFilesystem])
    expect(result.matched).toBe(0)
  })

  it('deduplicates repeated paths', async () => {
    const harness = fileHarness({
      '/workspace/notes.md': { type: 'file', size: 1 },
    })

    const result = await harness.resolve(['/workspace/notes.md', '/workspace/notes.md'])

    expect(result.matched).toBe(1)
    expect(result.references).toEqual(['@notes.md'])
    expect(harness.resolved).toEqual(['/workspace/notes.md'])
  })
})
