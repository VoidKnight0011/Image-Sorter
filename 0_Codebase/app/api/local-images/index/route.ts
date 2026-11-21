import { NextResponse } from 'next/server'
import { discoverAndIndexImages, getImageIndexStatus, validateImageFolders } from '@/lib/local-image-sorter'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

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
