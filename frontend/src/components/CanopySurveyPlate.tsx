"use client";

// Landing-page survey plate: the real ward outlines and tree points from PostGIS, drawn like a
// field-survey map. The "See it as" switch shows what each staff role can read under row-level
// security (ward inside zone inside city), using the same scopes the database enforces.
import { useEffect, useMemo, useRef, useState } from "react";

type Ring = [number, number][];
type Geometry = { type: "Polygon"; coordinates: Ring[] } | { type: "MultiPolygon"; coordinates: Ring[][] };
interface Ward { ward_id: number; name: string; zone: string; geometry: Geometry }
interface TreePoint { ward_id: number; lat: number; lng: number; health: string }
interface Finding { name: string; severity: string; cases: number }
interface Totals { trees: number; wards: number; zones: number; inspections: number; reference_photos: number; species: number; since: string | null }
interface Survey { wards: Ward[]; trees: TreePoint[]; findings: Finding[]; totals: Totals }

const INK = "#14171a";
const HEALTH: Record<string, { color: string; label: string }> = {
  healthy: { color: "#4f6b4a", label: "Healthy" },
  monitor: { color: "#b48a3c", label: "Being monitored" },
  under_treatment: { color: "#5b7f8a", label: "Under treatment" },
  diseased: { color: "#a4472f", label: "Diseased or critical" },
  critical: { color: "#a4472f", label: "Diseased or critical" },
};
const SEVERITY: Record<string, { color: string; label: string }> = {
  CRITICAL: { color: "#a4472f", label: "Critical" },
  HIGH: { color: "#b48a3c", label: "High" },
  MEDIUM: { color: "#5b7f8a", label: "Medium" },
  LOW: { color: "#4f6b4a", label: "Low" },
};

// The example roles nest: one ward inside one zone inside the city.
const EXAMPLE_ZONE = "East";
const EXAMPLE_WARD = "Ulsoor";
type Role = "admin" | "supervisor" | "inspector";
const ROLES: { id: Role; label: string }[] = [
  { id: "admin", label: "City admin" },
  { id: "supervisor", label: `${EXAMPLE_ZONE} zone supervisor` },
  { id: "inspector", label: `${EXAMPLE_WARD} ward inspector` },
];

const WIDTH = 1000;
const PAD = 28;

function rings(g: Geometry): Ring[] {
  return g.type === "Polygon" ? g.coordinates : g.coordinates.flat();
}

