export type AccountConfig = {
  name: string;
  keyFile?: string;
  env?: string;
};

export type ProviderConfig = {
  preset?: string;
  auth?: {
    header: string;
    scheme?: string;
  };
  accounts?: AccountConfig[];
  sticky?: "session" | { requests: number };
  failoverStatuses?: number[];
  cooldownMs?: Record<string, number>;
};

export type Config = {
  version: number;
  /** Obrigatório: `parseConfig` rejeita config sem `providers`. */
  providers: Record<string, ProviderConfig>;
  /** Padrões globais; o valor do provider vence. */
  sticky?: ProviderConfig["sticky"];
  failoverStatuses?: number[];
  cooldownMs?: Record<string, number>;
};

/** Campos que o host entrega (ver `SessionModelRequest`/`SessionHttpRequest`/`SessionHttpResponse` em @opencode/plugin).
 * Tudo é opcional porque os hooks precisam tolerar evento malformado sem lançar. */
type HostEventBase = {
  sessionID?: string;
  agent?: string;
  kind?: string;
  model?: { providerID?: string; id?: string };
};

/** `model.request`: o plugin edita `headers` no próprio objeto. */
export type SessionModelRequest = HostEventBase & {
  headers?: Record<string, string>;
};

/** `http.request`: o host entrega o `Request` que vai para a rede. */
export type HttpRequest = HostEventBase & {
  request?: Request;
};

/** `http.response`: o mesmo `Request` do `http.request` e a `Response` (substituível). */
export type HttpResponse = HostEventBase & {
  request?: Request;
  response?: Response;
};

export type HostEvent = SessionModelRequest | HttpRequest | HttpResponse;

export type ServerDeps = {
  cwd?: string;
  home?: string;
  configFile?: string;
  fetch?: (url: string | URL, init?: RequestInit) => Promise<Response>;
};
