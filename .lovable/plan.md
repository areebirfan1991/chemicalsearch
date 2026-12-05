# Make large phone spreadsheet imports reliable

## Goal
Keep 40 MB phone spreadsheets usable without changing the existing search, upload, preload, design, or stored data behavior.

## Work
- Move spreadsheet parsing into a short-lived browser worker so large reads and SheetJS decompression do not block the phone page's main thread.
- Keep the existing chunked HTML `.xls` reader, size allowance, sequential multi-file queue, and tap-to-load behavior.
- Return the same `FileData` shape to the app, terminate the worker after each file, and show a useful message if a browser cannot start the worker.
- Add focused tests for worker success/error handling and preserve existing 40 MB upload/preload coverage.

## Validation
Run spreadsheet and upload tests, check the preview for errors, and exercise a large generated workbook in a phone-sized browser. A real iPhone and the customer's private workbook are not available here, so those device-specific conditions cannot be claimed as verified.

## Technical details
Use a module worker created from the browser-safe spreadsheet reader; the worker calls the existing parser directly to avoid recursive worker creation. Avoid server-side parsing, database changes, and changes to password or file records.
