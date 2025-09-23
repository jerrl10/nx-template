import { Server, ServerCredentials, status, StatusObject } from '@grpc/grpc-js';
import { verifyJwtHS256, headerFromMetadata, AuthClaims } from './auth';
import {
  SparkmapServiceService,
  SparkmapServiceServer
} from '@proto/sparkmap';
import { prisma } from '@db/prisma/client';
import { openNeo4jSession } from '@db/prisma/driver';
import neo4j from 'neo4j-driver';
import { logger } from './logger';
import crypto from 'node:crypto';

// Promise that resolves when the client cancels (deadline exceeded or manual cancel)
function onCancel(call: any): Promise<void> {
  return new Promise<void>((resolve) => {
    // grpc-js emits 'cancelled' when client deadline exceeds or client cancels
    call.on?.('cancelled', () => resolve());
  });
}

// race a handler task against cancellation signal
async function raceWithCancel<T>(call: any, task: Promise<T>): Promise<T> {
  const cancelP = onCancel(call);
  return (await Promise.race([task, cancelP.then(() => { throw { code: status.CANCELLED, details: 'client cancelled' }; })])) as T;
}

async function requireAuth(call: any): Promise<AuthClaims> {
  const raw = headerFromMetadata(call.metadata, 'authorization') ?? '';
  const claims = await verifyJwtHS256(raw);
  // Example authorization hook (uncomment if you want scope checks):
  // const scopes = (claims.scope || '').split(' ').filter(Boolean);
  // if (!scopes.includes('sparkmap:read')) throw { code: status.PERMISSION_DENIED, details: 'insufficient_scope' } as StatusObject;
  return claims;
}

function toGrpcError(e: any, fallback = status.INTERNAL): StatusObject {
  if (e && typeof e.code === 'number') return e as StatusObject;
  return { code: fallback, details: e?.message ?? 'internal error' } as any;
}

function getHeader(md: any, key: string): string | undefined {
  try { return md?.get?.(key)?.[0] as string | undefined; } catch { return undefined; }
}

function getRequestId(call: any): string {
  return getHeader(call.metadata, 'x-request-id') || crypto.randomUUID();
}

function peerOf(call: any): string | undefined {
  try { return call.getPeer?.(); } catch { return undefined; }
}

// Wrap handler with timing + structured logging
function wrap<T extends Function>(name: string, fn: T): T {
  return (async function wrapped(this: any, ...args: any[]) {
    const call = args[0]; // (call, callback) or (call)
    const reqId = getRequestId(call);
    const peer = peerOf(call);

    const start = Date.now();
    logger.info({ msg: 'grpc.request', method: name, reqId, peer });

    try {
      return await (fn as any).apply(this, args);
    } catch (err) {
      logger.error({ msg: 'grpc.error', method: name, reqId, err });
      throw err;
    } finally {
      const ms = Date.now() - start;
      logger.info({ msg: 'grpc.response', method: name, reqId, duration_ms: ms });
    }
  }) as any as T;
}

const impl: SparkmapServiceServer = {
  // unary
  getSparkmap: wrap('GetSparkmap', async (call, callback) => {
    try {
      // auth
      const claims = await requireAuth(call);

      const { id } = call.request;
      if (!id) {
        const err: StatusObject = { code: status.INVALID_ARGUMENT, details: 'id is required' } as any;
        return callback(err, undefined);
      }
      // Example: simulate some work you might do (e.g., extra lookups)
      const work = (async () => {
        // If you had multiple awaits, each could be raced or you can race a big Promise.all
        const sparkmap = await prisma.sparkmap.findUnique({ where: { id } });
        if (!sparkmap) {
          throw { code: status.NOT_FOUND, details: 'Sparkmap not found' } as StatusObject;
        }
        return sparkmap;
      })();
    
      const sparkmap = await raceWithCancel(call, work);
      callback(null, { sparkmap });
    } catch (e) {
      callback(toGrpcError(e, status.UNAVAILABLE), undefined);
    }
  }),

  // unary
  createSparkmap: wrap('CreateSparkmap', async (call, callback) => {
    try {
      // auth
      const claims = await requireAuth(call);

      const { title, ownerId } = call.request;
      if (!title || !ownerId) {
        const err: StatusObject = { code: status.INVALID_ARGUMENT, details: 'title and ownerId required' } as any;
        return callback(err, undefined);
      }
      const created = await prisma.sparkmap.create({ data: { title, ownerId } });

      // mirror to Neo4j (same id)
      const session = openNeo4jSession();
      try {
        await session.run('MERGE (s:Sparkmap {id:$id}) SET s.title=$title', {
          id: created.id, title: created.title
        });
      } finally {
        await session.close();
      }

      callback(null, { sparkmap: created });
    } catch (e) {
      callback(toGrpcError(e), undefined);
    }
  }),

  // unary (Neo4j → IDs → Prisma rows)
  relatedSparkmaps: wrap('RelatedSparkmaps', async (call, callback) => {
    try {
      // auth
      const claims = await requireAuth(call);

      const { id, limit } = call.request;
      if (!id) {
        const err: StatusObject = { code: status.INVALID_ARGUMENT, details: 'id is required' } as any;
        return callback(err, undefined);
      }

      const session = openNeo4jSession();
      try {
        const safe = neo4j.int(Math.max(0, Math.min(100, (limit || 5))));
        const res = await session.run(
          'MATCH (s:Sparkmap {id:$id})-[:RELATED_TO]-(t:Sparkmap) RETURN t.id AS id LIMIT $limit',
          { id, limit: safe }
        );
        const ids = res.records.map(r => r.get('id')).filter(Boolean);
        const items = ids.length
          ? await prisma.sparkmap.findMany({ where: { id: { in: ids } } })
          : [];
        callback(null, { items });
      } finally {
        await session.close();
      }
    } catch (e) {
      callback(toGrpcError(e), undefined);
    }
  })
};

export function startGrpcServer(port = Number(process.env.GRPC_PORT || 50051)) {
  const server = new Server();
  server.addService(SparkmapServiceService, impl);
  server.bindAsync(
    `0.0.0.0:${port}`,
    ServerCredentials.createInsecure(), // swap to TLS in prod
    (err, boundPort) => {
      if (err) throw err;
      console.log(`[gRPC] listening on ${boundPort}`);
      server.start();
    }
  );
}