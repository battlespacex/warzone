const segments = new Map([
  [":year", /^\d{4}$/],
  [":month", /^(?:0[1-9]|1[0-2])$/],
  [":day", /^(?:0[1-9]|[12]\d|3[01])$/],
  [":id", /^\d+$/],
  [":slug", /^[a-z0-9]+(?:-[a-z0-9]+)*$/i],
  [":html-slug", /^[a-z0-9]+(?:-[a-z0-9]+)*\.html$/i],
  [":encoded-slug", /^(?:[a-z0-9-]|%[0-9a-f]{2})+$/i],
  [":statcan-day", /^\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])$/],
  [":statcan-daily-release", /^dq\d{6}[a-z]-eng\.htm$/],
  [":wto-news-year", /^news\d{2}_e$/],
  [":wto-news-file", /^[a-z0-9][a-z0-9_-]*_e\.htm$/],
  [":ec-press-release", /^(?:ip|statement|ac)_[0-9]{2}_[0-9]+$/],
  [":allafrica-article", /^\d{10,14}\.html$/],
]);
const literal = /^[a-z0-9]+(?:[-_][a-z0-9]+)*$/;
const absoluteOrigin = /^https:\/\/(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/;
const literalPath = /^(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)+$/;

export function readContextArticlePolicy(source) {
  const policy = source.context_article_policy;
  if (typeof policy?.origin !== "string" || !absoluteOrigin.test(policy.origin) ||
      (policy.feedOrigin !== undefined && !absoluteOrigin.test(policy.feedOrigin)) ||
      !Array.isArray(policy.paths) || !policy.paths.length ||
      (policy.stripPrefix !== undefined && !literalPath.test(policy.stripPrefix))) return null;
  let feed;
  try { feed = new URL(source.url); } catch { return null; }
  if (feed.origin !== (policy.feedOrigin || policy.origin) || feed.username || feed.password) return null;
  const paths = policy.paths.map(path => typeof path === "string" && path.startsWith("/") ? path.slice(1).split("/") : []);
  if (!paths.every(parts => parts.length >= 2 && (literal.test(parts[0]) || parts[0] === ":year") &&
      parts.every(part => segments.has(part) || literal.test(part)))) return null;
  return { ...policy, feed, paths };
}

export function contextArticleUrl(value, policy) {
  if (typeof value !== "string") return null;
  const input = value.trim();
  const rawPath = input.split(/[?#]/, 1)[0];
  if (!rawPath || /[\\\x00-\x20\x7f]/.test(input) ||
      /%(?:00|2e|2f|5c|25)|(?:^|\/)\.{1,2}(?:\/|$)/i.test(rawPath)) return null;
  let url;
  try { url = new URL(input, policy.feed); } catch { return null; }
  if (url.origin !== policy.origin || url.username || url.password) return null;
  let path = url.pathname.replace(/\/$/, "");
  if (policy.stripPrefix && path.startsWith(policy.stripPrefix + "/")) path = path.slice(policy.stripPrefix.length);
  const parts = path.slice(1).split("/");
  const allowed = policy.paths.some(rule => rule.length === parts.length &&
    rule.every((part, index) => segments.has(part) ? segments.get(part).test(parts[index]) : part === parts[index]));
  return allowed ? policy.origin + path + (policy.trailingSlash ? "/" : "") : null;
}
