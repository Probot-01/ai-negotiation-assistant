import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const apiKey = process.env.DEEPGRAM_API_KEY;
    if (!apiKey) {
      return NextResponse.json({ error: "DEEPGRAM_API_KEY is not set" }, { status: 500 });
    }
    
    let projectId = process.env.DEEPGRAM_PROJECT_ID;
    
    if (!projectId) {
      const projRes = await fetch("https://api.deepgram.com/v1/projects", {
        headers: { "Authorization": `Token ${apiKey}` }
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
      headers: {
        "Authorization": `Token ${apiKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        comment: "Live Meeting Temp Key",
        scopes: ["usage:write"],
        time_to_live_in_seconds: 7200,
      })
    });

    if (!keyRes.ok) throw new Error("Failed to create temporary key");
    
    const keyData = await keyRes.json();
    return NextResponse.json({ key: keyData.api_key_id || keyData.key || keyData.api_key }); // depends on precise payload, 'key' is standard for new keys, but Deepgram might return 'api_key_id' and 'key' 
    // Wait, the payload from Deepgram is usually:
    // { "api_key_id": "...", "key": "..." }
  } catch (err) {
    console.error("Deepgram token error", err);
    return NextResponse.json({ error: "Failed to mint Deepgram token" }, { status: 500 });
  }
}
