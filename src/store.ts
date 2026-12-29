/**
 * 状态出口：按领域拆分到 src/stores/*，这里只做统一导出，调用方无需改动。
 *
 * - state：全局数据快照与跨页面 UI 状态
 * - translation：英文描述翻译缓存
 * - toasts：全局提示
 * - routing：页面跳转、作用域切换与深链恢复
 * - sync：技能库 / Agent 配置同步、分配与部署
 * - plan：全局分配的待应用变更计划
 * - discovery：本机工具发现
 * - icons：技能图标按需缓存（同步负载不再内联 base64）
 */
export * from "./stores/state";
export * from "./stores/translation";
export * from "./stores/toasts";
export * from "./stores/routing";
export * from "./stores/sync";
export * from "./stores/plan";
export * from "./stores/discovery";
export * from "./stores/icons";
