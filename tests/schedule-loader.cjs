/* eslint-disable @typescript-eslint/no-require-imports -- Isolated server module adapter. */
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");
module.exports = function loader(mocks = {}) {
  const cache = new Map();
  function load(relative) {
    const filename = path.resolve(__dirname, "..", relative);
    if (cache.has(filename)) return cache.get(filename).exports;
    const entry = { exports: {} }; cache.set(filename, entry);
    const code = ts.transpileModule(fs.readFileSync(filename, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX } }).outputText;
    vm.runInNewContext(code, { module: entry, exports: entry.exports, FormData, Request, Response, URL, URLSearchParams, Date, Map, Set, Error, Buffer, TextEncoder, process, AbortSignal, fetch: mocks.fetch ?? fetch,
      require: (name) => Object.hasOwn(mocks, name) ? mocks[name] : name === "server-only" ? {} : name.startsWith("@/") ? load(`src/${name.slice(2)}.ts`) : require(name),
    }, { filename });
    return entry.exports;
  }
  return load;
};
