export const meta = {
  name: 'deliver',
  description:
    'Take a feature or bug from request to an open PR: discovery, implementation, code review loop, quality-gate loop, PR',
  whenToUse:
    'Run as /deliver with a requirement or bug, e.g. /deliver "bug: duplicate capture returns 500". Optional object args: { request, type, task_id }.',
  phases: [
    { title: 'Discovery', detail: 'discovery agent writes the brief' },
    { title: 'Implement', detail: 'backend-engineer, then frontend-engineer if needed' },
    { title: 'Code review', detail: 'code-reviewer, up to 3 rounds per pass' },
    { title: 'Quality gate', detail: 'quality-gate, up to 3 rounds' },
    { title: 'Pull request', detail: 'owner opens the PR for human review' },
  ],
};

// SPEC.md Part B. Control flow lives here so loops and caps are deterministic.

const MAX_REVIEW_ROUNDS = 3;
const MAX_GATE_ROUNDS = 3;

// ---------- input ----------

const input = typeof args === 'string' ? { request: args } : args || {};
if (!input.request || !String(input.request).trim()) {
  return {
    status: 'invalid_input',
    message: 'Pass a requirement or bug: /deliver "feature: ..." or "bug: ...".',
  };
}

// ---------- schemas ----------

const BRIEF = {
  type: 'object',
  properties: {
    task_id: {
      type: 'string',
      description:
        'Existing id if named in the request, else the next free id in the right epic, e.g. T-104',
    },
    epic: { type: 'string', description: 'E0, E1, E2 or E3' },
    title: { type: 'string' },
    type: { type: 'string', enum: ['feature', 'bug'] },
    branch: { type: 'string', description: 'feat/T-123-slug or fix/T-123-slug' },
    domains: {
      type: 'array',
      items: { type: 'string', enum: ['backend', 'frontend'] },
      minItems: 1,
    },
    summary: { type: 'string' },
    acceptance_criteria: {
      type: 'array',
      items: {
        type: 'object',
        properties: { id: { type: 'string' }, text: { type: 'string' } },
        required: ['id', 'text'],
      },
      minItems: 1,
    },
    affected_files: { type: 'array', items: { type: 'string' } },
    risks: { type: 'array', items: { type: 'string' } },
    test_plan: { type: 'array', items: { type: 'string' } },
    spec_changes: { type: 'array', items: { type: 'string' } },
    open_questions: { type: 'array', items: { type: 'string' } },
    task_details_markdown: { type: 'string' },
  },
  required: [
    'task_id',
    'epic',
    'title',
    'type',
    'branch',
    'domains',
    'summary',
    'acceptance_criteria',
    'affected_files',
    'risks',
    'test_plan',
    'spec_changes',
    'open_questions',
    'task_details_markdown',
  ],
};

const FINDING = {
  type: 'object',
  properties: {
    id: { type: 'string', description: 'Stable id, e.g. CR1-3 or QG2-1' },
    severity: { type: 'string', enum: ['blocker', 'major', 'minor'] },
    owner: { type: 'string', enum: ['backend', 'frontend'] },
    file: { type: 'string' },
    line: { type: 'integer' },
    problem: { type: 'string' },
    suggestion: { type: 'string' },
  },
  required: ['id', 'severity', 'owner', 'problem', 'suggestion'],
};

const VERDICT = {
  type: 'object',
  properties: {
    approved: { type: 'boolean' },
    summary: { type: 'string' },
    findings: { type: 'array', items: FINDING },
    evidence: {
      type: 'array',
      description: 'Quality gate only: one entry per check Q1..Q10',
      items: {
        type: 'object',
        properties: {
          check: { type: 'string' },
          command: { type: 'string' },
          exit_code: { type: 'integer' },
          status: { type: 'string', enum: ['pass', 'fail', 'n/a'] },
          output_tail: { type: 'string' },
        },
        required: ['check', 'status'],
      },
    },
  },
  required: ['approved', 'summary', 'findings'],
};

const ENGINEER = {
  type: 'object',
  properties: {
    branch: { type: 'string' },
    commits: { type: 'array', items: { type: 'string' } },
    files_changed: { type: 'array', items: { type: 'string' } },
    tests_added: { type: 'array', items: { type: 'string' } },
    check_passed: { type: 'boolean' },
    check_output_tail: { type: 'string' },
    responses: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          finding_id: { type: 'string' },
          outcome: { type: 'string', enum: ['fixed', 'rebutted'] },
          reason: { type: 'string' },
        },
        required: ['finding_id', 'outcome', 'reason'],
      },
    },
    pr_url: { type: 'string' },
    blocker: { type: 'string', description: 'Set if you had to stop; explain why' },
  },
  required: ['branch', 'commits', 'check_passed'],
};

