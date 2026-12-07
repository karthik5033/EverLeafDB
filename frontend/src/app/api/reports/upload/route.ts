import dns from "node:dns/promises";
import net from "node:net";
import { NextRequest, NextResponse } from "next/server";
import { MAX_FILE_SIZE_BYTES, prepareUploadedImage } from "@/lib/storage";
import { isPostgresEnabled } from "@/lib/pg/pool";
import {
  imageUrl,
  parseDeviceCaptureFromForm,
  resolveCaptureProvenance,
  storeImageBlob,
} from "@/lib/pg/images";
import { exifFromForm, readExifGps } from "@/lib/exif-gps";

// Citizen evidence photos: accepts a file ("file") or a public image link ("url"),
// verifies + re-encodes the bytes, and stores them in PostgreSQL image_blobs.

function isPrivateAddress(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  const v6 = ip.toLowerCase();
  if (v6.startsWith("::ffff:")) return isPrivateAddress(v6.slice(7));
  return v6 === "::1" || v6 === "::" || v6.startsWith("fc") || v6.startsWith("fd") || v6.startsWith("fe80");
}

// Blocks SSRF: only public http(s) hosts, re-checked on every redirect hop.
// shortcut: DNS is resolved separately from fetch (rebinding window), fine for a demo app; pin the IP if exposed publicly.
async function assertPublicUrl(raw: string): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("That is not a valid URL.");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("Only http(s) image links are allowed.");
  const addrs = await dns.lookup(url.hostname, { all: true }).catch(() => []);
  if (addrs.length === 0) throw new Error("Could not resolve the image host.");
  if (addrs.some((a) => isPrivateAddress(a.address))) throw new Error("Image links to private or local addresses are not allowed.");
  return url;
}

async function downloadImage(raw: string): Promise<{ bytes: Buffer; mime: string }> {
  let url = await assertPublicUrl(raw);
  for (let hop = 0; hop < 4; hop++) {
    const res = await fetch(url, {
      redirect: "manual",
      signal: AbortSignal.timeout(15000),
      headers: { "User-Agent": "EverLeafDB/1.0", Accept: "image/*" },
    });
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      url = await assertPublicUrl(new URL(res.headers.get("location")!, url).toString());
      continue;
    }
    if (!res.ok || !res.body) throw new Error(`Image host responded with HTTP ${res.status}.`);

    const chunks: Uint8Array[] = [];
    let total = 0;
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      total += chunk.length;
      if (total > MAX_FILE_SIZE_BYTES) throw new Error("Image exceeds maximum 10MB file size limit.");
      chunks.push(chunk);
    }
    const mime = (res.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    return { bytes: Buffer.concat(chunks), mime };
  }
  throw new Error("Too many redirects while fetching the image.");
}

export async function POST(request: NextRequest) {
  if (!isPostgresEnabled()) {
    return NextResponse.json({ success: false, error: "Image storage requires PostgreSQL." }, { status: 503 });
  }
  try {
    const contentType = request.headers.get("content-type") || "";
    let bytes: Buffer;
    let mime: string;
    let source: "file" | "url";
    let deviceCapture: { lat: number; lng: number; accuracyM: number | null } | null = null;
    let clientExif: ReturnType<typeof exifFromForm> = null;

    if (contentType.toLowerCase().includes("multipart/form-data")) {
      const formData = await request.formData();
      const file = formData.get("file");
      if (!(file instanceof File)) {
        return NextResponse.json({ success: false, error: "No image file provided." }, { status: 400 });
      }
      if (file.size > MAX_FILE_SIZE_BYTES) {
        return NextResponse.json({ success: false, error: "Image exceeds maximum 10MB file size limit." }, { status: 413 });
      }
      const parsedDevice = parseDeviceCaptureFromForm(formData);
      if (!parsedDevice.ok) {
        return NextResponse.json({ success: false, error: parsedDevice.error }, { status: 400 });
      }
      deviceCapture = parsedDevice.device;
      clientExif = exifFromForm(formData);
      bytes = Buffer.from(await file.arrayBuffer());
      mime = file.type.toLowerCase();
      source = "file";
    } else {
      const body = await request.json().catch(() => null);
      const link = typeof body?.url === "string" ? body.url.trim() : "";
      if (!link) {
        return NextResponse.json({ success: false, error: "Provide an image file or an image URL." }, { status: 400 });
      }
      ({ bytes, mime } = await downloadImage(link));
      source = "url";
    }

    const exifGps = readExifGps(new Uint8Array(bytes)) ?? clientExif;
    const capture = resolveCaptureProvenance(exifGps, deviceCapture);

    // Hosts often send a generic content-type; the signature check in prepareUploadedImage is what matters.
    const img = await prepareUploadedImage(bytes, mime.startsWith("image/") ? mime : "image/jpeg");
    const { blobId, deduplicated } = await storeImageBlob(img.cleanBuffer, img.mimeType, img.sha256Hash, null, undefined, capture);

    return NextResponse.json({
      success: true,
      url: imageUrl(blobId),
      blob_id: blobId,
      source,
      deduplicated,
      mime_type: img.mimeType,
      size_kb: Math.max(1, Math.round(img.cleanBuffer.length / 1024)),
      exif_gps: exifGps,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Failed to upload image.";
    return NextResponse.json({ success: false, error: message }, { status: 400 });
  }
}
