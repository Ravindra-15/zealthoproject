/**
 * Server-side clean-up of admin rich text (broadcast message body) before it
 * is stored or emailed. The admin page already cleans it with DOMPurify, but
 * a request can be sent without the page, so the server repeats it.
 *
 * Allow-list only — the formats the editor produces:
 *   p br strong b em i u s ol ul li blockquote a
 * Every attribute is dropped except a safe href on <a> (http, https, mailto),
 * which always gets target="_blank" rel="noopener noreferrer".
 * <script>/<style>/<iframe>… are removed with their content; comments too;
 * any other tag is removed but its text is kept.
 */

const ALLOWED = new Set(["p", "br", "strong", "b", "em", "i", "u", "s", "ol", "ul", "li", "blockquote", "a"]);
const DROP_WITH_CONTENT = ["script", "style", "iframe", "object", "embed", "noscript", "template", "svg", "math", "textarea", "select", "head", "title"];

const escapeAttr = (s) => String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// decode the entity / whitespace tricks used to hide "javascript:" in hrefs
const normalizeUrl = (raw) =>
  String(raw || "")
    .replace(/&#x([0-9a-f]+);?/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&#(\d+);?/g, (_, d) => String.fromCharCode(parseInt(d, 10)))
    .replace(/&colon;/gi, ":")
    .replace(/&tab;|&newline;/gi, "")
    .replace(/[\u0000-\u0020\u007f-\u009f]/g, "")
    .trim();

const safeHref = (raw) => {
  const url = normalizeUrl(raw);
  if (!url) return null;
  return /^(https?:\/\/|mailto:)/i.test(url) ? url : null;
};

const hrefFrom = (attrs) => {
  const m = /\bhref\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+))/i.exec(attrs || "");
  return m ? m[2] ?? m[3] ?? m[4] ?? "" : null;
};

const sanitizeRichText = (dirty) => {
  let html = String(dirty ?? "");
  html = html.replace(/<!--[\s\S]*?-->/g, "");
  for (const tag of DROP_WITH_CONTENT) {
    html = html.replace(new RegExp(`<${tag}\\b[\\s\\S]*?<\\/${tag}\\s*>`, "gi"), "");
    html = html.replace(new RegExp(`<${tag}\\b[^>]*>`, "gi"), ""); // unclosed
  }
  // every remaining tag: keep allowed ones without attributes (safe href for <a>)
  html = html.replace(/<\s*(\/?)\s*([a-z][a-z0-9]*)\b([^>]*)>/gi, (_, slash, name, attrs) => {
    const tag = name.toLowerCase();
    if (!ALLOWED.has(tag)) return "";
    if (slash) return tag === "br" ? "" : `</${tag}>`;
    if (tag === "br") return "<br>";
    if (tag === "a") {
      const href = safeHref(hrefFrom(attrs));
      return href ? `<a href="${escapeAttr(href)}" target="_blank" rel="noopener noreferrer">` : "<a>";
    }
    return `<${tag}>`;
  });
  // anything that still looks like the start of a tag is shown as text
  html = html.replace(/<(?=[^>]*$)|<(?![a-z/])/gi, "&lt;");
  return html.trim();
};

module.exports = { sanitizeRichText, safeHref };
