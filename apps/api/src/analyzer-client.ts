import { config } from "./config";

export async function analyzerPost<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(`${config.analyzerUrl}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(120000)
  });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Analyzer ${path} failed with status ${response.status}: ${text.slice(0, 500)}`);
  }
  return await response.json() as T;
}
