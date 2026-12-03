/**
 * EverLeafDB Image Storage & Asset Management Subsystem
 * Phase 11: Secure Storage, Content Verification, Re-encoding, EXIF/PNG Metadata Stripping, SHA-256 Deduplication
 */

import fs from "fs";
import path from "path";
import crypto from "crypto";
import { execFile } from "child_process";

export const ALLOWED_MIME_TYPES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp"
]);

export const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB

export type VerifiedImageFormat = "jpeg" | "png" | "webp";

const FORMAT_METADATA: Record<VerifiedImageFormat, { ext: string; mimeType: string }> = {
  jpeg: { ext: ".jpg", mimeType: "image/jpeg" },
  png: { ext: ".png", mimeType: "image/png" },
  webp: { ext: ".webp", mimeType: "image/webp" }
};

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_SAFE_CHUNKS = new Set([
  "IHDR",
  "PLTE",
  "IDAT",
  "IEND",
  "tRNS",
  "gAMA",
  "cHRM",
  "sRGB",
  "pHYs",
  "bKGD"
]);

export interface StorageResult {
  filePath: string;
  publicUrl: string;
  fileName: string;
  fileSizeBytes: number;
  mimeType: string;
  sha256Hash: string;
  exifStripped: boolean;
}

/**
 * Validates that an image file MIME type is permitted
 */
export function validateImageMimeType(mimeType: string): boolean {
  return ALLOWED_MIME_TYPES.has(mimeType.toLowerCase());
}

/**
 * Detects actual image format from magic bytes rather than trusting client headers or filenames.
 */
export function detectImageFormat(buffer: Buffer): VerifiedImageFormat | null {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return "jpeg";
  }
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    return "png";
  }
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "webp";
  }
  return null;
}

/**
 * Computes cryptographic SHA-256 content hash of an image buffer
 */
export function computeSha256(buffer: Buffer | Uint8Array): string {
  const hash = crypto.createHash("sha256");
  hash.update(buffer);
  return hash.digest("hex");
}

function stripPngMetadata(buffer: Buffer): { cleanBuffer: Buffer; stripped: boolean } {
  if (buffer.length < 8 || !buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    return { cleanBuffer: buffer, stripped: false };
  }

  let offset = 8;
  let stripped = false;
  const pieces: Buffer[] = [buffer.subarray(0, 8)];

  while (offset + 12 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const chunkEnd = offset + 12 + length;
    if (chunkEnd > buffer.length) {
      throw new Error("Malformed PNG chunk length.");
    }

    const chunkType = buffer.subarray(offset + 4, offset + 8).toString("ascii");
    if (PNG_SAFE_CHUNKS.has(chunkType)) {
      pieces.push(buffer.subarray(offset, chunkEnd));
    } else {
      stripped = true;
    }

    offset = chunkEnd;
    if (chunkType === "IEND") {
      break;
    }
  }

  return stripped
    ? { cleanBuffer: Buffer.concat(pieces), stripped: true }
    : { cleanBuffer: buffer, stripped: false };
}

function stripWebpMetadata(buffer: Buffer): { cleanBuffer: Buffer; stripped: boolean } {
  if (
    buffer.length < 12 ||
    buffer.subarray(0, 4).toString("ascii") !== "RIFF" ||
    buffer.subarray(8, 12).toString("ascii") !== "WEBP"
  ) {
    return { cleanBuffer: buffer, stripped: false };
  }

  let offset = 12;
  let stripped = false;
  const subchunks: Buffer[] = [];

  while (offset + 8 <= buffer.length) {
    const chunkId = buffer.subarray(offset, offset + 4).toString("ascii");
    const chunkSize = buffer.readUInt32LE(offset + 4);
    const paddedSize = chunkSize + (chunkSize % 2);
    const chunkEnd = offset + 8 + paddedSize;
    if (chunkEnd > buffer.length) {
      throw new Error("Malformed WebP RIFF chunk.");
    }

    if (chunkId === "EXIF" || chunkId === "XMP " || chunkId === "ICCP") {
      stripped = true;
    } else {
      subchunks.push(buffer.subarray(offset, chunkEnd));
    }
    offset = chunkEnd;
  }

  if (!stripped) {
    return { cleanBuffer: buffer, stripped: false };
  }

  const body = Buffer.concat(subchunks);
  const header = Buffer.alloc(12);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(4 + body.length, 4);
  header.write("WEBP", 8, "ascii");
  return { cleanBuffer: Buffer.concat([header, body]), stripped: true };
}

