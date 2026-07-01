/* eslint-disable @typescript-eslint/no-require-imports */
import { NextRequest } from "next/server";
const pdfParse = require("pdf-parse");
const mammoth = require("mammoth");

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  try {
    const formData = await req.formData();
    const file = formData.get("file") as File | null;
    
    if (!file) {
      return new Response(JSON.stringify({ error: "No file provided" }), { 
        status: 400, headers: { "Content-Type": "application/json" } 
      });
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    let text = "";

    if (file.type === "application/pdf" || file.name.endsWith(".pdf")) {
      const data = await pdfParse(buffer);
      text = data.text;
    } else if (
      file.type === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
      file.name.endsWith(".docx")
    ) {
      const result = await mammoth.extractRawText({ buffer });
      text = result.value;
    } else if (file.type === "text/plain" || file.name.endsWith(".txt")) {
      text = buffer.toString("utf-8");
    } else {
      return new Response(JSON.stringify({ error: `Unsupported file type: ${file.type || file.name}` }), { 
        status: 400, headers: { "Content-Type": "application/json" } 
      });
    }

    if (!text || text.trim() === "") {
      return new Response(JSON.stringify({ error: "Could not extract text from file" }), { 
        status: 422, headers: { "Content-Type": "application/json" } 
      });
    }

    return new Response(JSON.stringify({ text }), {
      status: 200,
      headers: { "Content-Type": "application/json" }
    });

  } catch (error) {
    console.error("[/api/extract-text] Error parsing file:", error);
    return new Response(JSON.stringify({ error: "Failed to parse document", details: String(error) }), { 
      status: 500, headers: { "Content-Type": "application/json" } 
    });
  }
}
