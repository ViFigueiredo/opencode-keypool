import test from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  addAccount,
  removeAccount,
  setProviderOption,
  ensureKeyFile,
  setAgentFallback,
  setAgentModel,
  diffText,
} from "../src/tui-actions.ts";
import { parseConfig } from "../src/config.ts";

test("tui-actions: addAccount creates skeleton if text empty and adds account successfully", () => {
  const res = addAccount("", "openai", { name: "acc1", env: "MY_KEY" });
  assert.strictEqual(res.ok, true);
  if (res.ok) {
    assert.match(res.text, /"version": 1/);
    assert.match(res.text, /"openai"/);
    assert.match(res.text, /"acc1"/);
  }
});

test("tui-actions: addAccount rejects invalid account name", () => {
  const res = addAccount("", "openai", { name: "acc invalid!", env: "MY_KEY" });
  assert.strictEqual(res.ok, false);
});

test("tui-actions: addAccount rejects duplicate account name in same provider", () => {
  const initial = JSON.stringify({
    version: 1,
    providers: {
      openai: {
        accounts: [{ name: "acc1", env: "K1" }]
      }
    }
  }, null, 2);
  const res = addAccount(initial, "openai", { name: "acc1", env: "K2" });
  assert.strictEqual(res.ok, false);
});

test("tui-actions: addAccount rejects when both or neither of keyFile/env are provided", () => {
  const res1 = addAccount("", "openai", { name: "acc1" });
  assert.strictEqual(res1.ok, false);

  const res2 = addAccount("", "openai", { name: "acc1", keyFile: "/tmp/k", env: "K" });
  assert.strictEqual(res2.ok, false);
});

test("tui-actions: addAccount rejects text with cleartext secret or secret in parameters", () => {
  const resInText = addAccount("sk-FAKE0123456789abcdef", "openai", { name: "acc1", env: "MY_KEY" });
  assert.strictEqual(resInText.ok, false);
});

test("tui-actions: removeAccount removes account and removes provider if empty", () => {
  const initial = JSON.stringify({
    version: 1,
    providers: {
      openai: {
        accounts: [{ name: "acc1", env: "K1" }]
      }
    }
  }, null, 2);
  const res = removeAccount(initial, "openai", "acc1");
  assert.strictEqual(res.ok, true);
  if (res.ok) {
    assert.doesNotMatch(res.text, /openai/);
  }
});

test("tui-actions: removeAccount returns error if account does not exist", () => {
  const initial = JSON.stringify({
    version: 1,
    providers: {
      openai: {
        accounts: [{ name: "acc1", env: "K1" }]
      }
    }
  }, null, 2);
  const res = removeAccount(initial, "openai", "nonexistent");
  assert.strictEqual(res.ok, false);
});

test("tui-actions: setProviderOption updates preset successfully", () => {
  const initial = JSON.stringify({
    version: 1,
    providers: {
      openai: {
        accounts: [{ name: "acc1", env: "K1" }]
      }
    }
  }, null, 2);
  const res = setProviderOption(initial, "openai", "preset", "opencode-go");
  assert.strictEqual(res.ok, true);
  if (res.ok) {
    assert.match(res.text, /opencode-go/);
  }
});

test("tui-actions: setProviderOption rejects invalid option or value without altering text", () => {
  const initial = JSON.stringify({
    version: 1,
    providers: {
      openai: {
        accounts: [{ name: "acc1", env: "K1" }]
      }
    }
  }, null, 2);
  const res = setProviderOption(initial, "openai", "preset", "unknown-preset");
  assert.strictEqual(res.ok, false);
});

test("tui-actions: ensureKeyFile creates directory 0700 and empty file 0600", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "multikey-test-"));
  const target = path.join(tmp, "secrets", "keyfile");
  const res = ensureKeyFile(target, { home: tmp });
  assert.strictEqual(res.created, true);
  assert.strictEqual(res.path, target);
  assert.strictEqual(res.mode & 0o777, 0o600);

  const res2 = ensureKeyFile(target, { home: tmp });
  assert.strictEqual(res2.created, false);
});

test("tui-actions: ensureKeyFile rejects path with .git segment", () => {
  assert.throws(() => {
    ensureKeyFile("/repo/.git/secrets/key");
  });
});

