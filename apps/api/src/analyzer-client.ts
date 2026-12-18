import { config } from "./config";

export async function analyzerPost<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  const timeout = AbortSignal.timeout(120000);
  const response = await fetch(`${config.analyzerUrl}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Analyzer-Api-Key": config.analyzerApiKey ?? "",
    },
    body: JSON.stringify(body),
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(
      `Analyzer ${path} failed with status ${response.status}: ${text.slice(0, 500)}`,
    );
  }
  return (await response.json()) as T;
}
