import OpenAI from 'openai';

// Connect to local Ollama instance using the OpenAI-compatible endpoint
// [OLLAMA - TEMPORARY FOR DEMO]
const openai = new OpenAI({
  baseURL: 'http://localhost:11434/v1',
  apiKey: 'ollama', // API key is not required by Ollama, but SDK requires a non-empty string
});

export default openai;

export async function openaiWithRetry(
  params: OpenAI.Chat.ChatCompletionCreateParamsNonStreaming,
  retries = 3
): Promise<OpenAI.Chat.ChatCompletion> {
  // Force the model to llama3 for the local demo, ignoring whatever the agent requested
  const ollamaParams = {
    ...params,
    model: 'llama3',
  };

  for (let i = 0; i < retries; i++) {
    try {
      return await openai.chat.completions.create(ollamaParams);
    } catch (error: any) {
      // Ollama doesn't typically rate limit, but we'll keep the retry logic just in case
      if (error?.status === 429) {
        const delay = Math.pow(2, i) * 1000 + Math.random() * 1000;
        console.warn(`[Ollama] Rate limited. Retrying in ${Math.round(delay)}ms...`);
        await new Promise((res) => setTimeout(res, delay));
        continue;
      }
      throw error;
    }
  }
  throw new Error("Ollama retry limit exceeded.");
}
