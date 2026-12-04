/**
 * SSRF-hardened fetch for user-approved public website extraction.
 *  - http/https only, no credentials in URL, default ports only (80/443)
 *  - DNS resolved and every address checked against private / loopback / link-local / metadata ranges
 *  - redirects followed manually (max 5) and re-validated at every hop
 *  - timeout + response size cap
 *  - robots.txt Disallow respected for our user agent / *
 *  - no cookies, no auth, no anti-bot bypass
 */
import dns from "node:dns/promises";
import net from "node:net";

export class UnsafeUrlError extends Error {}

const USER_AGENT = "PEntityIntelligenceEngine/1.0 (+internal research tool; respects robots.txt)";

export function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const p = ip.split(".").map(Number);
    const [a, b] = p;
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true; // link-local + cloud metadata 169.254.169.254
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a === 192 && b === 0 && p[2] === 0) return true;
    if (a === 198 && (b === 18 || b === 19)) return true;
    if (a >= 224) return true; // multicast/reserved/broadcast
    return false;
  }
  if (net.isIPv6(ip)) {
    const v = ip.toLowerCase();
    if (v === "::1" || v === "::") return true;
    if (v.startsWith("fc") || v.startsWith("fd")) return true; // unique local
    if (v.startsWith("fe8") || v.startsWith("fe9") || v.startsWith("fea") || v.startsWith("feb")) return true;
    if (v.startsWith("ff")) return true;
    const mapped = v.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateIp(mapped[1]);
    return false;
  }
  return true;
}

export async function assertPublicUrl(raw: string): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new UnsafeUrlError("Invalid URL.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new UnsafeUrlError("Only http and https URLs are allowed.");
  if (url.username || url.password) throw new UnsafeUrlError("URLs containing credentials are not allowed.");
  if (url.port && url.port !== "80" && url.port !== "443") throw new UnsafeUrlError("Non-standard ports are not allowed.");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal"))
    throw new UnsafeUrlError("Local or internal hostnames are not allowed.");
  if (net.isIP(host)) {
    if (isPrivateIp(host)) throw new UnsafeUrlError("Private, loopback or metadata IP addresses are not allowed.");
    return url;
  }
  let addrs: { address: string }[];
  try {
    addrs = await dns.lookup(host, { all: true });
  } catch {
    throw new UnsafeUrlError(`Could not resolve host ${host}.`);
  }
  if (addrs.length === 0 || addrs.some((a) => isPrivateIp(a.address)))
    throw new UnsafeUrlError("Host resolves to a private or reserved address.");
  return url;
}

async function readCapped(res: Response, maxBytes: number): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new UnsafeUrlError(`Response exceeded ${Math.round(maxBytes / 1024)} KB limit.`);
    }
    chunks.push(value);
  }
  return new TextDecoder("utf-8").decode(Buffer.concat(chunks.map((c) => Buffer.from(c))));
}

/** Our robots.txt product token (the part before "/version"). */
export const ROBOTS_TOKEN = "PEntityIntelligenceEngine";

