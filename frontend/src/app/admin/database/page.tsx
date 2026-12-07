"use client";

import React, { useState, useEffect, useMemo } from "react";
import { DashboardShell } from "@/components/DashboardShell";
import { Search, Database as DbIcon, Image as ImageIcon, X, Copy, Check, Trash2 } from "lucide-react";

interface TableSummary {
  name: string;
  row_count: number;
}

interface ImageAsset {
  id?: string;
  filename: string;
  category: string;
  url: string;
  size_kb: number;
  details?: string;
}

interface RecordImage {
  url: string;
  label: string;
  source: string;
}

export default function DatabaseExplorerPage() {
  const [activeTab, setActiveTab] = useState<"tables" | "images">("tables");
  const [tables, setTables] = useState<TableSummary[]>([]);
  const [activeTable, setActiveTable] = useState("trees");
  const [columns, setColumns] = useState<string[]>([]);
  const [rows, setRows] = useState<Record<string, unknown>[]>([]);
  const [images, setImages] = useState<ImageAsset[]>([]);
  const [imageCategory, setImageCategory] = useState("all");
  const [search, setSearch] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const copyImageId = async (id: string) => {
    try {
      await navigator.clipboard.writeText(id);
      setCopiedId(id);
      setTimeout(() => setCopiedId((c) => (c === id ? null : c)), 1500);
    } catch {
      // Clipboard can be blocked (e.g. non-secure origin); the ID is still visible to select.
    }
  };
  const [loading, setLoading] = useState(true);
  const [selectedRowIndex, setSelectedRowIndex] = useState<number | null>(null);
  const [selectedImages, setSelectedImages] = useState<RecordImage[]>([]);
  const [selectedRecord, setSelectedRecord] = useState<Record<string, unknown> | null>(null);
  const [loadingImages, setLoadingImages] = useState(false);

  const loadDatabase = async (tableName: string) => {
    setLoading(true);
    setSelectedRowIndex(null);
    setSelectedImages([]);
    setSelectedRecord(null);
    try {
      const res = await fetch(`/api/admin/database?table=${encodeURIComponent(tableName)}`);
      const data = await res.json();
      if (data.success) {
        setTables(data.tables || []);
        setColumns(data.columns || []);
        setRows(data.rows || []);
        setImages(data.images || []);
      }
    } catch (err) {
      console.error("Failed to load database explorer:", err);
    } finally {
      setLoading(false);
    }
  };

  const handleRowClick = async (originalIdx: number) => {
    setSelectedRowIndex(originalIdx);
    setLoadingImages(true);
    setSelectedImages([]);
    try {
      const res = await fetch(
        `/api/admin/database?table=${encodeURIComponent(activeTable)}&inspect_index=${originalIdx}`
      );
      const data = await res.json();
      if (data.success) {
        setSelectedImages(data.record_images || []);
        setSelectedRecord(data.record || null);
      }
    } catch (err) {
      console.error("Failed to fetch record images:", err);
    } finally {
      setLoadingImages(false);
    }
  };

  const deleteFromDb = async (body: object, what: string) => {
    if (!window.confirm(`Permanently delete ${what}? This cannot be undone.`)) return;
    try {
      const res = await fetch("/api/admin/database", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!data.success) return window.alert(data.error || "Delete failed.");
      loadDatabase(activeTable);
    } catch {
      window.alert("Delete failed.");
    }
  };

  useEffect(() => {
    loadDatabase(activeTable);
  }, [activeTable]);

  const filteredRows = useMemo(() => {
    const indexed = rows.map((row, originalIdx) => ({ row, originalIdx }));
    if (!search.trim()) return indexed;
    const q = search.toLowerCase();
    return indexed.filter(({ row }) =>
      Object.values(row).some((v) => String(v ?? "").toLowerCase().includes(q))
    );
  }, [rows, search]);

  const imageCategories = useMemo(() => {
    const cats = Array.from(new Set(images.map((i) => i.category)));
    return ["all", ...cats];
  }, [images]);

  const filteredImages = useMemo(() => {
    return images.filter((img) => {
      if (imageCategory !== "all" && img.category !== imageCategory) return false;
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        return [img.id, img.filename, img.category, img.details, img.url]
          .some((v) => (v ?? "").toLowerCase().includes(q));
      }
      return true;
    });
  }, [images, imageCategory, search]);

  return (
    <DashboardShell>
      <div className="p-4 sm:p-6 md:p-8 max-w-[1500px] w-full mx-auto space-y-6 pb-20">
        {/* Header */}
        <div className="pb-5 border-b border-slate-200/80 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h1 className="font-serif text-3xl sm:text-4xl tracking-tight text-slate-950">
              Database &amp; Media
            </h1>
            <p className="text-sm text-slate-500 mt-1">
              Browse all {tables.length || 14} normalized database tables and {images.length} stored botanical &amp; hazard images.
            </p>
          </div>

          <div className="inline-flex flex-wrap sm:flex-nowrap w-full sm:w-auto rounded-2xl sm:rounded-full bg-white/80 p-1 border border-white/90 gap-1">
            <button
              type="button"
              onClick={() => {
                setActiveTab("tables");
                setSearch("");
              }}
              className={`min-h-10 sm:min-h-0 flex-1 sm:flex-initial justify-center inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-xs font-medium transition-colors ${
                activeTab === "tables"
                  ? "bg-[#1e3a42] text-white"
                  : "text-slate-600 hover:text-slate-950"
              }`}
            >
              <DbIcon className="w-3.5 h-3.5" />
              Data Tables ({tables.length || 14})
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab("images");
                setSearch("");
              }}
              className={`min-h-10 sm:min-h-0 flex-1 sm:flex-initial justify-center inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-xs font-medium transition-colors ${
                activeTab === "images"
                  ? "bg-[#1e3a42] text-white"
                  : "text-slate-600 hover:text-slate-950"
              }`}
            >
              <ImageIcon className="w-3.5 h-3.5" />
              Images ({images.length})
            </button>
          </div>
        </div>

        {/* Search Bar */}
        <div className="rounded-2xl bg-white/80 backdrop-blur-sm border border-white/90 p-3 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={
                activeTab === "tables"
                  ? `Filter rows in ${activeTable}...`
                  : "Search images by ID, name, species, tracking code or category..."
              }
              className="w-full min-h-10 sm:min-h-0 rounded-xl border border-[#dce8eb] bg-white pl-9 pr-3 py-2 text-base sm:text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-[#1e3a42]"
            />
          </div>

          {activeTab === "images" && (
            <div className="flex flex-wrap items-center gap-1.5">
              {imageCategories.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setImageCategory(cat)}
                  className={`min-h-10 sm:min-h-0 px-3 py-1 rounded-full text-xs font-medium capitalize transition-colors ${
                    imageCategory === cat
                      ? "bg-[#1e3a42] text-white"
                      : "bg-[#f4f8f9] text-slate-600 border border-[#dce8eb] hover:text-slate-950"
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          )}
        </div>

        {activeTab === "tables" ? (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Table Selector */}
            <div className="lg:col-span-3 rounded-2xl bg-white/80 backdrop-blur-sm border border-white/90 p-3 space-y-2">
              <div className="px-2.5 py-1 text-[11px] font-medium text-slate-400">
                Physical Tables
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-1 gap-1.5">
                {tables.map((t) => (
                  <button
                    key={t.name}
                    type="button"
                    onClick={() => setActiveTable(t.name)}
                    className={`w-full min-h-10 lg:min-h-0 flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs transition-colors ${
                      activeTable === t.name
                        ? "bg-[#1e3a42] text-white font-medium"
                        : "text-slate-700 hover:bg-[#f4f8f9]"
                    }`}
                  >
                    <span className="font-mono truncate">{t.name}</span>
                    <span
                      className={`font-mono text-[11px] shrink-0 ${
                        activeTable === t.name ? "text-white/80" : "text-slate-400"
                      }`}
                    >
                      {t.row_count}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            {/* Active Table Grid */}
            <div className="lg:col-span-9 min-w-0 space-y-4">
              <div className="rounded-2xl bg-white/85 backdrop-blur-sm border border-white/90 overflow-hidden">
                <div className="px-4 py-3 border-b border-[#e5eef0] bg-[#f4f8f9]/80 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-mono font-semibold text-slate-900">
                    {activeTable}
                  </span>
                  <span className="font-mono text-slate-500">
                    {loading ? "Loading..." : `${filteredRows.length} rows · click a row to fetch images`}
                  </span>
                </div>

                <div className="overflow-x-auto max-h-[560px] overflow-y-auto custom-scrollbar">
                  <table className="w-full text-left border-collapse font-mono text-xs">
                    <thead className="sticky top-0 z-10 bg-[#f4f8f9] border-b border-[#e5eef0]">
                      <tr>
                        {columns.map((col) => (
                          <th
                            key={col}
                            className="px-3 py-2.5 text-[11px] font-semibold text-slate-600 uppercase whitespace-nowrap"
                          >
                            {col}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#eef5f7] text-[11px]">
                      {filteredRows.map(({ row, originalIdx }) => {
                        const isSelected = selectedRowIndex === originalIdx;
                        return (
                          <tr
                            key={originalIdx}
                            onClick={() => handleRowClick(originalIdx)}
                            className={`cursor-pointer transition-colors ${
                              isSelected
                                ? "bg-[#e7f1f3]"
                                : "hover:bg-[#f4f8f9]/60"
                            }`}
                          >
                            {columns.map((col) => {
                              const val = row[col];
                              const str =
                                val === null || val === undefined
                                  ? "—"
                                  : typeof val === "object"
                                  ? JSON.stringify(val)
                                  : String(val);
                              return (
                                <td
                                  key={col}
                                  className="px-3 py-2 text-slate-800 max-w-[260px] truncate"
                                  title={str}
                                >
                                  {str}
                                </td>
                              );
                            })}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {selectedRowIndex !== null && (
                <div className="rounded-2xl bg-white/85 backdrop-blur-sm border border-white/90 p-4 space-y-3">
                  <div className="flex items-center justify-between border-b border-[#e5eef0] pb-2.5">
                    <div className="text-xs font-mono text-slate-900 font-semibold">
                      Fetched Images — {activeTable}
                      {selectedRecord && columns[0] ? ` (${String(selectedRecord[columns[0]] ?? "")})` : ""}
                    </div>
                    <div className="flex items-center gap-1">
                    {selectedRecord && activeTable !== "audit_log" && (
                      <button
                        type="button"
                        onClick={() =>
                          deleteFromDb(
                            { table: activeTable, key: selectedRecord },
                            `this row from ${activeTable}`
                          )
                        }
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs text-red-600 hover:bg-red-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Delete row
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedRowIndex(null);
                        setSelectedImages([]);
                        setSelectedRecord(null);
                      }}
                      className="text-slate-400 hover:text-slate-700 p-1"
                      title="Close preview"
                    >
                      <X className="w-4 h-4" />
                    </button>
                    </div>
                  </div>

                  {loadingImages ? (
                    <div className="text-xs text-slate-500 py-4">
                      Fetching linked images...
                    </div>
                  ) : selectedImages.length === 0 ? (
                    <div className="text-xs text-slate-500 py-4">
                      No images linked to this record.
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                      {selectedImages.map((img) => (
                        <a
                          key={img.url}
                          href={img.url}
                          target="_blank"
                          rel="noreferrer"
                          className="rounded-xl bg-[#f4f8f9] border border-[#dce8eb] overflow-hidden hover:border-slate-400 transition-colors"
                        >
                          <div className="aspect-[4/3] bg-white overflow-hidden">
                            <img
                              src={img.url}
                              alt={img.label}
                              className="w-full h-full object-cover"
                            />
                          </div>
                          <div className="p-2 space-y-0.5">
                            <div className="text-xs font-medium text-slate-900 truncate">
                              {img.label}
                            </div>
                            <div className="text-[11px] font-mono text-slate-500 truncate">
                              {img.source}
                            </div>
                          </div>
                        </a>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        ) : (
          /* Images Grid */
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
            {filteredImages.map((img) => (
              <a
                key={img.url}
                href={img.url}
                target="_blank"
                rel="noreferrer"
                className="group rounded-2xl bg-white/85 border border-white/90 overflow-hidden hover:border-slate-300 transition-colors"
              >
                <div className="aspect-[4/3] bg-[#f4f8f9] overflow-hidden">
                  <img
                    src={img.url}
                    alt={img.filename}
                    loading="lazy"
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                  />
                </div>
                <div className="p-2.5 space-y-0.5">
                  <div className="text-xs font-medium text-slate-900 truncate" title={img.details || img.filename}>
                    {img.filename}
                  </div>
                  {img.id && (
                    <div className="flex items-center gap-1">
                      <span className="flex-1 min-w-0 truncate text-[10px] font-mono text-slate-500 select-all" title={img.id}>
                        {img.id}
                      </span>
                      <button
                        type="button"
                        aria-label={`Copy image ID ${img.id}`}
                        title="Copy ID"
                        onClick={(e) => {
                          // the card is a link to the full image; don't open it when copying
                          e.preventDefault();
                          e.stopPropagation();
                          copyImageId(img.id!);
                        }}
                        className="shrink-0 p-1 rounded-md text-slate-400 hover:text-slate-800 hover:bg-slate-100"
                      >
                        {copiedId === img.id ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                      </button>
                      {img.category.endsWith("(db)") && (
                        <button
                          type="button"
                          aria-label={`Delete image ${img.id}`}
                          title="Delete image"
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            deleteFromDb({ image_id: img.id }, `image "${img.filename}"`);
                          }}
                          className="shrink-0 p-1 rounded-md text-slate-400 hover:text-red-600 hover:bg-red-50"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  )}
                  <div className="flex items-center justify-between text-[11px] font-mono text-slate-500">
                    <span className="capitalize">{img.category}</span>
                    <span>{img.size_kb} KB</span>
                  </div>
                </div>
              </a>
            ))}
          </div>
        )}
      </div>
    </DashboardShell>
  );
}
