---
repo: yamagh/BookmarkPage
date: 2026-11-22
mode: full
baseline: No build, no package manager, no test/lint scripts (no package.json). Baseline = manual QA only: open bookmarks.html via file:// and verify search filtering, tag grouping, theme toggle persistence, %s navigation prompt, clipboard export, add/edit/delete modal, note rendering, Download bookmarks.js producing a valid re-loadable file (per AGENTS.md). No automated test was run before the change, because none exists. HEAD at review time: 8cd25cd66ae1c42507a118061ea727f97919226d (2026-11-16, feat: import bookmarks from a file, with duplicate detection #20).
status: completed
---

# Architecture Review: yamagh/BookmarkPage

## Summary

9 candidates. 1 Strong, 5 Worth exploring, 3 Speculative (after Phase 3 review: CAND-03 and CAND-08 downgraded from Worth exploring to Speculative; CAND-09 remains Speculative). The central finding is not a single shallow module: `src/app.js` (1022 lines, `window.AppComponent`) is where complexity reappears for almost every pure module, because it owns all state, all mutation workflows, and the template seam. The pure modules (`Catalog`, `Importer`, `Tags`, `BookmarkUtils`) are mostly deep already; the friction is in the coordination that lives in their sole caller. The strongest proven case is tag rename (CAND-01): the pure `Tags.rename` is testable, but the 5-step coordination — and the real bug #18 — lived in `app.js`.

Constraints that bound every candidate: the app must keep opening directly via `file://` (no ES modules, no `fetch`/XHR, no bundler, no build step, no package manager, no test framework added without explicit direction — AGENTS.md). No `GLOSSARY.md` and no `docs/adr/` exist in the repo, so there is no ADR conflict for any candidate. Script load order in `bookmarks.html` is the dependency graph; each `src/*.js` attaches a PascalCase `window.*` object and reads globals defined by earlier scripts.

## Candidates

### CAND-01: Tag rename as one deep module

- **Status**: done
- **Recommendation**: Strong
- **Dependency category**: in-process
- **Files**: `src/tags.js`, `src/app.js`
- **Callers**: `app.js:saveTagSettings` (480-527), `app.js:deleteTagSettings` (529-538)
- **Deletion test**: Delete `Tags.rename` — the 10-line loop reappears in `app.js` twice, but the 5-step coordination does not vanish; it was never in the module. The pure function passes the test, yet locality fails.