/**
 * Strips Exif/XMP/text privacy metadata from JPEG, PNG, and WebP images.
 * - JPEG: removes APP1..APP15 (0xFFE1..0xFFEF) and COM (0xFFFE) segments.
 * - PNG: removes ancillary metadata chunks (eXIf, tEXt, zTXt, iTXt, tIME, etc.).
 * - WebP: removes EXIF, XMP, and ICCP RIFF chunks.
 */
export function stripExifMetadata(buffer: Buffer, mimeType: string): { cleanBuffer: Buffer; stripped: boolean } {
  const detected = detectImageFormat(buffer);
  const normalizedMime = mimeType.toLowerCase();

  if (detected === "jpeg" || (normalizedMime === "image/jpeg" || normalizedMime === "image/jpg") && buffer.length > 4 && buffer[0] === 0xff && buffer[1] === 0xd8) {
    let offset = 2;
    let foundMetadata = false;
    const pieces: Buffer[] = [buffer.subarray(0, 2)];

    while (offset < buffer.length) {
      if (buffer[offset] !== 0xff) {
        pieces.push(buffer.subarray(offset));
        break;
      }

      const marker = buffer[offset + 1];

      if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) {
        pieces.push(buffer.subarray(offset, offset + 2));
        offset += 2;
        continue;
      }

      if (marker === 0xda) {
        pieces.push(buffer.subarray(offset));
        break;
      }

      if (offset + 4 > buffer.length) {
        pieces.push(buffer.subarray(offset));
        break;
      }

      const length = buffer.readUInt16BE(offset + 2);
      const segmentEnd = offset + 2 + length;

      if (segmentEnd > buffer.length) {
        pieces.push(buffer.subarray(offset));
        break;
      }

      // Strip APP1..APP15 (EXIF, XMP, IPTC, ICC) and COM (comment) markers
      if ((marker >= 0xe1 && marker <= 0xef) || marker === 0xfe) {
        foundMetadata = true;
      } else {
        pieces.push(buffer.subarray(offset, segmentEnd));
      }

      offset = segmentEnd;
    }

    return foundMetadata
      ? { cleanBuffer: Buffer.concat(pieces), stripped: true }
      : { cleanBuffer: buffer, stripped: false };
  }

  if (detected === "png" || normalizedMime === "image/png") {
    return stripPngMetadata(buffer);
  }

  if (detected === "webp" || normalizedMime === "image/webp") {
    return stripWebpMetadata(buffer);
  }

  return { cleanBuffer: buffer, stripped: false };
}

/**
 * Decodes and re-encodes an image via Pillow to verify actual image content,
 * strip all embedded metadata, and normalize to a canonical format.
 */
async function verifyAndReencodeImage(
  rawBuffer: Buffer,
  detectedFormat: VerifiedImageFormat
): Promise<Buffer> {
  const targetPilFormat = detectedFormat === "jpeg" ? "JPEG" : detectedFormat === "png" ? "PNG" : "WEBP";
  const script = [
    "import io, sys",
    "from PIL import Image",
    "raw = sys.stdin.buffer.read()",
    "img = Image.open(io.BytesIO(raw))",
    "img.load()",
    "fmt = (img.format or '').upper()",
    "if fmt not in ('JPEG', 'PNG', 'WEBP'):",
    "    raise ValueError(f'Unsupported decoded format: {fmt}')",
    `target = '${targetPilFormat}'`,
    "if target == 'JPEG' and img.mode not in ('RGB', 'L'):",
    "    img = img.convert('RGB')",
    "out = io.BytesIO()",
    "img.save(out, format=target)",
    "sys.stdout.buffer.write(out.getvalue())"
  ].join("\n");

  // On Windows "python3" is usually the Microsoft Store stub that exits immediately; "python" is the real install.
  const pythonBin = process.env.PYTHON_BIN || (process.platform === "win32" ? "python" : "python3");
  const result = await new Promise<Buffer>((resolve, reject) => {
    const child = execFile(
      pythonBin,
      ["-c", script],
      { encoding: "buffer", maxBuffer: MAX_FILE_SIZE_BYTES + 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) {
          const detail = stderr ? stderr.toString("utf8").trim() : err.message;
          reject(new Error(`Invalid or corrupted image content: ${detail}`));
          return;
        }
        resolve(Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout));
      }
    );
    // If the interpreter exits early, the write fails with EPIPE/EOF. execFile's callback reports the
    // real failure; without this listener the stream error would crash the server process.
    child.stdin?.on("error", () => {});
    child.stdin?.write(rawBuffer);
    child.stdin?.end();
  });

  return result;
}

