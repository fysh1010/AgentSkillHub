/**
 * 弹层栈：统一管理所有浮层的 Esc 分发与焦点圈定目标。
 *
 * - 只有最上层「激活」的浮层接收 Esc，避免一次按键关闭两层。
 * - 处理函数返回 true 表示已消费本次 Esc，否则继续交给下一层。
 * - 纯逻辑，不依赖 DOM / Vue，便于在 Node 中直接测试。
 */
export interface OverlayEntry {
  id: string;
  /** 返回 true 表示已处理本次 Esc；返回 false/void 则继续交给下一层。 */
  onEscape?: () => boolean | void;
  /** 浮层当前是否处于激活状态；默认始终激活。 */
  isActive?: () => boolean;
  /** 浮层根元素，用于焦点圈定与滚动锁定。 */
  getElement?: () => HTMLElement | null;
}

export interface OverlayStack {
  /** 注册一个浮层，返回注销函数（可重复调用）。 */
  push(entry: OverlayEntry): () => void;
  /** 激活中的浮层，按注册顺序从新到旧排列。 */
  active(): OverlayEntry[];
  /** 最上层激活浮层。 */
  top(): OverlayEntry | undefined;
  /** 把 Esc 交给最上层能处理它的激活浮层；返回是否有浮层消费。 */
  escape(): boolean;
  /** 最上层激活浮层声明的根元素（没有声明则返回 null）。 */
  topElement(): HTMLElement | null;
  /** 当前已注册的浮层数量（含未激活）。 */
  size(): number;
}

export function createOverlayStack(): OverlayStack {
  const entries: OverlayEntry[] = [];
  const isActive = (entry: OverlayEntry) => (entry.isActive ? entry.isActive() : true);
  const active = () => entries.filter(isActive).reverse();
  return {
    push(entry) {
      entries.push(entry);
      let disposed = false;
      return () => {
        if (disposed) return;
        disposed = true;
        const index = entries.indexOf(entry);
        if (index >= 0) entries.splice(index, 1);
      };
    },
    active,
    top() {
      return active()[0];
    },
    escape() {
      for (const entry of active()) {
        if (!entry.onEscape) continue;
        if (entry.onEscape() === true) return true;
      }
      return false;
    },
    topElement() {
      for (const entry of active()) {
        const element = entry.getElement?.();
        if (element) return element;
      }
      return null;
    },
    size() {
      return entries.length;
    },
  };
}

/** 应用内共享的浮层栈。 */
export const overlayStack = createOverlayStack();
