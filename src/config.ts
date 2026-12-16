import os from "node:os";
import path from "node:path";
import { parse, type ParseError } from "jsonc-parser";
import { containsSecret } from "./redact.ts";
import { PRESETS } from "./headers.ts";
import type { Config, ProviderConfig, AccountConfig } from "./types.ts";

export type ConfigSuccess = { ok: true; value: Config };
export type ConfigFailure = { ok: false; errors: string[] };
export type ConfigResult = ConfigSuccess | ConfigFailure;

const ACCOUNT_NAME_PATTERN = /^[A-Za-z0-9_-]+$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function scanForSecrets(value: unknown, errors: string[]): void {
  if (typeof value === "string") {
    if (containsSecret(value)) {
      // Nunca ecoa o valor suspeito na mensagem de erro.
      errors.push("Segredo em claro detectado na configuração");
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) scanForSecrets(item, errors);
    return;
  }
  if (isRecord(value)) {
    for (const [key, child] of Object.entries(value)) {
      if (containsSecret(key)) {
        errors.push("Segredo em claro detectado na configuração");
      }
      scanForSecrets(child, errors);
    }
  }
}

function expandHome(filePath: string, home: string): string {
  if (filePath === "~") return home;
  if (filePath.startsWith("~/")) return path.join(home, filePath.slice(2));
  return filePath;
}

/**
 * Caminho absoluto (ou `~/…`) e fora de `.git`. NÃO depende do `process.cwd()`: o diretório de trabalho do
 * servidor do OpenCode varia conforme quem o iniciou, e validar contra ele deixava a config inteira inválida
 * (e o plugin inerte) quando o servidor subia a partir do home.
 */
function isSafeKeyFile(raw: string, home: string): boolean {
  if (raw.length === 0) return false;
  const expanded = expandHome(raw, home);
  if (!path.isAbsolute(expanded)) return false;
  return !path.resolve(expanded).split(path.sep).includes(".git");
}

function validateSticky(value: unknown, errors: string[]): void {
  if (value === "session") return;
  if (
    isRecord(value) &&
    Number.isInteger(value.requests) &&
    (value.requests as number) > 0
  ) {
    return;
  }
  errors.push("sticky inválido");
}

function validateFailoverStatuses(value: unknown, errors: string[]): void {
  if (
    !Array.isArray(value) ||
    value.some(
      (status) =>
        !Number.isInteger(status) || (status as number) < 100 || (status as number) > 599,
    )
  ) {
    errors.push("failoverStatuses inválido");
  }
}

function validateCooldownMs(value: unknown, errors: string[]): void {
  if (!isRecord(value)) {
    errors.push("cooldownMs inválido");
    return;
  }
  for (const ms of Object.values(value)) {
    if (typeof ms !== "number" || !Number.isFinite(ms) || ms < 0) {
      errors.push("cooldownMs inválido");
      return;
    }
  }
}

function validateAuth(value: unknown, errors: string[]): void {
  if (
    !isRecord(value) ||
    typeof value.header !== "string" ||
    value.header.length === 0
  ) {
    errors.push("auth inválido");
    return;
  }
  if (value.scheme !== undefined && typeof value.scheme !== "string") {
    errors.push("auth inválido");
  }
}

function validateAccount(
  account: unknown,
  seenNames: Set<string>,
  home: string,
  errors: string[],
): void {
  if (!isRecord(account)) {
    errors.push("Conta inválida");
    return;
  }

  const name = account.name;
  if (typeof name !== "string" || !ACCOUNT_NAME_PATTERN.test(name)) {
    errors.push("Conta com name inválido");
  } else if (seenNames.has(name)) {
    errors.push("Conta com name duplicado");
  } else {
    seenNames.add(name);
  }

  const hasKeyFile = typeof account.keyFile === "string" && account.keyFile.length > 0;
  const hasEnv = typeof account.env === "string" && account.env.length > 0;
  if (hasKeyFile === hasEnv) {
    errors.push("Conta deve ter exatamente um de keyFile ou env");
  }
  if (hasKeyFile && !isSafeKeyFile(account.keyFile as string, home)) {
    errors.push("keyFile inválido: use caminho absoluto ou ~/…, fora de .git");
  }
}

function validateProvider(
  config: unknown,
  home: string,
  errors: string[],
): void {
  if (!isRecord(config)) {
    errors.push("Configuração de provider inválida");
    return;
  }

  if (!Array.isArray(config.accounts)) {
    errors.push("accounts deve ser uma lista");
  } else {
    const seenNames = new Set<string>();
    for (const account of config.accounts) {
      validateAccount(account, seenNames, home, errors);
    }
  }

  if (config.preset !== undefined) {
    if (
      typeof config.preset !== "string" ||
      !(PRESETS as readonly string[]).includes(config.preset)
    ) {
      errors.push("preset desconhecido");
    }
  }
  if (config.auth !== undefined) validateAuth(config.auth, errors);
  if (config.sticky !== undefined) validateSticky(config.sticky, errors);
  if (config.failoverStatuses !== undefined) {
    validateFailoverStatuses(config.failoverStatuses, errors);
  }
  if (config.cooldownMs !== undefined) validateCooldownMs(config.cooldownMs, errors);
}

/** Faz parse e valida o `multikey.jsonc`; nunca ecoa segredos nas mensagens. */
export function parseConfig(jsonc: string): ConfigResult {
  let parsed: unknown;
  try {
    const parseErrors: ParseError[] = [];
    parsed = parse(jsonc, parseErrors, {
      allowTrailingComma: true,
      allowEmptyContent: false,
    });
    if (parseErrors.length > 0) return { ok: false, errors: ["JSONC inválido"] };
  } catch {
    return { ok: false, errors: ["JSONC inválido"] };
  }

  if (!isRecord(parsed)) {
    return { ok: false, errors: ["Configuração deve ser um objeto"] };
  }

  const errors: string[] = [];
  scanForSecrets(parsed, errors);

  if (parsed.version !== 1) errors.push("version deve ser 1");
  if (!isRecord(parsed.providers)) {
    errors.push("providers deve ser um objeto");
  } else {
    const home = os.homedir();
    for (const provider of Object.values(parsed.providers)) {
      validateProvider(provider, home, errors);
    }
  }

  if (parsed.sticky !== undefined) validateSticky(parsed.sticky, errors);
  if (parsed.failoverStatuses !== undefined) {
    validateFailoverStatuses(parsed.failoverStatuses, errors);
  }
  if (parsed.cooldownMs !== undefined) validateCooldownMs(parsed.cooldownMs, errors);

  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, value: parsed as unknown as Config };
}
