/** Padrões de segredos conhecidos que nunca devem sair em logs/mensagens. */
const SECRET_PATTERNS: RegExp[] = [
  /\bBearer\s+[^\s,;]+/gi,
  /\bsk-[A-Za-z0-9_-]+/gi,
  /\boc_[A-Za-z0-9_-]+/gi,
  /\bgh[pousr]_[A-Za-z0-9]+/gi,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bxox[baprs]-[A-Za-z0-9-]+/gi,
];

export const REDACTED = "<omitido>";

/** Indica se há algum padrão de segredo em claro no texto. */
export function containsSecret(text: string): boolean {
  if (typeof text !== "string") return false;
  return SECRET_PATTERNS.some((pattern) => {
    pattern.lastIndex = 0;
    return pattern.test(text);
  });
}

/** Remove segredos conhecidos, colapsa espaços e limita o tamanho da saída. */
export function redact(input: string, max = 200): string {
  let text = typeof input === "string" ? input : String(input ?? "");
  for (const pattern of SECRET_PATTERNS) {
    pattern.lastIndex = 0;
    text = text.replace(pattern, REDACTED);
  }
  text = text.replace(/[\s\u0000-\u001f\u007f]+/g, " ").trim();
  return text.length > max ? text.slice(0, Math.max(0, max)) : text;
}
