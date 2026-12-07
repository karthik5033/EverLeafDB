// Minimal EXIF GPS reader for JPEG uploads. Runs on the raw bytes BEFORE metadata is stripped,
// so the capture location survives as data even though the file itself is cleaned.

export interface ExifGps {
  lat: number;
  lng: number;
  capturedAt: string | null; // DateTimeOriginal as ISO-like "YYYY-MM-DDTHH:MM:SS" (camera local time)
}

export function readExifGps(buf: Uint8Array): ExifGps | null {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null; // not a JPEG
  let p = 2;
  while (p + 4 <= buf.length) {
    if (buf[p] !== 0xff) return null;
    const marker = buf[p + 1];
    if (marker === 0xda || marker === 0xd9) return null; // image data starts: no EXIF found
    const len = (buf[p + 2] << 8) | buf[p + 3];
    if (len < 2 || p + 2 + len > buf.length) return null;
    // APP1 "Exif\0\0"
    if (marker === 0xe1 && len >= 8 && buf[p + 4] === 0x45 && buf[p + 5] === 0x78 && buf[p + 6] === 0x69 && buf[p + 7] === 0x66) {
      return parseTiff(buf, p + 10, p + 2 + len);
    }
    p += 2 + len;
  }
  return null;
}

function parseTiff(buf: Uint8Array, start: number, end: number): ExifGps | null {
  if (start + 8 > end) return null;
  const le = buf[start] === 0x49 && buf[start + 1] === 0x49; // "II" little endian, else "MM"
  const u16 = (o: number) => (le ? buf[o] | (buf[o + 1] << 8) : (buf[o] << 8) | buf[o + 1]);
  const u32 = (o: number) =>
    (le ? (buf[o] | (buf[o + 1] << 8) | (buf[o + 2] << 16)) + buf[o + 3] * 0x1000000
        : ((buf[o + 1] << 16) | (buf[o + 2] << 8) | buf[o + 3]) + buf[o] * 0x1000000);
  const inRange = (o: number, n: number) => o >= start && o + n <= end;

  // Read IFD entries as { tag -> absolute offset of its 12-byte entry }
  const readIfd = (rel: number): Map<number, number> => {
    const m = new Map<number, number>();
    const o = start + rel;
    if (!inRange(o, 2)) return m;
    const count = u16(o);
    for (let i = 0; i < count; i++) {
      const e = o + 2 + i * 12;
      if (!inRange(e, 12)) break;
      m.set(u16(e), e);
    }
    return m;
  };
  const valueOffset = (e: number, bytes: number) => (bytes <= 4 ? e + 8 : start + u32(e + 8));
  const rationals = (e: number): number[] | null => {
    const n = u32(e + 4);
    const o = valueOffset(e, n * 8);
    if (!inRange(o, n * 8)) return null;
    const out: number[] = [];
    for (let i = 0; i < n; i++) {
      const den = u32(o + i * 8 + 4);
      out.push(den === 0 ? NaN : u32(o + i * 8) / den);
    }
    return out;
  };
  const ascii = (e: number): string | null => {
    const n = u32(e + 4);
    const o = valueOffset(e, n);
    if (!inRange(o, n)) return null;
    let s = "";
    for (let i = 0; i < n && buf[o + i] !== 0; i++) s += String.fromCharCode(buf[o + i]);
    return s;
  };

  const ifd0 = readIfd(u32(start + 4));
  const gpsPtr = ifd0.get(0x8825);
  if (gpsPtr === undefined) return null;
  const gps = readIfd(u32(gpsPtr + 8));
  const latRef = gps.get(0x0001), lat = gps.get(0x0002), lngRef = gps.get(0x0003), lng = gps.get(0x0004);
  if (lat === undefined || lng === undefined) return null;
  const dms = (e: number) => {
    const v = rationals(e);
    return v && v.length >= 3 ? v[0] + v[1] / 60 + v[2] / 3600 : NaN;
  };
  let la = dms(lat), lo = dms(lng);
  if (latRef !== undefined && ascii(latRef) === "S") la = -la;
  if (lngRef !== undefined && ascii(lngRef) === "W") lo = -lo;
  // (0,0) is what many cameras write when they had no fix
  if (!Number.isFinite(la) || !Number.isFinite(lo) || Math.abs(la) > 90 || Math.abs(lo) > 180 || (la === 0 && lo === 0)) return null;

  let capturedAt: string | null = null;
  const exifPtr = ifd0.get(0x8769);
  if (exifPtr !== undefined) {
    const dto = readIfd(u32(exifPtr + 8)).get(0x9003);
    const s = dto !== undefined ? ascii(dto) : null; // "YYYY:MM:DD HH:MM:SS"
    if (s && /^\d{4}:\d{2}:\d{2} \d{2}:\d{2}:\d{2}$/.test(s)) capturedAt = s.replace(/^(\d{4}):(\d{2}):(\d{2}) /, "$1-$2-$3T");
  }
  return { lat: Math.round(la * 1e7) / 1e7, lng: Math.round(lo * 1e7) / 1e7, capturedAt };
}

/** Great-circle distance in metres. */
export function haversineMetres(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const r = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(r(bLat - aLat) / 2) ** 2 + Math.cos(r(aLat)) * Math.cos(r(bLat)) * Math.sin(r(bLng - aLng) / 2) ** 2;
  return 2 * 6371008.8 * Math.asin(Math.sqrt(h));
}

/**
 * EXIF GPS that the browser read from the original photo before shrinking it to fit the upload
 * limit (canvas re-encoding drops EXIF). Same trust level as the raw bytes: both come from the client.
 * Fields: exif_lat, exif_lng, optional exif_time ("YYYY-MM-DDTHH:MM:SS").
 */
export function exifFromForm(form: FormData): ExifGps | null {
  const lat = Number(form.get("exif_lat"));
  const lng = Number(form.get("exif_lng"));
  if (!form.get("exif_lat") || !form.get("exif_lng") || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180 || (lat === 0 && lng === 0)) return null;
  const t = form.get("exif_time");
  const capturedAt = typeof t === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(t) ? t : null;
  return { lat, lng, capturedAt };
}
