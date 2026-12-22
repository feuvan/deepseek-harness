/**
 * Pasted and dropped file paths: recognize path lists from terminal paste and
 * resolve image files into attachments while referencing other files and
 * directories as `@path` mentions.
 *
 * @module @deepseek-ai/dsh-tui/pasted-files
 */

import { basename, isAbsolute, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import type { FileSystem, FsInfo, FsTarget } from '@deepseek-ai/dsh-fs'
import { formatFileMention } from '@deepseek-ai/dsh-file-reference'
import { detectImageMediaType, imageMediaTypeForPath } from './clipboard.ts'
import type { MentionRoute } from './mentions.ts'
import { copy } from './copy.ts'

/** Values one pasted-file resolution reads from the terminal application. */
export interface PastedFileDeps {
  /** Host context carrying filesystem, attachments, and LLM services. */
  readonly ctx: Context
  /** @returns the workspace root used to shorten pasted paths. */
  readonly cwd: () => string
  /** @returns the active model route whose image support gates attachments. */
  readonly route: () => MentionRoute | undefined
  /** Images already staged for the next prompt. */
  readonly pendingImageCount: number
}

/** One attached image produced from a pasted image file. */
export interface PastedImage {
  /** Admitted image block ready for the next prompt. */
  readonly block: ContentBlock
  /** Original file name for user feedback. */
  readonly name: string
}

/** Outcome of resolving pasted or dropped file paths. */
export interface PastedFileResult {
  /** Admitted images to stage for the next prompt. */
  readonly images: readonly PastedImage[]
  /** `@path` mention tokens to insert into the composer. */
  readonly references: readonly string[]
  /** User-facing failures and attachment fallbacks. */
  readonly notices: readonly string[]
  /** Whether at least one path resolved to an existing file or directory. */
  readonly matched: number
}

/** Whether one token names an absolute or home-relative path. */
function isPathLike(value: string): boolean {
  if (value === '/' || value === '~' || value === '~/' || value === '\\\\' || /^[A-Za-z]:[\\/]$/u.test(value)) return false
  return value.startsWith('/')
    || value.startsWith('~/')
    || value.startsWith('./')
    || value.startsWith('../')
    || /^[A-Za-z]:[\\/]/u.test(value)
    || value.startsWith('\\\\')
}

/** Decode one `file:` URL token, keeping filesystem paths unchanged. */
function decodePathToken(token: string): string | undefined {
  if (!token.startsWith('file://')) return token
  try {
    return fileURLToPath(token)
  } catch {
    return undefined
  }
}

/** Split shell-quoted or backslash-escaped path text into raw tokens. */
function tokenize(text: string): string[] | undefined {
  const tokens: string[] = []
  let current = ''
  let quote: '"' | "'" | null = null
  let started = false
  let windowsPath = false
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index] ?? ''
    if (quote === "'") {
      if (character === "'") quote = null
      else current += character
      continue
    }
    if (quote === '"') {
      if (character === '"') quote = null
      else if (!windowsPath && character === '\\' && index + 1 < text.length) {
        index += 1
        current += text[index] ?? ''
      } else current += character
      continue
    }
    if (character === "'" || character === '"') {
      if (current === '' && (/^[A-Za-z]:[\\/]/u.test(text.slice(index + 1, index + 4))
        || text.startsWith('\\\\', index + 1))) {
        windowsPath = true
      }
      quote = character
      started = true
      continue
    }
    if (character === '\\' && !windowsPath) {
      if (index + 1 < text.length) {
        index += 1
        current += text[index] ?? ''
      } else current += character
      started = true
      continue
    }
    if (/\s/u.test(character)) {
      if (started) {
        tokens.push(current)
        current = ''
        started = false
        windowsPath = false
      }
      continue
    }
    if (current === '' && (/^[A-Za-z]:[\\/]/u.test(text.slice(index, index + 3)) || text.startsWith('\\\\', index))) {
      windowsPath = true
    }
    current += character
    started = true
  }
  if (quote !== null) return undefined
  if (started) tokens.push(current)
  return tokens
}

/**
 * Parse text pasted from a terminal into candidate filesystem paths. Accepts
 * single paths (including unquoted spaces), shell-quoted or backslash-escaped
 * lists, newline-separated paths, and `file:` URLs.
 * @param text - pasted or dropped text.
 * @returns candidate paths, or undefined when the text is ordinary prose.
 */
export function parsePastedPaths(text: string): readonly string[] | undefined {
  const trimmed = text.trim()
  if (trimmed === '') return undefined
  const tokens = tokenize(trimmed)
  if (tokens !== undefined && tokens.length > 0) {
    const decoded = tokens.map(decodePathToken)
    if (decoded.every((path): path is string => path !== undefined && isPathLike(path))) return decoded
  }
  const lines = trimmed.split(/\r?\n/u).filter(line => line.trim() !== '')
  if (lines.length > 1) {
    const candidates = lines.map((line) => {
      const lineTokens = tokenize(line.trim())
      return lineTokens?.length === 1 ? lineTokens[0] ?? line.trim() : line.trim()
    }).map(decodePathToken)
    if (candidates.every((path): path is string => path !== undefined && isPathLike(path))) return candidates
  }
  const single = tokens?.length === 1 ? tokens[0] ?? trimmed : trimmed
  const decoded = decodePathToken(single)
  return decoded !== undefined && isPathLike(decoded) ? [decoded] : undefined
}

