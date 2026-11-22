import { NextRequest, NextResponse } from 'next/server'
import { markIndexedImageMissing, resolveImage, type ImageScope } from '@/lib/local-image-sorter'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const scopes = new Set<ImageScope>(['sandbox', 'staged', 'destination'])

export async function GET(request: NextRequest) {
  const scope = request.nextUrl.searchParams.get('scope') as ImageScope | null
  const id = request.nextUrl.searchParams.get('id')
  if (!scope || !scopes.has(scope) || !id) return NextResponse.json({ error: 'Invalid image request' }, { status: 400 })
  try {
    const file = await resolveImage(scope, id)
    const fileBuffer = await import('node:fs/promises').then(({ readFile }) => readFile(file.path))
    return new NextResponse(new Uint8Array(fileBuffer), {
      headers: { 'Content-Type': contentType(file.path), 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
    })
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | undefined)?.code
    if ((code === 'ENOENT' || code === 'ENOTDIR') && scope && id) {
      await markIndexedImageMissing(scope, id).catch(() => undefined)
    }
    return NextResponse.json({ error: 'Image not found' }, { status: 404 })
  }
}

function contentType(filePath: string) {
  const extension = filePath.split('.').pop()?.toLowerCase()
  const types: Record<string, string> = { avif: 'image/avif', bmp: 'image/bmp', gif: 'image/gif', jpeg: 'image/jpeg', jpg: 'image/jpeg', png: 'image/png', tif: 'image/tiff', tiff: 'image/tiff', webp: 'image/webp' }
  return types[extension ?? ''] ?? 'application/octet-stream'
}
