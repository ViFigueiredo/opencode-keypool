import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  findNodeAtLocation,
  parse as parseJsonc,
  parseTree,
  type ParseError,
} from "jsonc-parser";
import { parseConfig } from "./config.ts";
import { PRESETS } from "./headers.ts";
import { setPath } from "./jsonc-edit.ts";
import { containsSecret, redact } from "./redact.ts";

export type ActionResult =
  | { ok: true; text: string }
  | { ok: false; error: string };

export type AccountInput = {
  name: string;
  keyFile?: string;
  env?: string;
};

const ACCOUNT_NAME_PATTERN = /^[A-Za-z0-9_-]+$/;
const CONFIG_ID_PATTERN = /^[A-Za-z0-9_.-]+$/;
const MODEL_PATTERN = /^[^\s/]+\/\S+$/;
const PROVIDER_OPTIONS = [
  "preset",
  "sticky",
  "failoverStatuses",
  "cooldownMs",
  "auth",
] as const;
type ProviderOption = (typeof PROVIDER_OPTIONS)[number];

const INVALID_CONFIG_ERROR = "Configuração inválida";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function fail(error: string): ActionResult {
  // Mensagens são fixas e passam por redact: nunca ecoam entrada, valor ou arquivo.
  return { ok: false, error: redact(error) };
}

function hasSecretDeep(value: unknown): boolean {
  if (typeof value === "string") return containsSecret(value);
  if (Array.isArray(value)) return value.some(hasSecretDeep);
  if (isRecord(value)) {
    return Object.entries(value).some(
      ([key, child]) => containsSecret(key) || hasSecretDeep(child),
    );
  }
  return false;
}

function finalizeConfig(edited: string): ActionResult {
  const parsed = parseConfig(edited);
  if (!parsed.ok) return fail(INVALID_CONFIG_ERROR);
  return { ok: true, text: edited };
}

function parseJsoncValue(
  text: string,
): { ok: true; value: unknown } | { ok: false } {
  const errors: ParseError[] = [];
  try {
    const value = parseJsonc(text, errors, {
      allowTrailingComma: true,
      allowEmptyContent: false,
    });
    if (errors.length > 0) return { ok: false };
    return { ok: true, value };
  } catch {
    return { ok: false };
  }
}

/** Adiciona uma conta a um provider, preservando comentários e demais providers. */
export function addAccount(
  text: string,
  provider: string,
  account: AccountInput,
): ActionResult {
  if (containsSecret(text) || containsSecret(provider) || hasSecretDeep(account)) {
    return fail("Segredo em claro detectado");
  }
  if (!CONFIG_ID_PATTERN.test(provider)) return fail("Provider inválido");
  if (!isRecord(account) || typeof account.name !== "string") {
    return fail("Conta inválida");
  }
  if (!ACCOUNT_NAME_PATTERN.test(account.name)) {
    return fail("Nome de conta inválido");
  }

  const hasKeyFile = typeof account.keyFile === "string" && account.keyFile.length > 0;
  const hasEnv = typeof account.env === "string" && account.env.length > 0;
  if (hasKeyFile === hasEnv) {
    return fail("Conta deve ter exatamente um de keyFile ou env");
  }
  const cleanAccount: Record<string, string> = { name: account.name };
  if (hasKeyFile) cleanAccount.keyFile = account.keyFile as string;
  else cleanAccount.env = account.env as string;

  if (text.trim().length === 0) {
    const skeleton = {
      version: 1,
      providers: {
        [provider]: { accounts: [cleanAccount] },
      },
    };
    return finalizeConfig(`${JSON.stringify(skeleton, null, 2)}\n`);
  }

  const parsed = parseConfig(text);
  if (!parsed.ok) return fail(INVALID_CONFIG_ERROR);

  const existing = parsed.value.providers[provider];
  if (existing !== undefined) {
    if (!isRecord(existing) || !Array.isArray(existing.accounts)) {
      return fail(INVALID_CONFIG_ERROR);
    }
    const duplicate = existing.accounts.some(
      (entry) => isRecord(entry) && entry.name === account.name,
    );
    if (duplicate) return fail("Conta com name duplicado");

    const edited = setPath(
      text,
      ["providers", provider, "accounts", existing.accounts.length],
      cleanAccount,
    );
    return finalizeConfig(edited);
  }

  const edited = setPath(text, ["providers", provider], {
    accounts: [cleanAccount],
  });
  return finalizeConfig(edited);
}

