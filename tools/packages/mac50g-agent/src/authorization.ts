export class AuthorizationDenied extends Error {}

// 清栈仅由独立的确认流程发起。模型参数、对话历史和用户原话都不能充当绑定现场的批准。
export function denyClearStack(): never {
  throw new AuthorizationDenied('清空栈需要单独确认当前栈和动作。请用户单独发送“清空栈”并在提示中确认，禁止换用其他按键。');
}
