import os from "node:os";
import path from "node:path";
import { createConfigStore, type ConfigStore } from "./config-store.ts";
import { createHooks } from "./hooks.ts";
import type { HostEvent } from "./types.ts";

export function defaultConfigPath(homeDir?: string): string {
  const home = homeDir || os.homedir();
  return path.join(home, ".config", "opencode", "multikey.jsonc");
}

export type ServerDeps = {
  env?: Record<string, string | undefined>;
  createStore?: (filePath: string) => ConfigStore;
  createHooks?: typeof createHooks;
  home?: string;
};

type HostSession = {
  hook: (name: string, cb: (event: HostEvent) => Promise<void>) => Promise<void>;
};

type HostContext = {
  session?: HostSession;
  options?: {
    configFile?: string;
  };
};

export async function setupServer(ctx: HostContext, deps: ServerDeps = {}): Promise<void> {
  const session = ctx?.session;
  if (!session || typeof session.hook !== "function") return;

  const env = deps.env ?? process.env;
  if (env.MULTIKEY_OFF === "1") return;

  const options = ctx?.options ?? {};
  let configFile = typeof options.configFile === "string" && options.configFile.trim().length > 0
    ? options.configFile
    : "";

  if (configFile.startsWith("~")) {
    const home = deps.home || os.homedir();
    configFile = path.join(home, configFile.slice(1));
  }

  const filePath = configFile || defaultConfigPath(deps.home);

  let store: ConfigStore;
  try {
    const storeFactory = deps.createStore ?? createConfigStore;
    store = storeFactory(filePath);
  } catch {
    store = {
      get: () => null,
      errors: () => []
    };
  }

  // Safe wrapper around store.get() so store init errors or runtime IO errors don't crash
  const safeStore = {
    get() {
      try {
        return store.get();
      } catch {
        return null;
      }
    },
    // Sem isto os hooks não conseguem registrar `config_invalid` e a config inválida some em silêncio.
    errors() {
      try {
        return store.errors();
      } catch {
        return [];
      }
    },
  };

  const hooksFactory = deps.createHooks ?? createHooks;
  let hooks: ReturnType<typeof createHooks>;
  try {
    hooks = hooksFactory({ store: safeStore });
  } catch {
    hooks = {
      modelRequest: async () => {},
      httpRequest: async () => {},
      httpResponse: async () => {}
    };
  }

  try {
    await session.hook("model.request", async (e: HostEvent) => {
      try {
        await hooks.modelRequest(e);
      } catch {
        // no-op safe
      }
    });

    await session.hook("http.request", async (e: HostEvent) => {
      try {
        await hooks.httpRequest(e);
      } catch {
        // no-op safe
      }
    });

    await session.hook("http.response", async (e: HostEvent) => {
      try {
        await hooks.httpResponse(e);
      } catch {
        // no-op safe
      }
    });
  } catch {
    // Falha ao registrar hooks não derruba o host
  }
}