export function CanopySurveyPlate() {
  const [data, setData] = useState<Survey | null>(null);
  const [failed, setFailed] = useState(false);
  const [role, setRole] = useState<Role>("admin");
  const [hovered, setHovered] = useState<number | null>(null);
  const [shown, setShown] = useState(false);
  const plateRef = useRef<HTMLDivElement>(null);
  const [plateW, setPlateW] = useState(900);

  // Marks, labels and strokes are sized in screen pixels, so track the plate's rendered width.
  useEffect(() => {
    const el = plateRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setPlateW(Math.max(200, e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    fetch("/api/public/survey")
      .then((r) => r.json())
      .then((j) => (j.success ? setData(j) : setFailed(true)))
      .catch(() => setFailed(true));
  }, []);

  // One reveal: trees settle in ward by ward the first time the plate scrolls into view.
  useEffect(() => {
    const el = plateRef.current;
    if (!el || shown) return;
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) { setShown(true); io.disconnect(); }
    }, { threshold: 0.25 });
    io.observe(el);
    return () => io.disconnect();
  }, [data, shown]);

  const plate = useMemo(() => {
    if (!data) return null;
    const all = data.wards.flatMap((w) => rings(w.geometry).flat());
    const lngs = all.map((p) => p[0]);
    const lats = all.map((p) => p[1]);
    const [minLng, maxLng, minLat, maxLat] = [Math.min(...lngs), Math.max(...lngs), Math.min(...lats), Math.max(...lats)];
    const kx = Math.cos((((minLat + maxLat) / 2) * Math.PI) / 180);
    const scale = (WIDTH - PAD * 2) / ((maxLng - minLng) * kx);
    const height = Math.round((maxLat - minLat) * scale + PAD * 2);
    const project = (lng: number, lat: number): [number, number] => [PAD + (lng - minLng) * kx * scale, PAD + (maxLat - lat) * scale];
    const wards = data.wards.map((w) => {
      const pts = rings(w.geometry);
      const d = pts.map((r) => r.map(([x, y], i) => `${i ? "L" : "M"}${project(x, y).map((v) => v.toFixed(1)).join(" ")}`).join("") + "Z").join("");
      const flat = pts.flat().map(([x, y]) => project(x, y));
      const cx = flat.reduce((s, p) => s + p[0], 0) / flat.length;
      const top = Math.min(...flat.map((p) => p[1]));
      return { ...w, d, cx, top };
    });
    const wardOrder = new Map(wards.map((w, i) => [w.ward_id, i]));
    const trees = data.trees.map((t, i) => ({ ...t, xy: project(t.lng, t.lat), order: (wardOrder.get(t.ward_id) ?? 0) * 70 + (i % 25) * 6 }));
    const zones = [...new Set(wards.map((w) => w.zone))].map((zone) => {
      const zw = wards.filter((w) => w.zone === zone);
      return { zone, x: zw.reduce((s, w) => s + w.cx, 0) / zw.length, y: Math.min(...zw.map((w) => w.top)) };
    });
    // Main view: the area that actually has trees, widened to the plate's aspect ratio.
    const xs = trees.map((t) => t.xy[0]);
    const ys = trees.map((t) => t.xy[1]);
    let [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const m = Math.max(x1 - x0, y1 - y0) * 0.16;
    [x0, x1, y0, y1] = [x0 - m, x1 + m, y0 - m * 1.4, y1 + m];
    const aspect = 10 / 7;
    if ((x1 - x0) / (y1 - y0) < aspect) { const w = (y1 - y0) * aspect; x0 -= (w - (x1 - x0)) / 2; x1 = x0 + w; }
    else { const h = (x1 - x0) / aspect; y0 -= (h - (y1 - y0)) / 2; y1 = y0 + h; }
    const view = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    const kmPx = scale / 111.32; // 1 km in world units along a parallel
    return { wards, trees, zones, height, kmPx, view };
  }, [data]);

  const visible = useMemo(() => {
    if (!data) return new Set<number>();
    const ids = data.wards.filter((w) =>
      role === "admin" ? true : role === "supervisor" ? w.zone === EXAMPLE_ZONE : w.name === EXAMPLE_WARD
    ).map((w) => w.ward_id);
    return new Set(ids);
  }, [data, role]);

  if (failed) {
    return (
      <p className="text-sm text-slate-600">
        The survey map could not load the live data. Open the <a className="underline underline-offset-4" href="/map">spatial map</a> to see every tree.
      </p>
    );
  }

  const u = plate ? plate.view.w / plateW : 1; // world units per screen pixel
  const treeCount = data ? data.trees.filter((t) => visible.has(t.ward_id)).length : 0;
  const hoveredWard = plate?.wards.find((w) => w.ward_id === hovered) ?? null;
  const hoveredTrees = hoveredWard ? data!.trees.filter((t) => t.ward_id === hoveredWard.ward_id) : [];
  const healthCounts = (list: TreePoint[]) => {
    const c = { healthy: 0, monitor: 0, under_treatment: 0, diseased: 0 };
    for (const t of list) c[(t.health === "critical" ? "diseased" : t.health) as keyof typeof c]++;
    return c;
  };
  const legend = data ? healthCounts(data.trees.filter((t) => visible.has(t.ward_id))) : null;
  const maxCases = data ? Math.max(1, ...data.findings.map((f) => f.cases)) : 1;

  const scopeSentence =
    role === "admin"
      ? `The city admin reads all ${visible.size} wards and ${treeCount} trees.`
      : role === "supervisor"
        ? `The ${EXAMPLE_ZONE} zone supervisor reads ${visible.size} wards and ${treeCount} trees. Row-level security in PostgreSQL hides the other ${(data?.wards.length ?? 0) - visible.size} wards from every query they run.`
        : `The ${EXAMPLE_WARD} ward inspector reads 1 ward and ${treeCount} trees, nothing else in the city.`;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-x-10 gap-y-10">
      <div className="lg:col-span-8">
        <div role="radiogroup" aria-label="See the data as" className="flex flex-wrap items-center gap-x-3 gap-y-2 mb-4">
          <span className="text-sm text-slate-600 mr-1">See it as</span>
          {ROLES.map((r) => (
            <button
              key={r.id}
              role="radio"
              aria-checked={role === r.id}
              onClick={() => setRole(r.id)}
              className={`h-10 px-4 rounded-full text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900 ${
                role === r.id ? "bg-[#14171a] text-white" : "bg-white/70 text-slate-700 hover:bg-white border border-[#dce8eb]"
              }`}
            >
              {r.label}
            </button>
          ))}
        </div>

        <div ref={plateRef} className="relative rounded-[28px] border border-white/90 bg-white/60 backdrop-blur-sm overflow-hidden">
          {plate ? (
            <svg
              viewBox={`${plate.view.x} ${plate.view.y} ${plate.view.w} ${plate.view.h}`}
              className="block w-full h-auto"
              role="img"
              aria-label={`Map of ${data!.wards.length} Bengaluru wards with ${data!.trees.length} catalogued trees. ${scopeSentence}`}
            >
              <defs>
                <pattern id="survey-grid" width={plate.kmPx} height={plate.kmPx} patternUnits="userSpaceOnUse">
                  <path d={`M${plate.kmPx} 0H0V${plate.kmPx}`} fill="none" stroke="#dce8eb" strokeWidth={0.6 * u} />
                </pattern>
              </defs>
              <rect x={plate.view.x} y={plate.view.y} width={plate.view.w} height={plate.view.h} fill="url(#survey-grid)" opacity="0.8" />

              {plate.wards.map((w) => {
                const inScope = visible.has(w.ward_id);
                return (
                  <path
                    key={w.ward_id}
                    d={w.d}
                    fill={inScope ? (hovered === w.ward_id ? "#ffffff" : "rgba(255,255,255,0.72)") : "rgba(255,255,255,0.18)"}
                    stroke={INK}
                    strokeOpacity={inScope ? (hovered === w.ward_id ? 0.9 : 0.55) : 0.14}
                    strokeWidth={hovered === w.ward_id ? 1.6 : 0.9}
                    vectorEffect="non-scaling-stroke"
                    strokeLinejoin="round"
                    style={{ transition: "fill 300ms, stroke-opacity 300ms", cursor: "pointer" }}
                    onMouseEnter={() => setHovered(w.ward_id)}
                    onMouseLeave={() => setHovered((h) => (h === w.ward_id ? null : h))}
                    onClick={() => setHovered(w.ward_id)}
                  />
                );
              })}

              {plate.zones.map((z) => (
                <text
                  key={z.zone}
                  x={z.x}
                  y={z.y - 8 * u}
                  textAnchor="middle"
                  className="font-serif italic"
                  style={{ fontSize: 20 * u, fill: INK, opacity: role === "admin" || z.zone === EXAMPLE_ZONE ? 0.62 : 0.16, transition: "opacity 300ms", pointerEvents: "none" }}
                >
                  {z.zone}
                </text>
              ))}

              {plate.trees.map((t, i) => {
                const inScope = visible.has(t.ward_id);
                return (
                  <circle
                    key={i}
                    cx={t.xy[0]}
                    cy={t.xy[1]}
                    r={5.2 * u}
                    fill={(HEALTH[t.health] ?? HEALTH.healthy).color}
                    stroke={inScope ? "#ffffff" : "none"}
                    strokeWidth={1.2}
                    vectorEffect="non-scaling-stroke"
                    className="survey-dot"
                    style={{
                      opacity: shown ? (inScope ? 0.95 : 0.14) : 0,
                      transform: shown ? "scale(1)" : "scale(0.2)",
                      transformOrigin: `${t.xy[0]}px ${t.xy[1]}px`,
                      transition: "opacity 450ms ease, transform 450ms cubic-bezier(.2,.8,.2,1)",
                      transitionDelay: shown && !hovered ? `${t.order}ms` : "0ms",
                      pointerEvents: "none",
                    }}
                  />
                );
              })}

              <g transform={`translate(${plate.view.x + 24 * u}, ${plate.view.y + plate.view.h - 24 * u})`} style={{ pointerEvents: "none" }}>
                <line x1="0" x2={plate.kmPx} y1="0" y2="0" stroke={INK} strokeOpacity="0.7" strokeWidth="1.2" vectorEffect="non-scaling-stroke" />
                <line x1="0" x2="0" y1={-4 * u} y2={4 * u} stroke={INK} strokeOpacity="0.7" strokeWidth="1.2" vectorEffect="non-scaling-stroke" />
                <line x1={plate.kmPx} x2={plate.kmPx} y1={-4 * u} y2={4 * u} stroke={INK} strokeOpacity="0.7" strokeWidth="1.2" vectorEffect="non-scaling-stroke" />
                <text x={plate.kmPx + 8 * u} y={5 * u} style={{ fontSize: 14 * u, fill: INK, opacity: 0.7 }}>1 km</text>
              </g>
            </svg>
          ) : (
            <div className="aspect-[4/3] w-full animate-pulse bg-white/40" aria-label="Loading the survey map" />
          )}

          {plate && (
            <svg
              viewBox={`0 0 ${WIDTH} ${plate.height}`}
              className="absolute bottom-3 right-3 w-[22%] min-w-[92px] max-w-[170px] h-auto rounded-xl bg-white/85 border border-[#dce8eb]"
              aria-hidden="true"
            >
              {plate.wards.map((w) => (
                <path key={w.ward_id} d={w.d} fill={visible.has(w.ward_id) ? "#e9f0ee" : "none"} stroke={INK} strokeOpacity="0.45" strokeWidth="0.8" vectorEffect="non-scaling-stroke" />
              ))}
              <rect x={plate.view.x} y={plate.view.y} width={plate.view.w} height={plate.view.h} fill="none" stroke="#a4472f" strokeWidth="1.2" vectorEffect="non-scaling-stroke" />
            </svg>
          )}

          {hoveredWard && (
            <div className="absolute top-4 right-4 max-w-[15rem] rounded-2xl bg-white/95 border border-[#dce8eb] px-4 py-3 shadow-[0_8px_30px_rgba(20,23,26,0.08)]">
              <div className="font-serif text-xl leading-tight text-[#14171a]">{hoveredWard.name}</div>
              <div className="text-xs text-slate-500 mt-0.5">{hoveredWard.zone} zone</div>
              <div className="text-sm text-slate-700 mt-2">
                {hoveredTrees.length === 0
                  ? "No trees catalogued here yet."
                  : `${hoveredTrees.length} trees, ${healthCounts(hoveredTrees).healthy} healthy`}
              </div>
              {!visible.has(hoveredWard.ward_id) && (
                <div className="text-xs text-[#a4472f] mt-1">Hidden from this role</div>
              )}
            </div>
          )}
        </div>

        <p className="mt-4 text-[15px] leading-relaxed text-slate-700 max-w-[62ch]" aria-live="polite">{scopeSentence}</p>

        {legend && (
          <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-sm text-slate-600">
            {([["healthy", legend.healthy], ["monitor", legend.monitor], ["under_treatment", legend.under_treatment], ["diseased", legend.diseased]] as const).map(([k, n]) => (
              <li key={k} className="flex items-center gap-2">
                <span className="inline-block w-2.5 h-2.5 rounded-full" style={{ background: HEALTH[k].color }} />
                {HEALTH[k].label} <span className="tabular-nums text-slate-900">{n}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <aside className="lg:col-span-4 lg:pt-14">
        {data && (
          <>
            <dl className="divide-y divide-[#dce8eb] border-y border-[#dce8eb]">
              {[
                [data.totals.trees.toLocaleString(), `trees of ${data.totals.species} species, each with a tag and a GPS point`],
                [String(data.totals.wards), `wards, grouped into ${data.totals.zones} zones with their own supervisor`],
                [data.totals.inspections.toLocaleString(), `field inspections recorded${data.totals.since ? ` since ${data.totals.since}` : ""}`],
                [data.totals.reference_photos.toLocaleString(), "reference photos that new field photos are matched against"],
              ].map(([n, label]) => (
                <div key={label} className="flex items-baseline gap-4 py-4">
                  <dt className="font-serif text-4xl leading-none text-[#14171a] tabular-nums min-w-[4.5rem]">{n}</dt>
                  <dd className="text-sm leading-snug text-slate-600">{label}</dd>
                </div>
              ))}
            </dl>

            <h3 className="font-serif text-2xl text-[#14171a] mt-10">What inspectors are finding</h3>
            <ol className="mt-3 space-y-3.5">
              {data.findings.map((f) => {
                const sev = SEVERITY[f.severity] ?? SEVERITY.MEDIUM;
                return (
                  <li key={f.name}>
                    <div className="flex items-baseline justify-between gap-3 text-sm">
                      <span className="text-slate-900">{f.name}</span>
                      <span className="tabular-nums text-slate-600 shrink-0">{f.cases} cases</span>
                    </div>
                    <div className="mt-1.5 flex items-center gap-3">
                      <div className="h-[3px] flex-1 rounded-full bg-[#e6eff1] overflow-hidden">
                        <div className="h-full rounded-full" style={{ width: `${(f.cases / maxCases) * 100}%`, background: sev.color }} />
                      </div>
                      <span className="text-xs shrink-0" style={{ color: sev.color }}>{sev.label}</span>
                    </div>
                  </li>
                );
              })}
            </ol>
          </>
        )}
      </aside>
    </div>
  );
}
