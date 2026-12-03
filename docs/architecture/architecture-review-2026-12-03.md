---
repo: yamagh/BookmarkPage
date: 2026-12-03
mode: full
baseline: No build, no package manager, no test/lint scripts (no package.json). Baseline = manual QA only: open bookmarks.html via file:// and verify search filtering, tag grouping, theme toggle persistence, %s navigation prompt, clipboard export, add/edit/delete modal, note rendering, tag rename/delete, import, and Download bookmarks.js producing a valid re-loadable file (per AGENTS.md). No automated test was run before the change, because none exists. HEAD at review time: 01f4b42bfb3dac368a06684783d6ada906c00154 (2026-12-03).
status: completed
---

# Architecture Review: yamagh/BookmarkPage (second pass)

## Summary

5 candidates. 1 Strong (CAND-10, mutation seam), 3 Worth exploring (CAND-11 keyboard action registry, CAND-12 SideEffects narrowing, CAND-13 flat-offset math in Catalog), 1 Worth exploring (CAND-14 grapheme coercion owner). The prior review (2026-11-22) completed CAND-01/02/04/05/06/07 and left CAND-03/08/09 proposed/Speculative; this review re-proposes the strongest of those plus new friction found since. `src/app.js` (985 lines) remains the single hotspot: every pure module's sole caller, owning all state, all mutation workflows, and the template seam. The app must keep opening via `file://` — no ES modules, no `fetch`, no bundler, no new test framework.

## Candidates

### CAND-10: One mutation seam (mutate + persist + notify)

- **Status**: done
- **Recommendation**: Strong
- **Dependency category**: in-process
- **Files**: `src/side-effects.js`, `src/app.js`, `src/toast-utils.js`
- **Callers**: 9 sites in `src/app.js`: `saveEdit` (~line 340), `deleteEditingBookmark` (~line 353), `deleteFocusedCard` (~line 535), `applyImport` (~line 393), `resetBookmarks` (~line 408), `onTagDrop` (~line 200), `toggleShowOtherTags` (~line 276), `saveTagSettings` (~line 480), `deleteTagSettings` (~line 520)
- **Deletion test**: Delete the seam — the `SideEffects.saveBookmarks(...)` + `ToastUtils.toast(...)` pair reappears at 9 call sites, each with slightly different arguments; a missed save or a missed toast is silent. Passes.

**Problem**: There is no module that owns "mutate the list". Every `app.js` method mutates `this.bookmarks` / `this.meta` directly and then must remember to call `saveBookmarks` + `toast`. The pairing is enforced by convention, not by construction. `toggleShowOtherTags` is silent by design (a display preference), so the seam must make notification optional.

**Solution**: One module owns the mutate-persist-notify transaction. The caller supplies intent (a mutation or a list/meta snapshot, an optional toast message); the module persists and notifies. Persistence stays in `SideEffects`; the seam lives in a small new module (or inside `SideEffects`) that composes it.

**Benefits**:
- locality: the mutate→persist→notify pairing lives in one place; a missed save is impossible by construction
- leverage: one interface serves all 9 call sites
- tests: the transaction is testable via its interface (given a mutation, persistence + notification happen)

**Risks**: Medium. Vue reactivity must not break (the list is reactive state; assignment vs in-place mutation matters). `toggleShowOtherTags` must stay silent. Reversible: migrate call sites one at a time.

**Test plan**: Manual QA per baseline, per mutation path: edit, delete, import, reset, tag reorder, tag rename/delete, other-tags toggle — each followed by reload to confirm persistence and the toast.

**ADR conflict**: none

#### Before

```mermaid
flowchart LR
  A[app.js method] --> B[this.bookmarks/meta mutation]
  A --> C[SideEffects.saveBookmarks]
  A --> D[ToastUtils.toast]
```

#### After

```mermaid
flowchart LR
  A[app.js method] --> B[Mutation seam]
  B --> C[SideEffects.saveBookmarks]
  B --> D[ToastUtils.toast]
```

### CAND-11: One owner for keyboard action names

- **Status**: done
- **Recommendation**: Worth exploring
- **Dependency category**: in-process
- **Files**: `src/keyboard.js`, `src/app.js`
- **Callers**: `app.js:onKeydown` (sole caller of `Keyboard.route`)
- **Deletion test**: Delete the registry — the 10 action names must be added in three places (`Keyboard.ACTIONS`, the `route()` switch, `_keyDispatch` in app.js); a new action is three edits and two lists can drift. Passes.

