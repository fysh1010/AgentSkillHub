import { markRaw, reactive } from "vue";
import * as api from "../api/tauri";
import { store } from "./state";
import { loadAll, syncRequestToken } from "./sync";
import { toast } from "./toasts";
import type { MachineInventory } from "../types";

/** 本机工具发现结果（只读清单，供 Agents 与设置页使用）。 */
export const discovery = reactive({
  inventory: null as MachineInventory | null,
  loading: false,
  error: "",
});

let discoveryRequest: Promise<void> | null = null;
export function discoverMachine(refreshSkills = true, silent = false): Promise<void> {
  if (discoveryRequest) return discoveryRequest;
  discoveryRequest = runDiscovery(refreshSkills, silent).finally(() => { discoveryRequest = null; });
  return discoveryRequest;
}

async function runDiscovery(refreshSkills: boolean, silent: boolean): Promise<void> {
  discovery.loading = true;
  discovery.error = "";
  try {
    discovery.inventory = await api.refreshDiscovery();
    if (refreshSkills || !store.config) {
      await loadAll(silent);
    } else {
      const request = syncRequestToken();
      const agents = await api.refreshStatus();
      if (request === syncRequestToken()) {
        store.agents = markRaw(agents);
      }
    }
  } catch (e) {
    discovery.error = String(e);
    toast(`本机发现失败：${e}`, "error");
  } finally {
    discovery.loading = false;
  }
}
