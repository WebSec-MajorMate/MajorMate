/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const ts = require("typescript");
const path = require("node:path");

test("legacy comment hashes resolve missing pages, scroll loaded replies and avoid retry loops", () => {
 const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, "../src/components/community/CommentAnchor.tsx"), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
 const id = "123456789012345678901234";
 for (const scenario of ["missing", "loaded", "already-requested", "invalid"]) {
  const replacements = []; let scrolls = 0; const listeners = new Map(); let cleanup;
  const mod = { exports: {} };
  vm.runInNewContext(code, {
   exports: mod.exports, module: mod, URLSearchParams,
   window: { location: { hash: scenario === "invalid" ? "#comment-javascript:alert(1)" : `#comment-${id}` }, addEventListener: (name, fn) => listeners.set(name, fn), removeEventListener: name => listeners.delete(name) },
   document: { getElementById: target => scenario === "loaded" && target === `comment-${id}` ? { scrollIntoView: () => scrolls++ } : null },
   require: name => name === "react" ? { useEffect: fn => { cleanup = fn(); } } : { usePathname: () => "/community/post", useSearchParams: () => new URLSearchParams(scenario === "already-requested" ? `comment=${id}` : "comments=newest&from=%2Fcommunity"), useRouter: () => ({ replace: href => replacements.push(href) }) },
  });
  mod.exports.CommentAnchor();
  assert.equal(replacements.length, scenario === "missing" ? 1 : 0);
  assert.equal(scrolls, scenario === "loaded" ? 1 : 0);
  if (scenario === "missing") {
   const url = new URL(replacements[0], "https://local.invalid");
   assert.equal(url.pathname, "/community/post"); assert.equal(url.searchParams.get("comment"), id);
   assert.equal(url.searchParams.get("comments"), "newest"); assert.equal(url.hash, `#comment-${id}`);
  }
  assert.ok(listeners.has("hashchange")); cleanup(); assert.equal(listeners.size, 0);
 }
});
