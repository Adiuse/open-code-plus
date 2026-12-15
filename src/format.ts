export function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

export function responseData(value: unknown): unknown[] {
  const record = asRecord(value);
  const data = record.data;
  return Array.isArray(data) ? data : Array.isArray(value) ? value : [];
}

export function collectActiveSessionIds(value: unknown): Set<string> {
  const ids = new Set<string>();
  const visit = (node: unknown) => {
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }
    const record = asRecord(node);
    if (Object.keys(record).length === 0) return;

    const id = record.id ?? record.sessionID ?? record.sessionId;
    if (typeof id === "string" && id.length > 0) {
      // The active endpoint returns only currently running sessions.
      ids.add(id);
      return;
    }

    // Some API revisions wrap the payload in `data`/`sessions`; others use
    // an ID-keyed map whose values have type/status = "running".
    for (const [key, item] of Object.entries(record)) {
      const status = asRecord(item);
      if (status.type === "running" || status.status === "running" || item === "running") {
        ids.add(key);
      } else if (item !== null && typeof item === "object") {
        visit(item);
      }
    }
  };
  visit(value);
  return ids;
}

function extractText(parts: unknown): string {
  if (!Array.isArray(parts)) return "";
  return parts
    .map((part) => asRecord(part))
    .filter((part) => part.type === "text" && typeof part.text === "string")
    .map((part) => String(part.text))
    .join("\n");
}

export function summarizeMessage(value: unknown): Record<string, unknown> {
  const outer = asRecord(value);
  const info = asRecord(outer.info ?? outer);
  const parts = outer.parts ?? info.parts;
  const text = extractText(parts);
  return {
    id: info.id ?? outer.id ?? null,
    role: info.role ?? outer.role ?? "unknown",
    time: info.time ?? outer.time ?? null,
    text: (text || (typeof info.text === "string" ? info.text : "")).slice(0, 8_000),
    partTypes: Array.isArray(parts)
      ? parts.map((part) => asRecord(part).type).filter((type) => typeof type === "string")
      : [],
    error: info.error ?? outer.error ?? null,
  };
}

export function safeJson(value: unknown, maxChars = 24_000): string {
  const serialized = JSON.stringify(value, null, 2) ?? String(value);
  if (serialized.length <= maxChars) return serialized;
  return `${serialized.slice(0, maxChars)}\n...[truncated at ${maxChars} characters]`;
}
