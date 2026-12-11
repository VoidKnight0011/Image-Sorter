import 'server-only'
import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { nextDestinationNumber } from './sort-utils'
import {
  findNextIndexedDuplicate,
  hasCompletedSourceIndexScan,
  countIndexedImages,
  prepareImageIndexScan,
  getImageIndexStatus as readImageIndexStatus,
  listIndexedImages,
  listFailedIndexedImages,
  removeIndexedImagePath,
  restoreStagedImagesToSource,
  updateIndexedImagePaths,
  requestImageIndexPause,
  requestImageIndexStop,
  startImageIndexScan,
  updateIndexedImagePath,
  type DiscoveredImage,
} from './image-index'

export const IMAGE_EXTENSIONS = new Set(['.avif', '.bmp', '.gif', '.jpeg', '.jpg', '.png', '.tif', '.tiff', '.webp'])
export type ImageScope = 'sandbox' | 'staged' | 'destination'
export type LocalImage = { id: string; name: string; scope: ImageScope; url: string; size: number; modifiedAt: string; historyKey: string }

const sourceFolderName = '1_Source'
const destinationFolderName = '2_Destination'

const scopePaths: Record<ImageScope, string[]> = {
  sandbox: [sourceFolderName],
  staged: [sourceFolderName],
  destination: [destinationFolderName],
}

export function getSourceFolderName() {
  return sourceFolderName
}

export function getDestinationFolderName() {
  return destinationFolderName
}

export function projectRoot() {
  return path.resolve(/* turbopackIgnore: true */ process.env.IMAGE_SORTER_ROOT || path.resolve(process.cwd(), '../..'))
}

export function scopeRoot(scope: ImageScope) {
  return path.resolve(projectRoot(), ...scopePaths[scope])
}

