import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setPath, writeAtomic, restoreLatest } from "../src/jsonc-edit.ts";

test("jsonc-edit: setPath preserva comentários e formatação ao editar o JSONC", () => {
  const initial = `
    // Comentário original importante
    {
      "version": 1,
      "sticky": "session"
    }
  `;

  const updated = setPath(initial, ["sticky"], "requests");
  assert.ok(updated.includes("Comentário original importante"));
  assert.ok(updated.includes('"sticky": "requests"'));
});

test("jsonc-edit: writeAtomic grava via tmp+rename e cria backup datado", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "jsonc-test-"));
  const targetFile = path.join(tmpDir, "config.jsonc");
  fs.writeFileSync(targetFile, '{"version": 1}');

  const fixedDate = new Date("2026-06-06T15:30:00Z");
  writeAtomic(targetFile, '{"version": 2}', { now: () => fixedDate });

  assert.equal(fs.readFileSync(targetFile, "utf8"), '{"version": 2}');

  const files = fs.readdirSync(tmpDir);
  const backup = files.find(f => f.includes(".bak-20260606-153000"));
  assert.ok(backup, "Deve criar arquivo de backup datado");
});

test("jsonc-edit: falha simulada na escrita preserva o arquivo original intacto", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "jsonc-test-"));
  const targetFile = path.join(tmpDir, "config.jsonc");
  const originalContent = '{"version": 1, "original": true}';
  fs.writeFileSync(targetFile, originalContent);

  // Injetar io com erro simulado no rename
  const failingIo = {
    rename: () => { throw new Error("Falha simulada no disco"); }
  };

  assert.throws(() => {
    writeAtomic(targetFile, '{"version": 99}', { io: failingIo });
  });

  // O arquivo original deve permanecer inalterado
  assert.equal(fs.readFileSync(targetFile, "utf8"), originalContent);
});

test("jsonc-edit: restoreLatest restaura o backup mais recente", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "jsonc-test-"));
  const targetFile = path.join(tmpDir, "config.jsonc");
  fs.writeFileSync(targetFile, '{"version": 2}');
  fs.writeFileSync(targetFile + ".bak-20260606-100000", '{"version": 1}');

  restoreLatest(targetFile);
  assert.equal(fs.readFileSync(targetFile, "utf8"), '{"version": 1}');
});
