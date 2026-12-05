import { afterEach, describe, expect, it, vi } from "vitest";
import * as XLSX from "xlsx";
import { processSpreadsheet, processSpreadsheetDirect, type FileData } from "./spreadsheet-reader";

type WorkerResponse =
  | { ok: true; data: FileData }
  | { ok: false; error: string };

class TestWorker {
  static latest: TestWorker | undefined;
  onmessage: ((event: MessageEvent<WorkerResponse>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessageerror: ((event: MessageEvent) => void) | null = null;
  receivedFile: File | undefined;
  terminated = false;

  constructor() {
    TestWorker.latest = this;
  }

  postMessage(file: File) {
    this.receivedFile = file;
  }

  terminate() {
    this.terminated = true;
  }

  reply(data: WorkerResponse) {
    this.onmessage?.({ data } as MessageEvent<WorkerResponse>);
  }

  fail(message: string) {
    this.onerror?.({ message } as ErrorEvent);
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
  TestWorker.latest = undefined;
});

describe("spreadsheet reader", () => {
  it("reads HTML saved as .xls across chunk and batch boundaries", async () => {
    const content = '<html><table><tr><th>Item</th><th>Code</th></tr>' +
      Array.from({ length: 270 }, (_, index) => `<tr><td>Acetone ${index}</td><td>${index}</td></tr>${" ".repeat(8000)}`).join("") +
      '</table></html>';
    const result = await processSpreadsheetDirect(new File([content], "all 2026.xls"));
    expect(result.sheets['Sheet1']?.rows).toHaveLength(270);
    expect(result.sheets['Sheet1']?.rows[269]).toEqual({ Item: "Acetone 269", Code: "269" });
  });

  it("reads binary XLS and XLSX without interpreting them as HTML", async () => {
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([["Item"], ["Acetone"]]), "Imports");
    for (const bookType of ["xls", "xlsx"] as const) {
      const bytes = XLSX.write(book, { type: "array", bookType });
      const result = await processSpreadsheetDirect(new File([bytes], `imports.${bookType}`));
      expect(result.sheets['Imports']?.rows[0]).toEqual({ Item: "Acetone" });
    }
  });

  it("keeps separate tables and decodes UTF-16 Excel exports", async () => {
    const text = '<html><table><tr><th>Item</th></tr><tr><td>Café</td></tr></table><table><tr><th>Item</th></tr><tr><td>Zinc</td></tr></table></html>';
    const bytes = new Uint8Array(2 + text.length * 2);
    bytes.set([255, 254]);
    const view = new DataView(bytes.buffer);
    for (let index = 0; index < text.length; index++) view.setUint16(2 + index * 2, text.charCodeAt(index), true);
    const result = await processSpreadsheetDirect(new File([bytes], "export.xls"));
    expect(result.sheets['Sheet1']?.rows[0]?.['Item']).toBe("Café");
    expect(result.sheets['Sheet2']?.rows[0]?.['Item']).toBe("Zinc");
  });

  it("parses through a worker and terminates it after success", async () => {
    vi.stubGlobal("Worker", TestWorker);
    const file = new File(["workbook"], "large.xlsx");
    const data: FileData = { name: file.name, sheets: { Imports: { headers: ["Item"], rows: [{ Item: "Acetone" }] } } };

    const resultPromise = processSpreadsheet(file);
    const worker = TestWorker.latest;
    expect(worker?.receivedFile).toBe(file);
    worker?.reply({ ok: true, data });

    await expect(resultPromise).resolves.toEqual(data);
    expect(worker?.terminated).toBe(true);
  });

  it("returns worker errors and terminates the worker", async () => {
    vi.stubGlobal("Worker", TestWorker);
    const resultPromise = processSpreadsheet(new File(["workbook"], "large.xlsx"));
    const worker = TestWorker.latest;
    worker?.fail("reader failed");

    await expect(resultPromise).rejects.toThrow("reader failed");
    expect(worker?.terminated).toBe(true);
  });
});