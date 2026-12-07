import { NextRequest, NextResponse } from "next/server";
import { saveUploadedImage, prepareUploadedImage, ALLOWED_MIME_TYPES, MAX_FILE_SIZE_BYTES } from "@/lib/storage";
import { requireStaffAuth } from "@/lib/request-auth";
import { isPostgresEnabled } from "@/lib/pg/pool";
import {
  storeImageBlob,
  imageUrl,
  parseDeviceCaptureFromForm,
  resolveCaptureProvenance,
} from "@/lib/pg/images";
import { exifFromForm, readExifGps } from "@/lib/exif-gps";

const NO_VECTOR = {
  available: false,
  reason: "No real aligned CLIP embedding model is configured; visual similarity vectorization is unavailable."
};

// Allow up to 10MB image + 256KB multipart framing overhead
export const MAX_MULTIPART_BODY_BYTES = MAX_FILE_SIZE_BYTES + 256 * 1024;

export async function readBoundedBody(
  request: NextRequest,
  maxBytes: number
): Promise<Buffer> {
  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader) {
    const contentLength = Number(contentLengthHeader);
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      throw new PayloadTooLargeError(
        `Request body (${(contentLength / (1024 * 1024)).toFixed(2)}MB) exceeds maximum allowed limit.`
      );
    }
  }

  if (!request.body) {
    return Buffer.alloc(0);
  }

  const reader = request.body.getReader();
  const chunks: Buffer[] = [];
  let totalBytes = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel();
        throw new PayloadTooLargeError(
          `Request body exceeded maximum ${(maxBytes / (1024 * 1024)).toFixed(2)}MB limit during upload.`
        );
      }
      chunks.push(Buffer.from(value));
    }
  }

  return Buffer.concat(chunks, totalBytes);
}

class PayloadTooLargeError extends Error {}

export async function POST(request: NextRequest) {
  const auth = requireStaffAuth(request, ["admin", "supervisor", "field_inspector"]);
  if (!auth.ok) {
    return auth.response;
  }

  try {
    const contentType = request.headers.get("content-type") || "";
    if (!contentType.toLowerCase().includes("multipart/form-data")) {
      return NextResponse.json(
        { success: false, error: "Content-Type must be multipart/form-data." },
        { status: 400 }
      );
    }

    // Enforce hard request-body size limit before multipart parsing
    const boundedBody = await readBoundedBody(request, MAX_MULTIPART_BODY_BYTES);
    const boundedRequest = new Response(new Uint8Array(boundedBody), {
      headers: { "content-type": contentType }
    });
    const formData = await boundedRequest.formData();
    const file = formData.get("file") as File | null;

    if (!file) {
      return NextResponse.json(
        { success: false, error: "No image file provided in form data." },
        { status: 400 }
      );
    }

    if (!ALLOWED_MIME_TYPES.has(file.type.toLowerCase())) {
      return NextResponse.json(
        {
          success: false,
          error: `Unsupported MIME type: '${file.type}'. Allowed types: image/jpeg, image/png, image/webp.`
        },
        { status: 415 }
      );
    }

    if (file.size > MAX_FILE_SIZE_BYTES) {
      return NextResponse.json(
        {
          success: false,
          error: `File size ${(file.size / (1024 * 1024)).toFixed(2)}MB exceeds maximum 10MB limit.`
        },
        { status: 413 }
      );
    }

    const parsedDevice = parseDeviceCaptureFromForm(formData);
    if (!parsedDevice.ok) {
      return NextResponse.json({ success: false, error: parsedDevice.error }, { status: 400 });
    }

    const rawBuffer = Buffer.from(await file.arrayBuffer());
    const exifGps = readExifGps(new Uint8Array(rawBuffer)) ?? exifFromForm(formData);
    const capture = resolveCaptureProvenance(exifGps, parsedDevice.device);

    if (isPostgresEnabled()) {
      // Bytes go into PostgreSQL (image_blobs); the app serves them back from /api/images/<blob_id>.
      const img = await prepareUploadedImage(rawBuffer, file.type);
      const { blobId, deduplicated } = await storeImageBlob(
        img.cleanBuffer,
        img.mimeType,
        img.sha256Hash,
        auth.userId,
        undefined,
        capture
      );
      return NextResponse.json({
        success: true,
        data_source: "postgres",
        message: deduplicated
          ? "Identical photograph already stored in PostgreSQL; reusing it."
          : "Inspection photograph verified, re-encoded, and stored in PostgreSQL.",
        exif_gps: exifGps,
        file: {
          public_url: imageUrl(blobId),
          blob_id: blobId,
          storage: "postgres:image_blobs",
          file_size_bytes: img.cleanBuffer.length,
          mime_type: img.mimeType,
          sha256_hash: img.sha256Hash,
          exif_stripped: img.exifStripped,
          deduplicated
        },
        vector: NO_VECTOR
      });
    }

    const storageResult = await saveUploadedImage(rawBuffer, file.name, file.type);

    return NextResponse.json({
      success: true,
      message: "Inspection photograph verified, re-encoded, and stored.",
      exif_gps: exifGps,
      file: {
        public_url: storageResult.publicUrl,
        file_name: storageResult.fileName,
        file_size_bytes: storageResult.fileSizeBytes,
        mime_type: storageResult.mimeType,
        sha256_hash: storageResult.sha256Hash,
        exif_stripped: storageResult.exifStripped
      },
      vector: NO_VECTOR
    });
  } catch (error: unknown) {
    if (error instanceof PayloadTooLargeError) {
      return NextResponse.json(
        { success: false, error: error.message },
        { status: 413 }
      );
    }
    const message = error instanceof Error ? error.message : "Failed to process image upload.";
    const status =
      message.includes("Invalid image") ||
      message.includes("Unsupported") ||
      message.includes("Malformed")
        ? 400
        : 500;
    return NextResponse.json(
      { success: false, error: message },
      { status }
    );
  }
}
