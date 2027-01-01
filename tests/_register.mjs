/**
 * Test-entry module: registers the `@/` + extensionless-Path resolve hooks so
 * `node --test` can load the app's TypeScript sources (which use the Next.js
 * `@/*` path alias and extensionless relative imports).
 *
 * Run tests with: node --import ./tests/_register.mjs --test tests/*.test.ts
 */
import { register } from "node:module";

register("./_alias-hooks.mjs", import.meta.url);
