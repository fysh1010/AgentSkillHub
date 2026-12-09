import { reactive, watch } from "vue";
import * as api from "../api/tauri";
import { prefs } from "../composables/usePreferences";
import { createTranslationQueue } from "../utils/translationQueue";

// ---------- 英文描述翻译（全局缓存，后端另有一份磁盘缓存） ----------

/** 原文 → 译文 的内存缓存（响应式，译完卡片即刷新） */
export const transMap = reactive<Record<string, string>>(Object.create(null));
const MAX_TRANSLATIONS = 512;
const translationQueue = createTranslationQueue({
  enabled: prefs.autoTranslate,
  translate: api.translateText,
  onTranslated(text, translation) {
    const keys = Object.keys(transMap);
    if (keys.length >= MAX_TRANSLATIONS) delete transMap[keys[0]];
    transMap[text] = translation;
  },
});
watch(() => prefs.autoTranslate, translationQueue.setEnabled, { flush: "sync" });

/** 中文占比低于 30% 视为需要翻译 */
export function needsTranslation(text: string): boolean {
  if (!text || text.length < 8) return false;
  const cjk = (text.match(/[一-鿿]/g) || []).length;
  return cjk < text.length * 0.3;
}

/** 取译文（已译返回译文；否则后台发起翻译，返回当前最佳展示文本） */
export function ensureTranslate(text: string): string {
  if (!prefs.autoTranslate || !needsTranslation(text)) return text;
  if (transMap[text]) return transMap[text];
  translationQueue.request(text);
  return text; // 译好前先显示原文
}
