import { SequenceProblem } from './sequence/diagnostic.js';

export class AuthorizationDenied extends SequenceProblem {}

// Clearing the stack needs state-bound confirmation. Model arguments,
// history, and the request itself grant no approval.
export function denyClearStack(): never {
  throw new AuthorizationDenied('clearApproval');
}