/**
 * Remove o elemento `index` de um array JSONC sem apagar comentários que o
 * seguem no texto original (o `modify` do jsonc-parser descarta o comentário
 * inline junto ao elemento removido).
 */
function removeArrayElement(
  text: string,
  jsonPath: (string | number)[],
  index: number,
): string | null {
  const tree = parseTree(text);
  if (!tree) return null;
  const arrayNode = findNodeAtLocation(tree, jsonPath);
  if (!arrayNode || arrayNode.type !== "array" || !arrayNode.children) return null;

  const target = arrayNode.children[index];
  if (!target) return null;

  const start = target.offset;
  const end = target.offset + target.length;

  let scanner = end;
  while (scanner < text.length && /\s/.test(text[scanner])) scanner++;

  if (text[scanner] === ",") {
    return text.slice(0, start) + text.slice(scanner + 1);
  }

  if (index > 0) {
    const previous = arrayNode.children[index - 1];
    if (previous) {
      let commaPos = previous.offset + previous.length;
      while (commaPos < text.length && /\s/.test(text[commaPos])) commaPos++;
      if (text[commaPos] === ",") {
        const withoutTarget = text.slice(0, start) + text.slice(end);
        return withoutTarget.slice(0, commaPos) + withoutTarget.slice(commaPos + 1);
      }
    }
  }

  return text.slice(0, start) + text.slice(end);
}

/** Remove uma conta do provider; remove o provider se ficar sem contas. */
export function removeAccount(
  text: string,
  provider: string,
  accountName: string,
): ActionResult {
  if (
    containsSecret(text) ||
    containsSecret(provider) ||
    containsSecret(accountName)
  ) {
    return fail("Segredo em claro detectado");
  }
  if (!CONFIG_ID_PATTERN.test(provider)) return fail("Provider inválido");
  if (!ACCOUNT_NAME_PATTERN.test(accountName)) return fail("Nome de conta inválido");

  const parsed = parseConfig(text);
  if (!parsed.ok) return fail(INVALID_CONFIG_ERROR);

  const providerConfig = parsed.value.providers[provider];
  if (!isRecord(providerConfig) || !Array.isArray(providerConfig.accounts)) {
    return fail("Provider não encontrado");
  }
  const index = providerConfig.accounts.findIndex(
    (entry) => isRecord(entry) && entry.name === accountName,
  );
  if (index < 0) return fail("Conta não encontrada");

  if (providerConfig.accounts.length === 1) {
    const edited = setPath(text, ["providers", provider], undefined);
    return finalizeConfig(edited);
  }

  const edited = removeArrayElement(
    text,
    ["providers", provider, "accounts"],
    index,
  );
  if (edited === null) return fail(INVALID_CONFIG_ERROR);
  return finalizeConfig(edited);
}

function isValidProviderOption(option: ProviderOption, value: unknown): boolean {
  switch (option) {
    case "preset":
      return (
        typeof value === "string" &&
        (PRESETS as readonly string[]).includes(value)
      );
    case "sticky":
      return (
        value === "session" ||
        (isRecord(value) &&
          Number.isInteger(value.requests) &&
          (value.requests as number) > 0)
      );
    case "failoverStatuses":
      return (
        Array.isArray(value) &&
        value.every(
          (status) =>
            Number.isInteger(status) &&
            (status as number) >= 100 &&
            (status as number) <= 599,
        )
      );
    case "cooldownMs":
      return (
        isRecord(value) &&
        Object.values(value).every(
          (ms) => typeof ms === "number" && Number.isFinite(ms) && ms >= 0,
        )
      );
    case "auth":
      return (
        isRecord(value) &&
        typeof value.header === "string" &&
        value.header.length > 0 &&
        (value.scheme === undefined || typeof value.scheme === "string")
      );
  }
}

/** Define uma opção do provider (`preset`, `sticky`, `failoverStatuses`, `cooldownMs`, `auth`). */
export function setProviderOption(
  text: string,
  provider: string,
  option: string,
  value: unknown,
): ActionResult {
  if (containsSecret(text) || containsSecret(provider) || hasSecretDeep(value)) {
    return fail("Segredo em claro detectado");
  }
  if (!CONFIG_ID_PATTERN.test(provider)) return fail("Provider inválido");
  if (!(PROVIDER_OPTIONS as readonly string[]).includes(option)) {
    return fail("Opção inválida");
  }
  if (!isValidProviderOption(option as ProviderOption, value)) {
    return fail("Valor inválido");
  }

  const parsed = parseConfig(text);
  if (!parsed.ok) return fail(INVALID_CONFIG_ERROR);
  if (!isRecord(parsed.value.providers[provider])) {
    return fail("Provider não encontrado");
  }

  const edited = setPath(text, ["providers", provider, option], value);
  return finalizeConfig(edited);
}

