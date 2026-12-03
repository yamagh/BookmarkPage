/**
 * SideEffects — the app's I/O boundary: the single module that touches the
 * browser. Navigation, clipboard, file download, and theme + bookmark
 * persistence all live here. Depends on window.ToastUtils and
 * window.BookmarkUtils, both defined above.
 *
 *   navigate(bm)              URL navigation; `%s` templates prompt for a term
 *   copyText(text, label)     write text to the clipboard; execCommand fallback
 *   downloadFile(name,data,mime)  write content to a downloadable file
 *   readFileText(file, ok, err)   read a user-picked file as text (import)
 *   getTheme() / setTheme()   read/write the light|dark theme, mirror data-theme
 *   loadBookmarks(src) / saveBookmarks(list, meta)  localStorage 'bookmarks'
 *                         (and 'meta'), falling back to the file's globals
 * */
window.SideEffects = {
   // URL navigation. A `%s` in the URL means "prompt for a search term first."
   // The URL is normalized first (BookmarkUtils.normalizeUrl) so a stored
   // scheme-less URL ("example.com") goes to https://example.com instead of
   // resolving relative to bookmarks.html.
  navigate(bm) {
    const url = window.BookmarkUtils.normalizeUrl(bm.url);
    if (url.includes('%s')) {
      const value = prompt('Enter search term:', '');
      if (value) window.location.href = url.replace('%s', encodeURIComponent(value));
     } else {
      window.location.href = url;
     }
   },

// Clipboard write: navigator.clipboard → execCommand fallback.
  // Owns the textarea dance so no caller must know it exists.
  copyText(text, label = 'Copied') {
    const toast = (msg) => window.ToastUtils.toast(msg);
    const fallback = () => {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      toast(label);
    };
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(() => toast(label)).catch(fallback);
    } else {
      fallback();
    }
  },

   // File download: a Blob + a temporary <a download>. Best-effort, toast-notified.
  downloadFile(filename, content, mime) {
    try {
      const blob = new Blob([content], { type: mime || 'text/plain' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      window.ToastUtils.toast(`Downloaded ${filename}`);
     } catch (e) {
      window.ToastUtils.toast('Download failed');
     }
   },

   // File read: the import path. A user-picked File via FileReader — the
   // only way to read a local file under file:// (fetch is unavailable).
   // Callback style, matching the clipboard path's promise callbacks.
  readFileText(file) {
    // Promise-shaped, matching the clipboard path. Rejects on read failure.
    return new Promise((resolve, reject) => {
      try {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(reader.error || new Error('read failed'));
        reader.readAsText(file);
      } catch (e) {
        reject(e);
      }
    });
   },

   // Confirmation: the one place user confirmation lives (delete / reset).
  // Navigation's prompt() for %s stays in navigate(); this owns the yes/no.
  confirm(message) {
    try {
      return window.confirm(message);
    } catch (e) {
      return false;
    }
  },

  // Theme persistence: localStorage 'theme' + mirror to <html data-theme>.
  getTheme() {
    try {
      return localStorage.getItem('theme') ||
         (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
     } catch (e) {
      return 'light';
     }
   },
  setTheme(theme) {
    try {
      localStorage.setItem('theme', theme);
      document.documentElement.setAttribute('data-theme', theme);
     } catch (e) {
       /* ignore storage errors */
     }
   },

   // Bookmark persistence: localStorage 'bookmarks'; when nothing is stored,
   // fall back to the file's global `bookmarks` array.
  loadBookmarks(source) {
    let data = source;
    try {
      const raw = localStorage.getItem('bookmarks');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) data = parsed;
       }
     } catch (e) {
       /* fall back to the file source */
     }
    return window.BookmarkUtils.normalizeBookmarks(
      window.BookmarkUtils.cloneBookmarks(data)
     );
   },
  saveBookmarks(list, meta) {
    try {
      localStorage.setItem('bookmarks', JSON.stringify(list));
    } catch (e) {
      /* ignore storage errors */
    }
    if (meta) {
      try {
        localStorage.setItem('meta', JSON.stringify(meta));
      } catch (e) {
        /* ignore storage errors */
      }
    }
  },

  // Meta persistence: localStorage 'meta', falling back to the file's `meta`
  // (emitted as a const by serializeBookmarks), passed explicitly like
  // loadBookmarks' source. Always returns
  // { tagOrder, tagKeywords, showOtherTags: boolean }.
  loadMeta(source) {
     // Prefer stored meta (localStorage), then the file's global `meta`, then
     // an empty meta. tagKeywords is normalized so old stored data round-trips.
    let raw;
    try {
      const stored = localStorage.getItem('meta');
      if (stored) raw = JSON.parse(stored);
     } catch (e) { /* fall back to the file source */ }
    if (!(raw && typeof raw === 'object')) {
      raw = (source && typeof source === 'object') ? source : null;
     }
    return {
      tagOrder: Array.isArray(raw && raw.tagOrder) ? raw.tagOrder.slice() : [],
      tagKeywords: window.BookmarkUtils.normalizeTagKeywords(raw ? raw.tagKeywords : []),
      showOtherTags: !!(raw && raw.showOtherTags)
    };
   }
};
