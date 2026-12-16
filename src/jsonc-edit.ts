import fs from "node:fs";
import path from "node:path";
import { applyEdits, modify } from "jsonc-parser";

export type JsoncIo = {
  readFile: (file: string) => string;
  writeFile: (file: string, data: string) => void;
  rename: (from: string, to: string) => void;
  copyFile: (from: string, to: string) => void;
  exists: (file: string) => boolean;
  readdir: (dir: string) => string[];
  unlink: (file: string) => void;
};

const defaultIo: JsoncIo = {
  readFile: (file) => fs.readFileSync(file, "utf8"),
  writeFile: (file, data) => fs.writeFileSync(file, data),
  rename: (from, to) => fs.renameSync(from, to),
  copyFile: (from, to) => fs.copyFileSync(from, to),
  exists: (file) => fs.existsSync(file),
  readdir: (dir) => fs.readdirSync(dir),
  unlink: (file) => fs.unlinkSync(file),
};

function mergeIo(io?: Partial<JsoncIo>): JsoncIo {
  return { ...defaultIo, ...(io ?? {}) };
}

function formatTimestamp(date: Date): string {
  // UTC para nomes de backup ordenáveis lexicograficamente.
  return date.toISOString().slice(0, 19).replace(/[-:]/g, "").replace("T", "-");
}

/** Edita um caminho no JSONC preservando comentários e formatação. */
export function setPath(
  text: string,
  jsonPath: (string | number)[],
  value: unknown,
): string {
  const edits = modify(text, jsonPath, value, {
    formattingOptions: { insertSpaces: true, tabSize: 2, eol: "\n" },
  });
  return applyEdits(text, edits);
}

/** Grava via tmp+rename, criando backup datado do arquivo existente. */
export function writeAtomic(
  targetFile: string,
  content: string,
  options: { now?: () => Date; io?: Partial<JsoncIo> } = {},
): void {
  const io = mergeIo(options.io);
  const now = options.now ?? (() => new Date());

  if (io.exists(targetFile)) {
    io.copyFile(targetFile, `${targetFile}.bak-${formatTimestamp(now())}`);
  }

  const tmpFile = `${targetFile}.tmp-${process.pid}-${Date.now()}`;
  try {
    io.writeFile(tmpFile, content);
    io.rename(tmpFile, targetFile);
  } catch (error) {
    try {
      io.unlink(tmpFile);
    } catch {
      // Limpeza best-effort; o erro original é o que importa.
    }
    throw error;
  }
}

/** Restaura o backup mais recente do arquivo, se existir. */
export function restoreLatest(
  targetFile: string,
  options: { io?: Partial<JsoncIo> } = {},
): boolean {
  const io = mergeIo(options.io);
  const dir = path.dirname(targetFile);
  const prefix = `${path.basename(targetFile)}.bak-`;

  let backups: string[];
  try {
    backups = io.readdir(dir).filter((name) => name.startsWith(prefix)).sort();
  } catch {
    return false;
  }
  const latest = backups[backups.length - 1];
  if (!latest) return false;

  const content = io.readFile(path.join(dir, latest));
  const tmpFile = `${targetFile}.tmp-${process.pid}-${Date.now()}`;
  try {
    io.writeFile(tmpFile, content);
    io.rename(tmpFile, targetFile);
  } catch (error) {
    try {
      io.unlink(tmpFile);
    } catch {
      // Limpeza best-effort; o erro original é o que importa.
    }
    throw error;
  }
  return true;
}