/** Define a cadeia de fallback de modelos de um agente; lista vazia remove a chave. */
export function setAgentFallback(
  text: string,
  agent: string,
  fallbacks: string[],
): ActionResult {
  if (containsSecret(text) || containsSecret(agent) || hasSecretDeep(fallbacks)) {
    return fail("Segredo em claro detectado");
  }
  if (!CONFIG_ID_PATTERN.test(agent)) return fail("Agente inválido");
  if (
    !Array.isArray(fallbacks) ||
    fallbacks.some(
      (model) => typeof model !== "string" || !MODEL_PATTERN.test(model),
    )
  ) {
    return fail("Modelo inválido");
  }

  const source = text.trim().length === 0 ? "{}" : text;
  const parsed = parseJsoncValue(source);
  if (!parsed.ok || !isRecord(parsed.value)) {
    return fail("JSONC inválido");
  }
  if (parsed.value.agents !== undefined && !isRecord(parsed.value.agents)) {
    return fail("Configuração de agentes inválida");
  }
  if (isRecord(parsed.value.agents)) {
    const agentConfig = parsed.value.agents[agent];
    if (agentConfig !== undefined && !isRecord(agentConfig)) {
      return fail("Configuração de agente inválida");
    }
  }

  const value = fallbacks.length === 0 ? undefined : fallbacks;
  const edited = setPath(source, ["agents", agent, "fallback_models"], value);
  const check = parseJsoncValue(edited);
  if (!check.ok || !isRecord(check.value)) return fail("JSONC inválido");
  return { ok: true, text: edited };
}

type FrontmatterRange = {
  contentStart: number;
  closeLineStart: number;
  eol: string;
};

function findFrontmatter(markdown: string): FrontmatterRange | null {
  const opening = /^---(\r?\n)/.exec(markdown);
  if (!opening) return null;

  const eol = opening[1];
  const contentStart = opening[0].length;
  let lineStart = contentStart;

  while (lineStart <= markdown.length) {
    const newline = markdown.indexOf("\n", lineStart);
    const rawLineEnd = newline === -1 ? markdown.length : newline;
    const lineEnd =
      rawLineEnd > lineStart && markdown[rawLineEnd - 1] === "\r"
        ? rawLineEnd - 1
        : rawLineEnd;
    const line = markdown.slice(lineStart, lineEnd);
    if (line === "---") {
      return { contentStart, closeLineStart: lineStart, eol };
    }
    if (newline === -1) break;
    lineStart = newline + 1;
  }
  return null;
}

function replaceFrontmatterModel(
  markdown: string,
  range: FrontmatterRange,
  model: string,
): string {
  const { contentStart, closeLineStart, eol } = range;
  let lineStart = contentStart;

  while (lineStart < closeLineStart) {
    const newline = markdown.indexOf("\n", lineStart);
    const nextLineStart =
      newline === -1 || newline >= closeLineStart ? closeLineStart : newline + 1;
    let textEnd = nextLineStart;
    if (textEnd > lineStart && markdown[textEnd - 1] === "\n") textEnd--;
    if (textEnd > lineStart && markdown[textEnd - 1] === "\r") textEnd--;

    const lineText = markdown.slice(lineStart, textEnd);
    const lineEnding = markdown.slice(textEnd, nextLineStart);
    const match = /^([ \t]*model[ \t]*:[ \t]*).*$/.exec(lineText);
    if (match) {
      const replacement = `${match[1]}${model}${lineEnding}`;
      return (
        markdown.slice(0, lineStart) + replacement + markdown.slice(nextLineStart)
      );
    }
    lineStart = nextLineStart;
  }

  const insertion = `model: ${model}${eol}`;
  return (
    markdown.slice(0, closeLineStart) + insertion + markdown.slice(closeLineStart)
  );
}

/** Define o modelo no frontmatter do markdown, preservando o corpo byte a byte. */
export function setAgentModel(markdown: string, model: string): ActionResult {
  if (containsSecret(markdown) || containsSecret(model)) {
    return fail("Segredo em claro detectado");
  }
  if (typeof model !== "string" || !MODEL_PATTERN.test(model)) {
    return fail("Modelo inválido");
  }

  const frontmatter = findFrontmatter(markdown);
  if (!frontmatter) return fail("Frontmatter não encontrado");

  return { ok: true, text: replaceFrontmatterModel(markdown, frontmatter, model) };
}

