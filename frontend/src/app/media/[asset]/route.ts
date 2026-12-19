import { NextRequest, NextResponse } from 'next/server';
import sharp from 'sharp';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest, context: { params: Promise<{ asset: string }> }) {
  const { asset } = await context.params;
  const product = /^(product-[a-f0-9]{24})(?:-(320|400|560|800)w)?$/.exec(asset);
  if (!['hero', 'categories', 'brand'].includes(asset) && !product)
    return new NextResponse(null, { status: 404 });
  const name = product?.[1] ?? asset;
  const width = Number(product?.[2]) || 0;
  try {
    const base = process.env.BACKEND_URL ?? 'http://127.0.0.1:4000';
    const response = await fetch(`${base}/api/v1/media/${name}`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok)
      return new NextResponse(null, {
        status: response.status,
        headers: { 'Cache-Control': 'no-store' },
      });
    const { data } = await response.json();
    const location = new URL(data.url);
    if (location.protocol !== 'https:' || !/^[a-f0-9]{64}$/.test(data.sha256))
      throw new Error('Invalid image location.');
    const etag = width ? `"${data.sha256}-thumb-v1-${width}"` : `"${data.sha256}"`;
    const headers = {
      'Cache-Control': 'public, max-age=300',
      'Vercel-CDN-Cache-Control':
        'public, s-maxage=900, stale-while-revalidate=60, stale-if-error=3600',
      ETag: etag,
      'X-Image-Source': 'object-storage',
      'X-Content-Type-Options': 'nosniff',
    };
    if (request.headers.get('if-none-match') === etag)
      return new NextResponse(null, { status: 304, headers });
    // A stable same-origin URL also keeps temporary S3 signatures out of browser URLs.
    const cloud = await fetch(location, {
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(20000),
    });
    if (!cloud.ok || cloud.headers.get('content-type') !== 'image/webp')
      throw new Error('Cloud image unavailable.');
    const imageHeaders = { ...headers, 'Content-Type': 'image/webp' };
    if (width) {
      const thumbnail = await sharp(await cloud.arrayBuffer(), { limitInputPixels: 20_000_000 })
        .resize({ width, withoutEnlargement: true })
        .webp({ quality: 79 })
        .toBuffer();
      return new NextResponse(new Uint8Array(thumbnail), { headers: imageHeaders });
    }
    return new NextResponse(cloud.body, { headers: imageHeaders });
  } catch {
    return new NextResponse(null, { status: 502, headers: { 'Cache-Control': 'no-store' } });
  }
}
