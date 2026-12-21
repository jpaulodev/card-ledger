export const meta = {
  name: 'deliver',
  description:
    'Take a feature or bug from request to open PRs: discovery, then per slice implementation, code review loop, quality-gate loop, PR (stacked when the task exceeds the size limit)',
  whenToUse:
    'Run as /deliver with a requirement or bug, e.g. /deliver "bug: duplicate capture returns 500". Optional object args: { request, type, task_id }.',
  phases: [
    { title: 'Discovery', detail: 'discovery agent writes the brief' },
    { title: 'Implement', detail: 'backend-engineer, then frontend-engineer if needed' },
    { title: 'Code review', detail: 'code-reviewer, up to 3 rounds per pass' },
    { title: 'Quality gate', detail: 'quality-gate, up to 3 rounds' },
    { title: 'Pull request', detail: 'owner opens one PR per slice for human review' },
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
    slices: {
      type: 'array',
      description:
        'Ordered slices, each under the PR size limit and mergeable on its own. One slice when the task is small.',
      minItems: 1,
      items: {
        type: 'object',
        properties: {
          id: { type: 'integer', description: '1, 2, 3...' },
          title: { type: 'string' },
          branch: {
            type: 'string',
            description: 'feat/T-123-slug for one slice; feat/T-123-1-slug, feat/T-123-2-slug...',
          },
          acceptance_criteria_ids: { type: 'array', items: { type: 'string' }, minItems: 1 },
          files: { type: 'array', items: { type: 'string' } },
          estimated_counted_lines: { type: 'integer' },
        },
        required: ['id', 'title', 'branch', 'acceptance_criteria_ids', 'estimated_counted_lines'],
      },
    },
    size_rationale: { type: 'string' },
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
    'slices',
    'size_rationale',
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
      description: 'Quality gate only: one entry per check Q1..Q11',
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

function engineer(domain, mode, brief, owner, extra, ctx) {
  const ownerNote =
    domain === owner
      ? `You are the OWNER of this task: you keep its TASKS.md status column current.`
      : `The ${owner} engineer owns this task's TASKS.md status column; only tick your own checklist items and add history lines.`;
  return agent(
    [`Mode: ${mode}`, ownerNote, sliceNote(ctx), `Task brief:\n${json(brief)}`, extra || ''].join(
      '\n\n',
    ),
    {
      agentType: agentFor[domain],
      schema: ENGINEER,
      label: `${domain}:${mode}${ctx ? ` [${ctx.slice.id}/${ctx.total}]` : ''}`,
      phase: phaseOf[mode],
    },
  );
}

// Tells every agent which slice it works on and the branch its diff is measured against.
function sliceNote(ctx) {
  if (!ctx) return '';
  const { slice, total, base } = ctx;
  return (
    `Slice ${slice.id} of ${total}: "${slice.title}". Branch: \`${slice.branch}\`. Base branch: \`${base}\` ` +
    `(diff with \`git diff ${base}...HEAD\`, size with \`npm run pr:size -- ${base}\`). ` +
    `This slice delivers ${slice.acceptance_criteria_ids.join(', ')} only.`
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
async function routeFindings(gate, verdict, brief, owner, nextStatus, ctx) {
  const responses = [];
  for (const domain of ['backend', 'frontend']) {
    const mine = blocking(verdict).filter((f) => f.owner === domain);
    if (!mine.length) continue;
    const optional = verdict.findings.filter((f) => f.severity === 'minor' && f.owner === domain);
    const result = await engineer(
      domain,
      'fix',
      brief,
      owner,
      `Findings from ${gate} — fix each or rebut it with a concrete reason:\n${json(mine)}\n\n` +
        `Minor findings, optional:\n${json(optional)}\n\n` +
        `When done, set the task status to \`${nextStatus}\` (owner only) and add a history line.`,
      ctx,
    );
    if (result) responses.push(...(result.responses || []));
  }
  return responses;
}

async function block(brief, owner, gate, verdict, ctx, prs) {
  await engineer(
    owner,
    'block',
    brief,
    owner,
    `Blocked at ${gate}. Open findings:\n${json(blocking(verdict))}`,
    ctx,
  );
  return {
    status: 'blocked',
    task_id: brief.task_id,
    slice: ctx.slice.id,
    branch: ctx.slice.branch,
    gate,
    open_findings: blocking(verdict),
    prs_opened_before_block: prs,
    message: `${gate} did not approve slice ${ctx.slice.id} within its round cap. A human decides next.`,
  };
}

// One slice: implement → review loop inside gate loop → PR. Returns { pr } or { stop }.
async function deliverSlice(brief, owner, ctx, prs) {
  const label = `slice ${ctx.slice.id}/${ctx.total}`;

  phase('Implement');
  for (const domain of ['backend', 'frontend']) {
    if (!brief.domains.includes(domain)) continue;
    const result = await engineer(domain, 'implement', brief, owner, '', ctx);
    if (!result || result.blocker) {
      return {
        stop: {
          status: 'failed',
          step: `implement:${domain}`,
          slice: ctx.slice.id,
          detail: result,
        },
      };
    }
  }

  const reviewHistory = [];
  const gateHistory = [];
  let gateVerdict = null;

  for (let gateRound = 1; gateRound <= MAX_GATE_ROUNDS; gateRound++) {
    // Code review runs again after every quality-gate fix, so no change reaches the PR unreviewed.
    for (let reviewRound = 1; reviewRound <= MAX_REVIEW_ROUNDS; reviewRound++) {
      const n = reviewHistory.length + 1;
      const reviewVerdict = await agent(
        `Review ${label}.\n\n${sliceNote(ctx)}\n\nBrief:\n${json(brief)}\n\n` +
          `This is review round ${reviewRound} (quality-gate pass ${gateRound}). Prefix finding ids with CR${n}-.\n\n` +
          (reviewHistory.length
            ? `Earlier rounds — findings and the author's responses. Verify fixes, judge rebuttals:\n${json(reviewHistory)}`
            : 'First review of this slice.'),
        {
          agentType: 'code-reviewer',
          schema: VERDICT,
          label: `review ${n} [${ctx.slice.id}/${ctx.total}]`,
          phase: 'Code review',
        },
      );
      if (!reviewVerdict)
        return { stop: { status: 'failed', step: 'code_review', slice: ctx.slice.id } };
      reviewVerdict.approved = reviewVerdict.approved && blocking(reviewVerdict).length === 0;
      log(
        `${label} · code review ${n}: ${reviewVerdict.approved ? 'approved' : `${blocking(reviewVerdict).length} blocking`}`,
      );

      if (reviewVerdict.approved) {
        reviewHistory.push({ round: n, approved: true, findings: reviewVerdict.findings });
        break;
      }
      if (reviewRound === MAX_REVIEW_ROUNDS) {
        reviewHistory.push({ round: n, approved: false, findings: reviewVerdict.findings });
        return { stop: await block(brief, owner, 'code_review', reviewVerdict, ctx, prs) };
      }
      const responses = await routeFindings(
        'code review',
        reviewVerdict,
        brief,
        owner,
        'code_review',
        ctx,
      );
      reviewHistory.push({
        round: n,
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
      ctx,
    );

    gateVerdict = await agent(
      `Run the quality gate (Q1–Q11 from project-standards) on ${label}.\n\n${sliceNote(ctx)}\n\n` +
        `Brief, including the acceptance criteria to trace in Q2 (only this slice's):\n${json(brief)}\n\n` +
        `This is gate round ${gateRound}. Prefix finding ids with QG${gateRound}-.\n\n` +
        (gateHistory.length
          ? `Earlier gate rounds and the author's responses — re-run the checks, do not trust the responses:\n${json(gateHistory)}`
          : 'First gate run on this slice.'),
      {
        agentType: 'quality-gate',
        schema: VERDICT,
        label: `quality gate ${gateRound} [${ctx.slice.id}/${ctx.total}]`,
        phase: 'Quality gate',
      },
    );
    if (!gateVerdict)
      return { stop: { status: 'failed', step: 'quality_gate', slice: ctx.slice.id } };
    gateVerdict.approved = gateVerdict.approved && blocking(gateVerdict).length === 0;
    log(
      `${label} · quality gate ${gateRound}: ${gateVerdict.approved ? 'approved' : `${blocking(gateVerdict).length} blocking`}`,
    );

    if (gateVerdict.approved) {
      gateHistory.push({ round: gateRound, approved: true, findings: gateVerdict.findings });
      break;
    }
    if (gateRound === MAX_GATE_ROUNDS) {
      gateHistory.push({ round: gateRound, approved: false, findings: gateVerdict.findings });
      return { stop: await block(brief, owner, 'quality_gate', gateVerdict, ctx, prs) };
    }
    // Fixes go back through code review, so the status returns to code_review.
    const responses = await routeFindings(
      'quality gate',
      gateVerdict,
      brief,
      owner,
      'code_review',
      ctx,
    );
    gateHistory.push({
      round: gateRound,
      approved: false,
      findings: gateVerdict.findings,
      responses,
    });
  }

  const minor = [
    ...reviewHistory.flatMap((r) => r.findings || []),
    ...(gateVerdict ? gateVerdict.findings : []),
  ].filter((f) => f.severity === 'minor');

  const previous = prs.length ? prs[prs.length - 1] : null;
  const pr = await engineer(
    owner,
    'open_pr',
    brief,
    owner,
    `Both gates approved ${label}. Open its pull request for human review using .github/pull_request_template.md, ` +
      `with \`--base ${ctx.base}\`.\n\n` +
      (ctx.total > 1
        ? `This is a stacked PR: title prefix "[${ctx.slice.id}/${ctx.total}]". ` +
          (previous
            ? `It depends on ${previous.pr_url} (slice ${previous.slice}), which must be merged first; say so at the top of the description.\n\n`
            : 'It is the first slice; list the later slices in the description.\n\n') +
          (ctx.slice.id === ctx.total
            ? 'This is the last slice: set the task status to `pr_open`.\n\n'
            : 'More slices follow: do not set `pr_open` yet; add a history line with this PR link.\n\n')
        : '') +
      `Code review rounds: ${reviewHistory.length}. Quality-gate rounds: ${gateHistory.length}.\n\n` +
      `Quality-gate evidence:\n${json(gateVerdict.evidence || [])}\n\n` +
      `Open minor findings (list them in the PR, do not fix now):\n${json(minor)}`,
    ctx,
  );
  if (!pr || !pr.pr_url) {
    return {
      stop: {
        status: 'ready_for_pr',
        slice: ctx.slice.id,
        branch: ctx.slice.branch,
        reason: pr ? pr.blocker : 'open_pr step failed',
        prs,
      },
    };
  }
  return {
    pr: {
      slice: ctx.slice.id,
      title: ctx.slice.title,
      branch: ctx.slice.branch,
      base: ctx.base,
      pr_url: pr.pr_url,
      review_rounds: reviewHistory.length,
      gate_rounds: gateHistory.length,
      minor_findings: minor,
    },
  };
}

// ---------- 1. discovery ----------

phase('Discovery');
const brief = await agent(
  `Write the implementation brief for this request, including its slices (see "Size limit" in project-standards).\n\n` +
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

// Every AC must be delivered by exactly one slice; otherwise a criterion could slip through untested.
const slices = [...brief.slices].sort((a, b) => a.id - b.id);
const assigned = slices.flatMap((slice) => slice.acceptance_criteria_ids);
const unassigned = brief.acceptance_criteria
  .map((ac) => ac.id)
  .filter((id) => !assigned.includes(id));
const duplicated = assigned.filter((id, i) => assigned.indexOf(id) !== i);
if (unassigned.length || duplicated.length) {
  return { status: 'invalid_brief', task_id: brief.task_id, unassigned, duplicated, brief };
}

log(
  `${brief.task_id} — ${brief.title} · domains: ${brief.domains.join(', ')} · ${brief.acceptance_criteria.length} ACs · ${slices.length} slice(s)`,
);
if (slices.length > 1)
  log(
    `stacked PRs: ${slices.map((s) => `${s.id}. ${s.title} (~${s.estimated_counted_lines})`).join(' → ')}`,
  );

const owner = brief.domains.includes('backend') ? 'backend' : 'frontend';

// ---------- 2–5. per slice: implement, review, gate, PR ----------

const prs = [];
for (const slice of slices) {
  const base = prs.length ? prs[prs.length - 1].branch : 'main';
  const outcome = await deliverSlice(brief, owner, { slice, total: slices.length, base }, prs);
  if (outcome.stop) return { ...outcome.stop, task_id: brief.task_id, prs };
  prs.push(outcome.pr);
}

return {
  status: 'pr_open',
  task_id: brief.task_id,
  stacked: prs.length > 1,
  prs,
  next:
    prs.length > 1
      ? `A human reviews and merges the ${prs.length} PRs in order (${prs.map((p) => p.pr_url).join(' → ')}), then runs /uat ${brief.task_id}`
      : `A human reviews and merges the PR, then runs /uat ${brief.task_id}`,
};