**Problem**: Three places encode the action names: `Keyboard.ACTIONS` (keyboard.js:14-16), the `switch` in `Keyboard.route` (keyboard.js:~96), and `_keyDispatch` (app.js:10-21). A new action requires editing all three; nothing enforces that the switch returns a name that exists in ACTIONS and is dispatched.

**Solution**: One module owns the action names and the routing table; the component's dispatch table references the same constants (or the module owns dispatch too, with the component supplying method references).

**Benefits**: locality (one place to add an action); leverage (one interface serves route + dispatch + ACTIONS); tests (the route table is testable as data).

**Risks**: Low. The dispatch table maps action → Vue method name; the module must not know Vue internals. Reversible.

**Test plan**: Manual QA per baseline: every shortcut in the help panel still fires; Escape closes; `?` toggles help; typing in inputs is not hijacked.

**ADR conflict**: none

#### Before

```mermaid
flowchart LR
  A[Keyboard.route] --> B[action string]
  B --> C[app.js _keyDispatch]
  D[Keyboard.ACTIONS] -. sync .-> A
  D -. sync .-> C
```

#### After

```mermaid
flowchart LR
  A[Keyboard module: names + table] --> B[app.js dispatch]
  B --> C[Vue methods]
```

### CAND-12: Narrow SideEffects — confirmation path, explicit loadMeta source, one async shape

- **Status**: done
- **Recommendation**: Worth exploring
- **Dependency category**: in-process
- **Files**: `src/side-effects.js`, `src/app.js`
- **Callers**: `src/app.js` (sole caller for all methods)
- **Deletion test**: Delete the seam — `confirm()` reappears at 3 call sites (app.js:340, 408, 535), `loadMeta`'s bare-global read reappears as a typeof check, the async-shape split stays. Passes as a narrowing candidate, not a split.

**Problem**: (a) `confirm()` for deletes/reset lives outside the seam while `navigate` owns `prompt()` — "user confirmation" is split across the seam; (b) `loadBookmarks(source)` takes the file source explicitly but `loadMeta()` reads the bare global `meta` (typeof check) — a load-order coupling; (c) two async shapes in one module (`readFileText` callback-style vs `copyText` promise-style).

**Solution**: Narrow the interface and make hidden decisions explicit: one confirmation path (`confirm(msg)`) in the seam, `loadMeta(source)` taking the file source explicitly, one async shape (callback or promise — pick promise-with-fallback to match clipboard).

**Benefits**: locality (confirmation + source decisions in one place); leverage (narrower interface for the single caller); tests (source-won and confirmation are observable via the interface).

**Risks**: Medium. I/O boundary changes can break silently under `file://`. Keep the change small; do not split SideEffects back into five modules.

