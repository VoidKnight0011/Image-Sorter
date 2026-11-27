import { NextResponse } from 'next/server'
import {
  getFolderOverview,
  findNextDuplicatePair,
  getImageIndexStatus,
  ensureSourceIndexScan,
  listFailedIndexedImages,
  getAvailableIndexedImages,
  getSourceFolderName,
  getDestinationFolderName,
  readDuplicateHistory,
  validateImageFolders,
} from '@/lib/local-image-sorter'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  try {
    const mode = new URL(request.url).searchParams.get('mode')
    const duplicatesMode = mode === 'duplicates'
    await validateImageFolders()
    if (!duplicatesMode) ensureSourceIndexScan()

    const [sandbox, folderOverview, historyKeys] = await Promise.all([
      duplicatesMode ? Promise.resolve([]) : getAvailableIndexedImages('sandbox'),
      getFolderOverview(),
      readDuplicateHistory(),
    ])
    const { counts, folders } = folderOverview
    const index = getImageIndexStatus()
    const duplicatePair = index.status === 'ready' && index.indexedScope === 'destination' && index.indexedFolder
      ? await findNextDuplicatePair(index.indexedFolder)
      : undefined

    return NextResponse.json({
      ready: true,
      sandbox,
      counts,
      folders,
      sourceFolders: folderOverview.sourceFolders,
      destinationFolders: folderOverview.destinationFolders,
      historyKeys,
      unreadableImages: index.indexedScope === 'destination' && index.indexedFolder ? listFailedIndexedImages(['destination'], index.indexedFolder) : [],
      duplicatePairs: duplicatePair ? [duplicatePair] : [],
      index,
      sourceFolder: getSourceFolderName(),
      destinationFolder: getDestinationFolderName(),
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not read local image folders'
    return NextResponse.json({ ready: false, error: message }, { status: 503 })
  }
}
