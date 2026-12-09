import { reactive } from "vue";
import * as api from "../api/tauri";

/**
 * 技能图标缓存：同步负载不再内联 base64，组件按 id 取图标，
 * 缺失的 id 在同一批次里向后台拉一次，拿到后响应式回填。
 */
export const iconCache = reactive<Record<string, string>>(Object.create(null));

const MAX_ICONS = 1024;
const pending = new Set<string>();
let flushTimer: ReturnType<typeof setTimeout> | undefined;

function request(id: string) {
  pending.add(id);
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = undefined;
    void flush();
  }, 0);
}

async function flush() {
  const ids = [...pending];
  pending.clear();
  if (!ids.length) return;
  try {
    const icons = await api.skillIcons(ids);
    for (const id of ids) {
      // 没有图标的技能也记为空串，避免每次渲染都重新请求。
      setIcon(id, icons[id] || "");
    }
  } catch (e) {
    console.warn("读取技能图标失败", e);
  }
}

function setIcon(id: string, icon: string) {
  const keys = Object.keys(iconCache);
  if (keys.length >= MAX_ICONS && !(id in iconCache)) delete iconCache[keys[0]];
  iconCache[id] = icon;
}

/** 取技能图标（data URL）；尚未取到时返回空串并触发后台拉取。 */
export function skillIcon(id: string): string {
  if (!id) return "";
  const hit = iconCache[id];
  if (hit !== undefined) return hit;
  request(id);
  return "";
}
