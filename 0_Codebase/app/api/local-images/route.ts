import { NextResponse } from 'next/server'
import {
  getFolderOverview,
  findNextDuplicatePair,
  getImageIndexStatus,
  ensureSourceIndexScan,
  listFailedIndexedImages,
  getSortImages,
  getSourceFolderName,
  getDestinationFolderName,
  readDuplicateHistory,
  validateImageFolders,
} from '@/lib/local-image-sorter'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  try {
    const searchParams = new URL(request.url).searchParams
    const duplicatesMode = searchParams.get('mode') === 'duplicates'
    const sortScope = searchParams.get('scope') === 'destination' ? 'destination' : 'sandbox'
    const sortFolder = searchParams.get('folder') || '.'
    await validateImageFolders()
    if (!duplicatesMode) ensureSourceIndexScan()

    const [sortImages, folderOverview, historyKeys] = await Promise.all([
      duplicatesMode ? Promise.resolve([]) : getSortImages(sortScope, sortFolder),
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
      sortImages,
      counts,
      folders,
      sourceFolders: folderOverview.sourceFolders,
      destinationFolders: folderOverview.destinationFolders,
      folderModifiedAt: folderOverview.folderModifiedAt,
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