export async function resolveFolderWithin(scope: ImageScope, relativeFolder: string) {
  if (typeof relativeFolder !== 'string' || !relativeFolder || relativeFolder.includes('\0')) throw new Error('Choose a folder to scan')
  const root = await fs.realpath(scopeRoot(scope))
  if (relativeFolder === '.') return { root, path: root }
  if (path.isAbsolute(relativeFolder) || relativeFolder.includes('\\')) throw new Error('Choose a folder inside the selected image folder')
  const segments = relativeFolder.split('/')
  if (segments.some((segment) => !segment || segment === '.' || segment === '..')) throw new Error('Choose a valid folder')
  const candidate = path.resolve(root, ...segments)
  if (!isInside(root, candidate)) throw new Error('Choose a folder inside the selected image folder')
  const actual = await fs.realpath(candidate)
  if (!isInside(root, actual)) throw new Error('Folder symlinks are not allowed')
  const info = await fs.stat(actual)
  if (!info.isDirectory()) throw new Error('Choose an existing folder')
  return { root, path: actual }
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

async function walkImageTree(root: string, shouldPause: () => boolean = () => false) {
  const files: string[] = []
  const folders: string[] = []
  const pending = [root]
  while (pending.length && !shouldPause()) {
    const current = pending.pop()!
    let entries
    try {
      entries = await fs.readdir(current, { withFileTypes: true })
    } catch (error) {
      if (isMissingPath(error)) continue
      throw error
    }
    for (const entry of entries) {
      if (shouldPause()) break
      if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue
      const fullPath = path.join(current, entry.name)
      if (entry.isDirectory()) {
        pending.push(fullPath)
        folders.push(fullPath)
      } else if (entry.isFile() && isImageFile(entry.name)) {
        files.push(fullPath)
      }
    }
  }
  return { files, folders }
}

async function walkImages(root: string, shouldPause: () => boolean = () => false) {
  return (await walkImageTree(root, shouldPause)).files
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

export function getIndexedImages(scope: ImageScope, limit?: number) {
  return listIndexedImages(scope, limit).map(toLocalImage)
}

async function walkFolders(root: string) {
  const folders: string[] = []
  const pending = [root]
  while (pending.length) {
    const current = pending.pop()!
    let entries
    try {
      entries = await fs.readdir(current, { withFileTypes: true })
    } catch (error) {
      if (isMissingPath(error)) continue
      throw error
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.isSymbolicLink() || !entry.isDirectory()) continue
      const fullPath = path.join(current, entry.name)
      folders.push(fullPath)
      pending.push(fullPath)
    }
  }
  return folders
}

function isMissingPath(error: unknown) {
  const code = (error as NodeJS.ErrnoException | undefined)?.code
  return code === 'ENOENT' || code === 'ENOTDIR'
}

export async function markIndexedImageMissing(scope: ImageScope, id: string) {
  if (!id || id.includes('\0')) return
  try {
    const root = await fs.realpath(scopeRoot(scope))
    const candidate = path.resolve(root, id)
    if (!isInside(root, candidate) || !isImageFile(candidate)) return
    removeIndexedImagePath(candidate)
    const status = readImageIndexStatus()
    if (status.indexedScope === 'destination' && status.indexedFolder) discoverAndIndexSelectedDestinationFolder(status.indexedFolder, true)
    else if (status.indexedScope === 'source' && status.indexedFolder && status.indexedFolder !== '.') discoverAndIndexSelectedSourceFolder(status.indexedFolder, true)
    else discoverAndIndexSourceImages()
  } catch (error) {
    if (!isMissingPath(error)) throw error
  }
}

export async function getAvailableIndexedImages(scope: ImageScope, limit?: number) {
  return getIndexedImages(scope, limit)
}

export async function getSortImages(scope: 'sandbox' | 'destination', folder: string) {
  const images = await listDiscoveredImages(scope, () => false, folder)
  images.sort((left, right) => left.mtimeMs - right.mtimeMs || left.name.localeCompare(right.name, undefined, { sensitivity: 'base' }))
  return images.map(toLocalImage)
}

export { clearImageIndexForRebuild, countIndexedImages, getImageIndexStatus, listFailedIndexedImages, prepareImageIndexScan, requestImageIndexPause, requestImageIndexStop, startImageIndexScan } from './image-index'

export async function findNextDuplicatePair(indexedFolder = '.'): Promise<DuplicatePair | undefined> {
  const reviewedIds = (await readDuplicateHistory())
    .filter((key) => key.startsWith('destination:'))
    .map((key) => key.slice('destination:'.length))
  while (true) {
    const indexed = findNextIndexedDuplicate(indexedFolder, reviewedIds)
    if (!indexed) return undefined

    let missingImage = false
    for (const image of [indexed.current, indexed.match]) {
      try {
        await resolveImage('destination', image.id)
      } catch (error) {
        if (!isMissingPath(error)) throw error
        await markIndexedImageMissing('destination', image.id)
        missingImage = true
        break
      }
    }
    if (missingImage) continue

    return {
      current: toLocalImage(indexed.current),
      match: toLocalImage(indexed.match),
      distance: indexed.distance,
    }
  }
}

async function listDiscoveredImages(scope: ImageScope, shouldPause: () => boolean, indexedFolder = '.'): Promise<DiscoveredImage[]> {
  const root = await fs.realpath(scopeRoot(scope))
  const scanRoot = (await resolveFolderWithin(scope, indexedFolder)).path
  const paths = await walkImages(scanRoot, shouldPause)
  const discovered: DiscoveredImage[] = []
  for (let start = 0; start < paths.length && !shouldPause(); start += 64) {
    const batch = paths.slice(start, start + 64)
    const records = await Promise.all(batch.map(async (fullPath) => {
      try {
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
      } catch (error) {
        if (isMissingPath(error)) return undefined
        throw error
      }
    }))
    discovered.push(...records.filter((record): record is DiscoveredImage => Boolean(record)))
  }
  return discovered
}

async function discoverRawImages(shouldPause: () => boolean) {
  return listDiscoveredImages('sandbox', shouldPause, '.')
}

export function discoverAndIndexSourceImages(force = false) {
  startImageIndexScan(discoverRawImages, '.', force, 'source', scopeRoot('sandbox'))
}

export function discoverAndIndexSelectedSourceFolder(indexedFolder: string, force = false) {
  startImageIndexScan((shouldPause) => listDiscoveredImages('sandbox', shouldPause, indexedFolder), indexedFolder, force, 'source')
}

export async function normalizeDestinationImageNames(indexedFolder: string) {
  const { root, path: scanRoot } = await resolveFolderWithin('destination', indexedFolder)
  const files = await walkImages(scanRoot)
  const groups = new Map<string, string[]>()
  for (const file of files) {
    if (!isInside(root, file)) throw new Error('An image was outside the selected destination folder')
    const directory = path.dirname(file)
    const group = groups.get(directory) ?? []
    group.push(file)
    groups.set(directory, group)
  }

  const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })
  const moves: { source: string; destination: string; temporary: string }[] = []
  for (const [directory, group] of groups) {
    const folderName = path.basename(directory)
    const existingNames = await fs.readdir(directory)
    const sourceNames = new Set(group.map((file) => path.basename(file)))
    const targets = new Set<string>()
    const dated = await Promise.all(group.map(async (source) => {
      const info = await fs.stat(source, { bigint: true })
      if (info.birthtimeNs <= BigInt(0)) throw new Error(`Cannot renumber ${folderName}: creation date is unavailable for ${path.basename(source)}`)
      return { source, createdAt: info.birthtimeNs }
    }))
    const sorted = dated.sort((left, right) => {
      if (left.createdAt !== right.createdAt) return left.createdAt < right.createdAt ? -1 : 1
      return collator.compare(path.basename(left.source), path.basename(right.source)) || left.source.localeCompare(right.source)
    })

    sorted.forEach(({ source }, index) => {
      const filename = `${folderName}_${index + 1}${path.extname(source)}`
      const foldedFilename = filename.toLowerCase()
      if (targets.has(foldedFilename)) throw new Error(`The ${folderName} folder has image filenames that cannot be numbered safely`)
      targets.add(foldedFilename)
      const conflictingName = existingNames.find((name) => name.toLowerCase() === foldedFilename && !sourceNames.has(name))
      if (conflictingName) throw new Error(`Cannot renumber images because ${conflictingName} already exists in ${folderName}`)

      const destination = path.join(directory, filename)
      if (!isInside(root, destination)) throw new Error('A renamed image would be outside the selected destination folder')
      if (source !== destination) moves.push({ source, destination, temporary: path.join(directory, `.image-sorter-renumber-${randomUUID()}${path.extname(source)}`) })
    })
  }

  if (!moves.length) return 0

  const staged: typeof moves = []
  const completed: typeof moves = []
  const replacements = new Map(moves.map(({ source, destination }) => [path.relative(root, source).split(path.sep).join('/'), path.relative(root, destination).split(path.sep).join('/')]))
  let historyUpdated = false
  try {
    for (const move of moves) {
      await fs.rename(move.source, move.temporary)
      staged.push(move)
    }
    for (const move of moves) {
      await fs.rename(move.temporary, move.destination)
      completed.push(move)
    }

    const updates = await Promise.all(completed.map(async ({ source, destination }) => {
      const info = await fs.stat(destination)
      return {
        sourcePath: source,
        destination: {
          path: destination,
          scope: 'destination' as const,
          id: path.relative(root, destination).split(path.sep).join('/'),
          name: path.basename(destination),
          size: info.size,
          mtimeMs: info.mtimeMs,
          ctimeMs: info.ctimeMs,
        },
      }
    }))
    await updateDuplicateHistoryPaths(replacements, 'destination')
    historyUpdated = true
    updateIndexedImagePaths(updates)
    return completed.length
  } catch (error) {
    if (historyUpdated) await updateDuplicateHistoryPaths(new Map([...replacements].map(([from, to]) => [to, from])), 'destination').catch(() => undefined)
    for (const move of [...completed].reverse()) await fs.rename(move.destination, move.temporary).catch(() => undefined)
    for (const move of [...staged].reverse()) await fs.rename(move.temporary, move.source).catch(() => undefined)
    throw error
  }
}