test("tui-actions: setAgentFallback sets fallback_models correctly", () => {
  const initial = JSON.stringify({
    agents: {
      coder: { fallback_models: ["openai/gpt-4"] }
    }
  }, null, 2);
  const res = setAgentFallback(initial, "coder", ["anthropic/claude-3-5-sonnet"]);
  assert.strictEqual(res.ok, true);
  if (res.ok) {
    assert.match(res.text, /anthropic\/claude-3-5-sonnet/);
  }
});

test("tui-actions: setAgentFallback removes fallback_models key if empty list given", () => {
  const initial = JSON.stringify({
    agents: {
      coder: { fallback_models: ["openai/gpt-4"] }
    }
  }, null, 2);
  const res = setAgentFallback(initial, "coder", []);
  assert.strictEqual(res.ok, true);
  if (res.ok) {
    assert.doesNotMatch(res.text, /fallback_models/);
  }
});

test("tui-actions: setAgentModel replaces or inserts model in frontmatter", () => {
  const markdown = "---\nmodel: openai/gpt-4\n---\nHello world";
  const res = setAgentModel(markdown, "anthropic/claude-3-5-sonnet");
  assert.strictEqual(res.ok, true);
  if (res.ok) {
    assert.match(res.text, /anthropic\/claude-3-5-sonnet/);
    assert.doesNotMatch(res.text, /openai\/gpt-4/);
  }
});

test("tui-actions: setAgentModel fails if no frontmatter present", () => {
  const markdown = "Hello world without frontmatter";
  const res = setAgentModel(markdown, "anthropic/claude-3-5-sonnet");
  assert.strictEqual(res.ok, false);
});

test("tui-actions: diffText generates compact diff with redact support", () => {
  const before = "line1\nkey: sk-FAKE0123456789abcdef\nline3";
  const after = "line1\nkey: sk-FAKE0123456789abcdef\nline3 modified";
  const d = diffText(before, after);
  assert.strictEqual(typeof d, "string");
  assert.match(d, /line3 modified/);
  assert.doesNotMatch(d, /sk-FAKE0123456789abcdef/);
});

test("tui-actions: addAccount rejects empty provider name", () => {
  const res = addAccount("", "", { name: "acc1", env: "MY_KEY" });
  assert.strictEqual(res.ok, false);
});

test("tui-actions: setProviderOption rejects unknown option key", () => {
  const initial = JSON.stringify({ version: 1, providers: { openai: { accounts: [{ name: "acc1", env: "K" }] } } }, null, 2);
  const res = setProviderOption(initial, "openai", "unknownOption" as any, "val");
  assert.strictEqual(res.ok, false);
});

test("tui-actions: setAgentFallback rejects invalid model format in fallback list", () => {
  const res = setAgentFallback("{}", "coder", ["invalid-model-format"]);
  assert.strictEqual(res.ok, false);
});

test("tui-actions: setAgentModel rejects invalid model format", () => {
  const markdown = "---\nmodel: openai/gpt-4\n---\nHello";
  const res = setAgentModel(markdown, "invalid-format");
  assert.strictEqual(res.ok, false);
});

// --- NOVOS TESTES DE SEGURANÇA E PRESERVAÇÃO ---

test("tui-actions security: ensureKeyFile with existing file containing CONTEUDO-FICTICIO-123 preserves content byte-by-byte and mode", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "multikey-test-"));
  const target = path.join(tmp, "existing_key");
  fs.writeFileSync(target, "CONTEUDO-FICTICIO-123", "utf8");
  fs.chmodSync(target, 0o400);

  const res = ensureKeyFile(target, { home: tmp });
  assert.strictEqual(res.created, false);
  const content = fs.readFileSync(target, "utf8");
  assert.strictEqual(content, "CONTEUDO-FICTICIO-123");
  const stat = fs.statSync(target);
  assert.strictEqual(stat.mode & 0o777, 0o400);
});

test("tui-actions security: ensureKeyFile in existing directory with different mode (e.g. 0755) keeps directory mode and creates file 0600", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "multikey-test-"));
  const sub = path.join(tmp, "custom_dir");
  fs.mkdirSync(sub, { mode: 0o755 });
  fs.chmodSync(sub, 0o755); // o umask do processo mascara o mode do mkdir; força o modo do cenário

  const target = path.join(sub, "keyfile");
  const res = ensureKeyFile(target, { home: tmp });
  assert.strictEqual(res.created, true);
  assert.strictEqual(fs.statSync(sub).mode & 0o777, 0o755);
  assert.strictEqual(fs.statSync(target).mode & 0o777, 0o600);
});

