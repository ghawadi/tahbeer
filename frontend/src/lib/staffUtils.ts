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
