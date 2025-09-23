import 'dotenv/config';
import { signDevJwtHS256 } from '../api/src/grpc/auth';

async function main() {
  const token = await signDevJwtHS256('user-123', { scope: 'sparkmap:read sparkmap:write' });
  console.log(token);
}
main();