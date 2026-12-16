import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { logEvent } from "../src/log.ts";

const FAKE_SECRET = "sk-FAKE0123456789abcdef";

test("log: anexa linha JSON com timestamp e passa tudo por redact", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "log-test-"));
  const logFile = path.join(tmpDir, "sub", "events.log");

  logEvent({ message: `Erro com chave ${FAKE_SECRET}`, code: 500 }, logFile);

  assert.ok(fs.existsSync(logFile));
  const line = fs.readFileSync(logFile, "utf8").trim();
  const parsed = JSON.parse(line);

  assert.ok(parsed.ts);
  assert.equal(parsed.code, 500);
  assert.equal(parsed.message.includes(FAKE_SECRET), false, "Segredos devem ser mascarados no log!");
  assert.ok(parsed.message.includes("<omitido>"));
});

test("log: nunca lança exceção ao tentar gravar em diretório impossível", () => {
  assert.doesNotThrow(() => {
    logEvent({ test: true }, "/root/impossivel/permissao/negada/aqui.log");
  });
});
