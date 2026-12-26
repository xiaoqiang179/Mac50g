import type { en } from './en.js';

export const zhHans: typeof en = {
  thinking: '正在思考…',
  manual: '正在查阅 HP 50g 手册…',
  emptyRequest: '请求不能为空。',
  unavailable: '手册问答和导师跟练已暂停。当前仅支持计算器操作。',
  objects: '旧版对象列表已停用。可用 /recap 查看本会话上次实际按键记录。',
  disabled: '设备已禁用，本次未操作计算器。',
  cancelled: '已取消待办。',
  noTask: '没有匹配的可续做任务或已核实对象，未发送按键。',
  taskChanged: '任务已变更，未发送按键。',
  recap: {
    empty: '缺少关联任务的实际按键记录，无法复盘。没有操作计算器。',
    title: intent => '上次任务「' + intent + '」的记录',
    state: {
      requested: '已请求', accepted: '已接收', executed: '已观察变化',
      verified: '已验证', unknown: '结果未知',
    },
    noKeys: '缺少已接收按键',
    top: value => '栈顶 ' + value,
    incompleteReceipt: '未确认完整接收本次输入。',
    unknownWrite: '上次按键结果未知，请先读回栈或纸带核对，勿重发。',
    end: '本次复盘未发键。',
  },
};