/** Render a resolved target as a workspace-relative path when it stays inside cwd. */
function mentionPath(fs: FileSystem, target: FsTarget, raw: string, cwd: string): string {
  let absolute = raw
  try {
    absolute = fs.processPath(target)
  } catch {
    return raw
  }
  const relativePath = relative(cwd, absolute)
  if (relativePath !== '' && relativePath !== '..' && !relativePath.startsWith(`..${sep}`) && !isAbsolute(relativePath)) {
    return relativePath
  }
  return absolute
}

/**
 * Resolve pasted paths into image attachments and `@path` references. Image
 * files that cannot be attached fall back to references so the path is never
 * lost.
 * @param deps - host services and current prompt state.
 * @param paths - candidate paths in paste order.
 * @returns attachments, references, diagnostics, and the count of existing paths.
 */
export async function resolvePastedFiles(deps: PastedFileDeps, paths: readonly string[]): Promise<PastedFileResult> {
  const images: PastedImage[] = []
  const references: string[] = []
  const notices: string[] = []
  let matched = 0
  const fs = deps.ctx.get('fs')
  if (fs === undefined) {
    notices.push(copy.clipboard.noFilesystem)
    return { images, references, notices, matched }
  }
  const attachments = deps.ctx.get('attachments')
  const route = deps.route()
  const cwd = deps.cwd()
  let imageSupport: { readonly allowed: boolean; readonly model: string } | undefined
  let missingAttachmentsNoticed = false
  let tooManyNoticed = false
  let imageCount = deps.pendingImageCount
  const seen = new Set<string>()

  const addReference = (raw: string, target: FsTarget, kind: 'file' | 'directory'): void => {
    const token = formatFileMention({ path: mentionPath(fs, target, raw, cwd), kind }, false)
    if (token === undefined) notices.push(copy.clipboard.unsupportedPath(raw))
    else references.push(token)
  }

  for (const raw of paths) {
    if (raw === '' || seen.has(raw)) continue
    seen.add(raw)
    let target: FsTarget
    try {
      target = await fs.resolve(raw, { cwd })
    } catch (error: unknown) {
      notices.push(copy.clipboard.fileError(raw, error instanceof Error ? error.message : String(error)))
      continue
    }
    let info: FsInfo | undefined
    try {
      info = await fs.stat(target)
    } catch (error: unknown) {
      notices.push(copy.clipboard.fileError(raw, error instanceof Error ? error.message : String(error)))
      continue
    }
    if (info === undefined) {
      notices.push(copy.clipboard.missingFile(raw))
      continue
    }
    matched += 1
    if (info.type === 'directory') {
      addReference(raw, target, 'directory')
      continue
    }
    if (info.type !== 'file') {
      notices.push(copy.clipboard.unsupportedPath(raw))
      continue
    }
    if (imageMediaTypeForPath(raw) === undefined) {
      addReference(raw, target, 'file')
      continue
    }
    if (imageSupport === undefined) {
      if (route === undefined) {
        imageSupport = { allowed: true, model: '' }
      } else {
        const model = await deps.ctx.llm.resolveModelInfo(route.provider, route.model)
        imageSupport = {
          allowed: model.inputModalities === undefined || model.inputModalities.includes('image'),
          model: route.model,
        }
      }
    }
    let fallback = false
    if (!imageSupport.allowed) {
      const notice = copy.mention.unsupportedModel(imageSupport.model)
      if (!notices.includes(notice)) notices.push(notice)
      fallback = true
    }
    if (!fallback && attachments === undefined) {
      if (!missingAttachmentsNoticed) {
        notices.push(copy.mention.noAttachments)
        missingAttachmentsNoticed = true
      }
      fallback = true
    }
    if (!fallback && attachments !== undefined) {
      const limits = attachments.imageLimits
      if (imageCount >= limits.maxImagesPerMessage) {
        if (!tooManyNoticed) {
          notices.push(copy.mention.tooMany(limits.maxImagesPerMessage))
          tooManyNoticed = true
        }
        fallback = true
      } else if (info.size !== undefined && info.size > limits.maxImageBytes) {
        notices.push(copy.mention.tooLarge(raw, limits.maxImageBytes))
        fallback = true
      } else {
        try {
          const bytes = await fs.readBytes(target, undefined, limits.maxImageBytes)
          const mediaType = detectImageMediaType(bytes)
          if (mediaType === undefined) {
            addReference(raw, target, 'file')
            continue
          }
          const name = basename(raw) || raw
          const admitted = await attachments.admitPromptContent([{
            type: 'image',
            mediaType,
            data: Buffer.from(bytes).toString('base64'),
            name,
          }])
          const block = admitted[0]
          /* v8 ignore next -- admitting one image part always returns one image part */
          if (block?.type !== 'image') {
            addReference(raw, target, 'file')
            continue
          }
          images.push({ block, name })
          imageCount += 1
          continue
        } catch (error: unknown) {
          notices.push(copy.mention.failed(raw, error instanceof Error ? error.message : String(error)))
          fallback = true
        }
      }
    }
    if (fallback) addReference(raw, target, 'file')
  }
  return { images, references, notices, matched }
}
