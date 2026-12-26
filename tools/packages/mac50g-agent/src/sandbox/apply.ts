import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { AgentResult } from '../agent.js';
import type { AssistantParams } from '../assistant.js';
import { localText } from '../language.js';
import { createTrialController } from '../sequence/controller.js';
import type { SequenceReview } from '../sequence/review.js';
import type { SandboxSession, VerifiedSandbox } from './session.js';

interface ApplicationParams extends Pick<AssistantParams, 'intent' | 'options' | 'openCalculator' |
  'signal' | 'language' | 'onEvent' | 'log'> {
  provider: Pick<AssistantParams['provider'], 'name' | 'model'>;
  checkpoint: NonNullable<AssistantParams['checkpoint']>;
  confirm: SequenceReview['confirm'];
  sandbox: SandboxSession;
}

// The web host consumes the ticket before calling this function. No provider,
// previous approval, replay suffix or private execution receipt can send keys.
export async function applySandbox(offer: VerifiedSandbox, params: ApplicationParams): Promise<AgentResult> {
  const { checkpoint, sandbox, signal, confirm } = params;
  const { source, application } = structuredClone(offer);
  const text = localText(params.language).handoff;
  const keys: string[] = [];
  const refusal: AgentResult = { answer: text.expired, keys, toolCallCount: 0, status: 'rejected',
    readBack: false, mismatch: false, verified: false };
  if (!application || !sandbox.owns(source)) return refusal;
  const revision = randomUUID();
  const active = checkpoint.sequence.enter();
  const current = () => active() && sandbox.owns(source) && !signal?.aborted;
  const verify = async () => {
    try { return current() && await sandbox.handoff(source, 'verify', signal) && current(); }
    catch { return false; }
  };
  if (!await verify()) return refusal;
  let expired = false;
  let verified = false;
  const controller = createTrialController({
    ...params, sequenceTrial: { revision, ready: true }, turn: { current },
    sequenceReview: {
      sourceAngle: application.angle,
      async confirm(draft, reviewSignal) {
        if (!current() || draft.completedSteps || !isDeepStrictEqual(draft.steps, application.steps) ||
            draft.task.permit.stack?.length || draft.generations.length ||
            draft.goals.length !== application.expected.length || draft.prints.length !== application.prints) {
          expired = true;
          return false;
        }
        if (!await confirm(draft, reviewSignal)) return false;
        // The baseline lock was released while the user reviewed. Verify
        // the source again before the normal executor relocks the foreground.
        expired = !await verify();
        return !expired;
      },
    },
  }, keys);
  try {
    const { event: { result } } = await controller.execute({
      id: randomUUID(), name: 'execute_sequence', arguments: { steps: application.steps },
    }, 1);
    const evidence = controller.evidence();
    const complete = result.status === 'completed' && !!evidence && current();
    verified = complete && isDeepStrictEqual(evidence?.levels, application.expected) &&
      evidence?.prints === application.prints;
    const top = result.stack?.levels[0];
    const mismatch = complete && !verified;
    const answer = expired ? text.expired : result.status !== 'completed'
      ? [result.error.message, result.status === 'unknown' && text.uncertain].filter(Boolean).join(' ')
      : !complete ? text.uncertain : mismatch ? text.mismatch
      : text.applied(evidence!.levels.map(level => level.value).join(', '), evidence!.prints);
    const response: AgentResult = {
      answer, keys, toolCallCount: 1, verified, readBack: !!result.stack, mismatch,
      status: verified ? 'verified' : mismatch ? 'mismatch' : result.status === 'rejected' ? 'rejected'
        : result.status === 'interrupted' ? 'partial' : 'unknown',
      displayText: result.display?.text,
      stack: top && { objectType: top.type, text: top.value ?? undefined },
    };
    if (verified) {
      checkpoint.sequence.verify(revision);
      checkpoint.finish(true);
    }
    params.onEvent?.({ type: 'evidence', status: response.status, verified, readBack: response.readBack, mismatch,
      reason: answer, displayText: response.displayText, stack: response.stack });
    return response;
  } finally {
    // Never resume a handoff after a lost print receipt. Rejection before
    // the first key leaves any unrelated foreground checkpoint intact.
    if (!verified && checkpoint.sequence.latest()?.trial.revision === revision) checkpoint.sequence.discard();
  }
}
