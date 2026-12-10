import { readonly, ref } from "vue";

export const appearanceOptions = [
  { id: "fluent", name: "Fluent 云母", color: "#0f6cbd", description: "清透蓝灰 · 细边框与悬浮层次" },
  { id: "material", name: "Material You", color: "#6750a4", description: "柔和紫调 · 圆润分层色面" },
  { id: "bento", name: "便当网格", color: "#426951", description: "模块卡片 · 清晰紧凑的层次" },
  { id: "glass", name: "玻璃拟态", color: "#5c54c7", description: "半透材质 · 高光与柔和光晕" },
  { id: "soft-gradient", name: "柔雾渐层", color: "#b74477", description: "粉紫渐层 · 柔软边缘与浮影" },
  { id: "neumorphism", name: "新拟物柔光", color: "#37699a", description: "同色柔光 · 双向明暗浮雕" },
  { id: "notion", name: "Notion 工作区", color: "#3b6d91", description: "纸感白灰 · 克制安静的工具界面" },
  { id: "swiss", name: "瑞士国际主义", color: "#c6382b", description: "黑白红 · 利落细框与精确秩序" },
  { id: "luxury", name: "奢华极简", color: "#796343", description: "暖纸香槟 · 精细边框与柔和层次" },
  { id: "oled", name: "OLED 深夜", color: "#8cbcff", description: "深黑蓝调 · 高对比的悬浮面板" },
] as const;

export type Appearance = typeof appearanceOptions[number]["id"];
const storageKey = "agentskillhub.appearance";
const legacyAppearance: Record<string, Appearance> = {
  monochrome: "fluent", blue: "fluent", latte: "material",
  mocha: "oled", tokyo: "oled", nord: "oled",
};

function loadAppearance(): Appearance {
  try {
    const saved = localStorage.getItem(storageKey);
    return appearanceOptions.some(option => option.id === saved) ? saved as Appearance : legacyAppearance[saved || ""] || "fluent";
  } catch {
    return "fluent";
  }
}

const appearance = ref<Appearance>(loadAppearance());

function setAppearance(value: Appearance) {
  appearance.value = value;
  document.documentElement.dataset.appearance = value;
  try { localStorage.setItem(storageKey, value); } catch { /* 受限存储环境仍允许本次切换。 */ }
}

// 在组件首次渲染前应用，避免已保存主题在启动时闪回默认配色。
document.documentElement.dataset.appearance = appearance.value;

export function useAppearance() {
  return { appearance: readonly(appearance), setAppearance };
}
