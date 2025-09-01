import neo4j, { Driver } from 'neo4j-driver';

let _driver: Driver | null = null;

export function getNeo4jDriver(): Driver {
  if (_driver) { return _driver; }
    const url = process.env.NEO4J_URL;
    const username = process.env.NEO4J_USERNAME;
    const password = process.env.NEO4J_PASSWORD;

    if (!url || !username || !password) {
      throw new Error('NEO4J_URL, NEO4J_USERNAME, and NEO4J_PASSWORD must be set in environment variables');
    }

    _driver = neo4j.driver(url, neo4j.auth.basic(username, password));
    return _driver;
}

export function openNeo4jSession(database?: string) {
    const driver = getNeo4jDriver();
    return driver.session({ database });
}