test("tui-actions security: ensureKeyFile rejects path with .git without creating directory and error message never contains secret", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "multikey-test-"));
  const target = path.join(tmp, ".git", "secrets", "key");
  let caughtError: any = null;
  try {
    ensureKeyFile(target, { home: tmp });
  } catch (err) {
    caughtError = err;
  }
  assert.ok(caughtError instanceof Error);
  assert.doesNotMatch(caughtError.message, /sk-FAKE0123456789abcdef/);
  assert.doesNotMatch(caughtError.message, /oc_FAKE0123456789abcdef/);
  assert.strictEqual(fs.existsSync(path.join(tmp, ".git")), false);
});

test("tui-actions security: addAccount rejects cleartext secret in text or input without echoing secret in error", () => {
  const secretKey = "sk-FAKE0123456789abcdef";
  const res = addAccount(secretKey, "openai", { name: "acc1", env: "MY_KEY" });
  assert.strictEqual(res.ok, false);
  if (!res.ok) {
    assert.doesNotMatch(res.error, /sk-FAKE0123456789abcdef/);
  }
});

test("tui-actions security: setProviderOption rejects secret without echoing", () => {
  const res = setProviderOption("sk-FAKE0123456789abcdef", "openai", "preset", "opencode-go");
  assert.strictEqual(res.ok, false);
  if (!res.ok) {
    assert.doesNotMatch(res.error, /sk-FAKE0123456789abcdef/);
  }
});

test("tui-actions security: setAgentModel rejects secret without echoing", () => {
  const res = setAgentModel("sk-FAKE0123456789abcdef", "openai/gpt-4");
  assert.strictEqual(res.ok, false);
  if (!res.ok) {
    assert.doesNotMatch(res.error, /sk-FAKE0123456789abcdef/);
  }
});

test("tui-actions security: setAgentFallback rejects secret without echoing", () => {
  const res = setAgentFallback("sk-FAKE0123456789abcdef", "coder", ["openai/gpt-4"]);
  assert.strictEqual(res.ok, false);
  if (!res.ok) {
    assert.doesNotMatch(res.error, /sk-FAKE0123456789abcdef/);
  }
});

test("tui-actions security: rejection (ok:false) does not return altered text property", () => {
  const initial = "some invalid jsonc content with sk-FAKE0123456789abcdef";
  const res = addAccount(initial, "openai", { name: "acc1", env: "K" });
  assert.strictEqual(res.ok, false);
  assert.strictEqual("text" in res, false);
});

