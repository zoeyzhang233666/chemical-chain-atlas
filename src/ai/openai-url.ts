import { DEFAULT_LLM_BASE_URL } from "../config/default-ai-providers.js";

export function normalizeLlmBaseUrl(input: string): string {
  const base = input.trim().replace(/\/+$/, "");
  const apihub = new URL(DEFAULT_LLM_BASE_URL).origin;
  return base === apihub || base === `${DEFAULT_LLM_BASE_URL}/chat/completions`
    ? DEFAULT_LLM_BASE_URL : base;
}

export function buildChatCompletionsUrl(input: string): string {
  const base = normalizeLlmBaseUrl(input);
  return /\/chat\/completions$/i.test(base) ? base : `${base}/chat/completions`;
}
