export class AuthorizationDenied extends Error {}

// Clearing the stack needs state-bound confirmation. Model arguments,
// history, and the request itself grant no approval.
export function denyClearStack(): never {
  throw new AuthorizationDenied('清空栈需要单独确认当前栈和动作。请用户单独发送“清空栈”并在提示中确认，禁止换用其他按键。');
}
