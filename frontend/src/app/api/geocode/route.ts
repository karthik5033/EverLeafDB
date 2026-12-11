import { NextRequest, NextResponse } from "next/server";

const NOMINATIM_HEADERS = {
  "User-Agent": "EverLeafDB/1.0 (https://everleafdb.local)",
  "Accept-Language": "en",
};

function formatNominatimAddress(data: any): string {
  const addr = data?.address;
  if (!addr) return data?.display_name || "";
  const landmark = addr.amenity || addr.park || addr.leisure || addr.tourism || addr.building || addr.shop;
  const street = addr.road || addr.pedestrian || addr.footway || addr.path;
  const locality = addr.quarter || addr.neighbourhood || addr.suburb || addr.residential || addr.city_district;
  const city = addr.city || addr.town || addr.village || addr.state_district;
  const parts = [landmark, street, locality, city, addr.postcode].filter(Boolean);
  return Array.from(new Set(parts)).join(", ") || data?.display_name || "";
}

const BENGALURU_BBOX = { minLat: 12.75, maxLat: 13.20, minLng: 77.35, maxLng: 77.85 };

function inBengaluruBbox(lat: number, lng: number): boolean {
  return (
    lat >= BENGALURU_BBOX.minLat &&
    lat <= BENGALURU_BBOX.maxLat &&
    lng >= BENGALURU_BBOX.minLng &&
    lng <= BENGALURU_BBOX.maxLng
  );
}

async function searchNominatim(q: string): Promise<any[]> {
  const params = new URLSearchParams({
    format: "jsonv2",
    limit: "5",
    addressdetails: "1",
    countrycodes: "in",
    viewbox: `${BENGALURU_BBOX.minLng},${BENGALURU_BBOX.maxLat},${BENGALURU_BBOX.maxLng},${BENGALURU_BBOX.minLat}`,
    bounded: "0",
    q,
  });
  const res = await fetch(`https://nominatim.openstreetmap.org/search?${params}`, {
    headers: NOMINATIM_HEADERS,
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`Nominatim HTTP ${res.status}`);
  const data = await res.json();
  return Array.isArray(data) ? data : [];
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const latParam = searchParams.get("lat");
  const lngParam = searchParams.get("lng");
  const query = searchParams.get("q");
  const googleKey = process.env.GOOGLE_MAPS_API_KEY;

  try {
    // 1. Reverse geocoding: ?lat=...&lng=...
    if (latParam !== null && lngParam !== null) {
      const lat = Number(latParam);
      const lng = Number(lngParam);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
        return NextResponse.json(
          { success: false, error: "Invalid lat/lng parameters." },
          { status: 400 }
        );
      }

      if (googleKey) {
        const gRes = await fetch(
          `https://maps.googleapis.com/maps/api/geocode/json?latlng=${lat},${lng}&key=${encodeURIComponent(googleKey)}`
        );
        if (gRes.ok) {
          const gData = await gRes.json();
          const first = gData?.results?.[0];
          if (first?.formatted_address) {
            return NextResponse.json({
              success: true,
              provider: "google",
              lat,
              lng,
              address: first.formatted_address,
            });
          }
        }
      }

      const nomRes = await fetch(
        `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&zoom=18&addressdetails=1`,
        { headers: NOMINATIM_HEADERS }
      );
      if (!nomRes.ok) {
        return NextResponse.json(
          { success: false, error: "Reverse geocoding service unavailable." },
          { status: 502 }
        );
      }
      const nomData = await nomRes.json();
      return NextResponse.json({
        success: true,
        provider: "nominatim",
        lat,
        lng,
        address: formatNominatimAddress(nomData),
      });
    }

    // 2. Forward geocoding: ?q=...
    if (query && query.trim()) {
      const q = query.trim();

      if (googleKey) {
        const gRes = await fetch(
          `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(q)}&region=in&bounds=${BENGALURU_BBOX.minLat},${BENGALURU_BBOX.minLng}|${BENGALURU_BBOX.maxLat},${BENGALURU_BBOX.maxLng}&key=${encodeURIComponent(googleKey)}`
        );
        if (gRes.ok) {
          const gData = await gRes.json();
          const first = gData?.results?.[0];
          const loc = first?.geometry?.location;
          if (loc && Number.isFinite(loc.lat) && Number.isFinite(loc.lng)) {
            return NextResponse.json({
              success: true,
              provider: "google",
              lat: Number(loc.lat.toFixed(6)),
              lng: Number(loc.lng.toFixed(6)),
              address: first.formatted_address || q,
            });
          }
        }
      }

      const hasRegionHint = /(bengaluru|bangalore|karnataka|india|\d{6})/i.test(q);
      let results = await searchNominatim(hasRegionHint ? q : `${q}, Bengaluru, India`).catch(() => []);
      if (results.length === 0 && !hasRegionHint) {
        results = await searchNominatim(q);
      }
      const first =
        results.find((r) => inBengaluruBbox(Number(r.lat), Number(r.lon))) ??
        results[0] ??
        null;
      if (!first) {
        return NextResponse.json(
          { success: false, error: `No coordinates found for '${q}'.` },
          { status: 404 }
        );
      }
      return NextResponse.json({
        success: true,
        provider: "nominatim",
        lat: Number(Number(first.lat).toFixed(6)),
        lng: Number(Number(first.lon).toFixed(6)),
        address: formatNominatimAddress(first) || first.display_name || q,
        candidates: results.slice(0, 5).map((r) => ({
          lat: Number(Number(r.lat).toFixed(6)),
          lng: Number(Number(r.lon).toFixed(6)),
          address: formatNominatimAddress(r) || r.display_name,
        })),
      });
    }

    return NextResponse.json(
      { success: false, error: "Provide either lat/lng or q parameter." },
      { status: 400 }
    );
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Geocoding request failed.";
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
