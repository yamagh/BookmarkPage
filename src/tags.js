/**
 * Tags: the tag domain — tree, collection, suggestion, rename.
 * Pure: no DOM, no Vue, no I/O. Mirrors Catalog's precedent.
 */
window.Tags = {
/**
 * Build a nested, view-ready tree from a flat, sorted group list.
 * Each node carries `display` (last path segment), `depth`, and `hasChildren`.
 * A leaf group (e.g. "🌍 Web / Email") synthesizes any missing ancestor nodes
 * ("🌍 Web"); an ancestor that also exists as a flat tag merges into the same node.
 * Nodes are keyed by a canonical path (segments trimmed, " / "-joined) so a flat
 * "🌍 Web" tag and the parent of "🌍 Web / Email" become one node, not two.
 * This is purely for the index rail; .tag-groups renders the leaf-only groups.
 * Parent nodes' `count` is the unique-URL count of their whole subtree.
 * @param {Array<{tag, items, count}>} groups  sorted leaf/full-path groups
 * @returns {Array<{tag, display, items, count, depth, hasChildren, children?}>} root nodes
 */
  tree(groups, tagOrder) {
   // Order nodes by the user's top-level `tagOrder`; unknown tags fall to the
   // end, ties resolved alphabetically by canonical (trimmed, " / ") path.
   const order = tagOrder || [];
   // Position is by full node tag here (root nodes are top-level, so this
   // orders them; child nodes carry full paths and sort alphabetically) —
   // deliberately different from Catalog._sortGroups' root-based position
   // (CAND-04). The shared primitive is orderPos; the input differs.
   const pos = (tag) => Tags.orderPos(order, tag);
    const cmp = (a, b) => {
      const pa = pos(a.tag), pb = pos(b.tag);
      if (pa !== pb) return pa - pb;
      return a.tag.localeCompare(b.tag);
     };
   const root = [];
  const map = new Map();             // canonical (trimmed, " / "-joined) path → node
      // Find-or-create the node for fullPath, synthesizing any missing ancestors.
  const ensureNode = (fullPath) => {
     const key = Tags.canon(fullPath);
     if (map.has(key)) return map.get(key);
     const parts = key.split(' / ');
     const parentKey = parts.slice(0, -1).join(' / ');
     const parent = parentKey ? ensureNode(parentKey) : null;
     const node = {
        tag: fullPath,
        display: parts[parts.length - 1],
        items: [],
        count: 0,
        children: null,
        hasChildren: false,
        depth: parent ? parent.depth + 1 : 0
        };
     map.set(key, node);
     if (parent) {
        if (!parent.children) parent.children = [];
        parent.children.push(node);
        parent.hasChildren = true;
        } else {
        root.push(node);
        }
     return node;
      };
      // Attach each group's items to its node. A flat tag may share its canonical
      // key with a synthesized parent of a nested tag, so push (do not overwrite).
  for (const g of groups) ensureNode(g.tag).items.push(...g.items);
      // Recurse top-down: order nodes, then set counts (subtree or own items).
   const collectUrls = (node, urls) => {
      for (const item of node.items) urls.add(item.url);
      if (node.children) for (const c of node.children) collectUrls(c, urls);
       };
  const finalize = (list) => {
    list.sort(cmp);
    for (const node of list) {
      if (node.children) {
        finalize(node.children);
        const urls = new Set();
        collectUrls(node, urls);
        node.count = urls.size;
        } else {
        node.count = node.items.length;
        }
       }
     };
  finalize(root);
  return root;
    },

  /**
   * Collect unique tag names from a normalized bookmark list, sorted.
   * @param {Array} list normalized bookmarks
   * @returns {string[]} sorted unique tag names
   */
  collect(list) {
    const set = new Set();
    for (const bm of list) {
      for (const t of (bm.tags || [])) set.add(t);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  },

  /**
   * Filter available tag suggestions, excluding already-selected tags.
   * @param {string[]} all      available tag names
   * @param {string[]} selected tags already selected (will be excluded)
   * @param {string} [q]        optional substring filter
   * @returns {string[]} filtered suggestions, max 30
   */
  suggest(all, selected, q = '') {
    let tags = all;
    if (q) tags = tags.filter(t => t.toLowerCase().includes(q.toLowerCase()));
    const sel = new Set(selected);
    return tags.filter(t => !sel.has(t)).slice(0, 30);
  },

  /**
   * Rename a tag across the entire bookmark list (mutates in place).
   * Pass an empty `newTag` to delete the tag.
   * @param {Array}  list    normalized bookmarks
   * @param {string} oldTag  exact tag string to replace
   * @param {string} [newTag] replacement (empty = delete)
   * @returns {number} count of bookmarks changed
   */
    rename(list, oldTag, newTag) {
      let changed = 0;
      for (const bm of list) {
        const tags = bm.tags || [];
        if (!tags.includes(oldTag)) continue;
        const newTags = tags.filter(t => t !== oldTag);
        if (newTag && !newTags.includes(newTag)) newTags.push(newTag);
        bm.tags = newTags;
        changed++;
      }
      return changed;
    },

  /**
   * Tag-path primitives (CAND-04): the single owner of "a tag is a
   * ` / `-separated path; its root orders it".
   * canon(tag)      → segments trimmed, " / "-joined ("" for empty input)
   * rootOf(tag)     → first segment, trimmed (the top-level name in tagOrder)
   * keywordKey(name)→ trim + lowercase (tagKeywords registry lookup key)
   * orderPos(order, tag) → index in tagOrder, unknown → Infinity
   */
  canon(tag) {
    return String(tag || '').split('/').map(s => s.trim()).filter(Boolean).join(' / ');
  },

  rootOf(tag) {
    return String(tag || '').split('/')[0].trim();
  },

  keywordKey(name) {
    return String(name || '').trim().toLowerCase();
  },

  orderPos(order, tag) {
    const i = (order || []).indexOf(tag);
    return i < 0 ? Infinity : i;
  },

  /**
   * Build the tag name → emoji map from the per-tag settings registry
   * (meta.tagKeywords). '' (absent) means no icon. (CAND-04)
   * @param {Array} tagKeywords registry entries { name, keywords[], emoji }
   * @returns {Map<string, string>} lowercased name → emoji
   */
  emojiMap(tagKeywords) {
    const map = new Map();
    for (const o of (tagKeywords || [])) {
      const name = o && String(o.name || '').trim();
      const emoji = o && o.emoji ? String(o.emoji).trim() : '';
      if (name && emoji) map.set(Tags.keywordKey(name), emoji);
    }
    return map;
  },

  /**
   * Rename a tag as one workflow (CAND-01). The pure Tags.rename loop is
   * only the bookmark step; what a rename *means* — activeTag, tagOrder,
   * expandedTags, and the tagKeywords registry entry — lives here, so the
   * two callers (rename and delete) cannot drift apart again (#18).
   * Pure: no DOM, no Vue, no I/O. Persistence / toast stay with the caller.
   * @param {{ bookmarks: Array, meta: { tagOrder: string[], tagKeywords: Array }, activeTag: string, expandedTags: Object }} state
   *        mutated in place, except activeTag (a scalar — returned instead)
   * @param {string} oldTag exact tag string to rename
   * @param {string} newTag new name (caller-trimmed, non-empty)
   * @param {{ keywords: string|string[], emoji: string }} [settings]
   *        the tag-settings form values, already coerced (emoji already
   *        grapheme-truncated by the caller); omit to carry the old entry
   * @returns {{ changed: number, activeTag: string, merged: boolean, settingsKept: boolean }}
   *          changed = bookmarks whose tags changed; merged = newTag already
   *          existed as a tag; settingsKept = a tagKeywords entry survives
   *          under newTag
   */
  renameTag(state, oldTag, newTag, settings) {
    const list = state.bookmarks;
    const meta = state.meta || (state.meta = {});
    if (!Array.isArray(meta.tagOrder)) meta.tagOrder = [];
    if (!Array.isArray(meta.tagKeywords)) meta.tagKeywords = [];
    const expanded = state.expandedTags || (state.expandedTags = {});
    const merged = newTag !== oldTag && (
      list.some(bm => (bm.tags || []).includes(newTag)) ||
      meta.tagKeywords.some(o => o.name === newTag) ||
      meta.tagOrder.includes(newTag)
    );
    let changed = 0;
    let activeTag = state.activeTag;
    if (oldTag !== newTag) {
      changed = Tags.rename(list, oldTag, newTag);
      if (activeTag === oldTag) activeTag = newTag;
      // tagOrder holds top-level names: swap the renamed tag's entry in
      // place so its custom position survives (#18). Renaming onto a name
      // already in the list drops the old entry instead of duplicating it.
      // A nested tag's root segment does not change, so it needs nothing —
      // hence the exact match, not rootOf, here.
      const order = meta.tagOrder;
      const oi = order.indexOf(oldTag);
      if (oi >= 0) {
        if (order.includes(newTag)) order.splice(oi, 1);
        else order.splice(oi, 1, newTag);
      }
      // expandedTags is keyed by tag string: carry the expansion state
      // over to the new name, OR-merged so an already-expanded target
      // is not collapsed by the rename.
      if (Object.prototype.hasOwnProperty.call(expanded, oldTag)) {
        expanded[newTag] = expanded[oldTag] || !!expanded[newTag];
        delete expanded[oldTag];
      }
    }
    // Persist (or drop / carry) this tag's settings entry, keyed by the
    // new name. With form settings, the form's values win, placed at the
    // original entry's position; a pre-existing new-name entry is removed
    // so at most one entry per name survives. Without settings, the old
    // entry is carried to the new name unless a target entry already exists.
    const kwList = meta.tagKeywords;
    const idxOld = kwList.findIndex(o => o.name === oldTag);
    const idxNew = newTag !== oldTag ? kwList.findIndex(o => o.name === newTag) : -1;
    let settingsKept = false;
    if (settings) {
      const keywords = window.BookmarkUtils.toList(settings.keywords);
      const emoji = settings.emoji ? String(settings.emoji).trim() : '';
      if (keywords.length || emoji) {
        const entry = { name: newTag, keywords, emoji };
        if (idxNew >= 0 && idxNew !== idxOld) kwList.splice(idxNew, 1);
        const idx = kwList.findIndex(o => o.name === oldTag);
        if (idx >= 0) kwList.splice(idx, 1, entry);
        else kwList.push(entry);
        settingsKept = true;
      } else {
        if (idxOld >= 0) kwList.splice(idxOld, 1);
        settingsKept = idxNew >= 0;
      }
    } else if (oldTag !== newTag) {
      if (idxOld >= 0) {
        if (idxNew >= 0) kwList.splice(idxOld, 1);
        else kwList[idxOld].name = newTag;
        settingsKept = true;
      } else {
        settingsKept = idxNew >= 0;
      }
    } else {
      settingsKept = idxOld >= 0;
    }
    return { changed, activeTag, merged, settingsKept };
  },

  /**
   * Delete (unassign) a tag as one workflow (CAND-01): the symmetric
   * counterpart of renameTag. Clears every reference — bookmarks,
   * tagOrder, expandedTags, tagKeywords, and activeTag — which the old
   * deleteTagSettings omitted for the last three.
   * @param {{ bookmarks: Array, meta: { tagOrder: string[], tagKeywords: Array }, activeTag: string, expandedTags: Object }} state
   * @param {string} tag exact tag string to delete
   * @returns {{ changed: number, activeTag: string, settingsRemoved: boolean }}
   */
  deleteTag(state, tag) {
    const list = state.bookmarks;
    const meta = state.meta || (state.meta = {});
    if (!Array.isArray(meta.tagOrder)) meta.tagOrder = [];
    if (!Array.isArray(meta.tagKeywords)) meta.tagKeywords = [];
    const expanded = state.expandedTags || (state.expandedTags = {});
    const changed = Tags.rename(list, tag, '');
    let activeTag = state.activeTag;
    if (activeTag === tag) activeTag = '';
    const order = meta.tagOrder;
    const oi = order.indexOf(tag);
    if (oi >= 0) order.splice(oi, 1);
    if (Object.prototype.hasOwnProperty.call(expanded, tag)) delete expanded[tag];
    const kwList = meta.tagKeywords;
    const idx = kwList.findIndex(o => o.name === tag);
    const settingsRemoved = idx >= 0;
    if (settingsRemoved) kwList.splice(idx, 1);
    return { changed, activeTag, settingsRemoved };
  },

    /**
     * Reorder the top-level tag order array by moving `from` to the position of `to`.
     * Pure: returns a new array on a valid move, the same reference on a no-op.
     * @param {string[]} order  current top-level tag order
     * @param {string} from     tag to move
     * @param {string} to       tag to place `from` adjacent to
     * @returns {string[]} new order, or the same array if no-op
     */
    reorder(order, from, to) {
      const i = order.indexOf(from);
      const j = order.indexOf(to);
      if (i < 0 || j < 0 || i === j) return order;
      const next = order.slice();
      next.splice(i, 1);
      next.splice(i < j ? j - 1 : j, 0, from);
      return next;
    }
  };
