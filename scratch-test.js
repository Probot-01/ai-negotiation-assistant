const groq = require('groq-sdk');

const GROQ_SCHEMA = {
  type: "object",
  properties: {
    situationAnalysis: { type: "string" },
    theirLikelyPosition: { type: "string" },
    theirConstraints: { type: "array", items: { type: "string" } },
    ourLeveragePoints: { type: "array", items: { type: "string" } },
    recommendedStrategy: { type: "string" },
    suggestedQuestions: { type: "array", items: { type: "string" } },
    redFlags: { type: "array", items: { type: "string" } },
    batnaReminder: { type: "string" }
  },
  required: [
    "situationAnalysis", "theirLikelyPosition", "theirConstraints", 
    "ourLeveragePoints", "recommendedStrategy", "suggestedQuestions", 
    "redFlags", "batnaReminder"
  ]
};

const STRATEGY_SYSTEM_PROMPT = "You are a master negotiation strategist. Output JSON only.";

async function test() {
  const client = new groq.Groq({ apiKey: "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" });
  const response = await client.chat.completions.create({
    model: 'llama-3.3-70b-versatile',
    messages: [
      { 
        role: 'system', 
        content: `${STRATEGY_SYSTEM_PROMPT}\n\nCRITICAL: Respond with ONLY valid JSON. No markdown, no backticks, no explanation. Raw JSON only matching this structure: ${JSON.stringify(GROQ_SCHEMA)}` 
      },
      { role: 'user', content: "Generate a negotiation strategy for buying apples." }
    ],
    max_tokens: 4096,
    temperature: 0.2,
    response_format: { type: 'json_object' }
  });

  const raw = response.choices[0].message.content || "{}";
  console.log("RAW LLM OUTPUT:", raw);
}

test().catch(console.error);