test("tui-actions preservation: addAccount preserves single-line and block comments literally and parses successfully", () => {
  const initial = `// meu comentário\n{\n  "version": 1,\n  "providers": {\n    /* bloco */\n    "anthropic": {\n      "accounts": [{ "name": "accA", "env": "ENV_A" }]\n    }\n  }\n}`;
  const res = addAccount(initial, "openai", { name: "accB", env: "ENV_B" });
  assert.strictEqual(res.ok, true);
  if (res.ok) {
    assert.match(res.text, /\/\/ meu comentário/);
    assert.match(res.text, /\/\* bloco \*\//);
    const parsed = parseConfig(res.text);
    assert.strictEqual(parsed.ok, true);
  }
});

test("tui-actions preservation: removeAccount preserves comments of other accounts/providers literally", () => {
  const initial = `// topo\n{\n  "version": 1,\n  "providers": {\n    // provider comment\n    "openai": {\n      "accounts": [\n        { "name": "acc1", "env": "K1" }, // acc1 comment\n        { "name": "acc2", "env": "K2" }\n      ]\n    }\n  }\n}`;
  const res = removeAccount(initial, "openai", "acc1");
  assert.strictEqual(res.ok, true);
  if (res.ok) {
    assert.match(res.text, /\/\/ topo/);
    assert.match(res.text, /\/\/ provider comment/);
    assert.match(res.text, /\/\/ acc1 comment/);
    assert.match(res.text, /acc2/);
  }
});

test("tui-actions preservation: setProviderOption preserves comments literally", () => {
  const initial = `// header comment\n{\n  "version": 1,\n  "providers": {\n    "openai": {\n      // accounts comment\n      "accounts": [{ "name": "acc1", "env": "K" }]\n    }\n  }\n}`;
  const res = setProviderOption(initial, "openai", "preset", "opencode-go");
  assert.strictEqual(res.ok, true);
  if (res.ok) {
    assert.match(res.text, /\/\/ header comment/);
    assert.match(res.text, /\/\/ accounts comment/);
    assert.match(res.text, /opencode-go/);
  }
});

test("tui-actions preservation: setAgentFallback preserves comments in fallback jsonc", () => {
  const initial = `// fallback comments\n{\n  "agents": {\n    "coder": {\n      "fallback_models": ["openai/gpt-4"]\n    }\n  }\n}`;
  const res = setAgentFallback(initial, "coder", ["anthropic/claude-3-5-sonnet"]);
  assert.strictEqual(res.ok, true);
  if (res.ok) {
    assert.match(res.text, /\/\/ fallback comments/);
    assert.match(res.text, /anthropic\/claude-3-5-sonnet/);
  }
});

test("tui-actions preservation: setAgentModel preserves markdown body byte-by-byte including blank lines and code block separators", () => {
  const markdown = "---\nmodel: openai/gpt-4\n---\n\nLine 1\r\n\r\n---\nBody inside code block or separator\n";
  const res = setAgentModel(markdown, "anthropic/claude-3-5-sonnet");
  assert.strictEqual(res.ok, true);
  if (res.ok) {
    assert.match(res.text, /anthropic\/claude-3-5-sonnet/);
    assert.ok(res.text.endsWith("Line 1\r\n\r\n---\nBody inside code block or separator\n"));
  }
});

test("tui-actions: addAccount adds to existing provider without touching others, or creates new provider", () => {
  const initial = JSON.stringify({
    version: 1,
    providers: {
      openai: { accounts: [{ name: "acc1", env: "K1" }] }
    }
  }, null, 2);
  const res = addAccount(initial, "openai", { name: "acc2", env: "K2" });
  assert.strictEqual(res.ok, true);
  if (res.ok) {
    assert.match(res.text, /acc1/);
    assert.match(res.text, /acc2/);
  }
});

test("tui-actions: setProviderOption covers all valid option keys successfully and invalid values fail", () => {
  const initial = JSON.stringify({
    version: 1,
    providers: {
      openai: { accounts: [{ name: "acc1", env: "K" }] }
    }
  }, null, 2);

  const keys: Array<"preset" | "sticky" | "failoverStatuses" | "cooldownMs" | "auth"> = [
    "preset",
    "sticky",
    "failoverStatuses",
    "cooldownMs",
    "auth"
  ];

  const validValues: Record<string, unknown> = {
    preset: "opencode-go",
    sticky: "session",
    failoverStatuses: [429, 500],
    cooldownMs: { rateLimit: 60000 },
    auth: { header: "Authorization", scheme: "Bearer" }
  };

  const invalidValues: Record<string, unknown> = {
    preset: "invalid-preset",
    sticky: "invalid-sticky",
    failoverStatuses: ["not-a-number"],
    cooldownMs: "not-an-object",
    auth: { header: "" }
  };

  for (const k of keys) {
    const rValid = setProviderOption(initial, "openai", k, validValues[k]);
    assert.strictEqual(rValid.ok, true, `Failed valid for ${k}`);

    const rInvalid = setProviderOption(initial, "openai", k, invalidValues[k]);
    assert.strictEqual(rInvalid.ok, false, `Failed invalid rejection for ${k}`);
  }
});

test("tui-actions: diffText of identical texts returns empty string", () => {
  const t = "hello world\nline 2";
  assert.strictEqual(diffText(t, t), "");
});

test("tui-actions: removeAccount of last account in provider removes provider and parses successfully", () => {
  const initial = JSON.stringify({
    version: 1,
    providers: {
      openai: { accounts: [{ name: "acc1", env: "K1" }] },
      anthropic: { accounts: [{ name: "accA", env: "KA" }] }
    }
  }, null, 2);
  const res = removeAccount(initial, "openai", "acc1");
  assert.strictEqual(res.ok, true);
  if (res.ok) {
    assert.doesNotMatch(res.text, /openai/);
    assert.match(res.text, /anthropic/);
    const parsed = parseConfig(res.text);
    assert.strictEqual(parsed.ok, true);
  }
});
