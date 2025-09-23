import 'dotenv/config';
import { jwtVerify, JWTPayload, errors, SignJWT } from 'jose';

export type AuthClaims = JWTPayload & {
  sub?: string;
  scope?: string;          // e.g. "sparkmap:read sparkmap:write"
  permissions?: string[];  // optional style
};

const ISSUER   = process.env.JWT_ISSUER!;
const AUDIENCE = process.env.JWT_AUDIENCE!;
const HS_SECRET = process.env.JWT_HS256_SECRET;

if (!ISSUER || !AUDIENCE) {
  // Fail fast if misconfigured
  // (We allow HS_SECRET to be missing in non-auth test scenarios, but you’ll need it to verify)
  console.warn('[auth] JWT_ISSUER or JWT_AUDIENCE missing');
}

function authErr(details: string) {
  return { code: 16 /* UNAUTHENTICATED */, details }; // grpc-js status.UNAUTHENTICATED
}

export function headerFromMetadata(md: any, key: string): string | undefined {
  try { return md?.get?.(key)?.[0] as string | undefined; } catch { return undefined; }
}

/** Verify a Bearer token using HS256 shared secret */
export async function verifyJwtHS256(authorizationHeader: string): Promise<AuthClaims> {
  if (!authorizationHeader) throw authErr('missing authorization header');

  const m = /^Bearer\s+(.+)$/i.exec(authorizationHeader || '');
  if (!m) throw authErr('invalid authorization header format');
  const token = m[1];

  if (!HS_SECRET || HS_SECRET.length < 32) {
    throw authErr('server missing/weak HS256 secret');
  }

  try {
    const { payload, protectedHeader } = await jwtVerify(
      token,
      new TextEncoder().encode(HS_SECRET),
      { issuer: ISSUER, audience: AUDIENCE }
    );
    if (protectedHeader.alg !== 'HS256') throw authErr('invalid alg');
    return payload as AuthClaims;
  } catch (e: any) {
    if (e instanceof errors.JWTExpired)                         throw authErr('token expired');
    if (e instanceof errors.JWSSignatureVerificationFailed)     throw authErr('bad signature');
    if (e instanceof errors.JWTInvalid)                         throw authErr('invalid token');
    throw authErr(e?.message || 'unauthorized');
  }
}

/** (Dev only) mint HS256 JWTs to test */
export async function signDevJwtHS256(sub: string, extra?: Record<string, any>) {
  if (!HS_SECRET) throw new Error('HS256 secret not configured');
  const enc = new TextEncoder();
  return await new SignJWT({ ...extra })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(sub)
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt()
    .setExpirationTime('30m')
    .sign(enc.encode(HS_SECRET));
}