function robotsPatternMatches(pattern: string, path: string): boolean {
  // RFC 9309: "*" matches any sequence, a trailing "$" anchors the end.
  const anchored = pattern.endsWith("$");
  const body = anchored ? pattern.slice(0, -1) : pattern;
  const re = new RegExp("^" + body.split("*").map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*") + (anchored ? "$" : ""));
  return re.test(path);
}

/**
 * RFC 9309 robots.txt evaluation:
 *  - a group naming our product token (exact, case-insensitive) wins; otherwise the "*" group applies
 *  - consecutive User-agent lines share one group
 *  - longest matching Allow/Disallow rule wins; Allow wins a tie; empty Disallow allows everything
 */
export function robotsTxtAllows(robotsTxt: string, pathAndQuery: string, token = ROBOTS_TOKEN): boolean {
  type Group = { agents: string[]; rules: Array<{ allow: boolean; pattern: string }> };
  const groups: Group[] = [];
  let current: Group | null = null;
  let lastWasAgent = false;
  for (const line of robotsTxt.split(/\r?\n/)) {
    const m = line.replace(/#.*/, "").trim().match(/^([a-z-]+)\s*:\s*(.*)$/i);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const val = m[2].trim();
    if (key === "user-agent") {
      if (!current || !lastWasAgent) groups.push((current = { agents: [], rules: [] }));
      current.agents.push(val.toLowerCase().split("/")[0].trim());
      lastWasAgent = true;
    } else {
      lastWasAgent = false;
      if (current && (key === "allow" || key === "disallow") && val) current.rules.push({ allow: key === "allow", pattern: val });
    }
  }
  const me = token.toLowerCase();
  let applicable = groups.filter((g) => g.agents.includes(me));
  if (applicable.length === 0) applicable = groups.filter((g) => g.agents.includes("*"));
  let best: { allow: boolean; len: number } | null = null;
  for (const r of applicable.flatMap((g) => g.rules)) {
    if (!robotsPatternMatches(r.pattern, pathAndQuery)) continue;
    const len = r.pattern.length;
    if (!best || len > best.len || (len === best.len && r.allow)) best = { allow: r.allow, len };
  }
  return best ? best.allow : true;
}

async function robotsAllows(url: URL, timeoutMs: number): Promise<boolean> {
  try {
    const robotsUrl = new URL("/robots.txt", url.origin);
    await assertPublicUrl(robotsUrl.toString());
    const res = await fetch(robotsUrl, { redirect: "manual", signal: AbortSignal.timeout(timeoutMs), headers: { "user-agent": USER_AGENT } });
    if (!res.ok) return true;
    const text = await readCapped(res, 512 * 1024);
    return robotsTxtAllows(text, url.pathname + url.search);
  } catch {
    return true;
  }
}

export interface SafeFetchResult {
  finalUrl: string;
  status: number;
  contentType: string;
  body: string;
}

export async function safeFetchText(raw: string, opts: { timeoutMs?: number; maxBytes?: number; maxRedirects?: number } = {}): Promise<SafeFetchResult> {
  const timeoutMs = opts.timeoutMs ?? 10000;
  const maxBytes = opts.maxBytes ?? 2 * 1024 * 1024;
  const maxRedirects = opts.maxRedirects ?? 5;
  let url = await assertPublicUrl(raw);
  if (!(await robotsAllows(url, timeoutMs))) throw new UnsafeUrlError("This website's robots.txt asks tools not to read this page. Open it in your browser, copy the text and add it below as a pasted document instead.");
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const res = await fetch(url, {
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
      headers: { "user-agent": USER_AGENT, accept: "text/html,text/plain;q=0.9,*/*;q=0.1" },
    });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      if (!loc) throw new UnsafeUrlError("Redirect without location.");
      url = await assertPublicUrl(new URL(loc, url).toString());
      continue;
    }
    if (res.status === 401 || res.status === 403) throw new UnsafeUrlError(`Access restricted (HTTP ${res.status}). Authentication and anti-bot protections are not bypassed - paste the content manually instead.`);
    if (!res.ok) throw new UnsafeUrlError(`HTTP ${res.status} fetching ${url.toString()}`);
    const contentType = res.headers.get("content-type") ?? "";
    if (!/text\/html|text\/plain|application\/xhtml/i.test(contentType)) throw new UnsafeUrlError(`Unsupported content type: ${contentType || "unknown"}`);
    const body = await readCapped(res, maxBytes);
    return { finalUrl: url.toString(), status: res.status, contentType, body };
  }
  throw new UnsafeUrlError("Too many redirects.");
}

/** Very small HTML -> readable text converter (no script/style, collapses whitespace). */
function decodeNumericEntities(s: string): string {
  const safe = (n: number) => (n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : " ");
  return s.replace(/&#x([0-9a-f]+);/gi, (_, h) => safe(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => safe(parseInt(d, 10)));
}

export function htmlToText(html: string): { title: string; text: string } {
  const title = decodeNumericEntities((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim());
  const text = decodeNumericEntities(html
    .replace(/<(head|script|style|noscript|svg|iframe|template)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<title[\s\S]*?<\/title>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section|\/article)[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim());
  return { title, text: text.slice(0, 60000) };
}
