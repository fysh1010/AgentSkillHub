import { reactive, watch } from "vue";

export type FontScale = "small" | "normal" | "large";
const FONT_ZOOM: Record<FontScale, string> = { small: "0.92", normal: "1", large: "1.08" };

function readFlag(key: string, fallback: boolean): boolean {
  try {
    const value = localStorage.getItem(key);
    return value === null ? fallback : value === "1";
  } catch {
    return fallback;
  }
}

function readFontScale(): FontScale {
  try {
    const value = localStorage.getItem("ash.fontScale");
    if (value === "small" || value === "normal" || value === "large") return value;
  } catch { /* 本地存储不可用时使用默认值。 */ }
  return "normal";
}

/** 轻量本地偏好：不涉及后端配置，刷新后保持。 */
export const prefs = reactive({
  /** 自动把英文技能描述翻译为中文（默认开启） */
  autoTranslate: readFlag("ash.autoTranslate", true),
  /** 界面字号 */
  fontScale: readFontScale() as FontScale,
});

function applyFontScale() {
  try {
    document.documentElement.style.zoom = FONT_ZOOM[prefs.fontScale] || "1";
  } catch { /* 非浏览器环境忽略。 */ }
}

watch(
  () => prefs.autoTranslate,
  value => {
    try { localStorage.setItem("ash.autoTranslate", value ? "1" : "0"); } catch { /* 本地存储不可用时忽略。 */ }
  }
);

watch(
  () => prefs.fontScale,
  value => {
    try { localStorage.setItem("ash.fontScale", value); } catch { /* 本地存储不可用时忽略。 */ }
    applyFontScale();
  },
  { immediate: true }
);
