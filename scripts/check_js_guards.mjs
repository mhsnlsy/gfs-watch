import { readdirSync, readFileSync, statSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WORKER_DIRS = [
  "istanbul-gfs-worker/src",
  "koy-gfs-worker/src",
  "web-worker/src",
  "station-worker/src",
  "push-worker/src",
  "radar-worker/src",
  "gfs-guardian/src",
];
const CONTROL_KEYWORDS = new Set(["if", "for", "while", "switch", "with"]);

function walkJs(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) walkJs(full, out);
    else if (entry.endsWith(".js")) out.push(full);
  }
  return out;
}

function checkSiteSyntax() {
  const files = walkJs(path.join(root, "site"));
  const failures = [];
  for (const file of files) {
    const result = spawnSync(process.execPath, ["--check", file], { encoding: "utf8" });
    if (result.status !== 0) {
      failures.push({
        file: path.relative(root, file),
        detail: (result.stderr || result.stdout || "syntax check failed").trim(),
      });
    }
  }
  return failures;
}

function maskNonCode(source) {
  let out = "";
  let i = 0;
  let previousSignificant = "";
  const divisionPrevious = new Set([
    "ident", "number", ")", "]", "++", "--",
  ]);
  while (i < source.length) {
    const c = source[i];
    const next = source[i + 1];
    if (c === "/" && next === "/") {
      out += "  ";
      i += 2;
      while (i < source.length && source[i] !== "\n") {
        out += " ";
        i += 1;
      }
      continue;
    }
    if (c === "/" && next === "*") {
      out += "  ";
      i += 2;
      while (i < source.length && !(source[i] === "*" && source[i + 1] === "/")) {
        out += source[i] === "\n" ? "\n" : " ";
        i += 1;
      }
      if (i < source.length) {
        out += "  ";
        i += 2;
      }
      continue;
    }
    if (c === "'" || c === "\"" || c === "`") {
      const quote = c;
      out += " ";
      i += 1;
      while (i < source.length) {
        if (source[i] === "\\") {
          out += "  ";
          i += 2;
          continue;
        }
        if (quote === "`" && source[i] === "$" && source[i + 1] === "{") {
          out += "${";
          i += 2;
          let depth = 1;
          while (i < source.length && depth > 0) {
            if (source[i] === "{") depth += 1;
            else if (source[i] === "}") depth -= 1;
            if (depth === 0) {
              out += "}";
              i += 1;
              break;
            }
            out += source[i];
            i += 1;
          }
          continue;
        }
        if (source[i] === quote) {
          out += " ";
          i += 1;
          break;
        }
        out += source[i] === "\n" ? "\n" : " ";
        i += 1;
      }
      previousSignificant = "ident";
      continue;
    }
    if (c === "/" && !divisionPrevious.has(previousSignificant)) {
      out += " ";
      i += 1;
      let inClass = false;
      while (i < source.length) {
        if (source[i] === "\\") {
          out += "  ";
          i += 2;
          continue;
        }
        if (!inClass && source[i] === "[") inClass = true;
        else if (inClass && source[i] === "]") inClass = false;
        else if (!inClass && source[i] === "/") {
          out += " ";
          i += 1;
          while (i < source.length && /[a-z]/i.test(source[i])) {
            out += " ";
            i += 1;
          }
          break;
        }
        out += source[i] === "\n" ? "\n" : " ";
        i += 1;
      }
      previousSignificant = "ident";
      continue;
    }
    if (/[A-Za-z_$]/.test(c) || (c === "\\" && next === "u")) {
      previousSignificant = "ident";
    } else if (/[0-9]/.test(c)) {
      previousSignificant = "number";
    } else if (c === ")" || c === "]") {
      previousSignificant = c;
    } else if (c === "+" && next === "+") {
      previousSignificant = "++";
      out += source[i];
      i += 1;
    } else if (c === "-" && next === "-") {
      previousSignificant = "--";
      out += source[i];
      i += 1;
    } else if (!/\s/.test(c)) {
      previousSignificant = c;
    }
    out += source[i];
    i += 1;
  }
  return out;
}

function tokenize(source) {
  const tokens = [];
  const matched = source.matchAll(/=>|\?\.|[A-Za-z_$][\w$]*|[{}()[\],;.]|\+\+|--/g);
  for (const match of matched) {
    const value = match[0];
    let type = "punct";
    if (value === "=>") type = "arrow";
    else if (value === "?.") type = "optional";
    else if (value === ".") type = "dot";
    else if (/^[A-Za-z_$]/.test(value)) type = "ident";
    tokens.push({ type, value, index: match.index });
  }
  return tokens;
}

