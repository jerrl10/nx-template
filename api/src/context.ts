import { prisma } from "@db/prisma/client";
import { openNeo4jSession } from "@db/prisma/driver";

export type Context = {
    prisma: typeof prisma;
    openNeo4jSession: typeof openNeo4jSession;
};

export function createContext(): Context {
    return { 
      prisma,
      openNeo4jSession: openNeo4jSession
     };
}