import { onBeforeUnmount, onMounted, watch, type WatchStopHandle } from "vue";
import { overlayStack } from "../utils/overlayStack";

/** 返回 true 表示已消费本次 Esc；返回 false/void 则继续交给下一层浮层。 */
export type EscapeHandler = () => boolean | void;

export interface UseEscOptions {
  /** 浮层当前是否处于激活状态；传入后仅在激活期间加入栈（打开即置顶）。 */
  active?: () => boolean;
  /** 浮层根元素，供全局焦点圈定使用。 */
  element?: () => HTMLElement | null;
}

let sequence = 0;
let retained = 0;

function onGlobalKeydown(event: KeyboardEvent) {
  if (event.key !== "Escape" || event.isComposing || event.defaultPrevented) return;
  if (overlayStack.escape()) event.preventDefault();
}

function retain() {
  if (retained++ === 0) window.addEventListener("keydown", onGlobalKeydown);
}

function release() {
  if (--retained === 0) window.removeEventListener("keydown", onGlobalKeydown);
}

/**
 * Esc 关闭弹窗：所有浮层共享一个全局浮层栈。
 * - 只有最上层激活的浮层收到 Esc，避免一次按键关闭两层；
 * - handler 返回 true 表示已处理，返回 false/void 时继续交给下一层；
 * - 传入 active 的浮层在打开时入栈（因此天然位于已打开的其他浮层之上）；
 * - 组件卸载时自动注销。
 */
export function useEsc(handler: EscapeHandler, options: UseEscOptions = {}) {
  let dispose: (() => void) | undefined;
  let stopWatch: WatchStopHandle | undefined;

  const register = () => {
    dispose?.();
    dispose = overlayStack.push({
      id: `esc-${++sequence}`,
      onEscape: handler,
      isActive: options.active,
      getElement: options.element,
    });
  };
  const unregister = () => {
    dispose?.();
    dispose = undefined;
  };

  onMounted(() => {
    retain();
    if (options.active) {
      stopWatch = watch(
        () => !!options.active!(),
        active => (active ? register() : unregister()),
        { immediate: true }
      );
    } else {
      register();
    }
  });

  onBeforeUnmount(() => {
    stopWatch?.();
    stopWatch = undefined;
    unregister();
    release();
  });
}
