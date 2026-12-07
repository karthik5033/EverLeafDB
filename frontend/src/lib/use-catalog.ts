"use client";

import { useEffect, useState } from "react";
import type { Disease, SpeciesSeed, TreatmentSeed, Tree, Ward } from "@/lib/db";

export interface Catalog {
  wards: Ward[];
  trees: Tree[];
  species: SpeciesSeed[];
  diseases: Disease[];
  treatments: TreatmentSeed[];
}

const EMPTY: Catalog = { wards: [], trees: [], species: [], diseases: [], treatments: [] };
// One request per page load, shared by every component that calls useCatalog().
let pending: Promise<Catalog> | null = null;

export function loadCatalog(): Promise<Catalog> {
  pending ??= fetch("/api/catalog")
    .then((r) => r.json())
    .then((d) => {
      if (!d.success) throw new Error(d.error || "Catalog unavailable");
      return d as Catalog;
    })
    .catch((e) => {
      pending = null; // allow a retry on the next mount
      throw e;
    });
  return pending;
}

/** PostgreSQL wards, trees, species, diseases and treatments; empty arrays until loaded. */
export function useCatalog(): Catalog & { loading: boolean; error: string | null } {
  const [data, setData] = useState<Catalog>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    loadCatalog()
      .then((c) => alive && setData(c))
      .catch((e: Error) => alive && setError(e.message))
      .finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, []);
  return { ...data, loading, error };
}
