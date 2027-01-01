# TrailMind — Backend Implementation Status

> Verified against the codebase and executed test suites on 2027-01-01.
> This replaces the earlier (2026-11-17) draft, which overstated a few
> areas ("CRDT merge", "static fallback") that do not exist in the code.

## 1. Subsystems

| Subsystem | Modules | Status (verified) |
|---|---|---|
| Firebase client | `src/lib/firebase/{config,client,firestore,storage,app-check,admin}.ts` | Config from `NEXT_PUBLIC_*` env; getters return `null` when unconfigured (app never crashes, never invents credentials). Firestore uses `persistentLocalCache` + multi-tab manager; emulator wiring gated by `NEXT_PUBLIC_USE_FIREBASE_EMULATORS=true` |
| Auth | `src/services/auth.ts`, `src/components/auth/*` | Email/password + Google, session listener, idempotent profile healing. Client guards are UX only — rules enforce security |
| Data services | `src/services/{trips,itinerary,documents,saved-places,notifications,language,conversations,emergency-contacts,profile}.ts` | Zod-validated, user-scoped (`users/{uid}/…`), `TripStatus` = `draft \| upcoming \| in-progress \| completed`. Offline writes go to the Dexie outbox; reads fall back to the Dexie mirror |
| Offline layer | `src/lib/offline/{db,schema,mutation-queue,sync-engine,connectivity}.ts` | Dexie v2 mirror (tables incl. `trips`, `itineraryItems`, `savedPlaces`, `phrases`, `notifications`, `conversations`, `chatMessages`, `documentsMeta`) + `syncQueue` outbox. See `docs/OFFLINE_SYNC.md` |
| Sync engine | `sync-engine.ts`, `sync-engine-gate.tsx` | Oldest-first flush, online + configured only; idempotent creates; `baseVersion`/`baseUpdatedAt` conflict flagging; in-pass rebase; transient → stop early (`stoppedEarly`); permanent → flagged `permanent:`; foreign-uid ops never flushed |
| Hybrid AI | `src/lib/ai/{hybrid-model,errors,capabilities,client}.ts` | `getAI`/`getGenerativeModel`, Zod-validated structured output, real `inferenceSource` (`on_device \| in_cloud`, absent → `unknown`). Typed honest errors: not-configured / on-device-unavailable / api-not-enabled / offline / rate-limit / network / invalid-json. No fake answers ever |
| Storage | `src/lib/firebase/storage.ts`, `src/services/documents.ts` | User-scoped paths `users/{uid}/documents/{documentId}/{fileName}`; ≤10 MB; PDF/JPEG/PNG/WebP (type OR extension for opaque streams); optimistic metadata with rollback. Document bytes are never queued offline |
| Security rules | `firestore.rules`, `storage.rules`, `firestore.indexes.json`, `firebase.json` | Owner-only everywhere, default deny, field/enum validation mirroring Zod, trip updates must advance `version` by exactly 1, notifications update = `read` flip only, chat messages append-only. **Not deployed** — deploy manually after review (`firebase deploy --only firestore:rules,storage:rules`) |

## 2. Conflict resolution (contract)

- Trips: `baseVersion`; activities/documents: `baseUpdatedAt`.
- Conflicted ops are flagged `conflict:` and skipped until the user resolves.
- `resolveMutation(id, "retry")` = explicit last-writer-wins: it clears the
  flag **and** the base markers, so the next flush applies the local change.
  (Regression-guarded by tests — previously only the flag was cleared and
  the same conflict re-flagged forever.)
- `resolveMutation(id, "discard")` drops the queued change; remote wins.

## 3. Rules bugs found & fixed by the emulator suite (Phase 11)

1. **Trip version bypass** — the rule allowed any update that didn't touch
   `version`. Now every trip update must set `version == old + 1` (both app
   writers already send `increment(1)`).
2. **Wallet null deref** — nullable `storagePath` was passed to `.matches()`
   and denied every path-less document. Now guarded with a ternary.
3. **Wallet `uid` scope** — `validDocument` referenced the `users/{uid}`
   match variable from a definition site where it isn't bound (evaluates to
   null → string-concat error on every document *with* a path). `uid` is now
   an explicit parameter.

## 4. Tests (all executed, not mocked)

| Suite | Command | Result |
|---|---|---|
| Unit (validation, AI errors, offline queue, sync-unconfigured) | `npm test` | **33/33 passed** |
| Emulator: Auth REST flows | `npm run test:emulators` | passed |
| Emulator: Firestore rules (owner CRUD, cross-user denial, version counter, notification read-flip, append-only messages, wallet) | `npm run test:emulators` | passed |
| Emulator: Storage rules (owner CRUD, cross-user denial, 10 MB cap, type gate, dot-file ban, default deny) | `npm run test:emulators` | passed |
| Emulator: sync engine vs real Auth+Firestore emulators (idempotent create, conflict→retry, discard, foreign-uid, offline skip, mid-pass offline stop + permanent flag) | `npm run test:emulators` | passed |
| **Emulator total** | | **31/31 passed** |

Emulator requirements: JDK 25+ (`openjdk@25` via Homebrew; firebase-tools 16
rejects JDK 17), demo project `demo-trailmind`, ports auth 9099 / firestore
8080 / storage 9199. `test:emulators` uses `firebase emulators:exec` so no
long-lived emulator is needed. `--test-force-exit` is required — the
Firestore gRPC client otherwise keeps the process alive after tests finish.

## 5. Quality gates

```bash
npx tsc --noEmit        # 0 errors
npx eslint . --quiet    # 0 errors
npx next build          # 36/36 pages
npm test                # 33/33
npm run test:emulators  # 31/31 (needs JDK 25)
```

## 6. Known limits / honesty notes

- **No production credentials yet**: end-to-end verification against a real
  Firebase project requires the user to fill `.env.local` (see
  `docs/BACKEND_SETUP.md`). Until then the app degrades gracefully and says
  so; nothing is faked.
- **Rules not deployed**: `firestore.rules`/`storage.rules` are exercised
  only against emulators. Deploy requires explicit approval.
- **App Check** is opt-in (`src/lib/firebase/app-check.ts`); production
  rollout should enable it with a debug token for dev builds.
- Under Node the Firestore SDK logs "falling back to memory cache"
  (persistent LocalStorage-backed cache is browser-only). Emulator tests
  still exercise the real wire protocol and rules; the browser path keeps
  the persistent cache.
- Dev seed (`POST /api/dev/seed`) is development-gated and never runs
  against real accounts automatically.
- Backend work is uncommitted on `main`; do not commit/push without
  explicit instruction.
