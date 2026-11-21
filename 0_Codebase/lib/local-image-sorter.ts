import 'server-only'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import {
  countIndexedImages,
  findIndexedDuplicate,
  listIndexedImages,
  removeIndexedImagePath,
  startImageIndexScan,
  updateIndexedImagePath,
  type DiscoveredImage,
} from './image-index'

export const IMAGE_EXTENSIONS = new Set(['.avif', '.bmp', '.gif', '.jpeg', '.jpg', '.png', '.tif', '.tiff', '.webp'])
export type ImageScope = 'sandbox' | 'staged' | 'destination'
export type LocalImage = { id: string; name: string; scope: ImageScope; url: string; size: number; modifiedAt: string; historyKey: string }

const sourceFolderName = (process.env.IMAGE_SORTER_SOURCE_FOLDER || 'sandbox').trim()
if (!/^[A-Za-z0-9_-]+$/.test(sourceFolderName)) throw new Error('IMAGE_SORTER_SOURCE_FOLDER must be a single folder name')

const scopePaths: Record<ImageScope, string[]> = {
  sandbox: ['1_Source', sourceFolderName],
  staged: ['1_Source', 'staged'],
  destination: ['2_Destination'],
}

export function getSourceFolderName() {
  return sourceFolderName
}

export function projectRoot() {
  return path.resolve(/* turbopackIgnore: true */ process.env.IMAGE_SORTER_ROOT || path.resolve(process.cwd(), '../..'))
}

export function scopeRoot(scope: ImageScope) {
  return path.resolve(projectRoot(), ...scopePaths[scope])
}

export function isImageFile(name: string) {
  return IMAGE_EXTENSIONS.has(path.extname(name).toLowerCase())
}

export function isInside(root: string, candidate: string) {
  const relative = path.relative(root, candidate)
  return relative !== '' && !relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative)
}

export async function resolveImage(scope: ImageScope, id: string) {
  if (typeof id !== 'string' || !id || id.includes('\0')) throw new Error('Invalid image path')
  const root = await fs.realpath(scopeRoot(scope))
  const candidate = path.resolve(root, id)
  if (!isInside(root, candidate) || !isImageFile(candidate)) throw new Error('Image path is outside the allowed image folder')
  const actual = await fs.realpath(candidate)
  if (!isInside(root, actual)) throw new Error('Image symlinks are not allowed')
  const info = await fs.stat(actual)
  if (!info.isFile()) throw new Error('Not a regular file')
  return { root, path: actual, info }
}

async function walkImages(root: string): Promise<string[]> {
  const files: string[] = []
  const directories = [root]
  while (directories.length) {
    const current = directories.pop()!
    const entries = await fs.readdir(current, { withFileTypes: true })
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue
      const fullPath = path.join(current, entry.name)
      if (entry.isDirectory()) directories.push(fullPath)
      else if (entry.isFile() && isImageFile(entry.name)) files.push(fullPath)
    }
  }
  return files
}

const historyPath = () => path.join(projectRoot(), '0_Codebase', '.image-sorter-history.json')

