import { NextResponse } from 'next/server'
import {
  countIndexedImages,
  discoverAndIndexImages,
  findDuplicatePair,
  getImageIndexStatus,
  getIndexedImages,
  getSourceFolderName,
  listFolders,
  readDuplicateHistory,
  validateImageFolders,
} from '@/lib/local-image-sorter'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    await validateImageFolders()
    discoverAndIndexImages()

    const [sandbox, staged, counts, folders, historyKeys] = await Promise.all([
      Promise.resolve(getIndexedImages('sandbox', 1)),
      Promise.resolve(getIndexedImages('staged', 5)),
      Promise.resolve(countIndexedImages()),
      listFolders('destination'),
      readDuplicateHistory(),
    ])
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
      duplicatePairs: duplicatePair ? [duplicatePair] : [],
      index,
      sourceFolder: getSourceFolderName(),
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not read local image folders'
    return NextResponse.json({ ready: false, error: message }, { status: 503 })
  }
}
