import { NextResponse } from 'next/server'
import { clearImageIndexForRebuild, discoverAndIndexSelectedDestinationFolder, discoverAndIndexSelectedSourceFolder, discoverAndIndexSourceImages, getImageIndexStatus, prepareImageIndexScan, requestImageIndexPause, requestImageIndexStop, resolveFolderWithin } from '@/lib/local-image-sorter'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null)
    if (body?.action === 'pause') {
      if (!requestImageIndexPause()) return NextResponse.json({ error: 'The image index is not currently being built' }, { status: 409 })
      return NextResponse.json(getImageIndexStatus(), { status: 202 })
    }
    if (body?.action === 'stop') {
      if (!requestImageIndexStop()) return NextResponse.json({ error: 'The image index is not currently being built' }, { status: 409 })
      return NextResponse.json(getImageIndexStatus(), { status: 202 })
    }
    if (body?.action === 'resume') {
      const status = getImageIndexStatus()
      if (status.status !== 'paused' && status.status !== 'stopped') return NextResponse.json({ error: 'The image index is not paused or stopped' }, { status: 409 })
      if (!status.indexedFolder) return NextResponse.json({ error: 'Choose a folder before scanning' }, { status: 400 })
      if (status.indexedScope === 'destination') {
        await resolveFolderWithin('destination', status.indexedFolder)
        discoverAndIndexSelectedDestinationFolder(status.indexedFolder, true, true)
      } else if (status.indexedScope === 'source' && status.indexedFolder !== '.') {
        await resolveFolderWithin('sandbox', status.indexedFolder)
        discoverAndIndexSelectedSourceFolder(status.indexedFolder, true)
      } else {
        discoverAndIndexSourceImages(true)
      }
      return NextResponse.json(getImageIndexStatus(), { status: 202 })
    }
    if (body?.action === 'scan') {
      if (typeof body.folder !== 'string') return NextResponse.json({ error: 'Choose a destination folder to scan' }, { status: 400 })
      await resolveFolderWithin('destination', body.folder)
      if (!prepareImageIndexScan(body.folder, 'destination')) return NextResponse.json({ error: 'The image index is already being built' }, { status: 409 })
      discoverAndIndexSelectedDestinationFolder(body.folder, true, true, true)
      return NextResponse.json(getImageIndexStatus(), { status: 202 })
    }
    if (body?.action !== 'rebuild') return NextResponse.json({ error: 'Choose a destination folder to scan' }, { status: 400 })
    const indexedFolder = typeof body.folder === 'string' ? body.folder : getImageIndexStatus().indexedFolder
    if (!indexedFolder) return NextResponse.json({ error: 'Choose a destination folder to scan' }, { status: 400 })
    await resolveFolderWithin('destination', indexedFolder)
    if (!clearImageIndexForRebuild(indexedFolder, 'destination')) return NextResponse.json({ error: 'The image index is already being built' }, { status: 409 })
    discoverAndIndexSelectedDestinationFolder(indexedFolder, true, true)
    return NextResponse.json(getImageIndexStatus(), { status: 202 })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not scan the selected destination folder'
    return NextResponse.json({ error: message }, { status: 503 })
  }
}

export async function GET() {
  return NextResponse.json(getImageIndexStatus())
}
