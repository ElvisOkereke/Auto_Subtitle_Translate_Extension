// Operator CLI, run on the server (e.g. `docker compose exec proxy node admin.js ...` on the VM):
//   DB_PATH=/data/app.db node server/dist/admin.js set-plan <email> <free|standard|premium> [status]
//   DB_PATH=/data/app.db node server/dist/admin.js session <email>
// `session` prints a sign-in token for that email (the same kind the emailed code
// gives), for checking a live deployment without reading its inbox.
import { randomBytes } from 'node:crypto';
import { sha256, validEmail } from './auth';
import { applyPlan } from './billing';
import { Repo } from './db';

const USAGE = 'usage: set-plan <email> <free|standard|premium> [status] | session <email>';

export function setPlanCommand(repo: Repo, args: string[]): string {
  const [command, email, plan, status] = args;
  if (command === 'set-plan') return applyPlan(repo, email, plan, status);
  if (command === 'session') {
    const normalized = (email ?? '').trim().toLowerCase();
    if (!validEmail(normalized)) throw new Error('session needs a valid email');
    const account = repo.upsertAccount(normalized);
    const token = randomBytes(32).toString('base64url');
    repo.addSession(sha256(token), account.id);
    return token;
  }
  throw new Error(USAGE);
}

if (require.main === module) {
  const repo = new Repo(process.env.DB_PATH ?? 'app.db');
  try {
    console.log(setPlanCommand(repo, process.argv.slice(2)));
  } catch (error) {
    console.error((error as Error).message);
    process.exitCode = 1;
  } finally {
    repo.close();
  }
}
