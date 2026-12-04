import { createApp } from "vue";
import App from "./App.vue";
import "./styles/global.css";

// 原生下拉菜单优先消费 Esc，避免同时触发外层抽屉/弹窗的关闭监听。
if (CSS.supports("selector(select:open)")) {
  window.addEventListener("keydown", event => {
    if (event.key === "Escape" && document.querySelector("select:open")) event.stopImmediatePropagation();
  }, true);
}

createApp(App).mount("#app");