function matchingParen(tokens, openIndex) {
  let depth = 0;
  for (let i = openIndex; i < tokens.length; i += 1) {
    if (tokens[i].value === "(") depth += 1;
    else if (tokens[i].value === ")") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return tokens.length - 1;
}

export function moduleScopeEnvUses(source) {
  const code = maskNonCode(source);
  const tokens = tokenize(code);
  const hits = [];
  const paramRanges = [];
  let fnDepth = 0;
  const braceStack = [];
  const parenStack = [];
  let parenDepth = 0;
  const exprStack = [];
  let pendingFnBrace = false;

  function endExpressionIfBoundary(token) {
    while (exprStack.length) {
      const frame = exprStack[exprStack.length - 1];
      const closesParen = token.value === ")" && parenDepth === frame.parenDepth;
      const closesBrace = token.value === "}" && braceStack.length === frame.braceDepth;
      const closesComma = token.value === "," && parenDepth === frame.parenDepth && braceStack.length === frame.braceDepth;
      const closesSemi = token.value === ";" && parenDepth === frame.parenDepth && braceStack.length === frame.braceDepth;
      if (!(closesParen || closesBrace || closesComma || closesSemi)) return;
      exprStack.pop();
      fnDepth -= 1;
    }
  }

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    const previous = i > 0 ? tokens[i - 1] : null;
    endExpressionIfBoundary(token);

    if (token.type === "ident" && token.value === "env") {
      const member = previous && (previous.type === "dot" || previous.type === "optional");
      const arrowParam = tokens[i + 1] && tokens[i + 1].type === "arrow";
      const inParams = paramRanges.some(range => token.index > range.start && token.index < range.end);
      if (!member && !arrowParam && !inParams && fnDepth === 0) {
        const line = code.slice(0, token.index).split("\n").length;
        hits.push(line);
      }
    }

    if (token.value === "(") {
      const close = matchingParen(tokens, i);
      const after = tokens[close + 1];
      const keyword = previous && previous.type === "ident" ? previous.value : "";
      const isControl = CONTROL_KEYWORDS.has(keyword);
      const isParams = !isControl && after && (after.value === "{" || after.type === "arrow");
      if (isParams && fnDepth === 0) {
        paramRanges.push({ start: token.index, end: tokens[close].index });
      }
      parenStack.push(isParams ? "params" : "other");
      parenDepth += 1;
    } else if (token.value === ")") {
      const kind = parenStack.pop();
      parenDepth = Math.max(0, parenDepth - 1);
      if (kind === "params" && tokens[i + 1] && tokens[i + 1].value === "{") pendingFnBrace = true;
    } else if (token.type === "arrow") {
      const next = tokens[i + 1];
      if (next && next.value === "{") pendingFnBrace = true;
      else {
        fnDepth += 1;
        exprStack.push({ parenDepth, braceDepth: braceStack.length });
      }
    } else if (token.value === "{") {
      if (pendingFnBrace) {
        braceStack.push("fn");
        fnDepth += 1;
        pendingFnBrace = false;
      } else braceStack.push("block");
    } else if (token.value === "}") {
      const kind = braceStack.pop();
      if (kind === "fn") fnDepth = Math.max(0, fnDepth - 1);
    }
  }
  return hits;
}

function selfTest() {
  const cases = [
    ["const APP_VERSION = env?.APP_VERSION || \"1.6.1\";", 1],
    ["async function getCurrent(env, key) { return env.GFS_DB; }", 0],
    ["export default { async fetch(request, env) { return handleApi(request, env); } };", 0],
    ["const f = (env) => env.FOO;", 0],
    ["const f = env => env.FOO;", 0],
    ["const f = async env => env.FOO;", 0],
    ["foo(env);", 1],
    ["if (env) { start(); }", 1],
    ["const x = process.env.FOO;", 0],
    ["const re = /['\"]/g; function f(env) { return env.A; }", 0],
    ["const label = `v${env.APP_VERSION}`;", 1],
    ["function outer(env) { const inner = () => env.A; }", 0],
  ];
  const failures = [];
  for (const [source, expected] of cases) {
    const got = moduleScopeEnvUses(source).length;
    if (got !== expected) failures.push(source + " => " + got + " expected " + expected);
  }
  return failures;
}

function checkWorkerModuleScope() {
  const failures = [];
  for (const dir of WORKER_DIRS) {
    const full = path.join(root, dir);
    for (const file of walkJs(full)) {
      const hits = moduleScopeEnvUses(readFileSync(file, "utf8"));
      if (hits.length) {
        failures.push(path.relative(root, file) + " reads env at module scope on line " + hits.join(", "));
      }
    }
  }
  return failures;
}

const selfFailures = selfTest();
const syntaxFailures = checkSiteSyntax();
const envFailures = checkWorkerModuleScope();
if (selfFailures.length || syntaxFailures.length || envFailures.length) {
  for (const failure of selfFailures) console.error("guard self-test failed: " + failure);
  for (const failure of syntaxFailures) console.error(failure.file + "\n" + failure.detail);
  for (const failure of envFailures) console.error(failure);
  process.exit(1);
}
console.log("JS guards passed: site script syntax and worker module-scope env.");
