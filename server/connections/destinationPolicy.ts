import dns from 'node:dns/promises';
import net from 'node:net';
import { AppError } from '../core/errors.ts';
import type { AppDbExecutor } from '../db/database.ts';

export interface ValidatedDestination {
  host: string;
  port: number;
  pinnedAddress: string;
  family: 4 | 6;
}

const DEFAULT_PORTS: Record<'postgresql' | 'mysql' | 'mssql', number> = {
  postgresql: 5432,
  mysql: 3306,
  mssql: 1433,
};

const BLOCKED_SERVICE_PORTS = new Set([22, 23, 25, 53, 80, 110, 143, 389, 443, 445, 6379, 27017]);

function ipv4ToInt(ip: string): number {
  const parts = ip.split('.').map(Number);
  return (((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3]) >>> 0;
}

function inCidr4(ip: string, network: string, prefix: number): boolean {
  const ipInt = ipv4ToInt(ip);
  const netInt = ipv4ToInt(network);
  const mask = prefix === 0 ? 0 : (~0 << (32 - prefix)) >>> 0;
  return (ipInt & mask) === (netInt & mask);
}

export function isDisallowedIp(rawIp: string): string | null {
  let ip = rawIp.trim().toLowerCase();

  // Handle IPv4-mapped IPv6 addresses like ::ffff:127.0.0.1
  if (ip.startsWith('::ffff:')) {
    ip = ip.slice(7);
  }

  if (net.isIPv4(ip)) {
    if (inCidr4(ip, '127.0.0.0', 8)) return 'loopback';
    if (inCidr4(ip, '10.0.0.0', 8)) return 'private_rfc1918';
    if (inCidr4(ip, '172.16.0.0', 12)) return 'private_rfc1918';
    if (inCidr4(ip, '192.168.0.0', 16)) return 'private_rfc1918';
    if (inCidr4(ip, '169.254.0.0', 16)) return 'link_local_metadata';
    if (inCidr4(ip, '100.64.0.0', 10)) return 'cgnat';
    if (inCidr4(ip, '0.0.0.0', 8)) return 'unspecified';
    if (inCidr4(ip, '224.0.0.0', 4)) return 'multicast';
    if (ip === '255.255.255.255') return 'broadcast';
    return null;
  }

  if (net.isIPv6(ip)) {
    if (ip === '::1' || ip === '0:0:0:0:0:0:0:1') return 'loopback_v6';
    if (ip === '::' || ip === '0:0:0:0:0:0:0:0') return 'unspecified_v6';
    if (ip.startsWith('fe80:')) return 'link_local_v6';
    if (ip.startsWith('fc') || ip.startsWith('fd')) return 'unique_local_v6';
    if (ip.startsWith('ff')) return 'multicast_v6';
    return null;
  }

  return 'invalid_ip';
}

/**
 * Normalize encoded IPv4 forms (decimal 2130706433, hex 0x7f.0.0.1, octal 0177.0.0.1)
 * before DNS lookup to block encoded SSRF bypasses (NFR-045).
 */
export function normalizePotentialEncodedIp(host: string): string | null {
  try {
    const parsed = new URL(`http://${host}`);
    const hostname = parsed.hostname.replace(/^\[|\]$/g, '');
    if (net.isIP(hostname)) return hostname;
  } catch {
    // Ignore parse error; handled below
  }
  return null;
}

export async function isHostAllowlisted(db: AppDbExecutor, host: string): Promise<boolean> {
  const rows = await db.all<{ host_pattern: string }>(
    'SELECT host_pattern FROM destination_allowlist'
  );
  const lower = host.toLowerCase();
  return rows.some((r) => {
    const pat = r.host_pattern.toLowerCase();
    if (pat === lower) return true;
    if (pat.startsWith('*.')) {
      const suffix = pat.slice(1);
      return lower.endsWith(suffix);
    }
    return false;
  });
}

export async function validateDatabaseDestination(
  db: AppDbExecutor,
  params: {
    dbType: 'postgresql' | 'mysql' | 'mssql';
    host: string;
    port?: number;
  },
  lookupFn: (hostname: string) => Promise<Array<{ address: string; family: number }>> = (h) =>
    dns.lookup(h, { all: true })
): Promise<ValidatedDestination> {
  const host = (params.host || '').trim();

  // FR-106: reject URL schemes, slashes, whitespace, @ userinfo, query strings
  if (
    !host ||
    host.length > 253 ||
    /[:/\s@?#\\]/.test(host) ||
    host.includes('://')
  ) {
    throw new AppError({
      code: 'policy.destination_blocked',
      field: 'host',
      message: 'Provide a valid hostname or IP address without URL schemes or credentials.',
      statusCode: 403,
    });
  }

  const port = params.port && params.port > 0 ? params.port : DEFAULT_PORTS[params.dbType];
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new AppError({
      code: 'validation.invalid_field',
      field: 'port',
      message: 'Port must be between 1 and 65535.',
      statusCode: 400,
    });
  }

  const allowlisted = await isHostAllowlisted(db, host);

  if (!allowlisted && BLOCKED_SERVICE_PORTS.has(port)) {
    throw new AppError({
      code: 'policy.destination_blocked',
      field: 'port',
      message: `Port ${port} is not permitted for database connections.`,
      statusCode: 403,
    });
  }

  const lowerHost = host.toLowerCase();
  if (
    !allowlisted &&
    (lowerHost === 'localhost' ||
      lowerHost.endsWith('.localhost') ||
      lowerHost.endsWith('.local') ||
      lowerHost.endsWith('.internal'))
  ) {
    throw new AppError({
      code: 'policy.destination_blocked',
      field: 'host',
      message: 'Connections to local or internal hostnames are blocked by destination policy.',
      statusCode: 403,
    });
  }

  // Check literal or encoded IP forms (hex/octal/decimal)
  const encodedIp = normalizePotentialEncodedIp(host);
  if (encodedIp) {
    const reason = isDisallowedIp(encodedIp);
    if (reason && !allowlisted) {
      throw new AppError({
        code: 'policy.destination_blocked',
        field: 'host',
        message: `Destination IP blocked by security policy (${reason}).`,
        statusCode: 403,
      });
    }
    return {
      host,
      port,
      pinnedAddress: encodedIp,
      family: net.isIPv6(encodedIp) ? 6 : 4,
    };
  }

  // DNS resolve all records and verify none point to disallowed ranges (FR-105, FR-107)
  let records: Array<{ address: string; family: number }>;
  try {
    records = await lookupFn(host);
  } catch {
    throw new AppError({
      code: 'db.connection_failed',
      field: 'host',
      message: 'Database hostname could not be resolved.',
      statusCode: 502,
      retryable: true,
    });
  }

  if (!records || records.length === 0) {
    throw new AppError({
      code: 'db.connection_failed',
      field: 'host',
      message: 'Database hostname resolved to no addresses.',
      statusCode: 502,
    });
  }

  for (const rec of records) {
    const reason = isDisallowedIp(rec.address);
    if (reason && !allowlisted) {
      throw new AppError({
        code: 'policy.destination_blocked',
        field: 'host',
        message: `Resolved destination address is blocked by network policy (${reason}).`,
        statusCode: 403,
      });
    }
  }

  return {
    host,
    port,
    pinnedAddress: records[0].address,
    family: records[0].family === 6 ? 6 : 4,
  };
}
