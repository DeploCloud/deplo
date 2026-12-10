import {
  BRAND_IMAGES,
  readBrandImage,
  type BrandImage,
} from "@/lib/data/branding/store";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Public on purpose: the login and the emails show the brand before any session (ADR-0056).
export async function GET(
  request: Request,
  ctx: RouteContext<"/api/brand/[image]">,
) {
  const { image } = await ctx.params;
  if (!(BRAND_IMAGES as readonly string[]).includes(image))
    return new Response(null, { status: 404 });
  const found = await readBrandImage(image as BrandImage).catch(() => null);
  if (!found) return new Response(null, { status: 404 });
  const current = new URL(request.url).searchParams.get("v") === found.version;
  return new Response(new Uint8Array(found.bytes), {
    headers: {
      "Content-Type": found.type,
      "Content-Length": String(found.bytes.length),
      // The URL changes with the image; an old one still answers, but is never kept.
      "Cache-Control": current
        ? "public, max-age=31536000, immutable"
        : "public, no-cache",
      "X-Content-Type-Options": "nosniff",
      // An SVG opened on its own must not run on the panel's origin.
      "Content-Security-Policy":
        "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    },
  });
}
