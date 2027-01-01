import { post } from "./api";

export function compressNumbersClient(nums: number[] | undefined | null): string {
  const arr = Array.from(new Set((nums || []).map(Number).filter((n) => Number.isFinite(n)))).sort((a, b) => a - b);
  if (!arr.length) return "";
  const parts: string[] = [];
  let start = arr[0], prev = arr[0];
  for (let i = 1; i < arr.length; i++) {
    if (arr[i] === prev + 1) { prev = arr[i]; continue; }
    parts.push(start === prev ? String(start) : `${start}-${prev}`);
    start = prev = arr[i];
  }
  parts.push(start === prev ? String(start) : `${start}-${prev}`);
  return parts.join(",");
}

export function dateInputToIsoPart(v: string): string {
  return (v || "").trim();
}

export function prettyJson(v: any): string {
  try {
    return JSON.stringify(v, null, 2);
  } catch {
    return String(v);
  }
}

export function compactTags(raw: string): string[] {
  return raw.split(/[,،]/).map((s) => s.trim()).filter(Boolean);
}

/**
 * Send a bulk request in chunks. The staff bulk endpoints accept a bounded
 * number of IDs per request (100 for tracks/uploads, 200 for the admin tables),
 * so "select all matching results" splits the selection and POSTs sequentially.
 */
export async function postInChunks<T = any>(
  path: string,
  ids: Array<string | number>,
  payload: Record<string, any>,
  chunkSize: number,
): Promise<T[]> {
  const chunks: Array<Array<string | number>> = [];
  for (let i = 0; i < ids.length; i += chunkSize) chunks.push(ids.slice(i, i + chunkSize));
  const responses: T[] = [];
  for (const chunk of chunks) responses.push(await post<T>(path, { ...payload, ids: chunk }));
  return responses;
}

/** Sum numeric counters and concatenate `results` / `skipped` arrays from chunked bulk responses. */
export function mergeBulkResponses(responses: any[]): any {
  const merged: any = { ok: true, results: [], skipped: [] };
  for (const res of responses || []) {
    if (!res || typeof res !== "object") continue;
    for (const [key, value] of Object.entries(res)) {
      if (key === "ok" || key === "action") {
        if (key === "action" || merged[key] === undefined) merged[key] = value;
        continue;
      }
      if (typeof value === "number") merged[key] = (merged[key] || 0) + value;
      else if (Array.isArray(value) && (key === "results" || key === "skipped")) merged[key] = [...(merged[key] || []), ...value];
    }
  }
  return merged;
}
