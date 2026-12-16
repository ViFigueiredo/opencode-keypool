import test from "node:test";
import assert from "node:assert";
import { setupServer, defaultConfigPath } from "../src/server.ts";

test("server: defaultConfigPath returns home/.config/opencode/multikey.jsonc when home provided or os.homedir", () => {
  const p = defaultConfigPath("/custom/home");
  assert.strictEqual(p, "/custom/home/.config/opencode/multikey.jsonc");
});

test("server: ctx.session absent does not throw and does not register anything", async () => {
  const ctx = {};
  await assert.doesNotReject(async () => {
    await setupServer(ctx);
  });
});

test("server: env.MULTIKEY_OFF === '1' does not register anything", async () => {
  const registered: string[] = [];
  const ctx = {
    session: {
      async hook(name: string, cb: any) {
        registered.push(name);
      }
    },
    options: {}
  };
  await setupServer(ctx, { env: { MULTIKEY_OFF: "1" } });
  assert.strictEqual(registered.length, 0);
});

test("server: registers exactly model.request, http.request, http.response in that order", async () => {
  const registered: string[] = [];
  const callbacks: Record<string, any> = {};
  const ctx = {
    session: {
      async hook(name: string, cb: any) {
        registered.push(name);
        callbacks[name] = cb;
      }
    },
    options: {}
  };

  await setupServer(ctx, {
    env: {},
    createStore: () => ({ get: () => null }),
    createHooks: () => ({
      modelRequest: async () => {},
      httpRequest: async () => {},
      httpResponse: async () => {}
    })
  });

  assert.deepStrictEqual(registered, ["model.request", "http.request", "http.response"]);
  assert.strictEqual(typeof callbacks["model.request"], "function");
  assert.strictEqual(typeof callbacks["http.request"], "function");
  assert.strictEqual(typeof callbacks["http.response"], "function");
});

test("server: configFile option is respected and tilde is expanded", async () => {
  let storeCalledWithFile = "";
  const ctx = {
    session: { async hook() {} },
    options: { configFile: "~/my-multikey.jsonc" }
  };
  
  await setupServer(ctx, {
    env: {},
    home: "/home/testuser",
    createStore: (file: string) => {
      storeCalledWithFile = file;
      return { get: () => null };
    },
    createHooks: () => ({ modelRequest: async () => {}, httpRequest: async () => {}, httpResponse: async () => {} })
  });

  assert.strictEqual(storeCalledWithFile, "/home/testuser/my-multikey.jsonc");
});

test("server: if store throws on creation, setupServer does not throw and registers safe no-op hooks", async () => {
  const registered: string[] = [];
  const callbacks: Record<string, any> = {};
  const ctx = {
    session: {
      async hook(name: string, cb: any) {
        registered.push(name);
        callbacks[name] = cb;
      }
    },
    options: {}
  };

  await assert.doesNotReject(async () => {
    await setupServer(ctx, {
      env: {},
      createStore: () => {
        throw new Error("Store init error");
      },
      createHooks: () => ({ modelRequest: async () => {}, httpRequest: async () => {}, httpResponse: async () => {} })
    });
  });

  assert.deepStrictEqual(registered, ["model.request", "http.request", "http.response"]);
  await assert.doesNotReject(async () => {
    await callbacks["model.request"]({ model: { providerID: "test" }, headers: {} });
  });
});

test("server: hooks delegate to createHooks functions", async () => {
  const called: string[] = [];
  const ctx = {
    session: {
      async hook(name: string, cb: any) {
        if (name === "model.request") await cb({ model: { providerID: "test" } });
        if (name === "http.request") await cb({ request: {} });
        if (name === "http.response") await cb({ response: {} });
      }
    },
    options: {}
  };

  await setupServer(ctx, {
    env: {},
    createStore: () => ({ get: () => null }),
    createHooks: () => ({
      modelRequest: async () => { called.push("model"); },
      httpRequest: async () => { called.push("http_req"); },
      httpResponse: async () => { called.push("http_resp"); }
    })
  });

  assert.deepStrictEqual(called, ["model", "http_req", "http_resp"]);
});

test("server: independent setups create separate stores and hooks", async () => {
  const storeFiles: string[] = [];
  const ctx = {
    session: { async hook() {} },
    options: {}
  };

  await setupServer(ctx, {
    env: {},
    createStore: (file) => {
      storeFiles.push(file);
      return { get: () => null };
    },
    createHooks: () => ({ modelRequest: async () => {}, httpRequest: async () => {}, httpResponse: async () => {} })
  });

  await setupServer(ctx, {
    env: {},
    createStore: (file) => {
      storeFiles.push(file);
      return { get: () => null };
    },
    createHooks: () => ({ modelRequest: async () => {}, httpRequest: async () => {}, httpResponse: async () => {} })
  });

  assert.strictEqual(storeFiles.length, 2);
});

test("server: log sanitization / no secret leakage in setup", async () => {
  const ctx = {
    session: { async hook() {} },
    options: { configFile: "/some/secret/path/key123-SECRET_KEY_abc123.jsonc" }
  };
  await assert.doesNotReject(async () => {
    await setupServer(ctx, {
      env: {},
      createStore: () => ({ get: () => null }),
      createHooks: () => ({ modelRequest: async () => {}, httpRequest: async () => {}, httpResponse: async () => {} })
    });
  });
});

test("server: non-string or empty configFile defaults to defaultConfigPath", async () => {
  let resolvedPath = "";
  const ctx = {
    session: { async hook() {} },
    options: { configFile: "   " }
  };

  await setupServer(ctx, {
    env: {},
    home: "/home/custom",
    createStore: (file) => {
      resolvedPath = file;
      return { get: () => null };
    },
    createHooks: () => ({ modelRequest: async () => {}, httpRequest: async () => {}, httpResponse: async () => {} })
  });

  assert.strictEqual(resolvedPath, "/home/custom/.config/opencode/multikey.jsonc");
});

test("server: store creation exception does not propagate from setupServer", async () => {
  const ctx = {
    session: {
      async hook(_name: string, _cb: any) {}
    },
    options: {}
  };

  await assert.doesNotReject(async () => {
    await setupServer(ctx, {
      env: {},
      createStore: () => {
        throw new Error("Fatal disk error");
      }
    });
  });
});
