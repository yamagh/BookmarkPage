/**
 * OverlayManager — the overlay identity + lifecycle registry (CAND-02).
 *
 * Pure: no DOM, no Vue, no I/O. Centralizes the overlay names so
 * Keyboard.isModalOpen and the component's open / toggle / close calls
 * stay in sync without duplicating the list, and without string literals
 * scattered through the component and the template.
 *
 *   names             → frozen list of every overlay name (incl. 'help')
 *   blocking          → frozen list of overlay names that suppress keyboard
 *   isBlocking(name)  → true when the overlay suppresses global shortcuts
 *   isKnown(name)     → true when the name is a real overlay
 *   open(current, name) → name when known, otherwise the current overlay
 *   close()           → null (no overlay open)
 *   toggle(cur, name) → open if not already active, close if it is
 *
 * Overlay payloads (editing / tagSettings / codeViewText / importDraft)
 * stay in the Vue component's data() — this module owns identity and
 * lifecycle only, not state.
 */
window.OverlayManager = {

  /** Every overlay name. 'help' belongs here: it suppresses shortcuts too. */
  names: Object.freeze(['editor', 'settings', 'code', 'help', 'menu', 'import']),

  /** Overlays that suppress global keyboard shortcuts. */
  blocking: Object.freeze(['editor', 'settings', 'code', 'help', 'menu', 'import']),

  /** @returns {boolean} true when the name is a real overlay. */
  isKnown(name) {
    return OverlayManager.names.includes(name);
  },

  /** @returns {boolean} true when the named overlay suppresses global shortcuts. */
  isBlocking(name) {
    return OverlayManager.blocking.includes(name);
  },

  /**
   * Open an overlay by identity. Unknown names are refused (the current
   * overlay is kept) so a typo cannot open a nonexistent overlay.
   * @param {string|null} current  the active overlay name, or null
   * @param {string} name          the overlay to open
   * @returns {string|null}        the resulting overlay name
   */
  open(current, name) {
    return OverlayManager.isKnown(name) ? name : current;
  },

  /** Close whatever overlay is open. @returns {null} */
  close() {
    return null;
  },

  /**
   * Toggle an overlay by identity: open when it's not already active,
   * close when it is.
   * @param {string|null} current  the active overlay name, or null
   * @param {string} name          the overlay to toggle
   * @returns {string|null}        the resulting overlay name (or null for closed)
   */
  toggle(current, name) {
    return current === name ? null : name;
  }
};