export function discoverAndIndexSelectedDestinationFolder(indexedFolder: string, force = false, renumberAfterScan = false, deepRefresh = false) {
  const afterComplete = renumberAfterScan ? () => normalizeDestinationImageNames(indexedFolder) : undefined
  startImageIndexScan((shouldPause) => listDiscoveredImages('destination', shouldPause, indexedFolder), indexedFolder, force, 'destination', '', afterComplete, deepRefresh)
}

export function ensureSourceIndexScan() {
  restoreStagedImagesToSource()
  if (!hasCompletedSourceIndexScan(scopeRoot('sandbox'))) discoverAndIndexSourceImages()
}

export async function validateImageFolders() {
  await Promise.all((['sandbox', 'destination'] as const).map((scope) => fs.realpath(scopeRoot(scope))))
}

export async function getFolderOverview() {
  const [sourceRoot, destinationRoot] = await Promise.all([
    fs.realpath(scopeRoot('sandbox')),
    fs.realpath(scopeRoot('destination')),
  ])
  const [sourceFolderPaths, destinationFolderPaths] = await Promise.all([
    walkFolders(sourceRoot),
    walkFolders(destinationRoot),
  ])
  const indexedCounts = countIndexedImages()
  const counts = {
    sandbox: indexedCounts.sandbox + indexedCounts.staged,
    staged: 0,
    destination: indexedCounts.destination,
  }
  const sourceFolders = sourceFolderPaths
    .map((fullPath) => path.relative(sourceRoot, fullPath).split(path.sep).join('/'))
    .sort((a, b) => a.localeCompare(b))
  const destinationFolderEntries: { path: string; modifiedAt: number }[] = []
  for (let start = 0; start < destinationFolderPaths.length; start += 64) {
    const entries = await Promise.all(destinationFolderPaths.slice(start, start + 64).map(async (fullPath) => {
      try {
        const info = await fs.stat(fullPath)
        return { path: path.relative(destinationRoot, fullPath).split(path.sep).join('/'), modifiedAt: info.mtimeMs }
      } catch (error) {
        if (isMissingPath(error)) return undefined
        throw error
      }
    }))
    destinationFolderEntries.push(...entries.filter((entry): entry is { path: string; modifiedAt: number } => Boolean(entry)))
  }
  const destinationFolders = destinationFolderEntries.map((entry) => entry.path).sort((a, b) => a.localeCompare(b))
  const folderModifiedAt = Object.fromEntries(destinationFolderEntries.map((entry) => [entry.path, entry.modifiedAt]))
  return { counts, sourceFolders, destinationFolders, folders: destinationFolders, folderModifiedAt }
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

export async function deleteEmptyFolderWithin(scope: ImageScope, relativeFolder: string) {
  if (typeof relativeFolder !== 'string' || !relativeFolder || relativeFolder.includes('\0')) throw new Error('Choose a subfolder to delete')
  const root = await fs.realpath(scopeRoot(scope))
  const destination = path.resolve(root, relativeFolder)
  if (destination === root || !isInside(root, destination)) throw new Error('Folder must stay inside the selected image folder')
  const actual = await fs.realpath(destination)
  if (!isInside(root, actual)) throw new Error('Folder symlinks are not allowed')
  try {
    await fs.rmdir(actual)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOTEMPTY' || code === 'EEXIST') throw new Error('Only empty folders can be deleted. Move or remove the folder contents first.')
    throw error
  }
}

export async function listFolders(scope: ImageScope): Promise<string[]> {
  const root = await fs.realpath(scopeRoot(scope))
  const folders = await walkFolders(root)
  return folders
    .map((fullPath) => path.relative(root, fullPath).split(path.sep).join('/'))
    .sort((a, b) => a.localeCompare(b))
}

export async function moveImages(scope: ImageScope, ids: string[], targetScope: ImageScope, targetFolder = '') {
  const sources = await Promise.all(ids.map((id) => resolveImage(scope, id)))
  const root = await fs.realpath(scopeRoot(targetScope))
  const directory = targetFolder ? await ensureFolderWithin(targetScope, targetFolder) : root
  let targets: { source: string; destination: string; targetId: string }[]
  if (targetScope === 'destination') {
    const folderName = path.basename(directory)
    const existingNames = await fs.readdir(directory)
    let nextNumber = nextDestinationNumber(folderName, existingNames)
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
    await updateDuplicateHistoryPaths(new Map(ids.map((id, index) => [id, targets[index].targetId])), scope, targetScope)
  } catch (error) {
    await Promise.all(completed.map(({ source, destination }) => fs.rename(destination, source).catch(() => undefined)))
    throw error
  }
  if (targetScope === 'sandbox') {
    await Promise.all(targets.map(async (target) => {
      try {
        const info = await fs.stat(target.destination)
        updateIndexedImagePath(target.source, {
          path: target.destination,
          scope: 'sandbox',
          id: target.targetId,
          name: path.basename(target.destination),
          size: info.size,
          mtimeMs: info.mtimeMs,
          ctimeMs: info.ctimeMs,
        })
      } catch {
        // The next raw-folder reconciliation can recover if the cache cannot be updated here.
      }
    }))
  } else {
    await Promise.all(targets.map(({ source }) => removeIndexedImagePath(source)))
  }
  return targets.map(({ destination }) => destination)
}

export async function renumberSourceFolderImages(indexedFolder: string) {
  const { root, path: scanRoot } = await resolveFolderWithin('sandbox', indexedFolder)
  const paths = await walkImages(scanRoot)
  const files = await Promise.all(paths.map(async (source) => {
    const info = await fs.stat(source)
    return {
      source,
      id: path.relative(root, source).split(path.sep).join('/'),
      extension: path.extname(source),
      addedAt: info.birthtimeMs > 0 ? info.birthtimeMs : info.ctimeMs,
      info,
    }
  }))
  files.sort((a, b) => a.addedAt - b.addedAt || a.source.localeCompare(b.source))
  const folderName = path.basename(scanRoot)
  const sourcePaths = new Set(files.map((file) => path.resolve(file.source)))
  const targets = files.map((file, index) => ({
    ...file,
    destination: path.join(path.dirname(file.source), `${folderName}_${index + 1}${file.extension}`),
    temporary: path.join(path.dirname(file.source), `.image-sorter-${randomUUID()}-${index}.tmp`),
  }))

  for (const target of targets) {
    try {
      await fs.access(target.destination)
      if (!sourcePaths.has(path.resolve(target.destination))) throw new Error(`Cannot renumber images because ${path.basename(target.destination)} already exists`)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
  }

  const moved: { source: string; currentPath: string; indexedPath: string }[] = []
  const movedBySource = new Map<string, (typeof moved)[number]>()
  const updateIndexPath = async (from: string, to: string) => {
    const info = await fs.stat(to)
    updateIndexedImagePath(from, {
      path: to,
      scope: 'sandbox',
      id: path.relative(root, to).split(path.sep).join('/'),
      name: path.basename(to),
      size: info.size,
      mtimeMs: info.mtimeMs,
      ctimeMs: info.ctimeMs,
    })
  }

  try {
    for (const target of targets) {
      await fs.rename(target.source, target.temporary)
      const record = { source: target.source, currentPath: target.temporary, indexedPath: target.source }
      moved.push(record)
      movedBySource.set(target.source, record)
      await updateIndexPath(target.source, target.temporary)
      record.indexedPath = target.temporary
    }
    for (const target of targets) {
      const record = movedBySource.get(target.source)!
      await fs.rename(target.temporary, target.destination)
      record.currentPath = target.destination
      await updateIndexPath(target.temporary, target.destination)
      record.indexedPath = target.destination
    }
    const replacements = new Map(targets.map((target) => [target.id, path.relative(root, target.destination).split(path.sep).join('/')]))
    await updateDuplicateHistoryPaths(replacements)
  } catch (error) {
    for (const record of [...moved].reverse()) {
      try {
        if (record.currentPath !== record.source) await fs.rename(record.currentPath, record.source)
        if (record.indexedPath !== record.source) await updateIndexPath(record.indexedPath, record.source)
      } catch {
        // Keep rolling back other image paths if one restore fails.
      }
    }
    throw error
  }

  return { renamed: targets.length }
}

async function updateDuplicateHistoryPaths(replacements: Map<string, string>, fromScope: ImageScope = 'sandbox', toScope: ImageScope = fromScope) {
  if (!replacements.size) return
  const history = await readDuplicateHistory()
  const fromPrefix = `${fromScope}:`
  const toPrefix = `${toScope}:`
  let changed = false
  const keys = history.map((key) => {
    if (!key.startsWith(fromPrefix)) return key
    const id = key.slice(fromPrefix.length)
    const replacement = replacements.get(id)
    if (!replacement) return key
    changed = true
    return `${toPrefix}${replacement}`
  })
  if (!changed) return
  await fs.mkdir(path.dirname(historyPath()), { recursive: true })
  const temporary = `${historyPath()}.${randomUUID()}.tmp`
  try {
    await fs.writeFile(temporary, JSON.stringify({ keys }, null, 2), { mode: 0o600 })
    await fs.rename(temporary, historyPath())
  } finally {
    await fs.unlink(temporary).catch(() => undefined)
  }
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
