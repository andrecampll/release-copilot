// A scripted stand-in for `node dist/index.js release`, for checking record.py and render.py
// without calling the API. It prints like the CLI and asks for approval the same way.
import { createInterface } from 'node:readline/promises';

const write = (text) => process.stdout.write(`${text}\n`);
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

write('Preparing the release of /tmp/acme-client with a scripted model (no API calls).');
for (const tool of ['list_unreleased_changes', 'propose_version', 'draft_release_notes', 'search_docs', 'create_release_tag']) {
  await pause(300);
  write(`  → ${tool}`);
}
const prompt = createInterface({ input: process.stdin, output: process.stdout });
const answer = await prompt.question(
  '\nCreate the tag v3.0.0?\n\n## 3.0.0\n\n- a scripted line of release notes\n\nType "yes" to create the tag, or anything else to cancel: ',
);
prompt.close();
write(answer.trim().toLowerCase() === 'yes' ? '\nCreated the tag v3.0.0 (scripted: nothing was tagged).' : '\nNo tag was created.');
