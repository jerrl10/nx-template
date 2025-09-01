import { GraphQLScalarType, Kind } from 'graphql';
import { prisma } from '@db/prisma/client';
import neo4j from 'neo4j-driver';
import type { Context } from '../../context';

// Minimal DateTime scalar (ISO strings)
export const DateTime = new GraphQLScalarType({
  name: 'DateTime',
  serialize(value: unknown) {
    return value instanceof Date ? value.toISOString() : value;
  },
  parseValue(value: unknown) {
    return typeof value === 'string' ? new Date(value) : null;
  },
  parseLiteral(ast) {
    return ast.kind === Kind.STRING ? new Date(ast.value) : null;
  }
});

export const resolvers = {
  DateTime,
  Query: {
    hello: (_: unknown, args: { name?: string }) => `Hello, ${args.name ?? 'World'}!`,
    version: () => '0.1.0',
    users: () => prisma.user.findMany(),
    sparkmaps: () => prisma.sparkmap.findMany(),
    user: (_: unknown, args: { id: string }) =>
      prisma.user.findUnique({ where: { id: args.id } }),
    sparkmap: (_: unknown, args: { id: string }) =>
      prisma.sparkmap.findUnique({ where: { id: args.id } }),
    graphStats: async (
      _parent: unknown,
      _args: unknown,
      ctx: Context
    ) => {
      const session = ctx.openNeo4jSession?.();
      if (!session) return { nodes: 0, relationships: 0 };
      try {
        const nodeResult = await session.run('MATCH (n) RETURN count(n) AS nodeCount');
        const relResult  = await session.run('MATCH ()-[r]->() RETURN count(r) AS relCount');

        const nodeVal = nodeResult.records[0]?.get('nodeCount');
        const relVal  = relResult.records[0]?.get('relCount');

        const toNum = (v: any) => (typeof v?.toInt === 'function' ? v.toInt() : Number(v) || 0);
        const nodes = toNum(nodeVal);
        const relationships = toNum(relVal);

        return { nodes, relationships };
      } catch (error) {
        console.error('[graphStats] error:', error);
        return { nodes: 0, relationships: 0 }; // never null for a non-nullable field
      } finally {
        await session.close?.();
      }
    },
    relatedSparkmaps: async (
      _parent: unknown,
      args: { sparkmapId: string; limit?: number },
      ctx: Context
    ) => {
      if (!args.sparkmapId) return [];

      const session = ctx.openNeo4jSession?.();
      if (!session) return [];

      try {
        const safeLimitNum = Number.isFinite(args.limit)
          ? Math.max(0, Math.min(100, Math.trunc(args.limit!)))
          : 5;

        const cypher = `
          MATCH (s:Sparkmap {id: $id})-[:RELATED_TO]-(related:Sparkmap)
          RETURN related.id AS id
          LIMIT toInteger($limit)
        `;

        const result = await session.run(cypher, {
          id: args.sparkmapId,
          limit: neo4j.int(safeLimitNum)
        });

        const ids: string[] = (result.records ?? [])
          .map((r: any) => r.get?.('id'))
          .filter(Boolean);

        if (ids.length === 0) return [];

        const rows = await prisma.sparkmap.findMany({
          where: { id: { in: ids } }
        });

        // preserve Neo4j order
        const order = new Map(ids.map((id, i) => [id, i]));
        rows.sort((a: any, b: any) => (order.get(a.id)! - order.get(b.id)!));

        return rows;
      } catch (error) {
        console.error('[relatedSparkmaps] error:', error);
        return [];
      } finally {
        await session.close?.();
      }
    },  
    neo4jSparkmaps: async (
      _parent: unknown,
      _args: unknown,
      ctx: Context
    ) => {
      const session = ctx.openNeo4jSession?.();
      if (!session) return [];
      try {
        const result = await session.run(
          'MATCH (s:Sparkmap) RETURN s.id AS id, s.title AS title LIMIT 50'
        );
        return result.records.map((r) => ({
          id: r.get('id'),
          title: r.get('title')
        }));
      } catch (error) {
        console.error('[neo4jSparkmaps] error:', error);
        return [];
      } finally {
        await session.close?.();
      }
    }
  },
  Mutation: {
    createUser: async (_: unknown, { data}: {data: { name: string, email: string }}) => {
        if (!data.email) throw new Error('Email is required');
        return prisma.user.create({ 
            data: {
                email: data.email,
                name: data.name
            }
         });
    },
    createSparkmap: async (
      _: unknown,
      { data }: { data: { title: string; ownerId: string } },
      ctx: { openNeo4jSession: (db?: string) => any }
    ) => {
      if (!data.title) throw new Error('Title is required');
      if (!data.ownerId) throw new Error('ownerId is required');

      const created = await prisma.sparkmap.create({
        data: {
          title: data.title,
          ownerId: data.ownerId
        }
      });

      const session = ctx.openNeo4jSession?.();
      try {
        if (session) {
          await session.run(
            'MERGE (s:Sparkmap {id: $id}) SET s.title = $title',
            { id: created.id, title: created.title }
          );
        }
      } catch (error) {
        console.error('Error creating Sparkmap node in Neo4j:', error);
      } finally {
        await session?.close?.();
      }

      return created;
    },
    linkRelatedSparkmaps: async (
        _: unknown,
        args: { fromId: string; toId: string },
        ctx: { openNeo4jSession: (db?: string) => any }
        ): Promise<boolean> => {
        const { fromId, toId } = args;
        if (!fromId || !toId) throw new Error('fromId and toId are required');
        if (fromId === toId) throw new Error('fromId and toId must be different');

        // 1) Validate both exist in Postgres (Prisma)
        const [from, to] = await Promise.all([
            prisma.sparkmap.findUnique({ where: { id: fromId }, select: { id: true, title: true } }),
            prisma.sparkmap.findUnique({ where: { id: toId },   select: { id: true, title: true } })
        ]);
        if (!from) throw new Error(`Sparkmap not found: ${fromId}`);
        if (!to)   throw new Error(`Sparkmap not found: ${toId}`);

        // 2) Upsert nodes and 3) link them in Neo4j
        const session = ctx.openNeo4jSession?.();
        try {
            if (!session) throw new Error('Neo4j session not available');

            const cypher = `
            MERGE (a:Sparkmap {id: $fromId})
            ON CREATE SET a.title = $fromTitle
            MERGE (b:Sparkmap {id: $toId})
            ON CREATE SET b.title = $toTitle
            MERGE (a)-[:RELATED_TO]->(b)
            `;
            await session.run(cypher, {
            fromId,
            toId,
            fromTitle: from.title ?? null,
            toTitle: to.title ?? null
            });

            return true;
        } catch (err) {
            console.error('[linkRelatedSparkmaps] error:', err);
            return false; // keep schema non-nullable
        } finally {
            await session?.close?.();
        }
    },
  },
  User: {
    sparkmaps: (root: { id: string }) =>
      prisma.sparkmap.findMany({ where: { ownerId: root.id } })
  },
  Sparkmap: {
    owner: (root: { ownerId: string }) =>
      prisma.user.findUnique({ where: { id: root.ownerId } })
  }
};