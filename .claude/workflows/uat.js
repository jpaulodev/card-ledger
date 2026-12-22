export const meta = {
  name: 'uat',
  description:
    'User acceptance test of a merged task: black-box checks of every acceptance criterion on main',
  whenToUse: "Run as /uat T-103 after a human merged that task's pull request.",
  phases: [{ title: 'UAT', detail: 'uat-validator runs each AC against merged main' }],
};

const taskId = (typeof args === 'string' ? args : args && args.task_id) || '';
if (!/^T-\d+$/.test(String(taskId).trim())) {
  return { status: 'invalid_input', message: 'Pass a task id: /uat T-103' };
}

const RESULT = {
  type: 'object',
  properties: {
    task_id: { type: 'string' },
    merged: {
      type: 'boolean',
      description: 'False if the PR is not merged; then nothing was validated',
    },
    verdict: { type: 'string', enum: ['pass', 'fail', 'not_merged'] },
    criteria: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          result: { type: 'string', enum: ['pass', 'fail'] },
          command: { type: 'string' },
          evidence: { type: 'string' },
        },
        required: ['id', 'result', 'command', 'evidence'],
      },
    },
    bug_task_id: { type: 'string' },
    tasks_commit: { type: 'string' },
    tasks_pr: {
      type: 'string',
      description: 'Link of the PR that records the result in TASKS.md; never merged here',
    },
  },
  required: ['task_id', 'merged', 'verdict', 'criteria'],
};

phase('UAT');
const result = await agent(
  `Run user acceptance testing for ${taskId.trim()} on merged main, following your instructions.`,
  { agentType: 'uat-validator', schema: RESULT, label: `uat ${taskId.trim()}` },
);
if (!result) return { status: 'failed', task_id: taskId };
log(`${result.task_id}: ${result.verdict}${result.tasks_pr ? ` — ${result.tasks_pr}` : ''}`);
return result;
