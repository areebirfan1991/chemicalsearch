import { processSpreadsheetDirect, type FileData } from "./spreadsheet-reader";

type WorkerResponse =
  | { ok: true; data: FileData }
  | { ok: false; error: string };

type WorkerScope = {
  addEventListener: (type: "message", listener: (event: MessageEvent<File>) => void) => void;
  postMessage: (message: WorkerResponse) => void;
};

const workerScope = globalThis as unknown as WorkerScope;

workerScope.addEventListener("message", (event) => {
  void processSpreadsheetDirect(event.data)
    .then((data) => workerScope.postMessage({ ok: true, data }))
    .catch((error: unknown) => {
      const message = error instanceof Error ? error.message : "Couldn't read this spreadsheet.";
      workerScope.postMessage({ ok: false, error: message });
    });
});