import { NextResponse } from 'next/server'
import { clearImageIndexForRebuild, discoverAndIndexImages, getImageIndexStatus, requestImageIndexPause, validateImageFolders } from '@/lib/local-image-sorter'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null)
    if (body?.action === 'pause') {
      if (!requestImageIndexPause()) return NextResponse.json({ error: 'The image index is not currently being built' }, { status: 409 })
      return NextResponse.json(getImageIndexStatus(), { status: 202 })
    }
    if (body?.action === 'resume') {
      if (getImageIndexStatus().status !== 'paused') return NextResponse.json({ error: 'The image index is not paused' }, { status: 409 })
      await validateImageFolders()
      discoverAndIndexImages(true)
      return NextResponse.json(getImageIndexStatus(), { status: 202 })
    }
    if (body?.action !== 'rebuild') return NextResponse.json({ error: 'A full rebuild action is required' }, { status: 400 })
    await validateImageFolders()
    if (!clearImageIndexForRebuild()) return NextResponse.json({ error: 'The image index is already being built' }, { status: 409 })
    discoverAndIndexImages(true)
    return NextResponse.json(getImageIndexStatus(), { status: 202 })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not scan local image folders'
    return NextResponse.json({ error: message }, { status: 503 })
  }
}

export async function GET() {
  try {
    await validateImageFolders()
    discoverAndIndexImages()
    return NextResponse.json(getImageIndexStatus())
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not scan local image folders'
    return NextResponse.json({ status: 'error', processed: 0, total: 0, failed: 0, percent: 0, error: message }, { status: 503 })
  }
}
