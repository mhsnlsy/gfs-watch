// web-worker/src/index.js, vm sandbox içinde çalıştırılabilsin diye paylaşılan Köy
// modülleriyle tek bir betiğe birleştirilir (import/export satırları ayıklanır).
import fs from "node:fs";

const stripModuleSyntax = text => text
  .replace(/^import [^;]*;\s*$/gm, "")
  .replace(/^export (async function|function|const)\b/gm, "$1");

export function webWorkerSource() {
  const config = stripModuleSyntax(fs.readFileSync("shared/koy-config.js", "utf8"));
  const redact = stripModuleSyntax(fs.readFileSync("shared/koy-redact.js", "utf8"));
  const worker = stripModuleSyntax(fs.readFileSync("web-worker/src/index.js", "utf8"))
    .replace("export default worker;", "globalThis.__worker = worker;");
  return [config, redact, worker].join("\n");
}
