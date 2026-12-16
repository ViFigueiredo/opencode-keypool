import { failover } from "./failover.ts";
import { applyAuth } from "./headers.ts";
import { readKey as readAccountKey } from "./keys.ts";
import { logEvent } from "./log.ts";
import { redact } from "./redact.ts";
import { createPicker, MAX_SESSIONS } from "./picker.ts";
import type { Config, ProviderConfig, AccountConfig, HostEvent, SessionModelRequest, HttpRequest, HttpResponse } from "./types.ts";

type ResolvedProvider = {
  providerID: string;
  config: Config;
  provider: ProviderConfig;
};
type ReadKeyFn = (providerID: string, account: string) => string | null;
type LogFn = (event: Record<string, unknown>) => void;
type FetchFn = (url: string, init: RequestInit) => Promise<Response>;

export type HooksOptions = {
  store: { get: () => Config | null | undefined; errors?: () => string[] };
  readKey?: ReadKeyFn;
  log?: LogFn;
  fetch?: FetchFn;
  /** Prazo para o reenvio devolver os headers (o streaming do corpo não é cortado). Padrão 30 s. */
  resendTimeoutMs?: number;
  /** Corpos acima disso (em bytes) não são copiados: sem cópia não há failover. Padrão 16 MiB. */
  maxCopyBytes?: number;
};

const DEFAULT_RESEND_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_COPY_BYTES = 16 * 1024 * 1024;

type RequestCopy = {
  url: string;
  method: string;
  headers: [string, string][];
  body: string | null;
};

type PendingRequest = {
  account: string | null;
  copy: RequestCopy;
};

type Picker = ReturnType<typeof createPicker>;

function setBounded<V>(map: Map<string, V>, key: string, value: V): void {
  map.delete(key);
  map.set(key, value);
  if (map.size > MAX_SESSIONS) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
}

function sessionIdOf(event: HostEvent): string | null {
  const id = event?.sessionID;
  if (id === undefined || id === null) return null;
  return String(id);
}

function findProvider(
  config: Config | null | undefined,
  providerID: string,
): ProviderConfig | null {
  const providers = config?.providers;
  if (!providers || typeof providers !== "object" || Array.isArray(providers)) return null;
  const provider = (providers as Record<string, ProviderConfig>)[providerID];
  return provider && typeof provider === "object" && !Array.isArray(provider)
    ? provider
    : null;
}

function replaceHeaders(target: Record<string, string>, next: Record<string, string>): void {
  for (const name of Object.keys(target)) delete target[name];
  Object.assign(target, next);
}

function applyAuthToEventHeaders(
  event: HostEvent,
  provider: ProviderConfig,
  key: string,
  sid: string,
): void {
  const headers = (event as any)?.headers;
  if (!headers || typeof headers !== "object") return;
  const next = applyAuth(headers, {
    key,
    auth: provider.auth,
    sessionID: sid,
    preset: provider.preset,
  });
  replaceHeaders(headers, next);
}

function applyAuthToRequestHeaders(
  request: Request,
  provider: ProviderConfig,
  key: string,
  sid: string,
): void {
  const current: Record<string, string> = {};
  for (const [name, value] of request.headers.entries()) current[name] = value;
  const next = applyAuth(current, {
    key,
    auth: provider.auth,
    sessionID: sid,
    preset: provider.preset,
  });
  for (const name of Object.keys(current)) request.headers.delete(name);
  for (const [name, value] of Object.entries(next)) request.headers.set(name, value);
}

async function captureRequest(request: Request, maxBytes: number): Promise<RequestCopy> {
  const method = String(request.method ?? "GET").toUpperCase();
  let body: string | null = null;
  if (method !== "GET" && method !== "HEAD") {
    // Recusa cedo pelo Content-Length para nem carregar um corpo enorme na memória.
    if (Number(request.headers.get("content-length")) > maxBytes) throw new Error("corpo acima do limite");
    body = await request.clone().text();
    if (Buffer.byteLength(body, "utf8") > maxBytes) throw new Error("corpo acima do limite");
  }
  const headers = [...request.headers.entries()] as [string, string][];
  return { url: request.url, method, headers, body };
}

