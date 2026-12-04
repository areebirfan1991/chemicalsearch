// @ts-nocheck
import { useState, useCallback, useRef, useEffect } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useRouter } from "@tanstack/react-router";
import { logout, getPreload } from "@/lib/gate.functions";
import * as XLSX from "xlsx";
import { processSpreadsheet, type FileData } from "@/lib/spreadsheet-reader";
import { Button } from "@/components/ui/button";
import FileSaver from "file-saver";
const { saveAs } = FileSaver;
import {
  Search,
  Upload,
  Download,
  X,
  FileSpreadsheet,
  Loader2,
  ChevronDown,
  ChevronUp,
  LogOut,
} from "lucide-react";

// These are the fixed heading columns shown first when a row is expanded.
const HEADING_COLS = [
  "GD Number",
  "Item Description",
  "IMPORTAR",
  "origin",
  "VALUE",
  "Currency",
  "QUANTITY",
  "UOM",
  "IMPORTAR VALUE",
  "supplier",
];

// All file columns shown in the table (no cutoff).
const PRIMARY_COUNT = 9999;
const MOBILE_FILE_LIMIT = 50 * 1024 * 1024;

function isMobileBrowser() {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent;
  return /iPhone|iPad|iPod|Android|Mobile/i.test(ua) ||
    (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

function mobileFileSizeError(name: string, size: number) {
  const megabytes = (size / (1024 * 1024)).toFixed(1);
  return `"${name}" is ${megabytes} MB. Phone browsers may not handle files over 50 MB; split it into smaller files or open it on a computer.`;
}

type RowResult = {
  sheet: string;
  fileName: string;
  rowIndex: number;
  data: Record<string, string>;
  allFileHeaders: string[];
};

function HL({
  text,
  queries,
  caseSensitive,
}: {
  text: string;
  queries: string[];
  caseSensitive: boolean;
}) {
  const active = queries.filter((q) => q.trim());
  if (!active.length) return <>{text}</>;
  const pattern = active
    .map((q) => q.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("|");
  const parts = text.split(new RegExp(`(${pattern})`, caseSensitive ? "g" : "gi"));
  return (
    <>
      {parts.map((p, i) => {
        const hit = active.some((q) =>
          caseSensitive ? p === q.trim() : p.toLowerCase() === q.trim().toLowerCase()
        );
        return hit ? (
          <mark key={i} className="bg-primary/30 text-primary rounded-sm px-px">
            {p}
          </mark>
        ) : (
          <span key={i}>{p}</span>
        );
      })}
    </>
  );
}

export default function ChemSearch() {
  const router = useRouter();
  const doLogout = useServerFn(logout);
  const [files, setFiles] = useState<FileData[]>([]);
  const [query, setQuery] = useState("");
  const [aliasQuery, setAliasQuery] = useState("");
  const [results, setResults] = useState<RowResult[]>([]);
  const [primaryCols, setPrimaryCols] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number; name: string } | null>(null);
  const [searched, setSearched] = useState(false);
  const [expandedRows, setExpandedRows] = useState<Set<number>>(new Set());
  const [matchMode, setMatchMode] = useState<"contains" | "exact" | "starts">("contains");
  const [caseSensitive, setCaseSensitive] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const pendingFiles = useRef<File[]>([]);
  const processingFiles = useRef(false);
  const processFile = processSpreadsheet;

  const handleFiles = async (incoming: FileList | File[] | null) => {
    if (!incoming || incoming.length === 0) return;
    pendingFiles.current.push(...Array.from(incoming));
    if (processingFiles.current) return;
    processingFiles.current = true;
    setLoadingFiles(true);
    setUploadError(null);
    const errors: string[] = [];
    let done = 0;
    while (pendingFiles.current.length > 0) {
      const f = pendingFiles.current.shift();
      if (!f) break;
      setProgress({ done, total: done + 1 + pendingFiles.current.length, name: f.name });
      try {
        if (isMobileBrowser() && f.size > MOBILE_FILE_LIMIT) {
          errors.push(mobileFileSizeError(f.name, f.size));
          done++;
          continue;
        }
        const fileData = await processFile(f);
        setFiles((prev) => {
          const next = [...prev];
          const at = next.findIndex((file) => file.name === fileData.name);
          if (at >= 0) next[at] = fileData;
          else next.push(fileData);
          return next;
        });
        const firstSheet = Object.values(fileData.sheets)[0];
        if (firstSheet) setPrimaryCols((prev) => prev.length ? prev : firstSheet.headers.slice(0, PRIMARY_COUNT));
      } catch (err) {
        console.error("Upload failed", f.name, err);
        errors.push(err instanceof Error ? err.message : `Couldn't open "${f.name}".`);
      }
      done++;
    }
    if (errors.length) setUploadError(errors.join(" "));
    processingFiles.current = false;
    setProgress(null);
    setLoadingFiles(false);
  };

  const preloadStarted = useRef(false);
  const fetchPreload = useServerFn(getPreload);
  const [pendingPreload, setPendingPreload] = useState<{ url: string; name: string } | null>(null);
  const loadPreload = async (info: { url: string; name: string }) => {
    setPendingPreload(null);
    setLoadingFiles(true);
    try {
      const res = await fetch(info.url);
      if (!res.ok) throw new Error();
      const responseSize = Number(res.headers.get("content-length"));
      if (isMobileBrowser() && responseSize > MOBILE_FILE_LIMIT) {
        res.body?.cancel().catch(() => undefined);
        throw new Error(mobileFileSizeError(info.name, responseSize));
      }
      const blob = await res.blob();
      if (isMobileBrowser() && blob.size > MOBILE_FILE_LIMIT) {
        throw new Error(mobileFileSizeError(info.name, blob.size));
      }
      await handleFiles([new File([blob], info.name)]);
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : `Couldn't load the preloaded file "${info.name}".`);
      setLoadingFiles(false);
    }
  };
  useEffect(() => {
    if (preloadStarted.current) return;
    preloadStarted.current = true;
    (async () => {
      const info = await fetchPreload().catch(() => null);
      if (!info) return;
      // Phones (esp. iOS Safari) kill the tab when a huge file is opened
      // automatically on load, causing a crash/reload loop. Wait for a tap.
      if (isMobileBrowser()) setPendingPreload(info);
      else void loadPreload(info);
    })();
  }, []);

  const removeFile = (name: string) => {
    setFiles((prev) => {
      const next = prev.filter((f) => f.name !== name);
      if (next.length === 0) setPrimaryCols([]);
      return next;
    });
    setResults((prev) => prev.filter((r) => r.fileName !== name));
  };

  const matches = useCallback(
    (val: string, q: string) => {
      const v = caseSensitive ? val : val.toLowerCase();
      const qn = caseSensitive ? q.trim() : q.trim().toLowerCase();
      if (matchMode === "exact") return v === qn;
      if (matchMode === "starts") return v.startsWith(qn);
      return v.includes(qn);
    },
    [matchMode, caseSensitive]
  );

  const runSearch = useCallback(() => {
    if ((!query.trim() && !aliasQuery.trim()) || files.length === 0) return;
    setLoading(true);
    setSearched(true);
    setExpandedRows(new Set());

    setTimeout(() => {
      const found: RowResult[] = [];

      for (const file of files) {
        for (const [sheetName, { headers, rows }] of Object.entries(file.sheets)) {
          rows.forEach((row, ri) => {
            const vals = Object.values(row);
            const mainOk = query.trim() ? vals.some((v) => matches(v, query)) : true;
            const aliasOk = aliasQuery.trim() ? vals.some((v) => matches(v, aliasQuery)) : true;
            if (mainOk && aliasOk) {
              found.push({
                sheet: sheetName,
                fileName: file.name,
                rowIndex: ri + 2,
                data: row,
                allFileHeaders: headers,
              });
            }
          });
        }
      }

      setResults(found);
      setLoading(false);
    }, 0);
  }, [query, aliasQuery, files, matches]);

  const exportResults = () => {
    if (!results.length) return;
    const allHeaders: string[] = [];
    results.forEach((r) =>
      r.allFileHeaders.forEach((h) => {
        if (!allHeaders.includes(h)) allHeaders.push(h);
      })
    );
    const cols = ["Source File", "Sheet", "Original Row", ...allHeaders];
    const aoa = [
      cols,
      ...results.map((r) => [
        r.fileName,
        r.sheet,
        r.rowIndex,
        ...allHeaders.map((h) => r.data[h] ?? ""),
      ]),
    ];
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws["!cols"] = cols.map((h, ci) => ({
      wch: Math.min(Math.max(h.length, ...aoa.slice(1).map((row) => String(row[ci] ?? "").length)) + 2, 50),
    }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Results");
    saveAs(
      new Blob([XLSX.write(wb, { bookType: "xlsx", type: "array" })], {
        type: "application/octet-stream",
      }),
      `chem_search_${(query || aliasQuery).replace(/\s+/g, "_")}_results.xlsx`
    );
  };

  const toggleRow = (i: number) =>
    setExpandedRows((prev) => {
      const s = new Set(prev);
      s.has(i) ? s.delete(i) : s.add(i);
      return s;
    });

  const clearSearch = () => {
    setQuery("");
    setAliasQuery("");
  };

  const totalRows = files.reduce(
    (acc, f) => acc + Object.values(f.sheets).reduce((a, s) => a + s.rows.length, 0),
    0
  );

  const activeQueries = [query, aliasQuery].filter((q) => q.trim());

  return (
    <div
      className="min-h-screen bg-background text-foreground flex flex-col"
      style={{ fontFamily: "'Inter', sans-serif" }}
    >
      {/* Header */}
      <header className="border-b border-border px-6 py-3 flex items-center justify-between flex-shrink-0">
        <div className="flex items-center gap-3">
          <div className="w-7 h-7 rounded bg-primary flex items-center justify-center">
            <FileSpreadsheet className="w-3.5 h-3.5 text-primary-foreground" />
          </div>
          <div>
            <h1
              className="text-sm font-semibold tracking-tight leading-none"
              style={{ fontFamily: "'DM Mono', monospace" }}
            >
              ChemSearch
            </h1>
            <p className="text-[11px] text-muted-foreground mt-0.5">Excel chemical compound finder</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {results.length > 0 && (
            <button
              onClick={exportResults}
              className="flex items-center gap-2 px-3 py-1.5 bg-primary text-primary-foreground text-xs font-semibold rounded hover:bg-primary/90 transition-colors"
              style={{ fontFamily: "'DM Mono', monospace" }}
            >
              <Download className="w-3.5 h-3.5" />
              Export {results.length} rows — single sheet
            </button>
          )}
          <button
            type="button"
            onClick={async () => {
              await doLogout();
              router.invalidate();
            }}
            className="flex items-center gap-2 px-3 py-1.5 border border-border text-muted-foreground hover:text-foreground hover:border-primary/50 text-xs font-semibold rounded transition-colors"
            style={{ fontFamily: "'DM Mono', monospace" }}
          >
            <LogOut className="w-3.5 h-3.5" />
            Log out
          </button>
        </div>
      </header>

      <div className="flex-1 flex flex-col px-6 py-4 gap-4 min-h-0">
        {/* Controls */}
        <div className="flex-shrink-0 space-y-3">
          {/* Drop zone */}
          <div
            className="border border-dashed border-border rounded-lg p-4 text-center transition-all space-y-3"
            onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; }}
            onDrop={(e) => { e.preventDefault(); handleFiles(Array.from(e.dataTransfer.files)); }}
          >
            <input
              id="chem-file-input"
              ref={fileInputRef}
              type="file"
              multiple
              aria-label="Add Excel files"
              className="sr-only"
              onChange={(e) => {
                const input = e.currentTarget;
                const list = input.files ? Array.from(input.files) : [];
                input.value = "";
                void handleFiles(list);
              }}
            />
            {loadingFiles ? (
              <div role="status" className="flex items-center justify-center gap-2 text-muted-foreground min-w-0">
                <Loader2 className="w-4 h-4 animate-spin text-primary" />
                <span className="text-xs text-center break-all" style={{ fontFamily: "'DM Mono', monospace" }}>
                  {progress && progress.total > 1
                    ? `Parsing file ${progress.done + 1} of ${progress.total} — ${progress.name}`
                    : "Parsing file…"}
                </span>
              </div>
            ) : (
              <div className="flex items-center justify-center gap-3">
                <Upload className="w-4 h-4 text-muted-foreground flex-shrink-0" />
                <span className="text-xs">
                  {files.length ? `${files.length} files loaded` : "Excel files"}
                  <span className="text-muted-foreground ml-2">
                    .xlsx · .xls · .csv
                  </span>
                </span>
              </div>
            )}
            <Button type="button" variant="outline" onClick={() => fileInputRef.current?.click()}>
              <Upload />
              {files.length || loadingFiles ? "Add more files" : "Add files"}
            </Button>
          </div>
          {pendingPreload && !loadingFiles && (
            <p className="text-xs text-muted-foreground">
              Preloaded file "{pendingPreload.name}" is ready.{" "}
              <button type="button" className="underline text-primary" onClick={() => loadPreload(pendingPreload)}>
                Tap to load it
              </button>{" "}
              (large files may be too big for some phones).
            </p>
          )}
          {uploadError && (
            <p className="text-xs text-destructive" role="alert">{uploadError}</p>
          )}

          {/* File chips */}
          {files.length > 0 && (
            <div className="flex flex-wrap gap-2 items-center">
              <span className="text-[11px] text-muted-foreground" style={{ fontFamily: "'DM Mono', monospace" }}>
                {files.length} files · {totalRows.toLocaleString()} rows loaded
              </span>
              {files.map((f) => {
                const sc = Object.keys(f.sheets).length;
                const rc = Object.values(f.sheets).reduce((a, s) => a + s.rows.length, 0);
                return (
                  <div key={f.name} className="flex items-center gap-1.5 bg-secondary px-2.5 py-1 rounded text-[11px] border border-border">
                    <FileSpreadsheet className="w-3 h-3 text-primary flex-shrink-0" />
                    <span className="text-foreground max-w-[180px] truncate" style={{ fontFamily: "'DM Mono', monospace" }}>{f.name}</span>
                    <span className="text-muted-foreground">{sc}sh / {rc.toLocaleString()}r</span>
                    <button onClick={() => removeFile(f.name)} className="text-muted-foreground hover:text-destructive transition-colors">
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {/* Search row */}
          <div className="flex flex-wrap gap-2 items-center">
            {/* Main search */}
            <div className="relative w-full min-w-0 sm:flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" />
              <input
                type="text"
                inputMode="search"
                enterKeyHint="search"
                autoCorrect="off"
                autoCapitalize="off"
                spellCheck={false}
                aria-label="Search chemicals"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && runSearch()}
                placeholder="Chemical name, CAS number, description…"
                className="w-full min-w-0 bg-input text-foreground border border-border rounded-lg pl-10 pr-10 py-2 text-base sm:text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring focus:border-primary/50 transition-colors"
                style={{ fontFamily: "'DM Mono', monospace" }}
              />
              {(query.trim() || aliasQuery.trim()) && (
                <button
                  type="button"
                  onClick={clearSearch}
                  aria-label="Clear search"
                  title="Clear search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1.5 text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            {/* Alias search */}
            <div className="relative w-full min-w-0 sm:w-52">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground pointer-events-none" />
              <input
                type="text"
                inputMode="search"
                enterKeyHint="search"
                autoCorrect="off"
                autoCapitalize="off"
                spellCheck={false}
                aria-label="Search by other name or alias"
                value={aliasQuery}
                onChange={(e) => setAliasQuery(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && runSearch()}
                placeholder="Other name / alias…"
                className="w-full min-w-0 bg-input text-foreground border border-dashed border-border rounded-lg pl-8 pr-9 py-2 text-base sm:text-xs placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring focus:border-primary/50 transition-colors"
                style={{ fontFamily: "'DM Mono', monospace" }}
              />
              {aliasQuery.trim() && (
                <button
                  type="button"
                  onClick={() => setAliasQuery("")}
                  aria-label="Clear alias"
                  title="Clear alias"
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Match mode, case option and search button */}
            <div className="flex flex-wrap gap-2 items-center w-full sm:w-auto">
              <div className="flex items-center gap-1 border border-border rounded-lg px-2 py-1 bg-input">
                {(["contains", "starts", "exact"] as const).map((m) => (
                  <button
                    key={m}
                    onClick={() => setMatchMode(m)}
                    className={`text-[11px] px-2 py-0.5 rounded transition-colors ${matchMode === m ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}
                    style={{ fontFamily: "'DM Mono', monospace" }}
                  >
                    {m}
                  </button>
                ))}
              </div>

              <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground cursor-pointer select-none" style={{ fontFamily: "'DM Mono', monospace" }}>
                <input type="checkbox" checked={caseSensitive} onChange={(e) => setCaseSensitive(e.target.checked)} className="accent-primary" />
                Aa
              </label>

              <button
                onClick={runSearch}
                disabled={loading || files.length === 0 || (!query.trim() && !aliasQuery.trim())}
                className="px-4 py-2 bg-primary text-primary-foreground text-sm font-semibold rounded-lg hover:bg-primary/90 disabled:opacity-40 disabled:cursor-not-allowed transition-colors flex items-center gap-2 whitespace-nowrap"
                style={{ fontFamily: "'DM Mono', monospace" }}
              >
                {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
                Search
              </button>

              <button
                type="button"
                onClick={clearSearch}
                aria-label="Clear all search text"
                title="Remove everything typed in the search boxes"
                className="px-3 py-2 bg-input border border-border text-muted-foreground text-sm font-semibold rounded-lg hover:text-foreground hover:border-primary/40 transition-colors flex items-center gap-1.5 whitespace-nowrap"
                style={{ fontFamily: "'DM Mono', monospace" }}
              >
                <X className="w-4 h-4" />
                Clear
              </button>
            </div>
          </div>
        </div>

        {/* Results */}
        {searched && !loading && (
          <div className="flex-1 flex flex-col min-h-0">
            <div
              className="flex items-center justify-between text-[11px] text-muted-foreground mb-2 flex-shrink-0"
              style={{ fontFamily: "'DM Mono', monospace" }}
            >
              <span>
                {results.length === 0
                  ? "No matches found"
                  : `${results.length.toLocaleString()} rows matched — click a row to expand all columns`}
              </span>
              {results.length > 0 && (
                <button onClick={exportResults} className="flex items-center gap-1.5 text-primary hover:underline">
                  <Download className="w-3 h-3" />
                  Export all to one sheet
                </button>
              )}
            </div>

            {results.length > 0 && primaryCols.length > 0 && (
              <div className="flex-1 min-h-0 border border-border rounded-lg overflow-hidden flex flex-col">
                <div className="overflow-auto flex-1">
                  <table className="text-xs border-collapse min-w-full">
                    <thead className="sticky top-0 z-10">
                      <tr className="bg-secondary border-b border-border">
                        {/* # col sticky */}
                        <th
                          className="text-left px-3 py-2 text-muted-foreground font-medium whitespace-nowrap border-r border-border sticky left-0 bg-secondary z-20"
                          style={{ fontFamily: "'DM Mono', monospace", minWidth: 56 }}
                        >
                          #
                        </th>
                        {primaryCols.map((col) => (
                          <th
                            key={col}
                            className="text-left px-3 py-2 text-muted-foreground font-medium whitespace-nowrap border-r border-border last:border-r-0"
                            style={{ fontFamily: "'DM Mono', monospace", minWidth: 130 }}
                          >
                            {col}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {results.map((r, i) => {
                        const expanded = expandedRows.has(i);
                        return (
                          <>
                            {/* Collapsed row — primary cols only */}
                            <tr
                              key={`r${i}`}
                              onClick={() => toggleRow(i)}
                              className={`cursor-pointer border-b border-border transition-colors group ${expanded ? "bg-secondary/60" : "hover:bg-secondary/40"}`}
                            >
                              <td
                                className={`px-3 py-1.5 border-r border-border sticky left-0 z-10 transition-colors whitespace-nowrap ${expanded ? "bg-secondary/60" : "bg-background group-hover:bg-secondary/40"}`}
                                style={{ fontFamily: "'DM Mono', monospace" }}
                              >
                                <div className="flex items-center gap-1.5 text-muted-foreground">
                                  {expanded
                                    ? <ChevronUp className="w-3 h-3 text-primary flex-shrink-0" />
                                    : <ChevronDown className="w-3 h-3 flex-shrink-0" />}
                                  <span>{i + 1}</span>
                                  <span className="opacity-40 text-[10px]">r{r.rowIndex}</span>
                                </div>
                              </td>
                              {primaryCols.map((col) => {
                                const val = r.data[col] ?? "";
                                return (
                                  <td
                                    key={col}
                                    className="px-3 py-1.5 border-r border-border last:border-r-0 max-w-[200px]"
                                    style={{ fontFamily: "'DM Mono', monospace" }}
                                  >
                                    <div className="truncate text-foreground">
                                      {val
                                        ? <HL text={val} queries={activeQueries} caseSensitive={caseSensitive} />
                                        : <span className="text-muted-foreground/30">—</span>}
                                    </div>
                                  </td>
                                );
                              })}
                            </tr>

                            {/* Expanded panel */}
                            {expanded && (() => {
                              // Map heading cols to their actual key in the file (case-insensitive, trimmed)
                              const resolvedHeadings = HEADING_COLS.map((hc) => ({
                                label: hc,
                                key: r.allFileHeaders.find(
                                  (fh) => fh.toLowerCase() === hc.toLowerCase()
                                ),
                              }));
                              // Extra cols = everything NOT matched by a heading col
                              const headingKeys = new Set(
                                resolvedHeadings.map((h) => h.key).filter(Boolean)
                              );
                              const extraCols = r.allFileHeaders.filter(
                                (fh) => !headingKeys.has(fh)
                              );

                              const renderCell = (val: string) =>
                                val
                                  ? <HL text={val} queries={activeQueries} caseSensitive={caseSensitive} />
                                  : <span className="text-muted-foreground/30">—</span>;

                              return (
                                <tr key={`e${i}`}>
                                  <td
                                    colSpan={1 + primaryCols.length}
                                    className="bg-muted/20 border-b border-border px-5 py-4"
                                  >
                                    {/* Row 1 — heading columns */}
                                    <p className="text-[10px] text-primary uppercase tracking-widest mb-2 font-medium" style={{ fontFamily: "'DM Mono', monospace" }}>
                                      Main fields
                                    </p>
                                    <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-x-6 gap-y-3 mb-4">
                                      {resolvedHeadings.map(({ label, key }) => {
                                        const val = key ? (r.data[key] ?? "") : "";
                                        return (
                                          <div key={label}>
                                            <div className="text-[10px] text-muted-foreground uppercase tracking-widest mb-0.5" style={{ fontFamily: "'DM Mono', monospace" }}>{label}</div>
                                            <div className="text-xs text-foreground break-words" style={{ fontFamily: "'DM Mono', monospace" }}>{renderCell(val)}</div>
                                          </div>
                                        );
                                      })}
                                    </div>

                                    {/* Row 2 — all other columns */}
                                    {extraCols.length > 0 && (
                                      <>
                                        <div className="border-t border-border/40 mb-3" />
                                        <p className="text-[10px] text-muted-foreground uppercase tracking-widest mb-2 font-medium" style={{ fontFamily: "'DM Mono', monospace" }}>
                                          Other fields
                                        </p>
                                        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-x-6 gap-y-3">
                                          {extraCols.map((col) => {
                                            const val = r.data[col] ?? "";
                                            return (
                                              <div key={col}>
                                                <div className="text-[10px] text-muted-foreground uppercase tracking-widest mb-0.5" style={{ fontFamily: "'DM Mono', monospace" }}>{col}</div>
                                                <div className="text-xs text-foreground break-words" style={{ fontFamily: "'DM Mono', monospace" }}>{renderCell(val)}</div>
                                              </div>
                                            );
                                          })}
                                        </div>
                                      </>
                                    )}
                                  </td>
                                </tr>
                              );
                            })()}
                          </>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Footer */}
                <div
                  className="border-t border-border px-4 py-2 text-[11px] text-muted-foreground flex items-center justify-between bg-secondary flex-shrink-0"
                  style={{ fontFamily: "'DM Mono', monospace" }}
                >
                  <span>{results.length.toLocaleString()} rows · {primaryCols.length} primary columns</span>
                  <button onClick={exportResults} className="flex items-center gap-1.5 text-primary hover:underline">
                    <Download className="w-3 h-3" />
                    Export .xlsx (1 sheet)
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Empty state */}
        {files.length === 0 && !loadingFiles && (
          <div className="flex-1 flex flex-col items-center justify-center text-muted-foreground">
            <FileSpreadsheet className="w-10 h-10 mb-3 opacity-20" />
            <p className="text-sm">Upload one or more Excel files to begin searching</p>
            <p className="text-xs mt-1 opacity-60">Searches every column in every sheet</p>
          </div>
        )}
      </div>
    </div>
  );
}
