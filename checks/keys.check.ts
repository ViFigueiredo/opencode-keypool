import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readKey } from "../src/keys.ts";

const FAKE_KEY = "sk-FAKE0123456789abcdef";

test("keys: lê keyFile com sucesso após trim e expansão de ~", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "keys-test-"));
  const filePath = path.join(tmpDir, "my-key.txt");
  fs.writeFileSync(filePath, `  ${FAKE_KEY} \n`);
  fs.chmodSync(filePath, 0o600);

  const io = {
    read: (p: string) => fs.readFileSync(p.replace("~", tmpDir), "utf8"),
    statMode: (p: string) => fs.statSync(p.replace("~", tmpDir)).mode,
    env: {},
    home: tmpDir
  };

  const res = readKey({ name: "acc1", keyFile: "~/my-key.txt" }, io);
  assert.equal(res.key, FAKE_KEY);
  assert.equal(res.problem, undefined);
});

test("keys: rejeita permissões inseguras de arquivo (bits de grupo/outros)", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "keys-test-"));
  const filePath = path.join(tmpDir, "insecure.txt");
  fs.writeFileSync(filePath, FAKE_KEY);
  fs.chmodSync(filePath, 0o644); // Inseguro

  const io = {
    read: (p: string) => fs.readFileSync(p, "utf8"),
    statMode: (p: string) => fs.statSync(p).mode,
    env: {},
    home: tmpDir
  };

  const res = readKey({ name: "acc2", keyFile: filePath }, io);
  assert.equal(res.key, null);
  assert.equal(res.problem, "insecure-permissions");
});

test("keys: retorna missing quando keyFile ou env não fornecidos", () => {
  const res = readKey({ name: "acc3" }, {
    read: () => "",
    statMode: () => 0o600,
    env: {},
    home: "/tmp"
  });
  assert.equal(res.key, null);
  assert.equal(res.problem, "missing");
});

test("keys: retorna empty quando arquivo ou env estão vazios", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "keys-test-"));
  const filePath = path.join(tmpDir, "empty.txt");
  fs.writeFileSync(filePath, "   ");
  fs.chmodSync(filePath, 0o600);

  const io = {
    read: (p: string) => fs.readFileSync(p, "utf8"),
    statMode: (p: string) => fs.statSync(p).mode,
    env: { MY_ENV: "" },
    home: tmpDir
  };

  const r1 = readKey({ name: "a1", keyFile: filePath }, io);
  assert.equal(r1.key, null);
  assert.equal(r1.problem, "empty");

  const r2 = readKey({ name: "a2", env: "MY_ENV" }, io);
  assert.equal(r2.key, null);
  assert.equal(r2.problem, "empty");
});

test("keys: lê chave da variável de ambiente com sucesso", () => {
  const res = readKey({ name: "a4", env: "OPENAI_API_KEY" }, {
    read: () => "",
    statMode: () => 0o600,
    env: { OPENAI_API_KEY: ` ${FAKE_KEY} ` },
    home: "/tmp"
  });
  assert.equal(res.key, FAKE_KEY);
  assert.equal(res.problem, undefined);
});

test("keys: garante que mensagens de erro/problema nunca incluem o conteúdo do arquivo", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "keys-test-"));
  const filePath = path.join(tmpDir, "bad.txt");
  fs.writeFileSync(filePath, FAKE_KEY);
  fs.chmodSync(filePath, 0o644);

  const io = {
    read: () => FAKE_KEY,
    statMode: () => fs.statSync(filePath).mode,
    env: {},
    home: tmpDir
  };

  const res = readKey({ name: "a5", keyFile: filePath }, io);
  const jsonStr = JSON.stringify(res);
  assert.equal(jsonStr.includes(FAKE_KEY), false, "Resultado não pode conter a chave secreta!");
});
