import { onMounted, onUnmounted, reactive } from "vue";
import { workspaceStamp } from "../api/tauri";
import { discovery, discoverMachine, store } from "../store";

export const liveRefresh = reactive({ refreshing: false, lastUpdated: 0, error: "" });

const POLL_INTERVAL_MS = 5_000;
const MAX_POLL_INTERVAL_MS = 30_000;
const PERIODIC_DISCOVERY_MS = 300_000;

/** 无需新增系统依赖：仅在窗口可见时检查目录指纹，最小化后台唤醒与内存抖动。
 *  连续无变更时逐步拉长轮询间隔（5s → 30s），检测到变更或窗口重新激活时回到最短间隔。 */
export function useLiveRefresh() {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  let running = false;
  let previous: string | undefined;
  let lastDiscovery = Date.now();
  let interval = POLL_INTERVAL_MS;

  function schedule() {
    if (stopped || document.hidden) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(check, interval);
  }

  async function check() {
    if (stopped || running) return;
    if (document.hidden) return;
    if (store.assigning || store.loading || discovery.loading) {
      schedule();
      return;
    }
    running = true;
    try {
      liveRefresh.refreshing = true;
      const stamp = await workspaceStamp();
      if (stopped) return;
      if (previous === undefined) {
        // 首次启动已由 App.vue 执行初始加载，记录基线指纹避免重复全量扫描
        previous = stamp;
        lastDiscovery = Date.now();
        liveRefresh.lastUpdated = lastDiscovery;
      } else if (stamp !== previous) {
        // 有变更：回到最短间隔，保证后续改动能被及时发现。
        interval = POLL_INTERVAL_MS;
        await discoverMachine(true, true);
        if (stopped) return;
        previous = stamp;
        lastDiscovery = Date.now();
        liveRefresh.lastUpdated = lastDiscovery;
      } else {
        // 无变更：逐步拉长轮询间隔，降低持续磁盘 IO。
        interval = Math.min(interval * 2, MAX_POLL_INTERVAL_MS);
        if (Date.now() - lastDiscovery > PERIODIC_DISCOVERY_MS) {
          await discoverMachine(true, true);
          lastDiscovery = Date.now();
        }
      }
      liveRefresh.error = "";
    } catch (e) {
      liveRefresh.error = String(e);
    } finally {
      running = false;
      liveRefresh.refreshing = false;
      schedule();
    }
  }

  function wake() {
    if (document.hidden) {
      if (timer) {
        clearTimeout(timer);
        timer = undefined;
      }
      return;
    }
    // 窗口重新激活：立刻检查并回到最短间隔。
    interval = POLL_INTERVAL_MS;
    if (timer) clearTimeout(timer);
    void check();
  }

  onMounted(() => {
    window.addEventListener("focus", wake);
    document.addEventListener("visibilitychange", wake);
    // 启动后立即记录基线，避免窗口初始化到首次轮询之间的变更被当成基线吞掉。
    void workspaceStamp()
      .then(stamp => { if (!stopped && previous === undefined) previous = stamp; })
      .catch(() => {});
    schedule();
  });

  onUnmounted(() => {
    stopped = true;
    if (timer) clearTimeout(timer);
    window.removeEventListener("focus", wake);
    document.removeEventListener("visibilitychange", wake);
  });
}
