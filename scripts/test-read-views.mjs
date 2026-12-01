// The panel's read threads open plan.sqlite read-only. Views the plan defines per connection (scoped_jobs)
// must exist there too, otherwise every overview falls back to the main thread and the panel freezes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openPlan, scopedJobsView, snapshot } from './lib/de-agency-plan.mjs';

test('read-only plan connections see the scoped jobs view', () => {
  const dir = mkdtempSync(join(tmpdir(), 'plan-read-')), file = join(dir, 'plan.sqlite');
  try {
    openPlan(file).close();
    const bare = new DatabaseSync(file, { readOnly: true });
    assert.throws(() => bare.prepare('select count(*) from scoped_jobs').get(), /no such table/);
    bare.close();
    const db = scopedJobsView(new DatabaseSync(file, { readOnly: true }));
    scopedJobsView(db); // twice on one connection is harmless
    assert.ok(snapshot(db));
    assert.equal(typeof db.prepare('select count(*) n from scoped_jobs').get().n, 'number');
    db.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