// ---------- helpers ----------

const json = (value) => JSON.stringify(value, null, 2);
const agentFor = { backend: 'backend-engineer', frontend: 'frontend-engineer' };
const blocking = (verdict) => verdict.findings.filter((f) => f.severity !== 'minor');

function engineer(domain, mode, brief, owner, extra) {
  const ownerNote =
    domain === owner
      ? `You are the OWNER of this task: you keep its TASKS.md status column current.`
      : `The ${owner} engineer owns this task's TASKS.md status column; only tick your own checklist items and add history lines.`;
  return agent(
    [`Mode: ${mode}`, ownerNote, `Task brief:\n${json(brief)}`, extra || ''].join('\n\n'),
    {
      agentType: agentFor[domain],
      schema: ENGINEER,
      label: `${domain}:${mode}`,
      phase: phaseOf[mode],
    },
  );
}

const phaseOf = {
  implement: 'Implement',
  fix: 'Implement',
  advance: 'Implement',
  block: 'Implement',
  open_pr: 'Pull request',
};

// Send blocking findings to whoever owns them, backend first (same branch, so sequential).
async function routeFindings(gate, verdict, brief, owner, nextStatus) {
  const responses = [];
  for (const domain of ['backend', 'frontend']) {
    const mine = blocking(verdict).filter((f) => f.owner === domain);
    if (!mine.length) continue;
    const result = await engineer(
      domain,
      'fix',
      brief,
      owner,
      `Findings from ${gate} — fix each or rebut it with a concrete reason:\n${json(mine)}\n\n` +
        `Minor findings, optional:\n${json(verdict.findings.filter((f) => f.severity === 'minor' && f.owner === domain))}\n\n` +
        `When done, set the task status to \`${nextStatus}\` (owner only) and add a history line.`,
    );
    if (result) responses.push(...(result.responses || []));
  }
  return responses;
}

async function block(brief, owner, gate, verdict) {
  await engineer(
    owner,
    'block',
    brief,
    owner,
    `Blocked at ${gate}. Open findings:\n${json(blocking(verdict))}`,
  );
  return {
    status: 'blocked',
    task_id: brief.task_id,
    branch: brief.branch,
    gate,
    open_findings: blocking(verdict),
    message: `${gate} did not approve within its round cap. A human decides next.`,
  };
}

// ---------- 1. discovery ----------

phase('Discovery');
const brief = await agent(
  `Write the implementation brief for this request.\n\n` +
    (input.type ? `Type: ${input.type}\n` : '') +
    (input.task_id ? `Task id: ${input.task_id}\n` : '') +
    `Request:\n${input.request}`,
  { agentType: 'discovery', schema: BRIEF, label: 'discovery' },
);
if (!brief) return { status: 'failed', step: 'discovery' };

if (brief.open_questions.length) {
  return {
    status: 'needs_input',
    task_id: brief.task_id,
    questions: brief.open_questions,
    brief,
    message:
      'Discovery has questions only a human can answer. Re-run /deliver with the answers in the request.',
  };
}
log(
  `${brief.task_id} — ${brief.title} · domains: ${brief.domains.join(', ')} · ${brief.acceptance_criteria.length} ACs`,
);

const owner = brief.domains.includes('backend') ? 'backend' : 'frontend';

// ---------- 2. implementation ----------

phase('Implement');
if (brief.domains.includes('backend')) {
  const result = await engineer('backend', 'implement', brief, owner);
  if (!result || result.blocker)
    return { status: 'failed', step: 'implement:backend', detail: result };
}
if (brief.domains.includes('frontend')) {
  const result = await engineer('frontend', 'implement', brief, owner);
  if (!result || result.blocker)
    return { status: 'failed', step: 'implement:frontend', detail: result };
}

// ---------- 3 & 4. review loop inside quality-gate loop ----------

const reviewHistory = [];
const gateHistory = [];
let gateVerdict = null;

