import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPullRequestQuery, issueAri, parsePullRequestResponse } from '../src/core/graph.ts';

test('query uses one alias per issue with the curated field', () => {
  const q = buildPullRequestQuery(2);
  assert.match(q, /query shipshape_linkedPullRequests\(\$i0: ID!, \$i1: ID!\)/);
  assert.match(q, /i1: jiraWorkItemLinkedExternalPullRequests\(id: \$i1, first: 25\)/);
  assert.match(q, /\.\.\. on ExternalPullRequest \{ status displayId \}/);
  assert.equal(issueAri('abc', '10001'), 'ari:cloud:jira:abc:issue/10001');
});

test('parser maps aliases back to keys and tolerates odd shapes', () => {
  const body = {
    data: {
      i0: { edges: [{ node: { status: 'MERGED' } }, { node: { status: 'OPEN' } }] },
      i1: { edges: [] },
      i2: null,
    },
  };
  const m = parsePullRequestResponse(body, ['S-1', 'S-2', 'S-3'])!;
  assert.deepEqual(m.get('S-1'), ['MERGED', 'OPEN']);
  assert.deepEqual(m.get('S-2'), []);
  assert.equal(m.has('S-3'), false);
  assert.equal(parsePullRequestResponse({ errors: [{ message: 'nope' }] }, ['S-1']), null);
  assert.equal(parsePullRequestResponse({ data: { i0: { nodes: [] } } }, ['S-1']), null);
  assert.equal(parsePullRequestResponse(null, ['S-1']), null);
});
