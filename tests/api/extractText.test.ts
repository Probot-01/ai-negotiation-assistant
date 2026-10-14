import fs from "fs";
import path from "path";
import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { POST } from "@/app/api/extract-text/route";

function upload(name: string, type: string, bytes: Buffer) {
  const form = new FormData();
  form.append("file", new File([new Uint8Array(bytes)], name, { type }));
  return new NextRequest("http://localhost/api/extract-text", { method: "POST", body: form });
}

describe("POST /api/extract-text", () => {
  it("reads the text out of a PDF", async () => {
    const pdf = fs.readFileSync(path.join(__dirname, "../fixtures/sample.pdf"));
    const res = await POST(upload("terms.pdf", "application/pdf", pdf));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.text).toContain("Acme renewal price 42000");
    expect(body.truncated).toBe(false);
  });

  it("reads a plain text file", async () => {
    const res = await POST(upload("notes.txt", "text/plain", Buffer.from("Walk away above 50k")));
    expect((await res.json()).text).toBe("Walk away above 50k");
  });

  it("rejects unsupported types", async () => {
    const res = await POST(upload("pic.png", "image/png", Buffer.from("x")));
    expect(res.status).toBe(415);
  });
});
