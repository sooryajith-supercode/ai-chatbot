/**
 * Sets a dashboard user's password directly (admin, service-role key), and confirms
 * their email. For when a user is locked out and email delivery isn't set up.
 *   npm run set-password -w apps/api -- someone@example.com
 * The new password is typed at a hidden prompt; it is never printed or logged.
 */
import readline from 'node:readline';
import { db } from '../lib/supabase.js';

function askHidden(question: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    const out = rl as unknown as { _writeToOutput: (s: string) => void; output: NodeJS.WriteStream };
    let prompted = false;
    out._writeToOutput = (s: string) => {
      if (!prompted) { out.output.write(s); prompted = true; } // show the question, hide the typing
    };
    rl.question(question, (answer) => { rl.close(); process.stdout.write('\n'); resolve(answer); });
  });
}

const email = (process.argv[2] ?? '').trim().toLowerCase();
if (!email.includes('@')) {
  console.error('Usage: npm run set-password -w apps/api -- someone@example.com');
  process.exit(1);
}

const { data, error } = await db.auth.admin.listUsers({ perPage: 1000 });
if (error) { console.error(`Could not list users: ${error.message}`); process.exit(1); }
const user = data.users.find((u) => u.email?.toLowerCase() === email);
if (!user) { console.error(`No account for ${email}. Create one on the sign-in page instead.`); process.exit(1); }

const password = await askHidden('New password (min 8 characters): ');
if (password.length < 8) { console.error('Too short: at least 8 characters.'); process.exit(1); }
const again = await askHidden('Repeat it: ');
if (again !== password) { console.error('The two passwords do not match. Nothing changed.'); process.exit(1); }

const { error: updErr } = await db.auth.admin.updateUserById(user.id, { password, email_confirm: true });
if (updErr) { console.error(`Could not update: ${updErr.message}`); process.exit(1); }
console.log(`Password updated for ${email}. Sign in with it now.`);
process.exit(0);
