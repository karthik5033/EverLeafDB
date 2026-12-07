// Browser-side photo preparation for uploads from phones.
// Vercel rejects request bodies over 4.5 MB and phone photos are often 3-8 MB, so large photos are
// shrunk with a canvas first. Canvas re-encoding drops EXIF, so the GPS fix is read from the
// original bytes beforehand and sent alongside as exif_lat / exif_lng / exif_time.
import { readExifGps, type ExifGps } from "@/lib/exif-gps";

const SHRINK_ABOVE_BYTES = 3.5 * 1024 * 1024;
const MAX_EDGE_PX = 2048;

export interface PreparedUpload {
  file: File;
  exif: ExifGps | null;
}

export async function prepareImageForUpload(original: File): Promise<PreparedUpload> {
  const exif = readExifGps(new Uint8Array(await original.arrayBuffer()));
  if (original.size <= SHRINK_ABOVE_BYTES) return { file: original, exif };

  // imageOrientation "from-image" applies the EXIF rotation so the shrunk photo is upright.
  const bitmap = await createImageBitmap(original, { imageOrientation: "from-image" });
  const scale = Math.min(1, MAX_EDGE_PX / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
  if (!blob) return { file: original, exif };
  const name = original.name.replace(/\.[^.]+$/, "") + ".jpg";
  return { file: new File([blob], name, { type: "image/jpeg" }), exif };
}

/** Appends the prepared file (as "file") and any EXIF GPS fields to a FormData. */
export function appendPreparedUpload(form: FormData, prepared: PreparedUpload, field = "file"): void {
  form.append(field, prepared.file);
  if (prepared.exif) {
    form.append("exif_lat", String(prepared.exif.lat));
    form.append("exif_lng", String(prepared.exif.lng));
    if (prepared.exif.capturedAt) form.append("exif_time", prepared.exif.capturedAt);
  }
}
