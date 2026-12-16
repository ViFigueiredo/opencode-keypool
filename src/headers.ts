export const PRESETS = ["opencode-go"] as const;
export const USER_AGENT = "opencode-multikey/1.0";

export type AuthSpec = {
  header: string;
  scheme?: string;
};

export type ApplyAuthOptions = {
  key: string;
  auth?: AuthSpec;
  sessionID?: string;
  preset?: string;
};

const DEFAULT_AUTH: AuthSpec = { header: "authorization", scheme: "Bearer" };

function assertKnownPreset(preset: string | undefined): void {
  if (preset !== undefined && !(PRESETS as readonly string[]).includes(preset)) {
    throw new Error(`Preset desconhecido: ${preset}`);
  }
}

/**
 * Devolve uma cópia dos headers com a autenticação da conta aplicada.
 * Remove variações de caixa do header-alvo e, nos presets, dos headers gerenciados.
 */
export function applyAuth(
  headers: Record<string, string>,
  options: ApplyAuthOptions,
): Record<string, string> {
  const { key, sessionID, preset } = options;
  assertKnownPreset(preset);
  const auth = options.auth ?? DEFAULT_AUTH;
  const drop = new Set<string>([auth.header.toLowerCase()]);
  if (preset === "opencode-go") {
    drop.add("x-opencode-session");
    drop.add("user-agent");
  }

  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers ?? {})) {
    if (!drop.has(name.toLowerCase())) out[name] = value;
  }

  out[auth.header] = auth.scheme ? `${auth.scheme} ${key}` : key;
  if (preset === "opencode-go") {
    if (sessionID !== undefined) out["x-opencode-session"] = sessionID;
    out["user-agent"] = USER_AGENT;
  }
  return out;
}