/**
 * Securely verifies, re-encodes, strips metadata, and writes image to persistent storage
 * using a safe fixed extension derived from verified image content.
 */
export interface PreparedImage {
  cleanBuffer: Buffer;
  mimeType: string;
  ext: string;
  sha256Hash: string;
  exifStripped: boolean;
}

/**
 * Verifies the bytes really are a JPEG/PNG/WebP, re-encodes them (rejecting polyglots and
 * corrupt files) and strips metadata. Callers then store the clean bytes on disk or in PostgreSQL.
 */
export async function prepareUploadedImage(rawBuffer: Buffer, declaredMimeType: string): Promise<PreparedImage> {
  if (rawBuffer.length > MAX_FILE_SIZE_BYTES) {
    throw new Error(`File size cap exceeded: ${(rawBuffer.length / (1024 * 1024)).toFixed(2)}MB exceeds 10MB limit.`);
  }
  if (!validateImageMimeType(declaredMimeType)) {
    throw new Error(`Unsupported MIME type: '${declaredMimeType}'. Permitted types: image/jpeg, image/png, image/webp.`);
  }
  const detectedFormat = detectImageFormat(rawBuffer);
  if (!detectedFormat) {
    throw new Error("Invalid image content: file signature does not match JPEG, PNG, or WebP.");
  }
  const reencodedBuffer = await verifyAndReencodeImage(rawBuffer, detectedFormat);
  const { ext, mimeType } = FORMAT_METADATA[detectedFormat];
  const { cleanBuffer, stripped } = stripExifMetadata(reencodedBuffer, mimeType);
  return {
    cleanBuffer,
    mimeType,
    ext,
    sha256Hash: computeSha256(cleanBuffer),
    exifStripped: stripped || reencodedBuffer.length !== rawBuffer.length,
  };
}

/** Disk storage under public/uploads, used when the app runs without PostgreSQL. */
export async function saveUploadedImage(
  rawBuffer: Buffer,
  _originalFileName: string,
  declaredMimeType: string
): Promise<StorageResult> {
  if (rawBuffer.length > MAX_FILE_SIZE_BYTES) {
    throw new Error(`File size cap exceeded: ${(rawBuffer.length / (1024 * 1024)).toFixed(2)}MB exceeds 10MB limit.`);
  }

  if (!validateImageMimeType(declaredMimeType)) {
    throw new Error(`Unsupported MIME type: '${declaredMimeType}'. Permitted types: image/jpeg, image/png, image/webp.`);
  }

  const detectedFormat = detectImageFormat(rawBuffer);
  if (!detectedFormat) {
    throw new Error("Invalid image content: file signature does not match JPEG, PNG, or WebP.");
  }

  // Decode and re-encode actual image content (rejects polyglots/corrupt files and strips metadata)
  const reencodedBuffer = await verifyAndReencodeImage(rawBuffer, detectedFormat);
  const { cleanBuffer, stripped } = stripExifMetadata(reencodedBuffer, FORMAT_METADATA[detectedFormat].mimeType);

  const sha256Hash = computeSha256(cleanBuffer);
  const uploadDir = path.join(process.cwd(), "public", "uploads", "inspections");
  if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir, { recursive: true });
  }

  // Always use fixed safe extension from verified content, never client-supplied filename
  const { ext, mimeType } = FORMAT_METADATA[detectedFormat];
  const fileName = `specimen_${sha256Hash.slice(0, 16)}_${Date.now()}${ext}`;
  const fullDiskPath = path.join(uploadDir, fileName);

  fs.writeFileSync(fullDiskPath, cleanBuffer);

  return {
    filePath: fullDiskPath,
    publicUrl: `/uploads/inspections/${fileName}`,
    fileName,
    fileSizeBytes: cleanBuffer.length,
    mimeType,
    sha256Hash,
    exifStripped: stripped || reencodedBuffer.length !== rawBuffer.length
  };
}
