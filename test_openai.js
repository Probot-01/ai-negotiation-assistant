const { OpenAI } = require('openai');
require('dotenv').config({ path: '.env.local' });

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
});

async function main() {
  try {
    const completion = await openai.chat.completions.create({
      messages: [{ role: "system", content: "You are a helpful assistant." }],
      model: "gpt-4o-mini",
    });
    console.log("Success:", completion.choices[0].message.content);
  } catch (error) {
    console.error("Error Status:", error.status);
    console.error("Error Name:", error.name);
    console.error("Error Message:", error.message);
    if (error.error) {
      console.error("OpenAI Error Object:", error.error);
    }
  }
}

main();
