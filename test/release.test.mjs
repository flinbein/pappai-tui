import assert from 'node:assert/strict';
import test from 'node:test';
import { publicationTag, releaseVersion } from '../scripts/release.mjs';

test('a release moves latest only forward', () => {
  assert.equal(releaseVersion('0.1.0', '3'), '0.1.2');
  assert.equal(publicationTag('0.1.0', undefined), 'latest');
  assert.equal(publicationTag('0.1.2', '0.1.1'), 'latest');
  assert.equal(publicationTag('0.1.2', '0.2.0'), 'backfill');
  // npm holds a new name with this version until the first real one.
  assert.equal(publicationTag('0.1.0', '0.0.0-stage'), 'latest');
});