for (let gateRound = 1; gateRound <= MAX_GATE_ROUNDS; gateRound++) {
  // Code review — runs again after every quality-gate fix, so no change reaches the PR unreviewed.
  let reviewVerdict = null;
  for (let reviewRound = 1; reviewRound <= MAX_REVIEW_ROUNDS; reviewRound++) {
    phase('Code review');
    reviewVerdict = await agent(
      `Review task branch \`${brief.branch}\` against main (git diff main...HEAD).\n\n` +
        `Brief:\n${json(brief)}\n\n` +
        `This is review round ${reviewRound} (quality-gate pass ${gateRound}). Prefix finding ids with CR${reviewHistory.length + 1}-.\n\n` +
        (reviewHistory.length
          ? `Earlier rounds — findings and the author's responses. Verify fixes, judge rebuttals:\n${json(reviewHistory)}`
          : 'First review of this branch.'),
      {
        agentType: 'code-reviewer',
        schema: VERDICT,
        label: `review ${reviewHistory.length + 1}`,
        phase: 'Code review',
      },
    );
    if (!reviewVerdict) return { status: 'failed', step: 'code_review' };
    reviewVerdict.approved = reviewVerdict.approved && blocking(reviewVerdict).length === 0;
    log(
      `code review ${reviewHistory.length + 1}: ${reviewVerdict.approved ? 'approved' : `${blocking(reviewVerdict).length} blocking`}`,
    );

    if (reviewVerdict.approved) {
      reviewHistory.push({
        round: reviewHistory.length + 1,
        approved: true,
        findings: reviewVerdict.findings,
      });
      break;
    }
    if (reviewRound === MAX_REVIEW_ROUNDS) {
      reviewHistory.push({
        round: reviewHistory.length + 1,
        approved: false,
        findings: reviewVerdict.findings,
      });
      return block(brief, owner, 'code_review', reviewVerdict);
    }
    const responses = await routeFindings(
      'code review',
      reviewVerdict,
      brief,
      owner,
      'code_review',
    );
    reviewHistory.push({
      round: reviewHistory.length + 1,
      approved: false,
      findings: reviewVerdict.findings,
      responses,
    });
  }

  await engineer(
    owner,
    'advance',
    brief,
    owner,
    'Code review approved. Set status `quality_gate` and add a history line.',
  );

  phase('Quality gate');
  gateVerdict = await agent(
    `Run the quality gate (Q1–Q10 from project-standards) on task branch \`${brief.branch}\`.\n\n` +
      `Brief, including the acceptance criteria to trace in Q2:\n${json(brief)}\n\n` +
      `This is gate round ${gateRound}. Prefix finding ids with QG${gateRound}-.\n\n` +
      (gateHistory.length
        ? `Earlier gate rounds and the author's responses — re-run the checks, do not trust the responses:\n${json(gateHistory)}`
        : 'First gate run on this branch.'),
    {
      agentType: 'quality-gate',
      schema: VERDICT,
      label: `quality gate ${gateRound}`,
      phase: 'Quality gate',
    },
  );
  if (!gateVerdict) return { status: 'failed', step: 'quality_gate' };
  gateVerdict.approved = gateVerdict.approved && blocking(gateVerdict).length === 0;
  log(
    `quality gate ${gateRound}: ${gateVerdict.approved ? 'approved' : `${blocking(gateVerdict).length} blocking`}`,
  );

  if (gateVerdict.approved) {
    gateHistory.push({ round: gateRound, approved: true, findings: gateVerdict.findings });
    break;
  }
  if (gateRound === MAX_GATE_ROUNDS) {
    gateHistory.push({ round: gateRound, approved: false, findings: gateVerdict.findings });
    return block(brief, owner, 'quality_gate', gateVerdict);
  }
  // Fixes go back through code review, so the status returns to code_review.
  const responses = await routeFindings('quality gate', gateVerdict, brief, owner, 'code_review');
  gateHistory.push({
    round: gateRound,
    approved: false,
    findings: gateVerdict.findings,
    responses,
  });
}

// ---------- 5. pull request ----------

phase('Pull request');
const minor = [
  ...reviewHistory.flatMap((r) => r.findings || []),
  ...(gateVerdict ? gateVerdict.findings : []),
].filter((f) => f.severity === 'minor');

const pr = await engineer(
  owner,
  'open_pr',
  brief,
  owner,
  `Both gates approved. Open the pull request for human review using .github/pull_request_template.md.\n\n` +
    `Code review rounds: ${reviewHistory.length}. Quality-gate rounds: ${gateHistory.length}.\n\n` +
    `Quality-gate evidence:\n${json(gateVerdict.evidence || [])}\n\n` +
    `Open minor findings (list them in the PR, do not fix now):\n${json(minor)}`,
);

return {
  status: pr && pr.pr_url ? 'pr_open' : 'ready_for_pr',
  task_id: brief.task_id,
  branch: brief.branch,
  pr_url: pr ? pr.pr_url : undefined,
  pr_blocker: pr ? pr.blocker : 'open_pr step failed',
  review_rounds: reviewHistory.length,
  gate_rounds: gateHistory.length,
  minor_findings: minor,
  next: 'A human reviews and merges the PR, then runs /uat ' + brief.task_id,
};
