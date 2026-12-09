import { store, type ToastItem } from "./state";
import { friendlyError } from "../utils/errors";

let toastId = 0;
const toastTimers = new Map<number, ReturnType<typeof setTimeout>>();

export function toast(text: string, type: ToastItem["type"] = "info", action?: ToastItem["action"]) {
  const id = ++toastId;
  store.toasts.push({ id, type, text: type === "error" ? friendlyError(text) : text, action });
  toastTimers.set(id, setTimeout(() => removeToast(id), action ? 8000 : 3600));
}

export function removeToast(id: number) {
  const timer = toastTimers.get(id);
  if (timer) {
    clearTimeout(timer);
    toastTimers.delete(id);
  }
  const i = store.toasts.findIndex((t) => t.id === id);
  if (i >= 0) store.toasts.splice(i, 1);
}
