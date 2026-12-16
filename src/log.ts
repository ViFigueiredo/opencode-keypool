import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { redact } from "./redact.ts";

export const defaultLogFile = (): string =>
  path.join(os.homedir(), ".local/share/opencode/telemetry/multikey.jsonl");

function redactValue(value: unknown): unknown {
  if (typeof value === "string") return redact(value);
  if (Array.isArray(value)) return value.map(redactValue);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      out[key] = redactValue(child);
    }
    return out;
  }
  return value;
}

/** Anexa uma linha JSONL com timestamp, mascarando segredos. Nunca lança. */
export function logEvent(event: Record<string, unknown>, file = defaultLogFile()): void {
  try {
    const safe = redactValue(event) as Record<string, unknown>;
    const line = JSON.stringify({ ts: new Date().toISOString(), ...safe });
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, line + "\n");
  } catch {
    // Observador: falha de I/O em log nunca derruba a requisição.
  }
}
