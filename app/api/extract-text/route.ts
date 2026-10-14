/* eslint-disable @typescript-eslint/no-require-imports */
import { NextRequest, NextResponse } from "next/server";
import { logger } from "@/lib/observability/logger";
const { PDFParse } = require("pdf-parse");
const mammoth = require("mammoth");

export const runtime = "nodejs";
export const maxDuration = 60;

/** Uploads larger than this are rejected before they are read into memory. */
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
/** Extracted text is capped so one document can't blow up later Claude calls. */
const MAX_EXTRACTED_CHARS = 500_000;

type Kind = "pdf" | "docx" | "txt";

function fileKind(file: File): Kind | null {
  const name = file.name.toLowerCase();
  if (file.type === "application/pdf" || name.endsWith(".pdf")) return "pdf";
  if (
    file.type === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
    name.endsWith(".docx")
  ) {
    return "docx";
  }
  if (file.type === "text/plain" || name.endsWith(".txt")) return "txt";
  return null;
}

function error(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

const TOO_LARGE = `File is too large. The limit is ${MAX_UPLOAD_BYTES / 1024 / 1024} MB.`;

export async function POST(req: NextRequest) {
  // Refuse obviously oversized bodies before parsing the multipart form.
  const declared = Number(req.headers.get("content-length") ?? 0);
  if (declared > MAX_UPLOAD_BYTES + 64 * 1024) return error(TOO_LARGE, 413);

  let file: File | null;
  try {
    const formData = await req.formData();
    const entry = formData.get("file");
    file = entry instanceof File ? entry : null;
  } catch {
    return error('Send the document as multipart form data in a field named "file".', 400);
  }

  if (!file) return error("No file provided", 400);
  if (file.size === 0) return error("The file is empty.", 400);
  if (file.size > MAX_UPLOAD_BYTES) return error(TOO_LARGE, 413);

  const kind = fileKind(file);
  if (!kind) return error(`Unsupported file type: ${file.type || file.name}. Use PDF, DOCX or TXT.`, 415);

  try {
    const buffer = Buffer.from(await file.arrayBuffer());
    let text = "";

    if (kind === "pdf") {
      const parser = new PDFParse({ data: buffer });
      try {
        text = (await parser.getText({ pageJoiner: "" })).text;
      } finally {
        await parser.destroy();
      }
    } else if (kind === "docx") {
      text = (await mammoth.extractRawText({ buffer })).value;
    } else {
      text = buffer.toString("utf-8");
    }

    if (!text || text.trim() === "") return error("Could not extract text from file", 422);

    const truncated = text.length > MAX_EXTRACTED_CHARS;
    if (truncated) text = text.slice(0, MAX_EXTRACTED_CHARS);

    return NextResponse.json({ text, truncated });
  } catch (err) {
    logger.error("extract_text.failed", { kind, bytes: file.size, error: err });
    return error("Failed to parse document", 500);
  }
}