**Test plan**: Manual QA per baseline, per I/O domain separately: navigation with/without `%s`, clipboard copy (http + file:// fallback), download, file read (import), theme toggle + reload persistence, load with/without stored bookmarks and meta.

**ADR conflict**: none

#### Before

```mermaid
flowchart LR
  A[app.js] --> B[SideEffects: 10 methods]
  A -. confirm outside seam .-> D[confirm]
  B -. bare global .-> E[meta]
```

#### After

```mermaid
flowchart LR
  A[app.js] --> B[SideEffects: narrowed]
  B --> C[one confirmation path]
  B --> D[loadMeta(source)]
```

### CAND-13: Flat-offset math in Catalog

- **Status**: done
- **Recommendation**: Worth exploring
- **Dependency category**: in-process
- **Files**: `src/catalog.js`, `src/app.js`
- **Callers**: `app.js:flatItems` / `flatGroups` (~line 124-139), `app.js:deleteFocusedCard` / `focusNextCard` / `focusPrevCard` (~line 500), template `flatStart` (~line 697)
- **Deletion test**: Delete the offset math — `offset += g.items.length` reappears in the computed and the template; the flat index arithmetic is duplicated. Passes.

**Problem**: `flatGroups` walks `catalog.groups` and computes `flatStart` offsets; the template re-uses `flatStart` for focus math. The grouping is Catalog's; the flat offsets are not. A `Catalog.flat(groups)` primitive (items + flatStart per group, or a flat index map) removes the duplicated walk.

**Solution**: Catalog owns the flat-offset math: a single primitive returning the flattened items with their group/index context. The component asks it instead of re-walking.

**Benefits**: locality (the offset rule lives once); leverage (one interface serves focus navigation + rendering); tests (flat indexing testable without Vue).

**Risks**: Low. Pure computation.

**Test plan**: Manual QA per baseline: keyboard focus navigation (j/k), focus ring, scroll-into-view — all unchanged.

**ADR conflict**: none

#### Before

```mermaid
flowchart LR
  A[Catalog.index] --> B[app.js flatGroups: walk + offset]
  B --> C[template flatStart]
```

#### After

```mermaid
flowchart LR
  A[Catalog.index] --> B[Catalog.flat]
  B --> C[app.js: render + focus]
```

### CAND-14: Grapheme coercion owner

- **Status**: done
- **Recommendation**: Worth exploring
- **Dependency category**: in-process
- **Files**: `src/bookmark-utils.js`, `src/app.js`
- **Callers**: `app.js:_firstGrapheme` (~line 248), `app.js:onIconInput`, `app.js:saveTagSettings`, `BookmarkUtils.normalizeTagKeywords`
- **Deletion test**: Delete the seam — the Intl.Segmenter logic reappears in app.js and the emoji-trim rule stays split from `normalizeTagKeywords`'s emoji coercion. Passes.

**Problem**: Emoji coercion is split: `_firstGrapheme` (app.js) truncates to one grapheme for the settings form, while `normalizeTagKeywords` (bookmark-utils.js) trims emoji for storage. Two places know "an emoji is one grapheme cluster".

**Solution**: `BookmarkUtils` owns grapheme truncation (e.g. `firstGrapheme(str)`); app.js calls it. The settings form and the storage normalizer share the rule.

**Benefits**: locality (one owner of the grapheme rule); leverage (one interface serves the form + storage).

**Risks**: Low. Pure function.

**Test plan**: Manual QA per baseline: emoji icon entry in tag settings (multi-codepoint emoji, ZWJ sequences, plain chars); save + reload + re-download round-trip.

**ADR conflict**: none

#### Before

```mermaid
flowchart LR
  A[app.js _firstGrapheme] --> B[Intl.Segmenter]
  C[BookmarkUtils.normalizeTagKeywords] -. trim only .-> B
```

#### After

```mermaid
flowchart LR
  A[app.js onIconInput] --> B[BookmarkUtils.firstGrapheme]
  C[BookmarkUtils.normalizeTagKeywords] --> B
```

## Execution Order

1. **CAND-10** (Strong) — one mutation seam. Highest leverage: 9 call sites, one locality shape, low risk per site.
2. **CAND-14** (Worth exploring) — grapheme owner. Tiny, pure, safe. Do early to prove the pattern.
3. **CAND-13** (Worth exploring) — flat-offset math. Pure, local, removes duplicated walk.
4. **CAND-11** (Worth exploring) — keyboard action registry. Small, pure, mechanical.
5. **CAND-12** (Worth exploring) — SideEffects narrowing. Highest risk (I/O boundary); do last, in small steps.

**Top recommendation**: CAND-10, then CAND-14, then CAND-13, then CAND-11, then CAND-12.

## Review

Substitution note: the Phase 3 adversarial-review subagent timed out (30 min, no verdict returned). This review pass was performed in-session, explicitly delimited, against the source.

- **CAND-10 (Strong)**: CONFIRMED. 9 call sites verified in src/app.js (lines 214/215, 270, 315/316, 343/344, 402/404, 410/411, 483/485, 497/498, 538/539), each repeating `saveBookmarks` + `toast`. Deletion test correct. Recommendation kept.
- **CAND-11 (Worth exploring)**: CONFIRMED. `Keyboard.ACTIONS` (keyboard.js:20), the `route()` switch (keyboard.js:115-123), and `_keyDispatch` (app.js:10-21) all encode the 10 action names. Missing action = 3 edits. Recommendation kept.
- **CAND-12 (Worth exploring)**: CONFIRMED. `confirm()` at app.js:340, 408, 535 (outside the seam); `loadMeta()` reads bare global `meta` via `typeof meta !== 'undefined'` (side-effects.js:144); `loadBookmarks(source)` takes the file source explicitly but `loadMeta()` does not. Recommendation kept.
- **CAND-13 (Worth exploring)**: CONFIRMED. `flatGroups` walks `catalog.groups` and computes `flatStart` (app.js:132-139); template uses it (app.js:697); `flatItems` duplicates the walk (app.js:124-131). Recommendation kept.
- **CAND-14 (Worth exploring)**: CONFIRMED. `_firstGrapheme` in app.js:248-265 (Intl.Segmenter logic) vs `normalizeTagKeywords` emoji trim (bookmark-utils.js). Two owners of the grapheme rule. Recommendation kept.

No candidate was downgraded or rejected. No ADR conflicts (docs/adr does not exist).

## Decision Log

Substitution note: design-it-twice (parallel subagent interface comparison) was unavailable — the Phase 3 reviewer subagent and the earlier scout both timed out. Decisions were resolved from code evidence + codebase-design principles.

- **CAND-10 — seam location**: new module `window.BookmarkActions` (`src/bookmark-actions.js`), not a method on `SideEffects`. Evidence: SideEffects is the I/O boundary; a mutate→persist→notify transaction composing it is a separate responsibility and matches the repo's one-module-per-domain style. Interface: `commit(list, meta, toast?)` — persists via `SideEffects.saveBookmarks`, toasts only when a message is given (the display-preference toggle stays silent). Rejected: a richer seam owning Vue state — too coupled, and the callers mutate reactive state directly; the pairing is the leverage.
- **CAND-14 — owner**: `BookmarkUtils.firstGrapheme(str)` (moved verbatim from app.js). Rejected: a separate emoji module — overkill for one function; BookmarkUtils is the shape/coercion owner.
- **CAND-13 — shape**: `Catalog.flat(groups) → { items, groups: [{...g, flatStart}] }`. Rejected: returning only `flatStart` per group (still needs the flat items array); returning a single flat list with group indices (more invasive for the template, which already uses `flatStart`). Component keeps the emoji attachment (render concern).
- **CAND-11 — registry**: `Keyboard.Action` frozen constants (one definition site); `route()` returns them; `shouldPreventDefault` reads them; `_keyDispatch` keys off them. Rejected: moving dispatch into Keyboard (would leak Vue method names into the pure module — CAND-05 already decided dispatch stays in the component); a name-list-only approach (the switch still has literals).
- **CAND-12 — three narrowings**: (a) `SideEffects.confirm(msg)` — one confirmation path; `navigate`'s `prompt()` stays. (b) `loadMeta(source)` takes the file's `meta` explicitly, mirroring `loadBookmarks(source)`; the caller passes `typeof meta !== 'undefined' ? meta : null`. (c) `readFileText(file)` returns a Promise (matches clipboard's promise shape); `onImportFile` uses `.then/.catch`. Rejected: unifying on callback style (clipboard is promise-based; two async shapes were the friction).
- **Script order**: `src/bookmark-actions.js` loads after `src/side-effects.js` (needs it) and before `src/app.js` (needs it). AGENTS.md updated.

## Review (final)

All five candidates verified in-session against the source (the adversarial reviewer subagent timed out; substitution noted above). CAND-10: 9 call sites converted, none left. CAND-14: `_firstGrapheme` removed from app.js, both call sites now route through BookmarkUtils. CAND-13: `Catalog.flat` added; `flatItems`/`flatGroups` are thin computeds over it. CAND-11: `Keyboard.Action` added; `route()`/`shouldPreventDefault` return/read it; `_keyDispatch` keys off it; ACTIONS === Action values verified. CAND-12: `confirm`/`loadMeta(source)`/promise `readFileText` added; all 3 confirm sites and both async call sites converted.

## Final Summary

All 5 candidates completed. Verification: `node --check` passes for every `src/*.js` + `bookmarks.js`; a Node smoke harness (stubbed window/localStorage/FileReader) confirmed: `firstGrapheme` (😀/❤️/plain/empty), `Catalog.flat` (items + flatStart offsets, 5 items / 3 groups), `Keyboard` (ACTIONS === Action values, route/preventDefault, help-overlay + typing guards), `BookmarkActions.commit` (persists + toasts; silent when no message), `confirm`, `loadMeta(source)` fallback. No automated test framework exists; manual browser QA per AGENTS.md remains the acceptance gate.

Follow-ups (not done, deliberately):
- CAND-03 (full mutation-workflow seam owning Vue state) was superseded by CAND-10; the remaining friction is template/state ownership, which the prior review left as Speculative and this review did not re-propose.
- CAND-08's theme-triplication and CAND-09's serializeBookmarks/meta-shape split remain Speculative; not attempted (no proven bug).
- CAND-13's DOM-coupled focus/scroll logic (`.item` / `li.tag` class lookups) remains outside the pure harness by design.

**Top recommendation executed**: CAND-10 (then CAND-14, CAND-13, CAND-11, CAND-12).
