// Makes the assembled static site (never the sources) readable by iOS 12 Safari.
import { readdirSync, readFileSync, writeFileSync, copyFileSync, statSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(path.join(process.env.IOS12_TOOLS || process.cwd(), "package.json"));
const esbuild = require("esbuild");
const postcss = require("postcss");
const safeParse = require("postcss-safe-parser");
const root = path.resolve(process.argv[2] || "web-worker/public");

// Whitespace-only minification: smaller downloads without renaming or rewriting code.
const lower = (code) => esbuild.transformSync(code, { target: "safari12", charset: "utf8", loader: "js", minifyWhitespace: true }).code;
const shrinkCss = (css) => esbuild.transformSync(css, { target: "safari12", charset: "utf8", loader: "css", minifyWhitespace: true }).code;

function splitArgs(s) {
  const out = []; let depth = 0, last = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "(") depth++;
    else if (s[i] === ")") depth--;
    else if (s[i] === "," && !depth) { out.push(s.slice(last, i).trim()); last = i + 1; }
  }
  out.push(s.slice(last).trim());
  return out;
}

// clamp(a,b,c) -> a (the small-screen bound); min()/max() -> first fixed or % argument.
function staticValue(value) {
  const m = /(^|[^a-z-])(clamp|min|max)\(/i.exec(value);
  if (!m) return value;
  const start = m.index + m[1].length, open = start + m[2].length;
  let depth = 0, end = open;
  for (; end < value.length; end++) {
    if (value[end] === "(") depth++;
    else if (value[end] === ")" && !--depth) break;
  }
  const args = splitArgs(value.slice(open + 1, end));
  const pick = m[2].toLowerCase() === "clamp" ? args[0]
    : args.find((a) => !/v(w|h|min|max)/.test(a)) || args[0];
  const plain = /[-+*\/]\s/.test(pick) && !/^(calc|var)\(/.test(pick) ? `calc(${pick})` : pick;
  return staticValue(value.slice(0, start) + plain + value.slice(end + 1));
}

function fixCss(css) {
  const ast = safeParse(css); // tolerant, like browsers
  ast.walkDecls((decl) => {
    const fallback = staticValue(decl.value);
    if (fallback !== decl.value) decl.cloneBefore({ value: fallback });
    if (decl.prop === "inset") {
      const [t, r = t, b = t, l = r] = postcss.list.space(decl.value);
      [["top", t], ["right", r], ["bottom", b], ["left", l]].forEach(([prop, value]) => decl.cloneBefore({ prop, value }));
    }
  });
  const extra = [];
  ast.walkRules((rule) => {
    const get = (...props) => rule.nodes.filter((n) => n.type === "decl" && props.includes(n.prop)).pop()?.value;
    const display = get("display"), gap = get("gap");
    if (!display || !gap) return;
    if (/grid/.test(display)) { rule.append({ prop: "grid-gap", value: staticValue(gap) }); return; }
    if (!/flex/.test(display)) return;
    // Flex gap arrived in iOS 14.5: emulate it with sibling margins.
    const [row, column = row] = postcss.list.space(staticValue(gap));
    const vertical = /column/.test(get("flex-direction", "flex-flow") || "");
    const selector = rule.selectors.map((s) => `html.ios12 ${s.replace(/^html(\.ios12)?\s+/, "")}>*+*`).join(",");
    const clone = postcss.rule({ selector });
    clone.append({ prop: vertical ? "margin-top" : "margin-left", value: vertical ? row : column });
    extra.push([rule, clone]);
  });
  extra.forEach(([rule, clone]) => rule.after(clone));
  return ast.toString();
}

function fixHtml(html) {
  html = html.replace(/(<style[^>]*>)([\s\S]*?)(<\/style>)/g, (_, a, css, z) => a + fixCss(css) + z);
  html = html.replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/g, (all, attrs, code) => {
    if (!code.trim() || /\bsrc=|type=["'](?!module|text\/javascript)/.test(attrs)) return all;
    return `<script${attrs}>${lower(code)}</script>`;
  });
  const detect = `<script>if(/OS 12_\\d/.test(navigator.userAgent))document.documentElement.className+=" ios12";</script>`;
  const add = (/ios12-browser-class/.test(html) ? "" : detect) + `<script src="/ios12-polyfills.js"></script>`;
  html = html.replace(/(\.(?:js|css)\?v=[^"']+)/g, "$1-ios12"); // bust cached pre-build copies
  return html.replace(/<head[^>]*>/i, (head) => head + add);
}

function walk(dir) {
  for (const name of readdirSync(dir)) {
    const file = path.join(dir, name);
    if (statSync(file).isDirectory()) { if (name !== "data") walk(file); continue; }
    if (/\.min\.js$/.test(name)) continue;
    const fix = name.endsWith(".js") ? lower : name.endsWith(".css") ? (css) => shrinkCss(fixCss(css)) : name.endsWith(".html") ? fixHtml : null;
    if (fix) writeFileSync(file, fix(readFileSync(file, "utf8")));
  }
}

walk(root);
copyFileSync(new URL("./ios12-polyfills.js", import.meta.url), path.join(root, "ios12-polyfills.js"));
console.log("iOS 12 build complete: " + root);
