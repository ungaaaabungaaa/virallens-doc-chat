import fs from "fs";

export interface ExtractedPage {
  pageNumber: number;
  text: string;
  hasTable: boolean;
}

interface TextItem {
  str: string;
  x: number;
  y: number;
  width: number;
}

/**
 * Groups PDF text items into visual rows by Y-coordinate and reconstructs
 * multi-column tabular regions as Markdown tables so downstream chunking
 * and retrieval preserve row/column alignment.
 */
function reconstructPageText(items: TextItem[]): { text: string; hasTable: boolean } {
  const filtered = items.filter((it) => it.str.trim().length > 0);
  if (filtered.length === 0) return { text: "", hasTable: false };

  // Sort top-to-bottom (higher Y first in PDF coordinates), then left-to-right
  filtered.sort((a, b) => {
    if (Math.abs(a.y - b.y) > 3.5) return b.y - a.y;
    return a.x - b.x;
  });

  // Bucket into lines by Y proximity
  const lines: TextItem[][] = [];
  for (const item of filtered) {
    const lastLine = lines[lines.length - 1];
    if (lastLine && Math.abs(lastLine[0].y - item.y) <= 3.5) {
      lastLine.push(item);
    } else {
      lines.push([item]);
    }
  }

  // Split each line into columns whenever there is a large horizontal gap
  const lineCells: string[][] = lines.map((line) => {
    line.sort((a, b) => a.x - b.x);
    const cells: string[] = [];
    let current = line[0].str.trim();
    let prevEnd = line[0].x + Math.max(line[0].width, line[0].str.length * 4);

    for (let i = 1; i < line.length; i++) {
      const item = line[i];
      const gap = item.x - prevEnd;
      if (gap > 18) {
        cells.push(current.trim());
        current = item.str.trim();
      } else if (gap > 2) {
        current += " " + item.str.trim();
      } else {
        current += item.str;
      }
      prevEnd = item.x + Math.max(item.width, item.str.length * 4);
    }
    if (current.trim()) cells.push(current.trim());
    return cells;
  });

  // Detect runs of >= 2 consecutive lines with >= 2 columns and render as Markdown table
  const output: string[] = [];
  let hasTable = false;
  let i = 0;

  while (i < lineCells.length) {
    if (lineCells[i].length >= 2) {
      const start = i;
      while (i < lineCells.length && lineCells[i].length >= 2) {
        i++;
      }
      const run = lineCells.slice(start, i);
      if (run.length >= 2) {
        hasTable = true;
        const colCount = Math.max(...run.map((r) => r.length));
        const padRow = (row: string[]) => {
          const padded = [...row];
          while (padded.length < colCount) padded.push("");
          return "| " + padded.map((c) => c.replace(/\|/g, "\\|")).join(" | ") + " |";
        };
        output.push(padRow(run[0]));
        output.push("| " + Array(colCount).fill("---").join(" | ") + " |");
        for (let r = 1; r < run.length; r++) {
          output.push(padRow(run[r]));
        }
        output.push("");
      } else {
        output.push(run[0].join("  "));
      }
    } else {
      output.push(lineCells[i].join(" "));
      i++;
    }
  }

  return { text: output.join("\n").trim(), hasTable };
}

export async function extractDocumentPages(
  filePath: string,
  mimeType: string,
  originalFilename: string
): Promise<ExtractedPage[]> {
  const ext = originalFilename.toLowerCase().split(".").pop() || "";

  if (mimeType === "application/pdf" || ext === "pdf") {
    // Dynamic import of pdfjs-dist legacy build for Node compatibility
    const pdfjsLib = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const data = new Uint8Array(fs.readFileSync(filePath));
    const loadingTask = pdfjsLib.getDocument({ data, useSystemFonts: true });
    const pdf = await loadingTask.promise;

    const pages: ExtractedPage[] = [];
    for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
      const page = await pdf.getPage(pageNum);
      const textContent = await page.getTextContent();
      const items: TextItem[] = [];
      for (const raw of textContent.items as Array<Record<string, unknown>>) {
        if (typeof raw.str === "string" && Array.isArray(raw.transform)) {
          items.push({
            str: raw.str,
            x: Number(raw.transform[4] || 0),
            y: Number(raw.transform[5] || 0),
            width: Number(raw.width || 0),
          });
        }
      }
      const { text, hasTable } = reconstructPageText(items);
      if (text.length > 0) {
        pages.push({ pageNumber: pageNum, text, hasTable });
      }
    }
    return pages;
  }

  // Plain text, Markdown, CSV, JSON
  const rawText = fs.readFileSync(filePath, "utf8");
  const hasTable = rawText.includes("|---") || ext === "csv";
  return [{ pageNumber: 1, text: rawText.trim(), hasTable }];
}