export async function readDuplicateHistory(): Promise<string[]> {
  try {
    const data = JSON.parse(await fs.readFile(historyPath(), 'utf8')) as { keys?: unknown }
    return Array.isArray(data.keys) ? data.keys.filter((value): value is string => typeof value === 'string') : []
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
}

export async function markDuplicateHistory(scope: ImageScope, id: string) {
  await resolveImage(scope, id)
  const history = new Set(await readDuplicateHistory())
  history.add(`${scope}:${id}`)
  await fs.mkdir(path.dirname(historyPath()), { recursive: true })
  await fs.writeFile(historyPath(), JSON.stringify({ keys: [...history] }, null, 2), { mode: 0o600 })
}

export type DuplicatePair = { current: LocalImage; match: LocalImage; distance: number }

function toLocalImage(image: { id: string; name: string; scope: ImageScope; size: number; mtimeMs: number }): LocalImage {
  return {
    id: image.id,
    name: image.name,
    scope: image.scope,
    url: `/api/local-image?scope=${image.scope}&id=${encodeURIComponent(image.id)}`,
    size: image.size,
    modifiedAt: new Date(image.mtimeMs).toISOString(),
    historyKey: `${image.scope}:${image.id}`,
  }
}

export function getIndexedImages(scope: ImageScope, limit: number) {
  return listIndexedImages(scope, limit).map(toLocalImage)
}

export { countIndexedImages, getImageIndexStatus, startImageIndexScan } from './image-index'

export async function findDuplicatePair(current: LocalImage): Promise<DuplicatePair | undefined> {
  const root = await fs.realpath(scopeRoot(current.scope))
  const indexed = findIndexedDuplicate(path.resolve(root, current.id))
  return indexed ? { current, match: toLocalImage(indexed.image), distance: indexed.distance } : undefined
}

async function listDiscoveredImages(scope: ImageScope): Promise<DiscoveredImage[]> {
  const root = await fs.realpath(scopeRoot(scope))
  const paths = await walkImages(root)
  const discovered: DiscoveredImage[] = []
  for (let start = 0; start < paths.length; start += 64) {
    const batch = paths.slice(start, start + 64)
    const records = await Promise.all(batch.map(async (fullPath) => {
      const info = await fs.stat(fullPath)
      return {
        path: fullPath,
        scope,
        id: path.relative(root, fullPath).split(path.sep).join('/'),
        name: path.basename(fullPath),
        size: info.size,
        mtimeMs: info.mtimeMs,
        ctimeMs: info.ctimeMs,
      }
    }))
    discovered.push(...records)
  }
  return discovered
}

async function discoverAllImages() {
  const records = await Promise.all((['sandbox', 'staged', 'destination'] as const).map(listDiscoveredImages))
  return records.flat()
}

export function discoverAndIndexImages() {
  startImageIndexScan(discoverAllImages)
}

export async function validateImageFolders() {
  await Promise.all((['sandbox', 'staged', 'destination'] as const).map((scope) => fs.realpath(scopeRoot(scope))))
}

export async function ensureFolderWithin(scope: ImageScope, relativeFolder: string) {
  if (typeof relativeFolder !== 'string' || !relativeFolder || relativeFolder.includes('\0')) throw new Error('Folder name is required')
  const root = await fs.realpath(scopeRoot(scope))
  const destination = path.resolve(root, relativeFolder)
  if (destination === root || !isInside(root, destination)) throw new Error('Folder must stay inside the selected image folder')
  await fs.mkdir(destination, { recursive: true })
  const actual = await fs.realpath(destination)
  if (!isInside(root, actual)) throw new Error('Folder symlinks are not allowed')
  return actual
}

export async function listFolders(scope: ImageScope): Promise<string[]> {
  const root = await fs.realpath(scopeRoot(scope))
  const folders: string[] = []
  async function visit(current: string) {
    for (const entry of await fs.readdir(current, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || entry.isSymbolicLink() || !entry.isDirectory()) continue
      const fullPath = path.join(current, entry.name)
      folders.push(path.relative(root, fullPath).split(path.sep).join('/'))
      await visit(fullPath)
    }
  }
  await visit(root)
  return folders.sort((a, b) => a.localeCompare(b))
}

export async function moveImages(scope: ImageScope, ids: string[], targetScope: ImageScope, targetFolder = '') {
  const sources = await Promise.all(ids.map((id) => resolveImage(scope, id)))
  const root = await fs.realpath(scopeRoot(targetScope))
  const directory = targetFolder ? await ensureFolderWithin(targetScope, targetFolder) : root
  let targets: { source: string; destination: string; targetId: string }[]
  if (targetScope === 'destination') {
    const folderName = path.basename(directory)
    const escapedFolderName = folderName.replace(/[.*+?^${}()|[\\]\\]/g, '\\$&')
    const numberedName = new RegExp(`^${escapedFolderName}_(\\d+)(?:\\.[^.]+)?$`, 'i')
    const existingNames = await fs.readdir(directory)
    let nextNumber = existingNames.reduce((highest, name) => Math.max(highest, Number(numberedName.exec(name)?.[1] || 0)), 0) + 1
    targets = sources.map((source) => {
      const filename = `${folderName}_${nextNumber++}${path.extname(source.path)}`
      const destination = path.join(directory, filename)
      return { source: source.path, destination, targetId: path.relative(root, destination).split(path.sep).join('/') }
    })
  } else {
    targets = sources.map((source) => {
      const destination = path.join(directory, path.basename(source.path))
      return { source: source.path, destination, targetId: path.relative(root, destination).split(path.sep).join('/') }
    })
  }

  const targetNames = new Set<string>()
  for (const target of targets) {
    if (!isInside(root, target.destination)) throw new Error('Destination is outside the allowed folder')
    const name = path.basename(target.destination).toLowerCase()
    if (targetNames.has(name)) throw new Error(`The selection contains duplicate filenames: ${path.basename(target.destination)}`)
    targetNames.add(name)
  }
  await Promise.all(targets.map(async (target) => {
    try {
      await fs.access(target.destination)
      throw new Error(`A file named ${path.basename(target.destination)} already exists in the destination`)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
  }))
  const completed: typeof targets = []
  try {
    const results = await Promise.allSettled(targets.map(async (target) => {
      await fs.rename(target.source, target.destination)
      completed.push(target)
    }))
    const failed = results.find((result): result is PromiseRejectedResult => result.status === 'rejected')
    if (failed) throw failed.reason
  } catch (error) {
    await Promise.all(completed.map(({ source, destination }) => fs.rename(destination, source).catch(() => undefined)))
    throw error
  }
  await Promise.all(targets.map(async (target) => {
    try {
      const info = await fs.stat(target.destination)
      updateIndexedImagePath(target.source, {
        path: target.destination,
        scope: targetScope,
        id: target.targetId,
        name: path.basename(target.destination),
        size: info.size,
        mtimeMs: info.mtimeMs,
        ctimeMs: info.ctimeMs,
      })
    } catch {
      // The next index reconciliation can recover if the cache cannot be updated here.
    }
  }))
  return targets.map(({ destination }) => destination)
}

export async function deleteImage(scope: ImageScope, id: string) {
  const source = await resolveImage(scope, id)
  await fs.unlink(source.path)
  try {
    removeIndexedImagePath(source.path)
  } catch {
    // The next index reconciliation removes deleted files from the cache.
  }
}
