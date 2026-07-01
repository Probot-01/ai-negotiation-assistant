// [GROQ - TEMPORARY] Groq client for prototype phase
// Switch back to Anthropic client in /lib/anthropicClient.ts when ready

import Groq from 'groq-sdk'

const groq = new Groq({ apiKey: process.env.GROQ_API_KEY })
export default groq

// Model to use everywhere: 'llama-3.3-70b-versatile'
export const GROQ_MODEL = 'llama-3.3-70b-versatile'

/**
 * Wraps groq.chat.completions.create with automatic retry + exponential backoff.
 * Handles rate limits (429) and token-per-minute (413/tokens) errors transparently.
 * Backoff: 5s → 10s → 20s
 */
export async function groqWithRetry(
  params: Parameters<typeof groq.chat.completions.create>[0],
  maxRetries: number = 3
): Promise<Groq.Chat.Completions.ChatCompletion> {
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      console.log(`[Groq] Attempt ${attempt}/${maxRetries} for model ${params.model}`);
      const response = await groq.chat.completions.create(params);
      return response as Groq.Chat.Completions.ChatCompletion;
    } catch (error: any) {
      const isRateLimit =
        error?.status === 429 ||
        error?.status === 413 ||
        error?.message?.includes('rate_limit') ||
        error?.message?.includes('Rate limit') ||
        error?.message?.includes('token') ||
        error?.message?.includes('overwhelmed');

      if (isRateLimit && attempt < maxRetries) {
        const waitMs = 5000 * Math.pow(2, attempt - 1); // 5s, 10s, 20s
        console.log(`[Groq] Rate limited (attempt ${attempt}). Waiting ${waitMs / 1000}s before retry...`);
        await new Promise(resolve => setTimeout(resolve, waitMs));
        continue;
      }

      console.error(`[Groq] Failed after ${attempt} attempt(s):`, error.message);
      throw error;
    }
  }
  throw new Error('Groq failed after all retries');
}