/**
 * Hooks de servidor: escolha sticky de conta por provider, reforço de auth no
 * pedido HTTP e failover na mesma chamada via `http.response`. Nunca lança:
 * qualquer erro mantém a requisição/resposta original.
 */
export function createHooks(options: HooksOptions) {
  const { store } = options;

  const readKeyFn: ReadKeyFn =
    options.readKey ??
    ((providerID, accountName) => {
      const provider = findProvider(store.get(), providerID);
      if (!provider) return null;
      const accounts = Array.isArray(provider.accounts) ? provider.accounts : [];
      const account = accounts.find((item: any) => item?.name === accountName);
      return account ? readAccountKey(account).key : null;
    });

  const logFn: LogFn = options.log ?? ((event) => logEvent(event));
  const fetchFn: FetchFn = options.fetch ?? ((url, init) => fetch(url, init));
  const resendTimeoutMs = options.resendTimeoutMs ?? DEFAULT_RESEND_TIMEOUT_MS;
  const maxCopyBytes = options.maxCopyBytes ?? DEFAULT_MAX_COPY_BYTES;

  /** `fetch` com prazo só até os headers; o sinal do host também cancela o reenvio. */
  async function fetchWithHeaderTimeout(url: string, init: RequestInit, hostSignal?: AbortSignal): Promise<Response> {
    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(), resendTimeoutMs);
    const signal = hostSignal ? AbortSignal.any([hostSignal, timeout.signal]) : timeout.signal;
    try {
      return await fetchFn(url, { ...init, signal });
    } finally {
      clearTimeout(timer);
    }
  }

  const pickers = new Map<string, { signature: string; picker: Picker }>();
  // O host entrega o mesmo objeto Request em http.request e http.response; atrelar
  // conta e cópia a ele evita que requisições concorrentes da sessão se sobrescrevam.
  const pendingRequests = new WeakMap<Request, PendingRequest>();
  const sessionProviders = new Map<string, string>();

  function emitLog(event: Record<string, unknown>): void {
    try {
      logFn(event);
    } catch {
      /* log é observador */
    }
  }

  function getKey(providerID: string, account: string): string | null {
    try {
      const key = readKeyFn(providerID, account);
      return typeof key === "string" && key.length > 0 ? key : null;
    } catch {
      return null;
    }
  }

  function configForProviderID(providerID: unknown): ResolvedProvider | null {
    if (typeof providerID !== "string") return null;
    const config = store.get();
    const provider = findProvider(config, providerID);
    if (!config || !provider) {
      // Provider removido da config: o próximo uso recria o picker do zero.
      pickers.delete(providerID);
      return null;
    }
    return { providerID, config, provider };
  }

  function resolveForEvent(event: HostEvent, sid: string): ResolvedProvider | null {
    const named = (event as SessionModelRequest)?.model?.providerID;
    if (typeof named === "string") return configForProviderID(named);
    const active = sessionProviders.get(sid);
    return active ? configForProviderID(active) : null;
  }

  function pickerFor(resolved: ResolvedProvider): Picker {
    const { providerID, config, provider } = resolved;
    const accounts = Array.isArray(provider.accounts) ? provider.accounts : [];
    const names = accounts
      .map((account) => account?.name)
      .filter((name: unknown): name is string => typeof name === "string");
    const sticky = provider.sticky ?? config.sticky;
    const failoverStatuses = provider.failoverStatuses ?? config.failoverStatuses;
    const cooldownMs = provider.cooldownMs ?? config.cooldownMs;
    const signature = JSON.stringify({ names, sticky, failoverStatuses, cooldownMs });
    const cached = pickers.get(providerID);
    if (cached && cached.signature === signature) return cached.picker;

    const picker = createPicker({
      accounts: names,
      hasKey: (account) => getKey(providerID, account) !== null,
      sticky,
      failoverStatuses,
      cooldownMs,
    });
    pickers.set(providerID, { signature, picker });
    return picker;
  }

  function makeResend(
    resolved: ResolvedProvider,
    copy: RequestCopy,
    sid: string,
    signal: AbortSignal | undefined,
  ): (account: string) => Promise<Response | null> | null {
    return (account) => {
      const key = getKey(resolved.providerID, account);
      if (!key) return null;
      try {
        const headers = applyAuth(Object.fromEntries(copy.headers), {
          key,
          auth: resolved.provider.auth,
          sessionID: sid,
          preset: resolved.provider.preset,
        });
        const pending = fetchWithHeaderTimeout(
          copy.url,
          { method: copy.method, headers, body: copy.body },
          signal,
        );
        return Promise.resolve(pending).catch(() => null);
      } catch {
        return null;
      }
    };
  }

  /** Config inválida não pode ser silenciosa: registra uma vez por conjunto de erros (sem segredo). */
  let lastConfigErrors = "";
  function reportConfigErrors(): void {
    try {
      options.store.get(); // relê o arquivo se mudou; só depois `errors()` reflete a edição
      const errors = options.store.errors?.() ?? [];
      const signature = JSON.stringify(errors);
      if (errors.length === 0) {
        lastConfigErrors = "";
        return;
      }
      if (signature === lastConfigErrors) return;
      lastConfigErrors = signature;
      emitLog({ ev: "config_invalid", errors: errors.map((e) => redact(e)) });
    } catch {
      /* diagnóstico nunca derruba o host */
    }
  }

  async function modelRequest(event: HostEvent): Promise<void> {
    reportConfigErrors();
    try {
      const sid = sessionIdOf(event);
      if (!sid) return;
      const resolved = configForProviderID((event as SessionModelRequest)?.model?.providerID);
      if (!resolved) return;
      setBounded(sessionProviders, sid, resolved.providerID);

      const picker = pickerFor(resolved);
      const before = picker.assignedTo(sid);
      const account = picker.pick(sid);
      const key = account ? getKey(resolved.providerID, account) : null;
      if (account !== before) {
        emitLog(
          account && key
            ? { ev: "assign", sessionID: sid, account }
            : { ev: "no_account", sessionID: sid, account: account ?? null },
        );
      }
      if (!account || !key) return;
      applyAuthToEventHeaders(event, resolved.provider, key, sid);
    } catch {
      /* falha segura: mantém os headers originais */
    }
  }

  async function httpRequest(event: HostEvent): Promise<void> {
    try {
      const sid = sessionIdOf(event);
      if (!sid) return;
      const resolved = resolveForEvent(event, sid);
      if (!resolved) return;
      const request = (event as HttpRequest)?.request;
      if (!request) return;

      const picker = pickerFor(resolved);
      const assigned = picker.assignedTo(sid) ?? null;
      const key = assigned ? getKey(resolved.providerID, assigned) : null;
      if (assigned && key) {
        try {
          applyAuthToRequestHeaders(request as Request, resolved.provider, key, sid);
        } catch {
          /* Request imutável: mantém o header já aplicado em model.request */
        }
      }
      try {
        const copy = await captureRequest(request as Request, maxCopyBytes);
        pendingRequests.set(request as Request, { account: assigned, copy });
      } catch {
        /* sem cópia, sem reenvio na mesma chamada */
      }
    } catch {
      /* falha segura */
    }
  }

  async function httpResponse(event: HostEvent): Promise<void> {
    try {
      const sid = sessionIdOf(event);
      if (!sid) return;
      const original: Response | undefined = (event as any)?.response;
      if (!original) return;
      const request = (event as HttpRequest)?.request;
      const pending =
        request && typeof request === "object" ? pendingRequests.get(request as Request) : undefined;
      if (!pending) return;
      pendingRequests.delete(request as Request);
      const resolved = resolveForEvent(event, sid);
      if (!resolved) return;

      const picker = pickerFor(resolved);
      const send = makeResend(resolved, pending.copy, sid, (request as any)?.signal);
      (event as any).response = await failover({
        picker,
        sessionID: sid,
        from: pending.account ?? undefined,
        response: original,
        send,
        onEvent: (failureEvent) => emitLog({ ...failureEvent, sessionID: sid }),
      });
    } catch {
      /* falha segura: mantém a resposta original */
    }
  }

  return { modelRequest, httpRequest, httpResponse };
}