/** Gera um diff compacto linha a linha, sem contexto e com segredos redigidos. */
export function diffText(before: string, after: string): string {
  if (before === after) return "";

  const a = before.split("\n");
  const b = after.split("\n");
  const n = a.length;
  const m = b.length;
  const lcs: number[][] = Array.from({ length: n + 1 }, () =>
    new Array<number>(m + 1).fill(0),
  );

  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i][j] =
        a[i] === b[j]
          ? lcs[i + 1][j + 1] + 1
          : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }

  const out: string[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      i++;
      j++;
    } else if (lcs[i + 1][j] >= lcs[i][j + 1]) {
      out.push(`- ${redact(a[i])}`);
      i++;
    } else {
      out.push(`+ ${redact(b[j])}`);
      j++;
    }
  }
  while (i < n) {
    out.push(`- ${redact(a[i])}`);
    i++;
  }
  while (j < m) {
    out.push(`+ ${redact(b[j])}`);
    j++;
  }
  return out.join("\n");
}

export type KeyFileStat = {
  mode: number;
  isFile: () => boolean;
};

export type EnsureKeyFileIo = {
  exists: (target: string) => boolean;
  stat: (target: string) => KeyFileStat;
  mkdir: (dir: string, mode: number) => void;
  chmod: (target: string, mode: number) => void;
  openExclusive: (target: string, mode: number) => number;
  close: (fd: number) => void;
};

export type EnsureKeyFileOptions = {
  home?: string;
  io?: Partial<EnsureKeyFileIo>;
};

const defaultKeyFileIo: EnsureKeyFileIo = {
  exists: (target) => fs.existsSync(target),
  stat: (target) => {
    const stat = fs.statSync(target);
    return { mode: stat.mode, isFile: () => stat.isFile() };
  },
  mkdir: (dir, mode) => {
    fs.mkdirSync(dir, { mode });
  },
  chmod: (target, mode) => {
    fs.chmodSync(target, mode);
  },
  openExclusive: (target, mode) => fs.openSync(target, "wx", mode),
  close: (fd) => {
    fs.closeSync(fd);
  },
};

function expandHome(filePath: string, home: string): string {
  if (filePath === "~") return home;
  if (filePath.startsWith("~/")) return path.join(home, filePath.slice(2));
  return filePath;
}

function errorCode(error: unknown): string | undefined {
  if (typeof error === "object" && error !== null && "code" in error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === "string" ? code : undefined;
  }
  return undefined;
}

export type EnsureKeyFileResult = {
  created: boolean;
  path: string;
  mode: number;
};

/**
 * Garante um arquivo de chave vazio com 0600. Nunca sobrescreve nem altera
 * arquivo existente; cria diretórios ausentes com 0700 e recusa caminho com
 * segmento `.git` antes de criar qualquer coisa.
 */
export function ensureKeyFile(
  target: string,
  options: EnsureKeyFileOptions = {},
): EnsureKeyFileResult {
  const home = options.home ?? os.homedir();
  const io: EnsureKeyFileIo = { ...defaultKeyFileIo, ...(options.io ?? {}) };
  const resolved = path.resolve(expandHome(target, home));

  if (resolved.split(path.sep).includes(".git")) {
    throw new Error("Caminho recusado: segmento .git");
  }

  if (io.exists(resolved)) {
    const stat = io.stat(resolved);
    if (!stat.isFile()) throw new Error("Caminho existe e não é um arquivo");
    return { created: false, path: resolved, mode: stat.mode & 0o777 };
  }

  const directory = path.dirname(resolved);
  const missingDirs: string[] = [];
  let current = directory;
  while (!io.exists(current)) {
    missingDirs.unshift(current);
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }

  for (const dir of missingDirs) {
    try {
      io.mkdir(dir, 0o700);
      io.chmod(dir, 0o700);
    } catch (error) {
      if (errorCode(error) !== "EEXIST") throw error;
    }
  }

  try {
    const fd = io.openExclusive(resolved, 0o600);
    io.close(fd);
    io.chmod(resolved, 0o600);
    return { created: true, path: resolved, mode: 0o600 };
  } catch (error) {
    if (errorCode(error) === "EEXIST") {
      const stat = io.stat(resolved);
      if (!stat.isFile()) throw new Error("Caminho existe e não é um arquivo");
      return { created: false, path: resolved, mode: stat.mode & 0o777 };
    }
    throw error;
  }
}
