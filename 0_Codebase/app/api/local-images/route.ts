import { NextResponse } from 'next/server'
import {
  getFolderOverview,
  discoverAndIndexImages,
  findDuplicatePair,
  getImageIndexStatus,
  listFailedIndexedImages,
  getAvailableIndexedImages,
  getSourceFolderName,
  readDuplicateHistory,
  validateImageFolders,
} from '@/lib/local-image-sorter'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    await validateImageFolders()
    discoverAndIndexImages()

    const [sandbox, folderOverview, historyKeys] = await Promise.all([
      getAvailableIndexedImages('sandbox', 1),
      getFolderOverview(),
      readDuplicateHistory(),
    ])
    const { staged, counts, folders } = folderOverview
    const index = getImageIndexStatus()
    const nextDuplicate = sandbox[0]
    const duplicatePair = index.status === 'ready' && nextDuplicate
      ? await findDuplicatePair(nextDuplicate)
      : undefined

    return NextResponse.json({
      ready: true,
      sandbox,
      staged,
      counts,
      folders,
      historyKeys,
      unreadableImages: listFailedIndexedImages(),
      duplicatePairs: duplicatePair ? [duplicatePair] : [],
      index,
      sourceFolder: getSourceFolderName(),
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not read local image folders'
    return NextResponse.json({ ready: false, error: message }, { status: 503 })
  }
}
