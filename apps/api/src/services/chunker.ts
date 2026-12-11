import type { ExtractedPage } from "./pdf";

export interface DocumentChunk {
  chunkIndex: number;
  pageNumber: number;
  sectionTitle: string | null;
  hasTable: boolean;
  content: string;
}

const MAX_CHUNK_CHARS = 1400;
const OVERLAP_CHARS = 180;

function isTableLine(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.startsWith("|") && trimmed.endsWith("|");
}

function isHeadingLine(line: string): boolean {
  const trimmed = line.trim();
  if (/^#{1,4}\s+\S/.test(trimmed)) return true;
  if (/^\d+(\.\d+)*\s+[A-Z]/.test(trimmed) && trimmed.length < 90) return true;
  return false;
}

/**
 * Splits extracted pages into retrieval chunks while keeping Markdown tables
 * intact (and repeating the table header row if a large table must be split).
 */
export function chunkPages(pages: ExtractedPage[]): DocumentChunk[] {
  const chunks: DocumentChunk[] = [];
  let chunkIndex = 0;
  let currentSection: string | null = null;

  for (const page of pages) {
    const lines = page.text.split("\n");
    const blocks: Array<{ text: string; isTable: boolean; section: string | null }> = [];

    let i = 0;
    while (i < lines.length) {
      const line = lines[i];

      if (isHeadingLine(line)) {
        currentSection = line.replace(/^#+\s*/, "").trim().slice(0, 120);
      }

      if (isTableLine(line)) {
        const tableLines: string[] = [];
        while (i < lines.length && isTableLine(lines[i])) {
          tableLines.push(lines[i]);
          i++;
        }
        blocks.push({
          text: tableLines.join("\n"),
          isTable: true,
          section: currentSection,
        });
        continue;
      }

      // Accumulate normal paragraph lines until blank line or table
      const paraLines: string[] = [];
      while (i < lines.length && !isTableLine(lines[i]) && lines[i].trim() !== "") {
        if (isHeadingLine(lines[i])) {
          currentSection = lines[i].replace(/^#+\s*/, "").trim().slice(0, 120);
        }
        paraLines.push(lines[i]);
        i++;
      }
      if (paraLines.length > 0) {
        blocks.push({
          text: paraLines.join("\n"),
          isTable: false,
          section: currentSection,
        });
      }
      while (i < lines.length && lines[i].trim() === "") i++;
    }

    // Pack blocks into chunks respecting MAX_CHUNK_CHARS
    let buffer = "";
    let bufferHasTable = false;
    let bufferSection: string | null = currentSection;

    const flush = () => {
      const cleaned = buffer.trim();
      if (cleaned.length > 0) {
        chunks.push({
          chunkIndex: chunkIndex++,
          pageNumber: page.pageNumber,
          sectionTitle: bufferSection,
          hasTable: bufferHasTable,
          content: cleaned,
        });
      }
      buffer = "";
      bufferHasTable = false;
    };

    for (const block of blocks) {
      if (block.isTable) {
        // Flush any non-table buffer before a large table so table stays clean
        if (buffer.length + block.text.length + 2 > MAX_CHUNK_CHARS && buffer.length > 0) {
          flush();
        }
        if (block.text.length <= MAX_CHUNK_CHARS) {
          buffer = buffer ? `${buffer}\n\n${block.text}` : block.text;
          bufferHasTable = true;
          bufferSection = block.section;
        } else {
          // Split oversized table by rows while repeating the 2-line Markdown header
          const rows = block.text.split("\n");
          const header = rows.slice(0, 2).join("\n");
          let tableBuf = header;
          for (let r = 2; r < rows.length; r++) {
            if (tableBuf.length + rows[r].length + 1 > MAX_CHUNK_CHARS) {
              chunks.push({
                chunkIndex: chunkIndex++,
                pageNumber: page.pageNumber,
                sectionTitle: block.section,
                hasTable: true,
                content: tableBuf.trim(),
              });
              tableBuf = `${header}\n${rows[r]}`;
            } else {
              tableBuf += `\n${rows[r]}`;
            }
          }
          if (tableBuf.trim().length > header.length) {
            chunks.push({
              chunkIndex: chunkIndex++,
              pageNumber: page.pageNumber,
              sectionTitle: block.section,
              hasTable: true,
              content: tableBuf.trim(),
            });
          }
        }
        continue;
      }

      if (buffer.length + block.text.length + 2 > MAX_CHUNK_CHARS) {
        if (buffer.length > 0) {
          const tail = buffer.slice(-OVERLAP_CHARS);
          flush();
          buffer = tail ? `${tail}\n${block.text}` : block.text;
          bufferSection = block.section;
        } else {
          // Single giant paragraph: slice with overlap
          for (let pos = 0; pos < block.text.length; pos += MAX_CHUNK_CHARS - OVERLAP_CHARS) {
            chunks.push({
              chunkIndex: chunkIndex++,
              pageNumber: page.pageNumber,
              sectionTitle: block.section,
              hasTable: false,
              content: block.text.slice(pos, pos + MAX_CHUNK_CHARS).trim(),
            });
          }
        }
      } else {
        buffer = buffer ? `${buffer}\n\n${block.text}` : block.text;
        bufferSection = block.section;
      }
    }

    flush();
  }

  return chunks;
}
