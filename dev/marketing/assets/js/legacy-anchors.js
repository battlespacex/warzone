import legacyAnchors from '../../config/legacy-anchors.json';
// Preserve bookmarks and shared module links after moving content to dedicated pages.
function followLegacyAnchor() {
  const path = location.pathname.replace(/\/?$/, '/');
  let id;
  try { id = decodeURIComponent(location.hash.slice(1)); } catch { return; }
  if (!id || document.getElementById(id)) return;
  const group = legacyAnchors[path];
  if (!group || !Object.prototype.hasOwnProperty.call(group, id)) return;
  const target = new URL(group[id], location.origin);
  target.search = location.search;
  location.replace(target.href);
}
followLegacyAnchor();
window.addEventListener('hashchange', followLegacyAnchor);