**Problem**: `Tags.rename` is pure and testable, but what a rename *means* is split across module and caller. `saveTagSettings` does five coordinated mutations after calling `rename`: `activeTag` update, `meta.tagOrder` in-place splice, `expandedTags` key carry-over, `meta.tagKeywords` list splice, then `saveBookmarks` + toast. Commit 2026-11-14 (#18) fixed exactly this — a stale `tagOrder` entry and lost custom position — in `app.js`, not in `Tags.rename`. `deleteTagSettings` repeats the same pattern (`rename(list, tag, '')` + tagKeywords splice + save + toast) with no shared helper. `rename`'s interface (`newTag=''` means delete) is a hidden convention.

**Solution**: One module owns the whole rename/delete-tag workflow, including the coordination that today lives in the caller. The caller crosses one seam and no longer performs the five steps itself.

**Benefits**:
- locality: rename knowledge, tagOrder carry-over, expandedTags carry-over, and tagKeywords splice live in one place; the next rename bug has one place to be
- leverage: one interface serves both rename and delete-tag callers (2 call sites today)
- tests: the workflow can be tested via its interface without a mounted Vue instance, DOM, or localStorage

**Risks**: Medium. The workflow touches Vue reactive state (`activeTag`, `expandedTags`) and persistence. If the new module reaches into Vue state directly, the seam moves but the coupling stays. Reversible: the change is internal, no data format changes.

**Test plan**: New tests (manual, per repo baseline — no test framework exists) for the workflow via its interface: rename a tag and check bookmarks, tagOrder, expandedTags, and tagKeywords all move together; delete a tag and check the same; rename to a name that already exists. Manual QA: rename in the tag-settings modal, reload, confirm order/keywords/expanded state survive. Delete the old per-caller coordination in `app.js` only after the new interface tests pass.

**ADR conflict**: none

#### Before

```mermaid
flowchart LR
  A[app.js saveTagSettings] --> B[Tags.rename]
  A --> C[tagOrder splice]
  A --> D[expandedTags carry]
  A --> E[tagKeywords splice]
  A --> F[SideEffects.saveBookmarks]
  A --> G[ToastUtils.toast]
```

Text: interface is `rename(list, old, new)` — tiny — while implementation of "rename" is spread across 5 caller steps. Mass: interface ██░░░░░░░░, implementation (spread) ████████████████.

#### After

```mermaid
flowchart LR
  A[app.js saveTagSettings] --> B[Tag rename module]
  B --> C[SideEffects.saveBookmarks]
```

Text: the 5 steps move behind one seam. The caller supplies intent; the module owns coordination, persistence call, and notification. Mass: interface ██░░░░░░░░, implementation ██████████████████ (now in one place).

### CAND-02: Overlay identity and lifecycle as one deep module

- **Status**: done
- **Recommendation**: Worth exploring
- **Dependency category**: in-process
- **Files**: `src/overlay-manager.js`, `src/keyboard.js`, `src/app.js`
- **Callers**: `app.js:toggleHelp` (only `toggle()` caller), `Keyboard.isModalOpen`, `app.js` close methods (`closeEditor`, `closeCodeView`, `closeTagSettings`, `closeImport`, `closeAllModals`), template `v-if="activeOverlay === '…'"` ×6
- **Deletion test**: Delete `OverlayManager` — `isBlocking`/`toggle` reappear as 1-liners in exactly 2 callers. Complexity vanishes except for the name list, which would be duplicated in those 2 places. Textbook shallow signal.

**Problem**: `OverlayManager` is 2 one-liners + a list (`blocking`, `isBlocking`, `toggle`). Worse, the list is incomplete as the overlay seam: `'help'` is missing from `blocking` yet is a blocking overlay in practice — `Keyboard.route` special-cases `ctx.overlay === 'help'`, and `closeEditor`/`closeCodeView`/etc. all just set `activeOverlay = null` without touching the module. Overlay identity also leaks as string literals in `app.js` and in `Keyboard`'s `'help'` check.

**Solution**: One module owns overlay identity + lifecycle (open/close/blocking/payload) instead of a name list plus scattered string literals and per-overlay close methods.

**Benefits**:
- locality: which overlays exist, which block keyboard, and how each closes live in one place; adding an overlay touches one module, not template + Keyboard + app.js
- leverage: one interface serves Keyboard routing, the template, and all open/close callers
- tests: open/close/blocking transitions testable via the interface without mounting Vue

**Risks**: Medium. Overlay payloads (`editing`, `tagSettings`, `codeViewText`, `importDraft`, `importStrategy`) live in Vue `data()` today; moving lifecycle without moving payload ownership risks splitting state in two places. Template `v-if` bindings must keep working.

**Test plan**: Interface tests (manual per baseline): open each overlay, confirm keyboard is blocked for every blocking overlay including help, close via Escape and via close action, confirm payload is cleared. Manual QA: open each of the 6 overlays (editor, settings, help, code, import, menu), press Escape, confirm focus/keyboard behaviour.

**ADR conflict**: none

#### Before

```mermaid
flowchart LR
  A[app.js] --> B[OverlayManager.isBlocking]
  A --> C[OverlayManager.toggle]
  D[Keyboard] --> B
  A -. leak .-> E['help' string literal]
  D -. leak .-> E
```

Text: the list is the only content; identity leaks as literals in 3 places.

#### After

```mermaid
flowchart LR
  A[app.js] --> B[Overlay module]
  D[Keyboard] --> B
```

Text: identity, blocking, and lifecycle behind one seam; no string literals outside the module.

### CAND-03: One mutation seam (mutate, persist, notify)

- **Status**: proposed
- **Recommendation**: Speculative (downgraded in Phase 3 review — see Review)
- **Dependency category**: in-process
- **Files**: `src/side-effects.js`, `src/app.js`
- **Callers**: 9 call sites in `app.js`: `onTagDrop`, `toggleShowOtherTags`, `saveEdit`, `deleteEditingBookmark`, `applyImport`, `resetBookmarks`, `saveTagSettings`, `deleteTagSettings`, `deleteFocusedCard`
- **Deletion test**: Delete `saveBookmarks` — the two `localStorage.setItem` calls reappear at 9 call sites. Passes as a thin persistence adapter, not as a deep mutation module.

**Problem**: There is no module that owns "mutate the list". Every `app.js` method mutates `this.bookmarks`/`this.meta` directly (`push`/`splice`/assignment) and must then remember to call `saveBookmarks` + `toast`. Forgetting either is a silent bug (data loss, or no feedback) — the interface does not enforce the pairing. This is the CAND-01 locality shape, generalised: the transaction (mutate, persist, notify) has no owner.

**Solution**: List mutation crosses a single seam that persists and notifies, so a caller cannot mutate without persisting or persist without notifying by accident.

**Benefits**:
- locality: the mutate-persist-notify pairing lives in one place; a missed save is impossible by construction rather than by remembering
- leverage: one interface serves all 9 mutation call sites
- tests: the transaction is testable via its interface (given a mutation, persistence + notification happen)

**Risks**: High. This touches every mutation in the app and Vue reactivity: the list is Vue reactive state today, and a seam that owns mutation must not break `v-model`/computed reactivity or the `localStorage` round-trip (`Download bookmarks.js`). Reversible only if the old direct-mutation sites are kept until the new seam proves out per call site.

**Test plan**: Migrate one call site at a time; after each, manual QA of that path (edit, delete, import, reset, tag reorder) plus reload to confirm persistence. Do not migrate all 9 in one change.

**ADR conflict**: none

#### Before

```mermaid
flowchart LR
  A[app.js method] --> B[this.bookmarks mutation]
  A --> C[SideEffects.saveBookmarks]
  A --> D[ToastUtils.toast]
```

Text: 9 call sites each repeat the 3-step pairing by hand.

#### After

```mermaid
flowchart LR
  A[app.js method] --> B[Mutation seam]
  B --> C[SideEffects.saveBookmarks]
  B --> D[ToastUtils.toast]
```

Text: the pairing is the module; the caller supplies only the mutation.

### CAND-04: Single owner for tag-path, tag-order, and tag-emoji knowledge

- **Status**: done
- **Recommendation**: Worth exploring
- **Dependency category**: in-process
- **Files**: `src/tags.js`, `src/catalog.js`, `src/app.js`
- **Callers**: `Catalog._sortGroups`, `Catalog._groupByTag`, `Tags.tree`, `app.js:otherTags`, `app.js:emojiForTag`, `app.js:tagEmojiMap`
- **Deletion test**: Delete the path logic from any one module — it reappears in the other two. The knowledge is duplicated, not owned.

**Problem**: "A tag is a ` / `-separated path; its root orders it; its leaf displays it" is known in three modules, with slightly different implementations (canonical join in `Tags.tree`, `split('/')[0]` in `Catalog._sortGroups`, full-string equality in `app.js:otherTags`). The "tagOrder.indexOf, unknown to Infinity, tie to localeCompare" pattern is duplicated in `Tags.tree` (`pos`/`cmp`) and `Catalog._sortGroups` (`pos`). Tag-emoji lookup is built as a Map in `tagEmojiMap`, re-looked-up per render in `emojiForTag`, and re-attached in two computeds. A change to path semantics (trimming, empty segments) must be made in all three.

**Solution**: One module owns tag-path parsing, tag ordering, and tag-emoji lookup; the other modules ask it instead of re-implementing the rules.

**Benefits**:
- locality: path semantics, ordering, and emoji lookup change in one place
- leverage: one interface serves Catalog grouping/sorting, Tags tree building, and app.js rendering
- tests: path/ordering rules testable via the interface (edge cases: empty segments, whitespace, unknown tags)

**Risks**: Low. Pure computation, no I/O, no Vue state. Main risk is scope creep into CAND-01 (rename) — keep the two separate; this candidate owns *reading* tag paths, not mutating them.

**Test plan**: Interface tests (manual per baseline): tags with `/` nesting, leading/trailing spaces, empty segments, unknown tags sort last, emoji lookup by leaf/root. Manual QA: hierarchical tags render grouped and ordered as before; Other-tags toggle still shows the right tags.

**ADR conflict**: none

#### Before

```mermaid
flowchart LR
  A[Tags.tree] -. duplicates .-> B[tag path rules]
  C[Catalog._sortGroups] -. duplicates .-> B
  D[app.js emojiForTag] -. duplicates .-> B
```

#### After

```mermaid
flowchart LR
  A[Tags.tree] --> B[Tag path module]
  C[Catalog._sortGroups] --> B
  D[app.js] --> B
```

Text: the rules live once, behind one seam; callers ask, they do not re-implement.

### CAND-05: Keyboard routing and dispatch as one module

- **Status**: done
- **Recommendation**: Worth exploring
- **Dependency category**: in-process
- **Files**: `src/keyboard.js`, `src/app.js`
- **Callers**: `app.js:onKeydown` (sole caller of `Keyboard.route`)
- **Deletion test**: Delete `Keyboard` — the 10-way switch + guard order (Escape > modal > help > modifier > typing) reappears in `app.js:onKeydown` whole, so `route` passes. Delete only `isTyping`/`isModalOpen` — they vanish (pass-through).

**Problem**: The routing decision is split across two interfaces: `Keyboard.route` returns a *string*, and `app.js:_keyDispatch` maps string to method, with the `preventDefault` rule ("every action except `close`") living only in a comment in the caller. A caller must know: the `ctx` must be precomputed as `{isTyping, overlay}` (yet `onKeydown` calls `Keyboard.isTyping(e.target)` itself), the 10 action names, and the dispatch table. `route(e, ctx)` takes a live `KeyboardEvent` with no documented adapter for a synthetic event shape.

**Solution**: One module owns routing *and* dispatch, so the string seam between module and caller disappears; the caller crosses one seam and the module decides both what happens and whether the event is prevented.

**Benefits**:
- locality: guard order, action names, dispatch, and the preventDefault rule live in one place
- leverage: one interface serves the single keydown entry point
- tests: routing decisions testable via the interface with a documented synthetic-event shape

**Risks**: Medium. The module must stay DOM-event shaped but not DOM-dependent; the 10 actions map to Vue methods today, so the seam must carry method references without the module knowing Vue internals.

**Test plan**: Interface tests (manual per baseline): each key/modifier/overlay/typing combination produces the expected action and preventDefault decision. Manual QA: keyboard navigation (focus next/prev card, open/edit/delete focused card), Escape closing overlays, typing in inputs not hijacked.

**ADR conflict**: none

#### Before

```mermaid
flowchart LR
  A[app.js onKeydown] --> B[Keyboard.route]
  B -. string .-> C[app.js _keyDispatch]
  C --> D[Vue methods]
```

#### After

```mermaid
flowchart LR
  A[app.js onKeydown] --> B[Keyboard module]
  B --> D[Vue methods]
```

Text: one seam; the string translation and the preventDefault rule move inside the module.

### CAND-06: TagPicker owns the whole picker interaction

- **Status**: done
- **Recommendation**: Worth exploring
- **Dependency category**: in-process
- **Files**: `src/tag-picker.js`, `src/app.js`
- **Callers**: `app.js` via `addTag`/`removeTag`/`onTagKeydown`/`selectTagFromList`/`onTagBlur` (sole caller)
- **Deletion test**: Delete `TagPicker` — `add`/`remove` (comma-string manipulation) and the Arrow/Enter/Backspace state machine reappear in `app.js` whole, so it passes; `suggest`/`create`/`reset` vanish (pass-through).

**Problem**: `TagPicker.onKeydown`'s interface is almost as complex as its implementation: live `KeyboardEvent` (it calls `e.preventDefault()` itself), mutable state `s` (`{input, open, suggestionIndex}`), `ctx` `{suggestions, lastTag}` the caller must compute before calling, and a return `{add?, remove?, close?}` the caller must apply field-by-field. The caller also owns the parts `TagPicker` does not: `addTag` clears `tagPicker.input`, `selectTagFromList` sets `open=false`, `onTagBlur` uses a 150ms `setTimeout` — the "close on blur" rule lives in the caller, not the state machine. `suggest` is a 1-line delegate to `Tags.suggest`.

**Solution**: Either the module owns the whole picker interaction (including blur-close and input clearing) or it shrinks to the pure key-to-action table. Pick one; do not keep the current split.

**Benefits**:
- locality: picker behaviour (keys, blur, clear, close) lives in one place instead of split across TagPicker + app.js + template (`@keydown`/`@focus`/`@blur`/`@mousedown`/`@mousemove`)
- leverage: one interface serves the editor's tag input wherever it is used
- tests: picker transitions testable via the interface without the template

**Risks**: Medium. Blur timing (`setTimeout` 150ms) and template event bindings are subtle; moving them must not break click-to-select (mousedown vs blur ordering).

**Test plan**: Interface tests (manual per baseline): type, arrow, Enter, Backspace, blur, click-a-suggestion — each leaves the picker in the expected state. Manual QA: add/remove tags in the editor modal, keyboard-navigate suggestions, click a suggestion (must not be lost to blur).

**ADR conflict**: none

#### Before

```mermaid
flowchart LR
  A[app.js] --> B[TagPicker.onKeydown]
  A --> C[blur-close setTimeout]
  A --> D[input clearing]
  B -. return {add,remove,close} .-> A
```

#### After

```mermaid
flowchart LR
  A[app.js] --> B[TagPicker module]
  B --> C[blur / clear / close]
```

Text: the whole interaction is behind one seam; the caller no longer applies the result field-by-field.

### CAND-07: Import orchestration as one workflow module

- **Status**: done
- **Recommendation**: Worth exploring
- **Dependency category**: in-process
- **Files**: `src/importer.js`, `src/app.js`
- **Callers**: `app.js:onImportFile` (382-397), `app.js:applyImport` (404-419)
- **Deletion test**: Delete `Importer` — parsing + planning reappear in `app.js` (sole caller) in full. Passes strongly; `parse`/`plan` are deep.

**Problem**: `parse` + `plan` are deep, but the interface is split: `parse` returns `{bookmarks, meta, format, skipped}`, `countDuplicates` recomputes duplicates the caller already has in the draft, `plan` returns `{list, added, skipped, overwritten, kept}`, and `mergeMeta` returns a fresh `meta` — the caller (`applyImport`) must orchestrate all four, sum counts, build the toast string, save, and close. `mergeMeta`'s rule ("existing tag settings win by name, order appends, `showOtherTags` is OR") is documented only in a comment. `duplicateKey` depends on `BookmarkUtils.normalizeUrl` *and* re-lowercases/strips trailing slash itself — URL identity is defined in two places.

**Solution**: One workflow module owns the import orchestration (parse, count, plan, mergeMeta, result summary) so the caller crosses one seam with a file and a strategy and gets back a complete, applicable result.

**Benefits**:
- locality: duplicate counting, merge rules, and result summarising live in one place; the toast string and counts cannot drift from the plan
- leverage: one interface serves the import dialog (and any future import entry point)
- tests: the whole import workflow (parse, dedupe, merge, meta merge) testable via the interface without the dialog

**Risks**: Low-Medium. Pure computation; risk is mainly the `duplicateKey`/`normalizeUrl` duplication — fix URL identity in one place as part of this candidate, do not leave two definitions.

**Test plan**: Interface tests (manual per baseline): each input format (bookmarks.js, JSON array, JSON `{bookmarks}`, Netscape HTML), each duplicate strategy (skip/overwrite/keep both), meta merge (existing settings win, order appends, showOtherTags OR). Manual QA: import each format, confirm duplicate dialog counts match the applied result and the toast.

**ADR conflict**: none

#### Before

```mermaid
flowchart LR
  A[app.js applyImport] --> B[Importer.parse]
  A --> C[Importer.countDuplicates]
  A --> D[Importer.plan]
  A --> E[Importer.mergeMeta]
  A --> F[toast string]
```

#### After

```mermaid
flowchart LR
  A[app.js applyImport] --> B[Import workflow module]
  B --> C[result + summary]
```

Text: orchestration moves behind one seam; the caller applies the result.

### CAND-08: Narrow SideEffects and unify confirmation

- **Status**: proposed
- **Recommendation**: Speculative (downgraded in Phase 3 review — see Review)
- **Dependency category**: in-process
- **Files**: `src/side-effects.js`, `src/app.js`, `bookmarks.html`
- **Callers**: `app.js` (sole caller for all 10 methods)
- **Deletion test**: Delete `SideEffects` — complexity reappears in `app.js` only (its single caller), not in N callers. By the skill's test that is pass-through grouping, not proven depth: the module survives because it centralises browser-API `try/catch` fallbacks, not because N callers would duplicate a hard algorithm.

**Problem**: One module groups five unrelated I/O domains — navigation + `prompt()`, clipboard, download, file read, theme + storage — behind a 10-method interface, yet every caller uses only 1-2 methods at a time. Leaks across the seam: `loadBookmarks(source)` silently falls back file to localStorage and the caller cannot tell which source won; `loadMeta()` reads the bare global `meta`; `navigate` owns `prompt()` + `location.href` + `%s` substitution, while `confirm()` for deletes lives *outside* the seam in `app.js` (`deleteEditingBookmark`, `deleteFocusedCard`, `resetBookmarks`) — "user confirmation" is split across the seam; theme logic is triplicated (inline script in `bookmarks.html`, `SideEffects.getTheme`, `app.js:toggleTheme`). Every method touches `window`/`document`/`navigator`/`localStorage`/`FileReader`/`prompt`/`location` directly; there is no seam/adapter to inject a fake browser (only one adapter exists — the real browser — so this is a hypothetical seam). `readFileText` is callback-style while clipboard is promise-style — two async shapes in one interface.

**Solution**: Narrow the interface and make its hidden decisions explicit (which source `loadBookmarks` used; one confirmation path for `prompt` and `confirm`; one theme owner). Do *not* split it back into the five former shallow I/O modules — AGENTS.md records that consolidation as deliberate.

**Benefits**:
- locality: confirmation, theme, and source-fallback decisions each have one owner
- leverage: a narrower interface is easier for the single caller to use correctly
- tests: explicit decisions (source won, confirmation path) become observable via the interface

**Risks**: High. I/O boundary changes are the easiest to break silently under `file://` (clipboard needs a secure context, favicons are remote, `localStorage` can throw). Any adapter-injection design must stay `file://`-safe (no modules). Keep the change small and behind the existing method names where possible.

**Test plan**: Manual QA per baseline, per I/O domain separately: navigation with/without `%s`, clipboard copy (http + file:// fallback), download, file read (import), theme toggle + reload persistence, load with/without stored bookmarks. Do not change two I/O domains in one step.

**ADR conflict**: none

#### Before

```mermaid
flowchart LR
  A[app.js] --> B[SideEffects: 10 methods]
  B -. leak .-> C[bare global meta]
  A -. confirm outside seam .-> D[confirm]
  E[bookmarks.html inline theme] -. duplicates .-> F[SideEffects.getTheme]
```

#### After

```mermaid
flowchart LR
  A[app.js] --> B[SideEffects: narrowed]
  B --> C[one confirmation path]
  B --> D[one theme owner]
```

Text: hidden decisions become explicit; the interface narrows; the five domains stay in one module.

### CAND-09: BookmarkUtils shape vs serialisation split

- **Status**: proposed
- **Recommendation**: Speculative
- **Dependency category**: in-process
- **Files**: `src/bookmark-utils.js`, `src/app.js`, `src/importer.js`
- **Callers**: `Importer` (toBookmark/cloneBookmarks/normalizeUrl/normalizeTagKeywords), `app.js` (all), `Catalog` (none directly)
- **Deletion test**: Delete `BookmarkUtils` — `toBookmark`/`normalizeUrl`/`serializeBookmarks` reappear in N callers (passes for those). Delete only `toList`/`cloneBookmarks` — they vanish into 1-4 line expressions (pass-through primitives).

**Problem**: One module owns four concepts: bookmark shape (`toBookmark`, the one-shape contract), tag-keyword registry shape (`normalizeTagKeywords`, incl. emoji coercion), file serialisation (`serializeBookmarks`, 45 lines, with meta emission rules, `showOtherTags` carry, and the "drop empty entry" rule), and URL normalisation + favicon (`normalizeUrl`, `faviconUrl`). The canonical `{label, url, tags[], keywords[], note}` exists in `toBookmark`, but `app.js` keeps a second shape — the editor form `{label, url, tags:'', keywords:'', note:''}` as comma-joined strings — and a third — the tag-settings form `{name, keywords:'', emoji:''}`. The string-to-array conversion (`toList` / `.join(', ')`) happens at every seam between form and module. The `meta` shape `{tagOrder, tagKeywords, showOtherTags}` is constructed in four places (`bookmarks.js`, `SideEffects.loadMeta`, `Importer.mergeMeta`, `BookmarkUtils.serializeBookmarks`).

**Solution**: Decide whether `serializeBookmarks` belongs with the shape owner or is a second module hiding inside it, and give the form-string seam and the `meta` shape single owners. This candidate is Speculative because the shape owner is working today and the split point is not yet proven by a bug.

**Benefits**:
- locality: serialisation rules and the `meta` shape change in one place
- leverage: one interface for the editor form conversion serves both forms
- tests: serialisation round-trip testable via its interface

**Risks**: Medium. Touching `serializeBookmarks` risks the Download bookmarks.js round-trip (the file must stay re-loadable). Do not start this candidate before CAND-01/CAND-07, which also touch `meta`.

**Test plan**: Round-trip test (manual per baseline): edit, download bookmarks.js, reload it via Import, confirm list + meta survive unchanged. Do not execute this candidate in this run unless the Strong/Worth-exploring candidates leave a clear split point.

**ADR conflict**: none

#### Before

```mermaid
flowchart LR
  A[app.js editor form] -. string .-> B[BookmarkUtils.toBookmark]
  C[Importer] --> B
  B --> D[serializeBookmarks]
  E[meta shape] -. x4 places .-> F[constructed]
```

#### After

```mermaid
flowchart LR
  A[app.js editor form] --> B[Shape module]
  B --> D[Serialisation module]
```

Text: shape, form conversion, and serialisation each have one owner; `meta` is constructed once.

## Not candidates (recorded so they are not re-proposed)

- `ToastUtils` (F-03): trivial 1-method module, but deletion test passes — the DOM/timer dance reappears in ~10 callers. Do not delete on depth alone. At most a fold-in if CAND-08 deepens SideEffects.
- `Catalog.index` (F-07): already deep (filter+score+rank+group+sort+count+tree behind one call). Scoring weights are hidden magic numbers and `_`-privates are untestable via the interface, but do not split `_filterAndScore` out — that would create a shallow module whose interface is the score table.
- `Tags` tree/collect/suggest (F-08, part): small, single-caller, interfaces already minimal. Speculative at most; the locality question is CAND-04, not a Tags split.
- `src/main.js`: 3-line bootstrap (`Vue.createApp(...).mount(...)`). Not a module.
- Dead-code notes to verify in Phase 3, not architecture candidates: `app.js:goToFirstBookmark` and `copyBookmarksToClipboard` (defined, no caller found); `app.js:faviconUrl` 1-line delegate called twice per item in the template (URL parse runs twice per card); `app.js:_firstGrapheme` + `onIconInput` (Intl.Segmenter grapheme logic in the Vue module, while other emoji coercion lives in `BookmarkUtils.normalizeTagKeywords`); `app.js:flatItems`/`flatGroups` (two computeds flattening the same `catalog.groups`); `watch` block querying `.item` via `document.querySelectorAll` (the `.item` class name is an implicit interface between JS, template, and `src/style.css`).

## Execution Order

| Order | Candidate | Recommendation | 理由 |
|---|---|---|---|
| 1 | CAND-01 | Strong | leverage が最大で in-process、#18 で証明済みの locality 失敗、不可逆性なし |
| 2 | CAND-04 | Worth exploring | in-process で純粋計算、リスク低、CAND-01 と tag 領域で接するが読み取り側のみで分離できる |
| 3 | CAND-02 | Worth exploring | in-process、overlay の欠落（help）が実在のバグ寄り、次にリスク低 |
| 4 | CAND-06 | Worth exploring | in-process、CAND-02 の overlay 境界と接するが picker 単独で完結 |
| 5 | CAND-05 | Worth exploring | in-process、guard order が実在の複雑さ、単一呼び出し側 |
| 6 | CAND-07 | Worth exploring | in-process、parse/plan は deep で触らない、orchestration のみ |
| — | CAND-03 | Speculative | 今回は実行しない（レビューで降格：8/9 が toast 付きで 1件は意図的に無通知、ephemeral な mutation もあり、強制する不変条件が偽） |
| — | CAND-08 | Speculative | 今回は実行しない（レビューで降格：theme の三重化は誇張で inline script は paint 前実行のため load-order 強制、loadBookmarks の fallback 方向は localStorage 優先→file） |
| — | CAND-09 | Speculative | 今回は実行しない（レポートのみ） |

**Top recommendation**: CAND-01 — tag rename を一つの deep module にする。#18 で証明された locality 失敗を直し、in-process で不可逆性がなく、2つの呼び出し側に効く。

## Review

Phase 3 AI review (separate context, verified against code via gh API, read-only). No ADR conflict for any candidate (`docs/`, `docs/adr/`, `GLOSSARY.md` all 404). No candidate violates file:// constraints. General correction: any candidate creating a new module also touches `bookmarks.html` script order and the AGENTS.md load-order list — none listed `bookmarks.html` in Files.

- CAND-01: approved — Strong. Reviewer confirmed the 5-step coordination and the #18 comment in code. Correction: `deleteTagSettings` does NOT repeat the same pattern — it omits `activeTag` update, `tagOrder` removal, and `expandedTags` deletion, so deleting the active/ordered tag leaves stale state. Also: renaming onto an existing name can produce two `tagKeywords` entries with the same name and overwrite existing `expandedTags` state. Fold both into scope.
- CAND-02: approved — Worth exploring. Correction: 'help' gap is a contract violation, not a live bug — `Keyboard.route` special-cases help, so behaviour is correct today. Close methods (`closeEditor` etc.) are NOT callers of OverlayManager; they set `activeOverlay = null` directly. Template also assigns `activeOverlay = null` directly and sets `'help'`/`'menu'` directly.
- CAND-03: downgraded — Speculative. `toggleShowOtherTags` saves without toast by design (8/9 toast, 1/9 silent); `toggleExpand`/`scrollToTag` mutate ephemeral UI state with no save, so the seam's scope is narrower than "every mutation". No proven bug cited. Do not execute without a demonstrated missed-save/toast incident; scope would be "bookmarks/meta mutations only, notify optional".
- CAND-04: approved — Worth exploring. Corrections: remove `Catalog._groupByTag` and `app.js:otherTags` from callers (no path parsing there). Risk Low-Medium, not Low: `Tags.tree` `pos` takes the full node tag while `_sortGroups` `pos` takes the root segment — merging naively changes nested-tag ordering. Also: name normalisation (trim + lowercase) for tagKeywords lookup is in 3 places (`tagEmojiMap`, `Catalog._indexKeywords`/`_collectKeywords`, `emojiForTag`).
- CAND-05: approved — Worth exploring. Corrections: preventDefault rule is documented in `Keyboard.route` JSDoc too, not caller-only. `ctx` precomputation is documented design ("Context is passed in rather than read from the DOM so the routing table stays pure"). Guard order omits the Alt branch (`if (e.altKey) return null`). "10-way switch" is imprecise: 7 switch cases, 10 total actions.
- CAND-06: approved — Worth exploring. Correction: template `@focus="tagPicker.open = true"` is another caller-owned piece. Note: Enter with no suggestion returns `{add: s.input}` with no `close`, so the picker stays open after adding a typed tag — the redesign must decide this explicitly.
- CAND-07: approved — Worth exploring. Corrections: `Importer.countDuplicates` is NOT called by `applyImport`; its only caller is computed `importDuplicateCount`. Orchestration is split across two places (`applyImport` + dialog computeds). `duplicateKey` vs `normalizeUrl` is NOT duplication — layered normalisation (scheme, then lowercasing + trailing-slash stripping).
- CAND-08: downgraded — Speculative. Theme "triplication" overstated: `toggleTheme` calls `setTheme`, it does not duplicate read logic; real duplication is 2-way (inline head script vs `getTheme`), and the inline script is load-order-forced (must run before paint, before SideEffects loads). `loadBookmarks` prefers localStorage and falls back to the file source — report had the direction backwards. Remaining real items (confirm split ×3, bare-global `meta` read, async-shape split) are small cleanups, not a deep-module case. Keep the "do not re-split into five modules" guard.
- CAND-09: approved as Speculative. Corrections: full meta is constructed in 2 code sites (`SideEffects.loadMeta`, `Importer.mergeMeta`), not 4; `serializeBookmarks` is a subset emission, `bookmarks.js` meta is an empty literal. `serializeBookmarks` is 53 lines, not 45. Strongest concrete duplication (not in report): "drop empty entry + emoji trim" encoded twice — in `normalizeTagKeywords` and in the `tagKeywords` mapping inside `serializeBookmarks`.
- Dead code verified: `goToFirstBookmark` confirmed dead (no callers; `openFocusedCard` duplicates its fallback). `copyBookmarksToClipboard` confirmed dead — and `SideEffects.copyToClipboard` is reachable only through it, so it becomes dead too. `faviconUrl` double-call confirmed, plus two more double-calls in the same template block: `otherTags(bm, group)` and `emojiForTag(t)`. `_firstGrapheme` split confirmed. `flatItems`/`flatGroups` partially misleading: `flatGroups.flatStart` IS used (template `app.js:734`).

## Decision Log

Phase 4 design resolution (evidence → principles → design-it-twice where contested). All decisions in `src/tags.js` etc., classic scripts, no new files, no `bookmarks.html` order change.

### CAND-01
- D1: seam — adopted hybrid of the 3 design-it-twice proposals. Base is Agent 1 (minimize: one workflow in `Tags`, plain state bundle, no new file). Split into two entry points per Agent 3 (common caller): `Tags.renameTag(state, oldTag, newTag, settings?)` and `Tags.deleteTag(state, tag)`. Rejected: Agent 2's full flexibility set (primitives + `planTagChange` + `applyTagOperation` dispatcher + options objects) — flexibility tax, no second caller for the primitives, plan/dispatcher are speculative. Rejected: single `applyTagChange` with `to: ''` meaning delete — the `''`-means-delete convention is the hidden convention the candidate exists to retire; delete is first-class.
- D2: state bundle — `{ bookmarks, meta, activeTag, expandedTags }`, mutated in place except `activeTag` (scalar, returned). Rejected passing the Vue component (`this`) — couples the module to Vue shape.
- D3: collision — tagOrder drops old entry; expandedTags OR-merges (Agent 1/2/3 agree; today's overwrite could collapse an expanded target); tagKeywords: form settings win when supplied, placed at the original entry's position, pre-existing new-name entry removed; without settings, source entry is carried unless a target entry exists (then source is dropped). Rejected keyword-union merge — the modal caller just edited the form, its values are authoritative.
- D4: name validation and `_firstGrapheme` stay in the caller (`app.js`). Rejected Agent 3's move of grapheme truncation into Tags — `onIconInput` still needs it live in `app.js`, moving it would duplicate the rule. Module takes the already-coerced emoji string.
- D5: delete returns `activeTag: ''` (not `null` as Agent 3 proposed) — matches `AppComponent.data()` initial `''` ("all").
- D6: `oldTag === newTag` is a settings-only no-op — rename/tagOrder/expanded steps skipped (existing `Tags.rename` would move the tag to the end of each bookmark's tag list if called with equal names, so it must not be called in that case).

### CAND-04
- D1: shared primitives only, no unified compare. `Tags.orderPos(order, tag)` (indexOf, unknown → Infinity), `Tags.rootOf(tag)`, `Tags.canon(tag)`, `Tags.keywordKey(name)` (trim + lowercase). `Tags.tree` keeps `orderPos(order, fullTag)`; `Catalog._sortGroups` keeps `orderPos(order, rootOf(tag))` — the root-vs-full distinction (Phase 3) is preserved, merging them into one compare would change nested-tag ordering. Rejected: a single `compareTags` for both — different inputs, different semantics.
- D2: emoji — `Tags.emojiMap(tagKeywords)` builds the Map once; `app.js:tagEmojiMap` delegates to it, `emojiForTag` uses `Tags.keywordKey`. `Catalog._indexKeywords`/`_collectKeywords` use `Tags.keywordKey`. Full-path exact lookup preserved (nested tag `A / B` matches only an entry literally named `A / B`).

### CAND-02
- D1: `blocking` gains `'help'`. `Keyboard.route` checks the help branch *before* the blocking check, so `?` still toggles help while other keys stay inert — otherwise adding help to blocking would make `?` unreachable.
- D2: `OverlayManager.open(current, name)` validates against the known-names list (returns current for unknown names); `OverlayManager.close()` returns null. App methods (`closeEditor`, `closeCodeView`, `closeTagSettings`, `closeImport`, `closeAllModals`, `openMenu`, `menuOpenHelp`) route through them; template `activeOverlay = null` in the help overlay becomes `closeAllModals`. Payloads stay in Vue `data()` — lifecycle only, not state ownership.
- D3: rejected moving overlay payloads into OverlayManager — that would split Vue reactive state in two places.

### CAND-06
- D1: `TagPicker.applyAction(s, tagsStr, action)` — applies `{add, remove, close}` to the tags string and the picker state in one call (add clears `input`, select/Enter-with-suggestion closes). `TagPicker.select(s, tagsStr, tag)` = add + close + clear input. `TagPicker.focus(s)` opens, `TagPicker.blur(s)` schedules close after 150ms (the delay constant moves into the module). Template `@focus`/`@blur` call these instead of assigning `tagPicker.open` directly.
- D2: Enter with no suggestion still returns `{add: input}` with no `close` — picker stays open after adding a typed tag (existing behaviour, recorded explicitly).

### CAND-05
- D1: preventDefault rule moves into the module as `Keyboard.shouldPreventDefault(action)` (`action !== 'close'`); `Keyboard.ACTIONS` frozen list of the 10 action names. JSDoc corrected: guard order including the Alt branch, `ctx` contract, 7 switch cases / 10 total actions.
- D2: dispatch table `_keyDispatch` stays in `app.js` — it maps to Vue method names, which are component-owned; moving it into Keyboard would make Keyboard know Vue internals. Rejected full `Keyboard.handle(e, ctx, handlers)` — the table is the component's, not the module's.

### CAND-07
- D1: `Importer.apply(existing, draft, strategy)` — plan + mergeMeta + summary in one call, returns `{list, meta, summary, result}`; `Importer.reviewCounts(existing, incoming)` — one pass returning `{duplicate, new}`, used by both `importDuplicateCount` and `importNewCount` (today they recompute via `countDuplicates` separately). `countDuplicates` kept as the underlying primitive.
- D2: `duplicateKey` layering kept as-is (Phase 3: normalizeUrl is the scheme step, duplicateKey adds folding — not duplication). `mergeMeta` unchanged.

## Final Summary

Completed 2026-11-22. Executed the 6 approved candidates (user approval 2026-11-22 19:39 JST, "承認済みの6件すべて実行して"); CAND-03, CAND-08, CAND-09 (Speculative) were not executed. Working copy: `~/workspace/bookmarkpage-work/repo` at HEAD 8cd25cd, uncommitted at completion — commit / PR form not yet decided (see below).

- CAND-01 done: `Tags.renameTag` / `Tags.deleteTag` in `src/tags.js`; `saveTagSettings` / `deleteTagSettings` in `src/app.js` now only validate, persist, notify. Delete asymmetry fixed (activeTag/tagOrder/expandedTags now cleared on delete).
- CAND-02 done: `OverlayManager` gains `names`, `isKnown`, `open`, `close`; `blocking` includes `'help'`; `Keyboard.route` checks help before blocking; all app open/close routes through the module; help overlay template uses `closeAllModals`.
- CAND-04 done: `Tags.canon` / `rootOf` / `keywordKey` / `orderPos` / `emojiMap` are the single owner; `Catalog` and `app.js` use them. Root-vs-full ordering distinction preserved.
- CAND-05 done: `Keyboard.ACTIONS` + `shouldPreventDefault`; `onKeydown` uses it; `_keyDispatch` stays in `app.js`.
- CAND-06 done: `TagPicker.applyAction` / `select` / `focus` / `blur` (+ `BLUR_CLOSE_MS`); `app.js` delegates; template focus/click use `onTagFocus`.
- CAND-07 done: `Importer.apply` + `reviewCounts`; `applyImport` and the import computeds use them.

Verification (Phase 6, separate context): `node --check` 12/12 OK; harness `/tmp/bp-harness.js` 48 passed, 0 failed (pure modules in a Node vm — does NOT cover Vue/template wiring). Verification fixes applied before completion: (1) orphaned `addTag` deleted (CAND-06 left it with zero callers); (2) `importNewCount` now derives from `importDuplicateCount` instead of a second `reviewCounts` pass; (3) `menuReset` routes the kept `'menu'` through `OverlayManager.open`. Dead code confirmed removed: `goToFirstBookmark`, `copyBookmarksToClipboard`, `SideEffects.copyToClipboard` (no remaining callers). Constraints hold: no ES modules/fetch/build, no new files, `bookmarks.html` untouched, `AGENTS.md` updated (27 lines).

Not executed: CAND-03, CAND-08, CAND-09 (Speculative, per Phase 3 review).

Follow-ups:
- Manual browser QA still required before commit (harness does not cover Vue/template wiring): open `bookmarks.html` via file:// and check tag rename/delete + reload persistence, overlay Escape/`?`, tag-picker keyboard/click, one import per format/strategy.
- Commit / PR: not yet decided by the user. The report file itself lives at `~/workspace/bookmarkpage-work/architecture-review-2026-11-22.md` (local copy); the intended repo location per the skill is `docs/architecture/architecture-review-2026-11-22.md` — include it in the commit if the user wants the report in the repo.
- `merged` / `settingsKept` return values of `renameTag` are currently ignored by the sole caller; they are there for a future confirmation dialog.
