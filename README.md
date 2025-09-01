# nx-template
A monorepo template using [Nx](https://nx.dev/) for scalable TypeScript development, featuring API and data-access libraries.

## Features
- **Nx** workspace for modular development
- **TypeScript** for type safety
- **GraphQL API** (see `api/src/graphql/schema.graphql`)
- **Prisma** for database access (`libs/data-access-prisma`)
- **Jest** for testing

## Project Structure
```
api/                # API service (GraphQL, resolvers, context)
libs/data-access-prisma/  # Prisma client and driver
scripts/            # Utility scripts
```

## Getting Started
1. **Install dependencies**
	```bash
	npm install
	```
2. **Generate Prisma client**
	```bash
	npx prisma generate --schema=libs/data-access-prisma/src/prisma/schema.prisma
	```
3. **Run API server**
	```bash
	nx serve api
	```
4. **Run tests**
	```bash
	nx test api
	```

## Useful Commands
- `nx build api` — Build the API
- `nx serve api` — Start the API server
- `nx test api` — Run API tests
- `nx graph` — Visualize project dependencies

## Environment Variables
Create a `.env` file in the project root for secrets and configuration.