import React from "react";
import { Badge } from "@/components/ui/badge";

export type PhotoLocationSource = "exif" | "device" | "commons" | "none";

export interface PhotoProvenanceProps {
  location_source?: PhotoLocationSource | null;
  capture_lat?: number | null;
  capture_lng?: number | null;
  metres_from_tree?: number | null;
  on_site_verified?: boolean | null;
  className?: string;
}

export function formatPhotoProvenance({
  location_source,
  capture_lat,
  capture_lng,
  metres_from_tree,
  on_site_verified,
}: PhotoProvenanceProps): string {
  const src = location_source ?? "none";
  const hasCoords =
    typeof capture_lat === "number" &&
    Number.isFinite(capture_lat) &&
    typeof capture_lng === "number" &&
    Number.isFinite(capture_lng);

  if (src === "exif" || src === "device") {
    if (on_site_verified === true || (typeof metres_from_tree === "number" && metres_from_tree <= 100)) {
      return "On-site GPS verified";
    }
    if (typeof metres_from_tree === "number" && Number.isFinite(metres_from_tree)) {
      const km =
        metres_from_tree >= 10000
          ? Math.round(metres_from_tree / 1000)
          : Number((metres_from_tree / 1000).toFixed(1));
      const coords = hasCoords ? ` (${capture_lat.toFixed(4)}, ${capture_lng.toFixed(4)})` : "";
      return `Taken ${km} km away${coords}`;
    }
    if (hasCoords) {
      return `Taken at (${capture_lat.toFixed(4)}, ${capture_lng.toFixed(4)})`;
    }
    return "Location unknown — illustrative photo";
  }

  if (src === "commons") {
    const coords = hasCoords ? `, ${capture_lat.toFixed(4)}, ${capture_lng.toFixed(4)}` : "";
    return `Reference photo — taken elsewhere (Wikimedia Commons${coords})`;
  }

  return "Location unknown — illustrative photo";
}

export function PhotoProvenanceBadge({ className, ...props }: PhotoProvenanceProps) {
  const label = formatPhotoProvenance(props);
  return (
    <Badge
      variant="outline"
      className={`text-[10px] font-normal text-slate-600 ${className ?? ""}`.trim()}
    >
      {label}
    </Badge>
  );
}
