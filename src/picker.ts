export const MAX_SESSIONS = 500;
export const DEFAULT_FAILOVER_STATUSES = [401, 402, 403, 429];
export const DEFAULT_RATE_LIMIT_COOLDOWN_MS = 120_000;
export const DEFAULT_AUTH_COOLDOWN_MS = 3_600_000;

export type StickyMode = "session" | { requests: number };

export type CooldownConfig = {
  rateLimit?: number;
  auth?: number;
  [key: string]: number | undefined;
};

export type PickerOptions = {
  accounts: string[];
  /** true quando a conta tem chave legível agora. */
  hasKey: (account: string) => boolean;
  sticky?: StickyMode;
  now?: () => number;
  failoverStatuses?: number[];
  cooldownMs?: CooldownConfig;
};

/**
 * Round robin sticky por sessão com cooldown por conta.
 * Puro: tempo e disponibilidade de chave são injetados.
 */
export function createPicker(options: PickerOptions) {
  const accounts = options.accounts;
  const now = options.now ?? Date.now;
  const sticky = options.sticky ?? "session";
  const failoverStatuses = options.failoverStatuses ?? DEFAULT_FAILOVER_STATUSES;
  const cooldownMs = options.cooldownMs ?? {};
  const until = new Map<string, number>();
  const assignments = new Map<string, { account: string; picks: number }>();
  const requestsPerRotation =
    typeof sticky === "object" ? sticky.requests : Number.POSITIVE_INFINITY;
  let cursor = 0;

  function cooldownUntil(account: string): number {
    return until.get(account) ?? 0;
  }

  function isUsable(account: string): boolean {
    return options.hasKey(account) && cooldownUntil(account) <= now();
  }

  function cooldownFor(status: number): number {
    if (status === 429) {
      return cooldownMs["429"] ?? cooldownMs.rateLimit ?? DEFAULT_RATE_LIMIT_COOLDOWN_MS;
    }
    if (status === 401 || status === 402 || status === 403) {
      return cooldownMs.auth ?? DEFAULT_AUTH_COOLDOWN_MS;
    }
    return cooldownMs.rateLimit ?? cooldownMs.auth ?? DEFAULT_RATE_LIMIT_COOLDOWN_MS;
  }

  function storeAssignment(sessionID: string, account: string): void {
    // Reinsere no fim para a expiração do mapa seguir recência.
    assignments.delete(sessionID);
    assignments.set(sessionID, { account, picks: 1 });
    if (assignments.size > MAX_SESSIONS) {
      const oldest = assignments.keys().next().value;
      if (oldest !== undefined) assignments.delete(oldest);
    }
  }

  function pick(sessionID: string): string | null {
    const current = assignments.get(sessionID);
    if (current && isUsable(current.account)) {
      if (sticky === "session" || current.picks < requestsPerRotation) {
        if (sticky !== "session") current.picks++;
        return current.account;
      }
    }

    const total = accounts.length;
    if (total === 0) return null;
    for (let i = 0; i < total; i++) {
      const index = (cursor + i) % total;
      const candidate = accounts[index]!;
      if (!isUsable(candidate)) continue;
      cursor = (index + 1) % total;
      storeAssignment(sessionID, candidate);
      return candidate;
    }
    return null;
  }

  /** Registra o status HTTP da conta; devolve true se entrou em cooldown. */
  function report(account: string, status: number): boolean {
    if (!failoverStatuses.includes(status)) return false;
    until.set(account, now() + cooldownFor(status));
    return true;
  }

  function assignedTo(sessionID: string): string | undefined {
    return assignments.get(sessionID)?.account;
  }

  return { pick, report, assignedTo, cooldownUntil };
}
