import { reactive, watch } from "vue";
import { readStored, writeStored } from "../utils/storage";

export type FontScale = "small" | "normal" | "large";
const FONT_ZOOM: Record<FontScale, string> = { small: "0.92", normal: "1", large: "1.08" };

function readFlag(key: string, fallback: boolean): boolean {
  const value = readStored(key, "");
  return value === "" ? fallback : value === "1";
}

function readFontScale(): FontScale {
  const value = readStored("ash.fontScale", "normal");
  return value === "small" || value === "normal" || value === "large" ? value : "normal";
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
  value => writeStored("ash.autoTranslate", value ? "1" : "0")
);

watch(
  () => prefs.fontScale,
  value => {
    writeStored("ash.fontScale", value);
    applyFontScale();
  },
  { immediate: true }
);
