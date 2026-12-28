// Run the ordinary foreground assistant against a fresh test ROM, never an app socket.
import { isDeepStrictEqual as same } from 'node:util'
import { runAssistant } from '../packages/mac50g-agent/dist/src/assistant.js'
import { CalculatorSession } from '../packages/mac50g-agent/dist/src/calculator-session.js'
import { createCheckpoint } from '../packages/mac50g-agent/dist/src/checkpoint.js'
import { createHandbookLookup } from '../packages/mac50g-agent/dist/src/handbook.js'
import { compileSequence } from '../packages/mac50g-agent/dist/src/sequence/compile.js'
import { readSequenceSnapshot } from '../packages/mac50g-agent/dist/src/sequence/readback.js'
import { proposedInputs } from '../packages/mac50g-agent/dist/src/sequence/source.js'
import { withHost } from './host.mjs'
import { taps, unlocked } from './sequence/trial-device.mjs'

// A failed step may leave a dialog. Keep its LCD and issue instead of forcing the machine back to the stack.
async function sample(client, sessionID) {
  await unlocked(client)
  const session = new CalculatorSession(client)
  await session.lock(30_000)
  try {
    return await readSequenceSnapshot(session.tools, { sessionID, power: 'review' })
  } finally {
    await session.close()
    await unlocked(client)
  }
}

function evidence({ stack, frame, paper, issue }) {
  return {
    stack, main: !!frame?.main, display: frame?.display ?? null, image: frame?.lcd ?? null,
    printer: paper && { text: paper.text, bytes: paper.bytes, graphicsLineCount: paper.graphicsLineCount },
    ...(issue && { issue }),
  }
}

export async function runForeground({ intent, provider, log, language, options }) {
  // withHost clears memory and selects RPN/RAD/DEC before timing starts. The private helper starts at the ROM prompt.
  return withHost([], async (client, readEdges) => {
    const initial = await sample(client)
    const { device, frame, stack, paper } = initial
    if (initial.issue || !device?.ownerVerified || device.modifiers || device.inputRevision === undefined ||
        !frame?.main || stack?.depth !== 0 || paper?.bytes !== 0 || readEdges().length)
      throw Error('The isolated foreground must start on an empty, idle HP 50g main stack')

    const approvals = []
    const steps = []
    const batches = []
    let dispatched = 0
    // Only the production preflight can reach this callback. Bind each grant to this task and to its approved prefix.
    async function confirm(proposal, signal) {
      const { task: { permit }, preservedDepth, completedSteps = 0, operations, prints, generations } = proposal
      const combined = [...steps, ...proposal.steps]
      const plan = compileSequence({ steps: combined }, permit.inputs, permit.maxKeys)
      const accepted = !signal.aborted && proposal.intent === intent && permit.intent === intent &&
        !proposal.wake && preservedDepth === 0 && permit.stack?.length === 0 &&
        permit.prints?.every(print => print.kind === 'object') && completedSteps === steps.length &&
        dispatched === steps.length && same(permit.inputs, proposedInputs(combined)) && !('result' in plan)
      approvals.push({ accepted, completedSteps, operations, prints, generations })
      if (accepted) {
        steps.push(...proposal.steps)
        batches.push(...plan.steps.slice(completedSteps).map(step => step.keys))
      }
      return accepted
    }
    // Fail closed before a write, including an unexpected raw key or a replay after an ambiguous receipt.
    const isolated = {
      listTools: signal => client.listTools(signal),
      close: () => client.close(),
      callTool(name, args, signal) {
        if (name === 'hold_key') throw Error('Unexpected held key in foreground evaluation')
        if (name === 'press_keys') {
          if (!args.token || args.sessionID !== device.sessionID || !batches[dispatched] ||
              !same(args.keys, batches[dispatched])) throw Error('Unapproved foreground input')
          dispatched++
        }
        return client.callTool(name, args, signal)
      },
    }

    const start = performance.now()
    let result, failure
    try {
      result = await runAssistant({
        intent, provider, log, language, options, checkpoint: createCheckpoint(), sandboxLookup: createHandbookLookup(),
        openCalculator: async () => isolated, sequenceReview: { confirm }, confirmClear: async () => false,
      })
    } catch (error) {
      failure = error
    }
    const elapsedMs = Math.ceil(performance.now() - start)
    const final = await sample(client, device.sessionID)
    const edges = readEdges()
    const actual = edges.map(({ key, down }) => (down ? '>' : '<') + key)
    const audit = {
      start: 'ready-rpn', before: evidence(initial), after: evidence(final), approvals, elapsedMs,
      edges, keyCount: edges.filter(edge => edge.down).length, edgeCount: edges.length,
      receiptMatches: !!result && same(actual, taps(result.keys)),
      approvedPrefix: same(actual, taps(batches.slice(0, dispatched).flat()).slice(0, actual.length)),
      samePaper: final.paper?.paperID === paper.paperID,
    }
    if (failure) throw Object.assign(failure, { audit })
    return { result, audit }
  })
}
