export const en = {
  thinking: 'Thinking…',
  manual: 'Searching the HP 50g manual…',
  emptyRequest: 'Enter a request.',
  unavailable: 'Manual Q&A and guided practice are temporarily unavailable. Only calculator tasks are supported.',
  objects: 'The object list has been retired. Use /recap to review the last recorded keystrokes in this conversation.',
  disabled: 'Device access is disabled. No calculator actions were taken.',
  cancelled: 'Cancelled.',
  noTask: 'No matching task. No keys sent.',
  taskChanged: 'The task has changed. No keys sent.',
  recap: {
    empty: 'There are no recorded keystrokes to review. The calculator was left untouched.',
    title: (intent: string) => 'Keystrokes for “' + intent + '”',
    state: {
      requested: 'Requested', accepted: 'Accepted', executed: 'Change observed',
      verified: 'Verified', unknown: 'Outcome unknown',
    },
    noKeys: 'No accepted keys recorded',
    top: (value: string) => 'Stack top ' + value,
    incompleteReceipt: 'Receipt of the full input could not be confirmed.',
    unknownWrite: 'The last input is unconfirmed. Check the stack or paper before sending any more keys.',
    end: 'No keys were sent during this review.',
  },
};
