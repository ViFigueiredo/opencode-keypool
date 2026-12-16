// Harness dos testes da interface /multikey: um `ctx` falso que registra TODA chamada de UI
// e responde com respostas roteirizadas, mais um `io` em memória. Os testes montam um roteiro
// (script) e depois inspecionam `calls`, `writes`, `restores`.
//
// Convenção de respostas (o roteiro responde com o `value` da opção escolhida):
//   select  -> o `value` da opção (string) ou `undefined` para CANCELAR
//   confirm -> true/false
//   prompt  -> texto digitado ou `undefined` para CANCELAR
// Roteiro esgotado = cancelamento (undefined/false) e `exhausted` vira true; um teste que
// quer que o menu termine deve terminar o roteiro com select "exit".
//
// Valores das opções que a implementação DEVE usar (contrato):
//   menu principal:   "accounts" | "agents" | "status" | "undo" | "exit"
//   submenu contas:   "add" | "remove" | "back"
//   tipo de chave:    "keyFile" | "env"
//   provider:         o id do provider (ex.: "go");  conta: o nome da conta
//   agente:           o id do agente;  modelo: "<providerID>/<modelID>"
//   fallback:         "<providerID>/<modelID>" ou "__done__" para concluir
//   desfazer:         "multikey" | "fallback"

export type Call = { kind: string; arg: any };

export type Script = {
  select?: Array<string | undefined>;
  confirm?: boolean[];
  prompt?: Array<string | undefined>;
};

export type FakeData = {
  providers?: Array<{ id: string; name?: string }>;
  models?: Array<{ providerID: string; modelID: string; name?: string }>;
  agents?: Array<{ id: string; name?: string }>;
};

export function makeCtx(script: Script = {}, data: FakeData = {}) {
  const calls: Call[] = [];
  const queues = {
    select: [...(script.select ?? [])],
    confirm: [...(script.confirm ?? [])],
    prompt: [...(script.prompt ?? [])],
  };
  const state = { exhausted: false, order: [] as string[] };
  const record = (kind: string, arg: any) => {
    calls.push({ kind, arg });
    state.order.push(kind);
  };
  const pop = <T>(q: T[], fallback: T): T => {
    if (q.length === 0) {
      state.exhausted = true;
      return fallback;
    }
    return q.shift() as T;
  };
  const collection = (kind: string, items: unknown[]) => ({
    sync: async (loc: unknown) => {
      record(`sync:${kind}`, loc);
    },
    list: (loc: unknown) => {
      record(`list:${kind}`, loc);
      return items;
    },
  });
  const location = { directory: "/fake/project" };
  const ctx = {
    location,
    ui: {
      dialog: {
        select: async (o: any) => {
          record("select", o);
          return pop(queues.select, undefined);
        },
        confirm: async (o: any) => {
          record("confirm", o);
          return pop(queues.confirm, false);
        },
        prompt: async (o: any) => {
          record("prompt", o);
          return pop(queues.prompt, undefined);
        },
        alert: async (o: any) => {
          record("alert", o);
        },
      },
      toast: {
        show: (o: any) => {
          record("toast", o);
        },
      },
    },
    data: {
      location: {
        provider: collection("provider", data.providers ?? []),
        model: collection("model", data.models ?? []),
        agent: collection("agent", data.agents ?? []),
      },
    },
  };
  return { ctx, calls, state, of: (kind: string) => calls.filter((c) => c.kind === kind) };
}

export type FakeIoOptions = {
  files?: Record<string, string>;
  failWrite?: boolean;
  tail?: string[];
};

export function makeIo(opts: FakeIoOptions = {}) {
  const files = new Map(Object.entries(opts.files ?? {}));
  const writes: Array<{ path: string; text: string }> = [];
  const restores: string[] = [];
  const keyFiles: string[] = [];
  const io = {
    readFile: (p: string) => (files.has(p) ? (files.get(p) as string) : null),
    writeAtomic: (p: string, text: string) => {
      if (opts.failWrite) throw new Error("disco cheio /home/x/segredo");
      writes.push({ path: p, text });
      files.set(p, text);
    },
    restoreLatest: (p: string) => {
      restores.push(p);
      return true;
    },
    ensureKeyFile: (p: string) => {
      keyFiles.push(p);
      return { created: true, path: p };
    },
    tailLog: (n: number) => (opts.tail ?? []).slice(-n),
  };
  const paths = {
    multikey: "/fake/cfg/multikey.jsonc",
    fallback: "/fake/cfg/opencode-fallback.jsonc",
    agentsDir: "/fake/cfg/agents",
    secretsDir: "/fake/cfg/secrets",
  };
  return { io, paths, files, writes, restores, keyFiles };
}

/** Todo texto que o usuário viu na UI (títulos, mensagens, descrições, opções), numa string só. */
export function everythingShown(calls: Call[]): string {
  return calls.map((c) => JSON.stringify(c.arg ?? null)).join("\n");
}
