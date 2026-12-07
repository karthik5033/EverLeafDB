// Run: node --experimental-strip-types scripts/exif-gps.test.mts
import assert from "node:assert/strict";
import { readExifGps, haversineMetres } from "../src/lib/exif-gps.ts";

// Build a big-endian TIFF with IFD0 -> GPS IFD + Exif IFD, wrapped in a JPEG APP1 segment.
function jpegWithGps(lat: [number, number, number], latRef: string, lng: [number, number, number], lngRef: string, dto: string) {
  const b: number[] = [];
  const u16 = (v: number) => b.push((v >> 8) & 255, v & 255);
  const u32 = (v: number) => b.push((v >>> 24) & 255, (v >> 16) & 255, (v >> 8) & 255, v & 255);
  const entry = (tag: number, type: number, count: number, value: number) => { u16(tag); u16(type); u32(count); u32(value); };
  const ascii2 = (s: string) => (s.charCodeAt(0) << 24) >>> 0; // 1 char + NUL, left-justified
  // layout offsets (relative to TIFF start)
  const IFD0 = 8, GPS = IFD0 + 2 + 2 * 12 + 4, EXIF = GPS + 2 + 4 * 12 + 4, DATA = EXIF + 2 + 12 + 4;
  const LAT = DATA, LNG = DATA + 24, DTO = DATA + 48;
  b.push(0x4d, 0x4d); u16(42); u32(IFD0);
  u16(2); entry(0x8769, 4, 1, EXIF); entry(0x8825, 4, 1, GPS); u32(0);
  u16(4); entry(1, 2, 2, ascii2(latRef)); entry(2, 5, 3, LAT); entry(3, 2, 2, ascii2(lngRef)); entry(4, 5, 3, LNG); u32(0);
  u16(1); entry(0x9003, 2, 20, DTO); u32(0);
  for (const [n, d] of [[lat[0], 1], [lat[1], 1], [Math.round(lat[2] * 100), 100], [lng[0], 1], [lng[1], 1], [Math.round(lng[2] * 100), 100]]) { u32(n); u32(d); }
  for (const ch of dto) b.push(ch.charCodeAt(0));
  b.push(0);
  const app1 = [0x45, 0x78, 0x69, 0x66, 0, 0, ...b];
  const len = app1.length + 2;
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe1, (len >> 8) & 255, len & 255, ...app1, 0xff, 0xda, 0, 2, 0xff, 0xd9]);
}

// Lalbagh, Bangalore: 12°57'02.40"N 77°35'05.70"E
const g = readExifGps(jpegWithGps([12, 57, 2.4], "N", [77, 35, 5.7], "E", "2026:11:03 09:14:22"));
assert.ok(g, "GPS should be read");
assert.ok(Math.abs(g!.lat - 12.9506667) < 1e-6, `lat ${g!.lat}`);
assert.ok(Math.abs(g!.lng - 77.58491667) < 1e-6, `lng ${g!.lng}`);
assert.equal(g!.capturedAt, "2026-11-03T09:14:22");

const sw = readExifGps(jpegWithGps([33, 51, 54], "S", [151, 12, 36], "W", "2020:01:01 00:00:00"));
assert.ok(sw && sw.lat < 0 && sw.lng < 0, "S/W refs negate");

assert.equal(readExifGps(new Uint8Array([0x89, 0x50, 0x4e, 0x47])), null, "PNG -> null");
assert.equal(readExifGps(new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 2])), null, "JPEG without EXIF -> null");
assert.equal(readExifGps(jpegWithGps([0, 0, 0], "N", [0, 0, 0], "E", "2020:01:01 00:00:00")), null, "0,0 = no fix");

const d = haversineMetres(12.9716, 77.5946, 12.9506667, 77.5849167); // MG Road -> Lalbagh ~2.5 km
assert.ok(d > 2300 && d < 2700, `distance ${d}`);
console.log("exif-gps: all checks passed");
