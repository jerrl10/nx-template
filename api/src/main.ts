import { ApolloServer } from '@apollo/server';
import { startStandaloneServer } from '@apollo/server/standalone';
import fs from 'fs';
import path from 'path';
import { resolvers } from './graphql/resolvers';
import { createContext } from './context';
import { startGrpcServer } from './grpc/sparkmap-server';

function resolveSchemaPath(): string {
  const candidates = [
    // compiled next to JS
    path.join(__dirname, 'graphql', 'schema.graphql'),
    // sometimes one directory up depending on bundler output
    path.join(__dirname, '..', 'graphql', 'schema.graphql'),
    // dev/serve fallback: read from source
    path.resolve(process.cwd(), 'api/src/graphql/schema.graphql')
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error(`Could not find schema.graphql. Tried: \n${candidates.join('\n')}`);
}

const schemaPath = resolveSchemaPath();
const typeDefs = fs.readFileSync(schemaPath, 'utf8');

const server = new ApolloServer({ typeDefs, resolvers });

const port = Number(process.env.PORT ?? 4000);

startStandaloneServer(server, {
  listen: { port },
  context: async () => createContext()
})
  .then(({ url }) => {
    // eslint-disable-next-line no-console
    console.log(`🚀 GraphQL ready at ${url}`);
  })
  .catch((err) => {
    console.error('Failed to start Apollo Server:', err);
    process.exit(1);
  });

// Start gRPC server as well
startGrpcServer();
