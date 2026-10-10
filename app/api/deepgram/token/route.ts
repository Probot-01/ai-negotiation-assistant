import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// The browser only needs the key to open its WebSocket; an open stream keeps
// working after the key expires, so a short lifetime limits what a leak exposes.
const TEMP_KEY_TTL_SECONDS = 600;

export async function GET() {
  try {
    const apiKey = process.env.DEEPGRAM_API_KEY;
    if (!apiKey) {
      return NextResponse.json({ error: "DEEPGRAM_API_KEY is not set" }, { status: 500 });
    }

    let projectId = process.env.DEEPGRAM_PROJECT_ID;

    if (!projectId) {
      const projRes = await fetch("https://api.deepgram.com/v1/projects", {
        headers: { "Authorization": `Token ${apiKey}` },
        cache: "no-store",
      });
      if (!projRes.ok) throw new Error("Failed to fetch Deepgram projects");

      const projData = await projRes.json();
      if (!projData.projects || projData.projects.length === 0) {
        throw new Error("No Deepgram projects found for this API key");
      }
      projectId = projData.projects[0].project_id;
    }

    const keyRes = await fetch(`https://api.deepgram.com/v1/projects/${projectId}/keys`, {
      method: "POST",
      // Next's data cache would otherwise hand every caller the same (soon expired) key.
      cache: "no-store",
      headers: {
        "Authorization": `Token ${apiKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        comment: "NegotiationIQ live meeting temp key",
        scopes: ["usage:write"],
        time_to_live_in_seconds: TEMP_KEY_TTL_SECONDS,
      })
    });

    if (!keyRes.ok) throw new Error(`Failed to create temporary key (${keyRes.status})`);

    // Deepgram returns { api_key_id, key, ... }; only `key` is the usable secret.
    const keyData = await keyRes.json();
    if (!keyData.key) throw new Error("Deepgram response did not include a key");

    return NextResponse.json(
      { key: keyData.key, expiresInSeconds: TEMP_KEY_TTL_SECONDS },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("Deepgram token error", err);
    return NextResponse.json({ error: "Failed to mint Deepgram token" }, { status: 500 });
  }
}
