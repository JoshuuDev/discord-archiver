/**
 * Shared IP → range matching for analytics classification (crawler IP ranges,
 * network type). Pure and dependency-free. BigInt-backed so IPv6 works.
 *
 * GOTCHA: this repo's tsconfig targets < ES2020, so BigInt LITERALS (0n, 1n)
 * are compile errors (TS2737) — always use the BigInt(...) constructor.
 */

export interface IpRange {
  /** Inclusive start of the range (numeric form of an IPv4/IPv6 address). */
  start: bigint;
  /** Inclusive end of the range. */
  end: bigint;
}

/** Numeric form of an IPv4 address (big-endian uint32 as a number). */
export function ipv4ToInt(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let n = 0;
  for (const p of parts) {
    const b = Number(p);
    if (!Number.isInteger(b) || b < 0 || b > 255) return null;
    n = n * 256 + b;
  }
  return n >>> 0;
}

/** Numeric form of an IPv6 address (128-bit BigInt). */
export function ipv6ToBigInt(ip: string): bigint | null {
  const m = ip.match(/^([0-9a-f:]+)(?:%[0-9a-z]+)?$/i);
  if (!m) return null;
  let v = m[1].toLowerCase();
  if (v === "::") return BigInt(0);
  const dbl = v.indexOf("::");
  if (dbl !== -1) {
    const left = dbl === 0 ? [] : v.slice(0, dbl).split(":");
    const right = dbl === v.length - 2 ? [] : v.slice(dbl + 2).split(":");
    const missing = 8 - left.length - right.length;
    if (missing < 1) return null;
    v = [...left, ...Array(missing).fill("0"), ...right].join(":");
  }
  const parts = v.split(":");
  if (parts.length !== 8) return null;
  let n = BigInt(0);
  for (const p of parts) {
    if (!/^[0-9a-f]{1,4}$/.test(p)) return null;
    n = (n << BigInt(16)) + BigInt(parseInt(p, 16));
  }
  return n;
}

/** Numeric form of any IP (IPv4 → BigInt(uint32), IPv6 → 128-bit BigInt). */
export function ipToBigInt(ip: string): bigint | null {
  if (ip.includes(":")) return ipv6ToBigInt(ip);
  const v4 = ipv4ToInt(ip);
  return v4 === null ? null : BigInt(v4);
}

/** CIDR block → inclusive start/end range; null on malformed input. */
export function cidrToRange(cidr: string): IpRange | null {
  const slash = cidr.indexOf("/");
  if (slash === -1) return null;
  const ip = cidr.slice(0, slash);
  const bitsStr = cidr.slice(slash + 1);
  const bits = Number(bitsStr);
  const base = ipToBigInt(ip);
  const maxBits = ip.includes(":") ? 128 : 32;
  if (base === null || !Number.isInteger(bits) || bits < 0 || bits > maxBits) return null;
  if (bits === 0) return { start: BigInt(0), end: (BigInt(1) << BigInt(maxBits)) - BigInt(1) };
  const hostBits = BigInt(maxBits - bits);
  const end = base | ((BigInt(1) << hostBits) - BigInt(1));
  return { start: base, end };
}

/** Inclusive start/end pair given as two IP strings (e.g. from a CSV range). */
export function ipRangeToRange(startIp: string, endIp: string): IpRange | null {
  const start = ipToBigInt(startIp);
  const end = ipToBigInt(endIp);
  if (start === null || end === null || end < start) return null;
  return { start, end };
}

export interface CompileEntry {
  /** Label returned when an IP matches one of this entry's ranges. */
  name: string;
  /** CIDR blocks ("1.2.3.0/24", IPv4 and/or IPv6). */
  cidrs?: string[];
  /** Explicit start/end ranges. */
  ranges?: IpRange[];
}

export interface CompiledRanges {
  v4: (IpRange & { name: string })[];
  v6: (IpRange & { name: string })[];
}

/** Compile entries into flat IPv4/IPv6 range lists, preserving entry order (first match wins). */
export function compileRanges(entries: CompileEntry[]): CompiledRanges {
  const v4: (IpRange & { name: string })[] = [];
  const v6: (IpRange & { name: string })[] = [];
  for (const entry of entries) {
    for (const cidr of entry.cidrs ?? []) {
      const r = cidrToRange(cidr);
      if (!r) continue;
      (cidr.includes(":") ? v6 : v4).push({ name: entry.name, ...r });
    }
    for (const r of entry.ranges ?? []) {
      // A range's family is decided by its numeric size (v4 < 2^32).
      (r.end < (BigInt(1) << BigInt(32)) ? v4 : v6).push({ name: entry.name, ...r });
    }
  }
  return { v4, v6 };
}

/** First matching range's name for `ip`, or null. Linear scan — fine for a few thousand ranges. */
export function matchIp(
  ip: string | null | undefined,
  compiled: CompiledRanges
): string | null {
  if (!ip) return null;
  if (ip.includes(":")) {
    const n = ipv6ToBigInt(ip);
    if (n === null) return null;
    for (const r of compiled.v6) if (n >= r.start && n <= r.end) return r.name;
    return null;
  }
  const n = ipv4ToInt(ip);
  if (n === null) return null;
  const b = BigInt(n);
  for (const r of compiled.v4) if (b >= r.start && b <= r.end) return r.name;
  return null;
}
