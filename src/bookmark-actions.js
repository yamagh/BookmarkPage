/**
 * BookmarkActions — the mutation seam (CAND-10).
 *
 * One module owns "mutate, persist, notify": every caller that changes the
 * bookmark list or meta crosses this seam instead of repeating
 * SideEffects.saveBookmarks + ToastUtils.toast by hand. The caller supplies
 * intent (the list/meta snapshot and an optional toast message); the seam
 * owns the pairing so a missed save or a missed toast is impossible by
 * construction.
 *
 * Pure composition of SideEffects + ToastUtils: no DOM, no Vue, no I/O of
 * its own. Depends on window.SideEffects and window.ToastUtils, defined
 * above.
 */
window.BookmarkActions = {
  /**
   * Persist a list/meta snapshot and optionally toast a confirmation.
   * @param {Array} list   the bookmark list (persisted to localStorage)
   * @param {Object} meta  the meta snapshot (persisted to localStorage)
   * @param {string} [toast]  optional confirmation message; omit to stay silent
   */
  commit(list, meta, toast) {
    window.SideEffects.saveBookmarks(list, meta);
    if (toast) window.ToastUtils.toast(toast);
  }
};
