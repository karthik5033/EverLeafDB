import fs from "fs";
import path from "path";
import { CITIZEN_REPORTS_STORE, CitizenReport } from "./citizen-reporting";

function getStoreFilePath(): string {
  const cwd = process.cwd();
  const dataDir = fs.existsSync(path.join(cwd, "data"))
    ? path.join(cwd, "data")
    : path.join(cwd, "..", "data");
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }
  return path.join(dataDir, "citizen_reports.json");
}

let lastLoadedMtime = -1;

export function hydrateCitizenReports(): void {
  try {
    const filePath = getStoreFilePath();
    if (!fs.existsSync(filePath)) return;

    const mtime = fs.statSync(filePath).mtimeMs;
    if (mtime === lastLoadedMtime) return;
    lastLoadedMtime = mtime;

    const raw = fs.readFileSync(filePath, "utf8");
    const saved = JSON.parse(raw) as CitizenReport[];
    if (!Array.isArray(saved)) return;

    const existingIds = new Set(CITIZEN_REPORTS_STORE.map((r) => r.report_id));
    for (const item of [...saved].reverse()) {
      if (item?.report_id && !existingIds.has(item.report_id)) {
        CITIZEN_REPORTS_STORE.unshift(item);
        existingIds.add(item.report_id);
      } else if (item?.report_id) {
        const idx = CITIZEN_REPORTS_STORE.findIndex((r) => r.report_id === item.report_id);
        if (idx !== -1) CITIZEN_REPORTS_STORE[idx] = item;
      }
    }
  } catch {
    // Ignore corrupt or unreadable cache; fall back to in-memory seed
  }
}

export function persistCitizenReports(): void {
  try {
    const filePath = getStoreFilePath();
    fs.writeFileSync(filePath, JSON.stringify(CITIZEN_REPORTS_STORE, null, 2), "utf8");
    lastLoadedMtime = fs.statSync(filePath).mtimeMs;
  } catch {
    // Ignore write failures in read-only test environments
  }
}
