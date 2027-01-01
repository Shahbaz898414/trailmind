/**
 * ESM resolve hooks for running the app's TS sources under `node --test`.
 *
 * Two gaps in plain Node ESM resolution are bridged here:
 *   1. `@/…` path aliases (tsconfig `paths`) → `<repo>/src/…`
 *   2. extensionless relative imports (`./config`, `../db`) → probe
 *      `.ts` / `.tsx` / `.js` / `index.*` the way bundlers do.
 *
 * Everything else falls through to Node's default resolver untouched, so
 * node_modules packages and explicit-extension imports behave normally.
 * Type stripping of `.ts` is handled by Node itself.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SRC = path.resolve(process.cwd(), "src");
const EXTENSIONS = [".ts", ".tsx", ".mts", ".js", ".mjs", ".json"];

function probe(abs) {
  if (fs.existsSync(abs) && fs.statSync(abs).isFile()) return abs;
  for (const ext of EXTENSIONS) {
    const candidate = abs + ext;
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  if (fs.existsSync(abs) && fs.statSync(abs).isDirectory()) {
    for (const ext of EXTENSIONS) {
      const candidate = path.join(abs, `index${ext}`);
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return candidate;
      }
    }
  }
  return null;
}

export function resolve(specifier, context, nextResolve) {
  let target = null;

  if (specifier.startsWith("@/")) {
    target = path.join(SRC, specifier.slice(2));
  } else if (
    (specifier.startsWith("./") || specifier.startsWith("../")) &&
    context.parentURL?.startsWith("file:") &&
    path.extname(specifier) === ""
  ) {
    const parentDir = path.dirname(fileURLToPath(context.parentURL));
    target = path.resolve(parentDir, specifier);
  }

  if (target) {
    const found = probe(target);
    if (found) {
      return { url: pathToFileURL(found).href, shortCircuit: true };
    }
  }

  return nextResolve(specifier, context);
}
