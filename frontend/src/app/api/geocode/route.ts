import { NextRequest, NextResponse } from "next/server";

const NOMINATIM_HEADERS = {
  "User-Agent": "EverLeafDB/1.0 (https://everleafdb.local)",
  "Accept-Language": "en",
};

function formatNominatimAddress(data: any): string {
  const addr = data?.address;
  if (!addr) return data?.display_name || "";
  const locality = addr.quarter || addr.neighbourhood || addr.suburb;
  const city = addr.city || addr.town || addr.village || addr.city_district;
  const parts = [addr.road, locality, city, addr.postcode].filter(Boolean);
  return Array.from(new Set(parts)).join(", ");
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
          `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(q)}&key=${encodeURIComponent(googleKey)}`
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

      const nomRes = await fetch(
        `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&addressdetails=1&q=${encodeURIComponent(q)}`,
        { headers: NOMINATIM_HEADERS }
      );
      if (!nomRes.ok) {
        return NextResponse.json(
          { success: false, error: "Geocoding service unavailable." },
          { status: 502 }
        );
      }
      const results = await nomRes.json();
      const first = Array.isArray(results) ? results[0] : null;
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
