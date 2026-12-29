<script setup lang="ts">
import { onMounted, onUnmounted, ref, computed, watch, nextTick } from "vue";
import { store, loadAll, toast, toggleSkill, ensureTranslate } from "../store";
import {
  marketSources,
  marketSkillDetail,
  marketInstall,
  marketSaveSource,
  marketRemoveSource,
  openMarketLink,
  skillsmpAccess,
  setSkillsmpKey,
  ensureSkillIcon,
  deployAgent,
  scanSkillSecurity,
  formatBytes,
} from "../api/tauri";
import type { MarketSource, MarketSkill, MarketSkillDetail, SecurityReport } from "../types";
import { useEsc } from "../composables/useEsc";
import SkillIcon from "../components/SkillIcon.vue";
import MarketDescription from "../components/MarketDescription.vue";
import MarketLoading from "../components/MarketLoading.vue";
import ConfirmDialog from "../components/ConfirmDialog.vue";
import CategoryPicker from "../components/CategoryPicker.vue";
import { skillCategories } from "../utils/skillCategories";
import { marketCategory } from "../utils/marketCategories";
import { useMarketScroll } from "../composables/useMarketScroll";
import { renderMarkdown } from "../utils/markdown";
import { invoke } from '@tauri-apps/api/core';

/** 抽屉内嵌模式：去掉页面级标题，仅保留市场浏览与安装。 */
withDefaults(defineProps<{ embedded?: boolean }>(), { embedded: false });
defineEmits<{ close: [] }>();

// Esc 关闭「安装后启用」弹窗（部署进行中不响应，避免误关）
useEsc(() => {
  if (installDialog.value) { closeInstallDialog(); return true; }
  if (showEnable.value && !enabling.value) { showEnable.value = false; return true; }
  if (showGitInstall.value && !gitBusy.value) { showGitInstall.value = false; return true; }
  if (selected.value) { closeDetail(); return true; }
  return false;
});

const sources = ref<MarketSource[]>([]);
interface GitCandidate { name: string; path: string; description: string }
const showGitInstall = ref(false);
const gitUrl = ref("");
const gitReference = ref("");
const gitBusy = ref(false);
const gitError = ref("");
const gitCandidates = ref<GitCandidate[]>([]);
const gitChecked = ref<string[]>([]);
async function previewGit() {
  if (gitBusy.value) return;
  if (!gitUrl.value.trim()) { gitError.value = "请输入 Git 仓库地址"; return; }
  gitBusy.value = true;
  gitError.value = "";
  gitCandidates.value = [];
  gitChecked.value = [];
  try {
    gitCandidates.value = await invoke<GitCandidate[]>("git_repo_preview", { url: gitUrl.value.trim(), reference: gitReference.value.trim() });
    if (!gitCandidates.value.length) gitError.value = "仓库中未找到包含 SKILL.md 的技能目录";
  } catch (e) {
    gitError.value = String(e);
  } finally {
    gitBusy.value = false;
  }
}
async function installGit(category: string) {
  gitBusy.value = true;
  gitError.value = "";
  try {
    const installed = await invoke<string[]>("git_install_skills", {
      url: gitUrl.value.trim(),
      reference: gitReference.value.trim(),
      paths: gitChecked.value,
      category,
      force: false,
      skillsRoot: store.config?.skills_root || "",
    });
    toast(`已从 Git 仓库安装 ${installed.length} 个技能`, "success");
    lastInstallDir.value = category;
    showGitInstall.value = false;
    await loadAll();
  } finally {
    gitBusy.value = false;
  }
}
type MarketResult = MarketSkill & { sourceId: string };
let browseRequest = 0;
function identify(skill: MarketResult) {
  return `${skill.sourceId}\0${skill.owner.toLowerCase()}\0${skill.reference || skill.name}`;
}
function fromSource(rows: MarketSkill[], sourceId: string): MarketResult[] {
  return rows.map(skill => ({ ...skill, category: marketCategory(skill.category, skill.topics, skill.name + ' ' + skill.description), sourceId }));
}
const activeSource = ref("");
const query = ref("");
const searchInput = ref("");
const skills = ref<MarketResult[]>([]);
const loading = ref(false);
const error = ref("");
const installing = ref("");
const installCategories = computed(() => skillCategories(store.skills));

// ---------- 安装目录选择 ----------
type InstallDialogTarget = { kind: "market"; skill: MarketResult } | { kind: "git" };
const installDialog = ref<InstallDialogTarget | null>(null);
const installDir = ref("");
const installDirError = ref("");
const installDirBusy = ref(false);
const installDirPicker = ref<HTMLElement | null>(null);
/** 记住上次成功安装的目录，下次默认选中 */
const lastInstallDir = ref("");

/** 与后端 validate_category_path 一致：/ 分段，每段是普通文件夹名（空表示技能库根目录） */
function normalizeInstallDir(raw: string): { value: string; error: string } {
  const value = raw.trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  if (!value) return { value: "", error: "" };
  for (const part of value.split("/")) {
    if (!part) return { value, error: "目录路径不能包含空的目录名" };
    if (/[\u0000-\u001f<>:"|?*]/.test(part)) return { value, error: `目录名「${part}」不能包含 <>:"|?* 或控制字符` };
    if (/^[._]/.test(part)) return { value, error: `目录名「${part}」不能以 . 或 _ 开头` };
    if (/[. ]$/.test(part)) return { value, error: `目录名「${part}」不能以 . 或空格结尾` };
    const stem = part.split(".")[0].toUpperCase();
    if (/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/.test(stem)) return { value, error: `目录名「${part}」是系统保留名称` };
  }
  return { value, error: "" };
}

function openInstallDialog(target: InstallDialogTarget) {
  if (installing.value || updating.value || gitBusy.value) return;
  if (target.kind === "git" && !gitChecked.value.length) return;
  installDir.value = lastInstallDir.value;
  installDirError.value = "";
  installDialog.value = target;
  void nextTick(() => installDirPicker.value?.querySelector("select")?.focus());
}

function closeInstallDialog() {
  if (installDirBusy.value) return;
  installDialog.value = null;
  installDirError.value = "";
}

watch(installDir, () => {
  if (installDirError.value) installDirError.value = "";
});

const installDialogTitle = computed(() => {
  const target = installDialog.value;
  if (!target) return "";
  if (target.kind === "market") return `将「${target.skill.display_name}」安装到中央技能库：`;
  return `将从 Git 仓库选中的 ${gitChecked.value.length} 个技能安装到中央技能库：`;
});

const installDirClean = computed(() => normalizeInstallDir(installDir.value).value);
const installPreview = computed(() => {
  const target = installDialog.value;
  const dir = installDirClean.value;
  if (target?.kind === "market") return dir ? `${dir}/${target.skill.name}` : target.skill.name;
  if (target?.kind === "git") return dir ? `${dir}（每个技能一个同名子目录）` : "技能库根目录（每个技能一个同名子目录）";
  return "";
});

async function confirmInstallDir() {
  const target = installDialog.value;
  if (!target || installDirBusy.value) return;
  const { value: dir, error } = normalizeInstallDir(installDir.value);
  if (error) {
    installDirError.value = error;
    return;
  }
  installDirError.value = "";
  installDirBusy.value = true;
  try {
    if (target.kind === "market") await installMarket(target.skill, dir);
    else await installGit(dir);
    lastInstallDir.value = dir;
    installDialog.value = null;
  } catch (e) {
    installDirError.value = String(e);
  } finally {
    installDirBusy.value = false;
  }
}

const showAddSource = ref(false);
const newSource = ref<MarketSource>({ id: "", kind: "github", name: "", repo: "", subpath: "" });
const sourceBusy = ref(false);
const hasMore = ref(false);
const totalCount = ref<number>();
interface BrowsePage {skills:MarketSkill[];has_more:boolean;total?:number}
const browsePage=(sourceId:string,query:string,page:number)=>invoke<BrowsePage>('market_browse_page',{sourceId,query,page});
const skillsmpKeySet = ref(false);
const showSkillsmpKey = ref(false);
const skillsmpKey = ref("");
async function saveSkillsmpKey(clear = false) {
  if (sourceBusy.value) return;
  sourceBusy.value = true;
  try {
    skillsmpKeySet.value = await setSkillsmpKey(clear ? '' : skillsmpKey.value);
    skillsmpKey.value = '';
    showSkillsmpKey.value = false;
    toast(clear ? '已切换为匿名访问' : 'SkillsMP API Key 已保存', 'success');
  } catch (e) {
    toast(String(e), 'error');
  } finally {
    sourceBusy.value = false;
  }
}
const activeSourceInfo = computed(() => sources.value.find(s => s.id === activeSource.value));
const customSource = computed(() => !!activeSourceInfo.value && !activeSource.value.startsWith('builtin:') && !["clawhub", "tencent-skillhub", "skills-sh", "skillsmp"].includes(activeSource.value));
function startSourceEdit(source?: MarketSource) {
  newSource.value = source ? { ...source } : { id: "", kind: "github", name: "", repo: "", subpath: "" };
  showAddSource.value = true;
}
function sourceUrl(source: MarketSource) {
  if(source.kind === "skillhub") return "https://skillhub.cn";
  if(source.kind === "clawhub") return "https://clawhub.ai";
  if(source.kind === "github") return `https://github.com/${source.repo}${source.subpath ? '/tree/HEAD/'+source.subpath : ''}`;
  return source.repo;
}
async function openSource(source = activeSourceInfo.value) {
  if(!source)return;
  try { await openMarketLink(sourceUrl(source)); } catch(e) { toast(String(e), "error"); }
}
const selected = ref<MarketResult | null>(null);
const detail = ref<MarketSkillDetail | null>(null);
const detailLoading = ref(false);
const detailError = ref("");
const detailTab = ref<"content" | "files">("content");
const detailCache = new Map<string, MarketSkillDetail>();
let detailRequest = 0;

function closeDetail() {
  detailRequest++;
  selected.value = null;
  detail.value = null;
  detailLoading.value = false;
}

async function openDetail(skill: MarketResult) {
  selected.value = skill;
  detail.value = null;
  detailError.value = "";
  detailLoading.value = false;
  detailTab.value = "content";
  const request = ++detailRequest;
  if (!["skillhub", "github", "modelscope"].includes(skill.source_kind)) return;
  const key = `${skill.sourceId}:${skill.owner}:${skill.reference}@${skill.version}`;
  const cached = detailCache.get(key);
  if (cached && !cached.preview_error) { detail.value = cached; return; }
  detailLoading.value = true;
  try {
    const result = skill.source_kind==='modelscope'
      ? await invoke<MarketSkillDetail>('market_modelscope_detail',{path:skill.owner})
      : skill.source_kind==='github'
      ? await invoke<MarketSkillDetail>('market_github_detail',{repo:skill.owner,path:skill.reference})
      : await marketSkillDetail(skill.reference,skill.owner);
    if (request === detailRequest) {
      if (!result.preview_error) {
        if (detailCache.size >= 8) detailCache.delete(detailCache.keys().next().value!);
        detailCache.set(key, result);
      }
      detail.value = result;
    }
  } catch (e) {
    if (request === detailRequest) detailError.value = String(e);
  } finally {
    if (request === detailRequest) detailLoading.value = false;
  }
}

function installFromDetail() {
  if (!selected.value) return;
  const skill = selected.value;
  closeDetail();
  openInstallDialog({ kind: "market", skill });
}

function updateFromDetail() {
  if (!selected.value) return;
  const skill = selected.value;
  closeDetail();
  void doUpdate(skill);
}

const activeKind = computed(
  () => sources.value.find((s) => s.id === activeSource.value)?.kind || ""
);

// ---------- 分类筛选 ----------

const activeCat = ref("全部");
const sortBy = ref('popular');

/// 官方分类 key → 中文标签（兼容腾讯 SkillHub 与 ClawHub 两套分类体系）
const CATEGORY_LABELS: Record<string, string> = {
  "ai-agent": "AI Agent",
  "dev-programming": "开发编程",
  "office-efficiency": "办公效率",
  "business-ops": "商业运营",
  education: "教育学习",
  professional: "专业服务",
  "content-creation": "内容创作",
  "knowledge-management": "知识管理",
  "life-service": "生活服务",
  "data-analysis": "数据分析",
  "design-media": "设计媒体",
  knowledge: "知识",
  development: "开发",
  creative: "创意",
  productivity: "效率",
  github: "GitHub",
};

function catLabel(c: string): string {
  return c ? CATEGORY_LABELS[c] || c : "未分类";
}

/// ClawHub 推荐 feed 没有官方分类，用首个 topic 分组；常见 topic 给中文标签
const TOPIC_LABELS: Record<string, string> = {
  automation: "自动化",
  "ai-coding-tool": "AI 编程",
  "code-iteration": "代码迭代",
  workflow: "工作流",
  "claude-code": "Claude Code",
  search: "搜索",
  pdf: "PDF",
  browser: "浏览器",
  github: "GitHub",
  git: "Git",
  testing: "测试",
  security: "安全",
  documentation: "文档",
  design: "设计",
  writing: "写作",
  data: "数据",
  api: "API",
  database: "数据库",
  productivity: "效率",
  devops: "DevOps",
  monitoring: "监控",
  "mcp": "MCP",
};

function topicLabel(t: string): string {
  return TOPIC_LABELS[t.toLowerCase()] || t;
}

/// 当前结果集的分类分布（按技能数量降序）
const categories = computed(() => {
  const map = new Map<string, number>();
  skills.value.forEach((s) => {
    const c = s.category || "";
    if (c) map.set(c, (map.get(c) || 0) + 1);
  });
  return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
});

/// 应用分类筛选后的列表
const filteredSkills = computed(() => {
  if (activeCat.value === "全部") return skills.value;
  return skills.value.filter((s) => (s.category || "") === activeCat.value);
});

/// 分类分组的推荐区：每个分类一个区块，区内按下载量降序（推荐 = 各分类热门优先）
const grouped = computed(() => {
  const sorted = [...filteredSkills.value].sort((a,b) => sortBy.value === 'name' ? a.display_name.localeCompare(b.display_name,'zh') : b.downloads-a.downloads || b.stars-a.stars);
  if (sortBy.value !== 'category') return [{cat:'all',label:sortBy.value==='name'?'按名称':'热门优先',skills:sorted}];
  const map = new Map<string, MarketResult[]>();
  for (const s of sorted) {
    const c = s.category || "";
    if (!map.has(c)) map.set(c, []);
    map.get(c)!.push(s);
  }
  return Array.from(map.entries())
    .map(([c, list]) => {
      list.sort((a, b) => b.downloads - a.downloads || b.stars - a.stars);
      return { cat: c, label: topicLabel(c), skills: list };
    })
    .sort((a, b) => b.skills.length - a.skills.length);
});

async function loadSources() {
  try {
    sources.value = await marketSources();
    // A damaged optional credential file must not block other market sources.
    skillsmpKeySet.value = await skillsmpAccess().catch(() => false);
    const cfgSources = store.config?.market_sources || [];
    if (cfgSources.length) sources.value = cfgSources;
    if (!sources.value.find((s) => s.id === activeSource.value)) {
      // 默认选中腾讯源（排在最前）：官方中文描述 + 精选热门榜，首次加载最快
      const prefer = sources.value.find((s) => s.kind === "skillhub");
      activeSource.value = (prefer || sources.value[0])?.id || "";
    }
    await browse();
  } catch (e) {
    toast(String(e), "error");
  }
}

async function browse() {
  if (!activeSource.value) return;
  const request = ++browseRequest;
  const sourceId = activeSource.value;
  const keyword = searchInput.value.trim();
  closeDetail();
  skills.value = [];
  totalCount.value=undefined;
  loadingMore.value = false;
  hasMore.value = false;
  loading.value = true;
  error.value = "";
  query.value = keyword;
  activeCat.value = "全部";
  page.value = 1;
  noMore.value = false;
  moreError.value='';
  if (activeKind.value === "directory") { skills.value = []; loading.value = false; return; }
  if (activeKind.value === "skillsmp" && !query.value) {
    skills.value = [];
    hasMore.value = false;
    loading.value = false;
    return;
  }
  try {
    const result=await browsePage(sourceId,keyword,1);
    if(request!==browseRequest)return;
    skills.value=fromSource(result.skills,sourceId);
    hasMore.value=result.has_more;
    totalCount.value=typeof result.total==='number'?result.total:undefined;
    // 已安装但缺本地图标的技能，后台补官方图标（落盘后刷新技能库展示）
    backfillIcons();
  } catch (e) {
    if (request !== browseRequest) return;
    skills.value = [];
    error.value = String(e);
  } finally {
    if (request === browseRequest) loading.value = false;
  }
}

/** 已安装但技能目录里没有官方图标的，逐个补图（市场卡片显示的那张：官方图优先，发布者头像兜底） */
function backfillIcons() {
  const todo = skills.value.filter((s) => s.installed && officialImg(s));
  if (!todo.length) return;
  let saved = 0;
  Promise.all(
    todo.map((s) =>
      ensureSkillIcon(s.name, officialImg(s))
        .then((r) => {
          if (r !== "exists") saved += 1;
        })
        .catch(() => {})
    )
  ).then(() => {
    if (saved) {
      toast(`已为 ${saved} 个技能补上官方图标`, "success");
      loadAll();
    }
  });
}

// ---------- 分页 + 无限滚动 ----------

const page = ref(1);
const loadingMore = ref(false);
const noMore = ref(false);
const moreError = ref('');
const canLoadMore = computed(() => !loading.value && !noMore.value && hasMore.value);

/** 跨页去重（ClawHub 两个排序维度的流可能重复出现同一技能） */
function appendDeduped(more: MarketResult[]) {
  const seen = new Set(skills.value.map(identify));
  skills.value = [...skills.value, ...more.filter(skill => {
    const key = identify(skill);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  })];
}

async function loadMore() {
  if (loadingMore.value || !activeSource.value || !canLoadMore.value) return;
  const request = browseRequest;
  const sourceId = activeSource.value;
  const keyword = query.value;
  loadingMore.value = true;
  try {
    const next = page.value + 1;
    moreError.value='';
    const result=await browsePage(sourceId,keyword,next);
    if(request!==browseRequest)return;
    const more=result.skills;
    hasMore.value=result.has_more;
    totalCount.value=typeof result.total==='number'?result.total:undefined;
    page.value=next;
    if (!more.length) {
      noMore.value = true;
      return;
    }
    appendDeduped(fromSource(more, sourceId));
  } catch (e) {
    if (request === browseRequest) moreError.value=String(e);
  } finally {
    if (request === browseRequest) loadingMore.value = false;
  }
}

// 滚动到底自动加载：哨兵元素进入视口即触发
const sentinel = ref<HTMLElement | null>(null);
useMarketScroll(sentinel,()=>canLoadMore.value&&!loadingMore.value&&!moreError.value,()=>void loadMore());
onUnmounted(() => {
  browseRequest++;
  detailRequest++;
  detailCache.clear();
  skills.value = [];
});

/** 按已在“选择安装目录”弹窗确认的分类安装（成功时抛错给弹窗内联展示） */
async function installMarket(s: MarketResult, category: string) {
  installing.value = identify(s);
  try {
    const key = await marketInstall(s.sourceId, s.reference, s.owner, officialImg(s), false, category);
    toast(
        s.name === s.display_name && !category
          ? `「${s.display_name}」已安装到技能库`
          : `「${s.display_name}」已安装到技能库（目录：${key}）`,
        "success"
    );
    await loadAll();
    s.installed = true;
    // 安装成功后引导启用到 Agent
    pendingSkill.value = s;
    pendingKey.value = key;
    enableAgents.value = [];
    showEnable.value = true;
    // 安装到本地后可扫描内容安全
    scanSkillSecurity(key).then((r) => {
      secReport.value = r;
    }).catch(() => {});
  } finally {
    installing.value = "";
  }
}

function requestInstall(s: MarketResult) {
  openInstallDialog({ kind: "market", skill: s });
}

// ---------- 安装后一键启用到 Agent ----------

const showEnable = ref(false);
const pendingSkill = ref<MarketResult | null>(null);
const pendingKey = ref("");
const enableAgents = ref<string[]>([]);
const enabling = ref(false);
const secReport = ref<SecurityReport | null>(null);

function toggleEnableAgent(id: string) {
  const i = enableAgents.value.indexOf(id);
  if (i >= 0) enableAgents.value.splice(i, 1);
  else enableAgents.value.push(id);
}

async function confirmEnable() {
  if (!pendingSkill.value || enabling.value) return;
  const slug = pendingKey.value;
  enabling.value = true;
  try {
    for (const id of enableAgents.value) {
      await toggleSkill(id, slug, true);
      await deployAgent(id, false);
    }
    toast(
      enableAgents.value.length
        ? `已启用到 ${enableAgents.value.length} 个 Agent`
        : "已跳过启用，稍后可在 Agent 配置中手动勾选",
      "success"
    );
    showEnable.value = false;
    pendingSkill.value = null;
    await loadAll();
  } catch (e) {
    toast(String(e), "error");
  } finally {
    enabling.value = false;
  }
}

async function addSource() {
  if(sourceBusy.value)return;
  sourceBusy.value=true;
  try {
    const source = { ...newSource.value, id: newSource.value.id || `custom-${Date.now()}-${Math.random().toString(36).slice(2,7)}` };
    await marketSaveSource(source);
    await loadAll();
    activeSource.value = source.id;
    showAddSource.value = false;
    toast("市场源已保存", "success");
    await loadSources();
  } catch (e) {
    toast(String(e), "error");
  } finally { sourceBusy.value=false; }
}

const confirmAction = ref<{ title: string; message: string; run: () => Promise<void> } | null>(null);
const confirmBusy = ref(false);

async function runConfirm() {
  if (!confirmAction.value || confirmBusy.value) return;
  confirmBusy.value = true;
  try {
    await confirmAction.value.run();
    confirmAction.value = null;
  } catch (e) {
    toast(String(e), "error");
  } finally {
    confirmBusy.value = false;
  }
}

function removeSource(s: MarketSource) {
  confirmAction.value = {
    title: "删除市场源",
    message: `删除市场源「${s.name}」？已安装的技能不受影响。`,
    run: async () => {
      await marketRemoveSource(s.id);
      await loadAll();
      toast("已删除", "success");
      await loadSources();
    },
  };
}

function fmtDownloads(n: number): string {
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

// ---------- 英文描述翻译 ----------

function showDesc(d: string): string {
  return ensureTranslate(d) || "（无描述）";
}

function fmtDate(ts: number): string {
  if (!ts) return "";
  const d = new Date(ts * 1000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate()
  ).padStart(2, "0")}`;
}

// ---------- 图标 / 美化工具 ----------

// 官方图标优先级：技能官方图标 → 作者头像 → 自动分类图标。
function officialImg(s: MarketSkill): string {
  return s.icon_url || s.owner_image || "";
}

/// 热门标记：ClawHub 用官方 featured，其余按下载量判定
function isHot(s: MarketSkill): boolean {
  return s.downloads >= 50000;
}

// ---------- 更新检测 ----------

/** 本地已装技能的版本号 */
function localVersion(slug: string): string {
  const s = store.skills.find((x) => x.key === slug || x.key.endsWith("/" + slug));
  return s?.version || "";
}

/** 语义化版本比较：latest 是否比 current 新 */
function isNewer(latest: string, current: string): boolean {
  const parse = (v: string) =>
    v
      .replace(/^v/i, "")
      .split(/[.-]/)
      .map((x) => parseInt(x, 10) || 0);
  const a = parse(latest);
  const b = parse(current);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] || 0;
    const y = b[i] || 0;
    if (x !== y) return x > y;
  }
  return false;
}

function hasUpdate(s: MarketSkill): boolean {
  if (!s.installed || !s.version) return false;
  const cur = localVersion(s.name);
  if (!cur) return false;
  return isNewer(s.version, cur);
}

const updating = ref("");

function doUpdate(s: MarketResult) {
  if (updating.value || installing.value) return;
  confirmAction.value = {
    title: "更新技能",
    message: `更新「${s.display_name}」到 ${s.version}？\n下载完成后替换当前版本，保留原分类，旧版本保存在回收站。`,
    run: async () => {
      updating.value = identify(s);
      try {
        await marketInstall(s.sourceId, s.reference, s.owner, officialImg(s), true);
        toast(`「${s.display_name}」已更新到 ${s.version}`, "success");
        await loadAll();
      } finally {
        updating.value = "";
      }
    },
  };
}

/** 待启用技能的风险提示 */
const enableRisk = computed(() => {
  const slug = pendingKey.value;
  if (!slug) return "";
  const s = store.skills.find((x) => x.key === slug);
  if (s?.has_scripts) return "该技能包含 scripts/ 可执行脚本，建议先在技能库「查看全文」确认内容再启用";
  return "";
});

function sourceLabel(s: MarketSkill): string {
  if (s.source_kind === "skillhub") return "腾讯";
  if (s.source_kind === "clawhub") return "ClawHub";
  if (s.source_kind === "github") return "GitHub";
  if (s.source_kind === "skills-sh") return "skills.sh";
  if (s.source_kind === "skillsmp") return "SkillsMP";
  if (s.source_kind === "modelscope") return "魔搭";
  return s.source_kind || "市场";
}

function sourcePillMark(s: MarketSource): string {
  if (s.kind === "skillhub") return "🎯";
  if (s.kind === "clawhub") return "🐙";
  if (s.kind === "github") return "📦";
  if (s.kind === "skills-sh") return "↗";
  if (s.kind === "skillsmp") return "⌕";
  if (s.kind === "modelscope") return "◈";
  if (s.kind === "directory") return "◈";
  return "";
}

onMounted(loadSources);
</script>

<template>
  <div class="skill-market" :class="{ embedded }">
    <header v-if="!embedded" class="page-head">
      <div>
        <h1>安装技能</h1>
        <p class="sub">
          从腾讯 SkillHub / 阿里魔搭 / ClawHub / skills.sh / 自定义源安装到中央仓库（{{
            store.config?.skills_root || '未设置'
          }}）
        </p>
      </div>
      <div class="head-actions">
        <button class="btn" @click="showGitInstall = true">从 Git 仓库安装</button>
        <button class="btn" @click="showAddSource ? showAddSource=false : startSourceEdit()">
          {{ showAddSource ? "取消" : "+ 添加技能源" }}
        </button>
      </div>
    </header>
    <div v-else class="embedded-bar">
      <div class="head-actions">
        <button class="btn" @click="showGitInstall = true">从 Git 仓库安装</button>
        <button class="btn" @click="showAddSource ? showAddSource=false : startSourceEdit()">
          {{ showAddSource ? "取消" : "+ 添加技能源" }}
        </button>
      </div>
    </div>

    <div class="catalog-content">
    <!-- 新增源 -->
    <form v-if="showAddSource" class="card add-source" @submit.prevent="addSource()">
      <select v-model="newSource.kind" class="input" aria-label="技能源类型" :disabled="sourceBusy"><option value="github">GitHub 技能仓库</option><option value="directory">网站目录</option></select>
      <input v-model="newSource.name" class="input" placeholder="显示名（如 团队技能）" aria-label="技能源名称" required :disabled="sourceBusy" maxlength="80" />
      <input v-model="newSource.repo" class="input" :placeholder="newSource.kind==='github'?'GitHub 仓库（owner/repo）':'完整目录网址（https://…）'" aria-label="技能源地址" required :disabled="sourceBusy" />
      <input v-if="newSource.kind==='github'" v-model="newSource.subpath" class="input" placeholder="技能子路径（可选，如 skills）" aria-label="技能源子路径" :disabled="sourceBusy" />
      <button class="btn primary" :disabled="sourceBusy">{{sourceBusy?'正在保存…':'保存来源'}}</button>
      <p class="source-explain">{{newSource.kind==='github'?'列出指定目录中的技能并安装到中央仓库。':'在浏览器打开目录网站；取得技能仓库地址后可添加 GitHub 源安装。'}}</p>
    </form>

    <!-- 源切换 -->
    <div class="sources">
      <button
        v-for="s in sources"
        :key="s.id"
        class="source-pill"
        :class="{ active: activeSource === s.id }"
        @click="activeSource = s.id; browse()"
      >
        <span class="pill-mark">{{ sourcePillMark(s) }}</span>
        {{ s.name }}
        <span v-if="s.kind === 'skillhub'" class="pill-official">官方</span>
        <small v-if="s.kind==='directory'">网站目录</small>
      </button>
    </div>
    <div v-if="activeSourceInfo" class="source-actions"><button class="text-btn" @click="openSource()">查看来源 ↗</button><template v-if="customSource"><button class="text-btn" @click="startSourceEdit(activeSourceInfo)">编辑此源</button><button class="text-btn" @click="removeSource(activeSourceInfo)">移除此源</button></template><span v-if="activeKind==='skills-sh'">本周趋势榜 · 按名称或仓库筛选；安装量为榜单统计</span></div>
    <div v-if="activeKind === 'skillsmp'" class="skillsmp-access">
      <span>SkillsMP 官方 API · {{ skillsmpKeySet ? '已配置 API Key' : '匿名访问' }}</span>
      <button class="btn" @click="showSkillsmpKey = !showSkillsmpKey">
        {{ showSkillsmpKey ? '收起' : 'API Key 设置' }}
      </button>
      <form v-if="showSkillsmpKey" @submit.prevent="saveSkillsmpKey()">
        <input v-model="skillsmpKey" class="input" type="password" autocomplete="off"
          aria-label="SkillsMP API Key" placeholder="可选：输入你自己的 SkillsMP API Key" />
        <button class="btn primary" :disabled="sourceBusy || !skillsmpKey.trim()">保存</button>
        <button type="button" class="btn" :disabled="sourceBusy || !skillsmpKeySet" @click="saveSkillsmpKey(true)">
          使用匿名访问
        </button>
        <p>密钥只保存在本机应用配置中，用于 SkillsMP 请求。匿名和认证访问均受来源额度限制。</p>
      </form>
    </div>
    <div v-if="activeKind==='directory' && activeSourceInfo" class="card directory-source"><SkillIcon :name="activeSourceInfo.name" :identity="activeSourceInfo.id"/><div><h3>{{activeSourceInfo.name}}</h3><p>打开目录查看技能，复制 GitHub 仓库地址后添加为技能源。网站目录提供浏览入口。</p><code>{{activeSourceInfo.repo}}</code></div><button class="btn primary" @click="openSource()">打开目录 ↗</button></div>

    <div v-if="activeKind!=='directory'" class="market-controls">
    <!-- 搜索（clawhub / skillhub 支持关键词；github 留空列全部） -->
    <div v-if="activeKind!=='directory'" class="search-bar">
      <input
        v-model="searchInput"
        class="input"
        :placeholder="
          activeKind === 'skillsmp' ? '搜索 SkillsMP 技能，例如 pdf、browser、react…' : activeKind === 'skills-sh' ? '筛选本周趋势中的名称或 GitHub 仓库…' : activeKind === 'github'
            ? '按名称、目录或功能筛选官方仓库技能'
            : activeKind === 'clawhub'
              ? '搜索 ClawHub 技能（留空浏览社区推荐 feed）'
              : '搜索技能关键词，如 screenshot、pdf、design…（留空即浏览下载量热门榜）'
        "
        @keyup.enter="browse()"
      />
      <button class="btn primary" @click="browse()" :disabled="loading">
        {{ loading ? "加载中…" : "搜索" }}
      </button>
    </div>

    <div class="market-options">
    <label class="sort-control" title="优先来源下载量，其次收藏或 Star。分类与排序作用于已加载结果。">排序 <select v-model="sortBy" aria-label="技能市场排序"><option value="popular">热门优先</option><option value="category">按功能分组</option><option value="name">按名称</option></select></label>
    <p v-if="skills.length" class="catalog-count">已加载 {{skills.length}}<span v-if="totalCount!==undefined"> / {{totalCount.toLocaleString()}}</span> 项 · 每页 60 项</p>
    </div>
    <!-- 分类筛选（基于当前结果集动态生成） -->
    <div v-if="categories.length > 1" class="cats">
      <button class="cat" :class="{ active: activeCat === '全部' }" @click="activeCat = '全部'">
        全部 <span class="cat-count">{{ skills.length }}</span>
      </button>
      <button
        v-for="[c, n] in categories"
        :key="c"
        class="cat"
        :class="{ active: activeCat === c }"
        @click="activeCat = c"
      >
        {{ topicLabel(c) }} <span class="cat-count">{{ n }}</span>
      </button>
    </div>
    </div>

    <div v-if="error" class="err-box">{{ error }}</div>
    <MarketLoading v-if="loading" :key="activeSource" :source="activeSourceInfo?.name" />

    <!-- 技能卡片：按分类分组展示，区内热门优先 -->
    <template v-for="g in grouped" :key="g.cat">
      <div v-if="sortBy==='category'&&g.skills.length" class="group-head">
        <span class="group-title">{{ g.label }}</span>
        <span class="group-count">{{ g.skills.length }} 个技能</span>
        <span class="group-line"></span>
      </div>
      <div class="grid">
      <div
        v-for="s in g.skills"
        :key="identify(s)"
        class="card mk"
        :class="{ featured: s.featured }"
        tabindex="0"
        :aria-label="`查看 ${s.display_name} 的技能详情`"
        @click="openDetail(s)"
        @keydown.enter.self="openDetail(s)"
        @keydown.space.self.prevent="openDetail(s)"
      >
        <div class="mk-head">
          <SkillIcon class="mk-icon" :name="s.name + ' ' + s.display_name" :identity="s.name" :description="s.description" :src="officialImg(s)" :fallback-src="s.icon_url ? s.owner_image : ''" />
          <div class="mk-title">
            <div class="mk-name-row">
              <b class="mk-name" :title="s.name">{{ s.display_name }}</b>
              <span v-if="hasUpdate(s)" class="badge amber" title="市场有新版本">可更新</span>
              <span v-if="s.featured" class="badge gold" title="官方精选">精选</span>
              <span v-else-if="isHot(s)" class="badge hot" :title="`下载量 ${s.downloads}`">热门</span>
            </div>
            <div class="mk-sub">
              <span v-if="s.owner" class="mk-owner" :title="s.reference">
                <img
                  v-if="s.owner_image"
                  class="avatar"
                  :src="s.owner_image"
                  alt=""
                  loading="lazy"
                  decoding="async"
                  @error="s.owner_image = ''"
                />
                @{{ s.owner }}
              </span>
              <span v-if="s.version" class="mk-version">{{ s.version }}</span>
              <span class="mk-src" :class="'src-' + (s.source_kind || 'other')">{{
                sourceLabel(s)
              }}</span>
            </div>
          </div>
        </div>

        <MarketDescription :text="s.description" :title="s.display_name" />

        <div v-if="s.topics && s.topics.length" class="mk-topics">
          <span v-for="t in s.topics.slice(0, 2)" :key="t" class="topic" :title="t">{{ t }}</span>
        </div>

        <div class="mk-meta">
          <span class="meta-left">
            <span v-if="s.security === 'pass'" class="sec pass" title="已通过上游安全扫描">
              🛡️ 安全
            </span>
            <span v-else-if="s.security === 'warn'" class="sec warn" title="安全扫描有告警，请留意">
              ⚠️ 留意
            </span>
            <span v-if="s.downloads" class="meta-t" title="安装量">⬇ {{ fmtDownloads(s.downloads) }}</span>
            <span v-if="s.updated_ts" class="meta-t meta-date">{{ fmtDate(s.updated_ts) }}</span>
          </span>
          <span class="mk-actions">
            <button class="mk-detail-link" @click.stop="openDetail(s)">详情</button>
            <template v-if="s.installed">
              <button
                v-if="hasUpdate(s)"
                class="btn primary mk-install"
                :disabled="!!updating || !!installing"
                @click.stop="doUpdate(s)"
              >
                {{ updating === identify(s) ? "更新中…" : `更新到 ${s.version}` }}
              </button>
              <span v-else class="badge green">✓ 已安装</span>
            </template>
            <button
              v-else
              class="btn primary mk-install"
              :disabled="!!installing || !!updating"
              @click.stop="requestInstall(s)"
            >
              {{ installing === identify(s) ? "安装中…" : "安装" }}
            </button>
          </span>
        </div>
      </div>
      </div>
    </template>

    <!-- 无限滚动：滚到底部自动加载下一页 -->
    <div ref="sentinel" style="height: 1px"></div>
    <div
      v-if="loadingMore || canLoadMore"
      class="load-hint"
    >
      {{ loadingMore ? "正在加载更多…" : "下滑加载更多" }}
      <button v-if="canLoadMore&&!loadingMore&&!moreError" class="btn" @click="loadMore()">加载下一页</button>
    </div>
    <p v-if="moreError" class="err-box">{{moreError}} <button class="btn" @click="loadMore()">重试加载</button></p>

    <!-- 空状态 -->
    <div
      v-if="activeKind!=='directory' && !loading && !filteredSkills.length && !error"
      class="card empty"
      style="margin-top: 8px"
    >
      <div class="icon">⌕</div>
      <template v-if="activeCat !== '全部'">该分类下没有技能，换个分类看看。</template>
      <template v-else-if="activeKind === 'clawhub' && !query">
        ClawHub 暂无推荐内容，试试关键词 screenshot、pdf、browser。
      </template>
      <template v-else-if="activeKind === 'github'">该仓库下没有技能目录。</template>
      <template v-else-if="activeKind==='skillsmp' && !query">输入关键词后搜索 SkillsMP，查看说明和图标，选择技能即可安装到中央仓库。</template>
      <template v-else>没有找到技能，换个关键词试试。</template>
    </div>

    </div>
    <!-- 市场详情：列表信息即刻可见，腾讯源再加载官方详情和公开 SKILL.md。 -->
    <div v-if="selected" class="modal-mask" @click.self="closeDetail">
      <section class="modal market-detail" role="dialog" aria-modal="true" :aria-label="`${selected.display_name} 技能详情`">
        <div class="modal-head market-detail-head">
          <SkillIcon :name="selected.name + ' ' + selected.display_name" :identity="selected.name" :description="selected.description" :src="officialImg(selected)" :fallback-src="selected.icon_url ? selected.owner_image : ''" />
          <div class="market-detail-title">
            <span class="market-detail-source">{{ sourceLabel(selected) }} <span v-if="detail?.publisher_source">· {{ detail.publisher_source === 'official' ? '官方发布' : '社区发布' }}</span></span>
            <h2>{{ selected.display_name }}</h2>
            <code>{{ selected.name }}</code>
          </div>
          <button class="btn ghost" aria-label="关闭详情" @click="closeDetail">✕</button>
        </div>
        <div class="modal-body market-detail-body">
          <div class="market-detail-stats">
            <div><b>{{ fmtDownloads(detail?.downloads ?? selected.downloads) }}</b><span>{{selected.source_kind==='skills-sh'?'榜单安装量':'下载量'}}</span></div>
            <div><b>{{ fmtDownloads(detail?.stars ?? selected.stars) }}</b><span>收藏</span></div>
            <div><b>{{ detail?.version || selected.version || '未标注' }}</b><span>最新版本</span></div>
          </div>
          <div class="market-detail-facts">
            <span>作者 <b>{{ detail?.owner_name || selected.owner || '未标注' }}</b></span>
            <span>分类 <b>{{ catLabel(detail?.category || selected.category) }}</b></span>
            <span v-if="detail?.updated_ts || selected.updated_ts">更新 <b>{{ fmtDate(detail?.updated_ts || selected.updated_ts) }}</b></span>
            <span v-if="detail?.created_ts">发布 <b>{{ fmtDate(detail.created_ts) }}</b></span>
            <span v-if="detail?.versions">版本数 <b>{{ detail.versions }}</b></span>
            <span v-if="detail && detail.installs">安装量 <b>{{ fmtDownloads(detail.installs) }}</b></span>
            <span v-if="detail?.requires_api_key === true">需要 API Key</span>
            <span v-if="detail?.pricing_type === 'paid'">付费技能</span>
          </div>
          <div v-if="selected.topics.length" class="mk-topics market-detail-topics"><span v-for="t in selected.topics" :key="t" class="topic">{{ t }}</span></div>
          <section class="market-detail-summary">
            <h3>技能介绍</h3>
            <p>{{ showDesc(detail?.description || selected.description) }}</p>
          </section>
          <p v-if="detail?.changelog" class="market-detail-change"><b>更新说明</b> {{ detail.changelog }}</p>
          <p v-if="detailLoading" class="market-detail-notice">正在读取官方详情和技能内容…</p>
          <p v-if="detailError" class="market-detail-notice error">官方详情暂时无法加载：{{ detailError }} <button @click="openDetail(selected)">重试</button></p>
          <template v-if="detail">
            <div class="market-detail-tabs" role="tablist" aria-label="技能内容">
              <button role="tab" :aria-selected="detailTab === 'content'" :class="{ active: detailTab === 'content' }" @click="detailTab = 'content'">SKILL.md</button>
              <button role="tab" :aria-selected="detailTab === 'files'" :class="{ active: detailTab === 'files' }" @click="detailTab = 'files'">文件清单 · {{ detail.files.length }}</button>
            </div>
            <div v-if="detailTab === 'content'" class="market-detail-content">
              <p v-if="detail.preview_error" class="market-detail-notice">{{ detail.preview_error }}</p>
              <div v-else-if="detail.skill_md" class="md-view market-skill-md" v-html="renderMarkdown(detail.skill_md)"></div>
              <p v-else class="market-detail-notice">该技能暂未公开正文预览。</p>
            </div>
            <div v-else class="market-detail-files">
              <div v-for="file in detail.files" :key="file.path"><code>{{ file.path }}</code><span>{{ formatBytes(file.size_bytes) }}</span></div>
              <p v-if="!detail.files.length" class="market-detail-notice">暂无公开文件清单。</p>
            </div>
          </template>
          <p v-else-if="!['skillhub','github','modelscope'].includes(selected.source_kind)" class="market-detail-notice">该市场源暂未提供在线文件预览。安装后可在技能库查看完整 SKILL.md。<button v-if="['skills-sh','skillsmp'].includes(selected.source_kind)" @click="openMarketLink(selected.source_kind==='skillsmp'?selected.owner:`https://github.com/${selected.owner}`).catch(e=>toast(String(e),'error'))">查看原仓库 ↗</button></p>
        </div>
        <div class="modal-foot">
          <span v-if="selected.installed && !hasUpdate(selected)" class="badge green">✓ 已安装</span>
          <button v-if="selected.installed && hasUpdate(selected)" class="btn primary" :disabled="!!updating" @click="updateFromDetail">更新到 {{ selected.version }}</button>
          <button v-if="!selected.installed" class="btn primary" :disabled="!!installing || !!updating" @click="installFromDetail">{{ installing === identify(selected) ? '安装中…' : '安装技能' }}</button>
          <button class="btn" @click="closeDetail">关闭</button>
        </div>
      </section>
    </div>

    <!-- 安装后启用到 Agent -->
    <div v-if="showEnable" class="modal-mask" @click.self="showEnable = false">
      <div class="modal" style="max-width: 460px">
        <div class="modal-head">
          <b>启用「{{ pendingSkill?.display_name }}」到 Agent</b>
          <button class="btn ghost" :disabled="enabling" @click="showEnable = false">✕</button>
        </div>
        <div class="modal-body">
          <p v-if="enableRisk" class="risk-hint">⚠ {{ enableRisk }}</p>
          <!-- 内容安全扫描摘要 -->
          <div v-if="secReport && secReport.level !== 'none'" class="risk-hint" style="border-color: rgba(239,68,68,.3)">
            🛡 内容扫描：<span class="badge" :class="{ red: secReport.level === 'high', amber: secReport.level === 'medium', blue: secReport.level === 'low' }">{{ secReport.level === 'high' ? '高风险' : secReport.level === 'medium' ? '中风险' : '低风险' }}</span>
            <span v-if="secReport.findings.length > 0" style="margin-left: 6px">{{ secReport.findings.filter(f => f.level === 'high').length }} 高 / {{ secReport.findings.filter(f => f.level === 'medium').length }} 中 / {{ secReport.findings.filter(f => f.level === 'low').length }} 低（扫描 {{ secReport.scanned_files }} 文件）</span>
          </div>
          <p class="enable-tip">勾选要启用该技能的 Agent，确认后自动配置并部署链接：</p>
          <div class="enable-list">
            <label v-for="a in store.agents" :key="a.agent.id" class="assign-item">
              <span>{{ a.agent.name }}</span>
              <span class="switch">
                <input
                  type="checkbox"
                  :checked="enableAgents.includes(a.agent.id)"
                  @change="toggleEnableAgent(a.agent.id)"
                />
                <span class="track"></span>
              </span>
            </label>
          </div>
        </div>
        <div class="modal-foot">
          <button class="btn primary" :disabled="enabling" @click="confirmEnable()">
            {{ enabling ? "正在部署…" : "确认启用" }}
          </button>
          <button class="btn" :disabled="enabling" @click="showEnable = false">跳过</button>
        </div>
      </div>
    </div>
    <div v-if="showGitInstall" class="modal-mask" @click.self="!gitBusy && (showGitInstall = false)">
      <section class="modal git-modal" role="dialog" aria-modal="true" aria-label="从 Git 仓库安装技能">
        <div class="modal-head">
          <b>从 Git 仓库安装</b>
          <button class="btn ghost" :disabled="gitBusy" aria-label="关闭" @click="showGitInstall = false">✕</button>
        </div>
        <div class="modal-body git-body">
          <p class="git-tip">支持任意 Git 仓库（公共或私有 HTTPS / SSH）。工具只浅克隆到临时目录并读取 <code>SKILL.md</code>，不执行仓库脚本；私有仓库凭据由本机 Git 配置决定。</p>
          <form class="git-form" @submit.prevent="previewGit()">
            <input v-model="gitUrl" class="input" placeholder="仓库地址，如 https://github.com/owner/repo.git" aria-label="Git 仓库地址" :disabled="gitBusy" autocomplete="off" />
            <input v-model="gitReference" class="input git-ref" placeholder="分支/标签（可选，默认仓库默认分支）" aria-label="分支或标签" :disabled="gitBusy" autocomplete="off" />
            <button class="btn primary" :disabled="gitBusy || !gitUrl.trim()">{{ gitBusy ? '处理中…' : '克隆并预览' }}</button>
          </form>
          <p v-if="gitError" class="git-error">{{ gitError }}</p>
          <div v-if="gitCandidates.length" class="git-results">
            <div class="git-result-head">
              <span>在仓库中找到 {{ gitCandidates.length }} 个技能，已选 {{ gitChecked.length }} 个</span>
              <div>
                <button class="btn" type="button" :disabled="gitBusy" @click="gitChecked = gitCandidates.map(c => c.path)">全选</button>
                <button class="btn" type="button" :disabled="gitBusy || !gitChecked.length" @click="gitChecked = []">全不选</button>
              </div>
            </div>
            <label v-for="c in gitCandidates" :key="c.path" class="git-row">
              <input v-model="gitChecked" type="checkbox" :value="c.path" :disabled="gitBusy" />
              <span class="git-row-main">
                <b>{{ c.name }}</b>
                <code>{{ c.path }}</code>
                <small>{{ c.description }}</small>
              </span>
            </label>
            <p class="git-target">点击「安装所选」后选择要安装到的目录；同名技能不会覆盖。</p>
          </div>
        </div>
        <div class="modal-foot">
          <button class="btn primary" :disabled="gitBusy || !gitChecked.length" @click="openInstallDialog({ kind: 'git' })">{{ gitBusy ? '正在安装…' : `安装所选 (${gitChecked.length})` }}</button>
          <button class="btn" :disabled="gitBusy" @click="showGitInstall = false">取消</button>
        </div>
      </section>
    </div>

    <!-- 安装目录选择：点击安装时再决定安装到中央技能库的哪个目录 -->
    <div v-if="installDialog" class="modal-mask install-dir-mask" @click.self="closeInstallDialog">
      <section class="modal install-dir-modal" role="dialog" aria-modal="true" aria-label="选择安装目录">
        <div class="modal-head">
          <b>选择安装目录</b>
          <button class="btn ghost" :disabled="installDirBusy" aria-label="关闭" @click="closeInstallDialog">✕</button>
        </div>
        <div class="modal-body install-dir-body">
          <p class="install-dir-summary">{{ installDialogTitle }}</p>
          <div ref="installDirPicker" class="install-dir-field">
            <span>安装目录</span>
            <CategoryPicker v-model="installDir" :categories="installCategories" :disabled="installDirBusy" label="安装目录" />
          </div>
          <p class="install-dir-preview">保存位置：<code>{{ installPreview }}</code></p>
          <p class="install-dir-hint">可选已有分类，或选「＋ 新建分类路径…」输入如 <code>01-软件开发/01-编码</code> 的多级目录（自动创建）；选「未分类」直接放在技能库根目录。更新已有技能时始终保留原位置。</p>
          <p v-if="installDirError" class="install-dir-error" role="alert">{{ installDirError }}</p>
        </div>
        <div class="modal-foot">
          <button class="btn" :disabled="installDirBusy" @click="closeInstallDialog">取消</button>
          <button class="btn primary" :disabled="installDirBusy" @click="confirmInstallDir()">{{ installDirBusy ? '安装中…' : '确认安装' }}</button>
        </div>
      </section>
    </div>
    <ConfirmDialog
      :open="!!confirmAction"
      :title="confirmAction?.title || '确认操作'"
      :message="confirmAction?.message || ''"
      confirm-text="确认"
      :busy="confirmBusy"
      danger
      @confirm="runConfirm()"
      @cancel="confirmAction = null"
    />
  </div>
</template>

<style scoped>
.catalog-content{container-type:inline-size}
.skill-market>.page-head{margin:0 0 12px;padding:12px 14px;gap:12px}
.skill-market>.page-head h1{font-size:20px}
.skill-market>.page-head .sub{margin-top:3px;font-size:11px}
.market-controls{margin-bottom:12px}
.market-options{display:flex;align-items:center;flex-wrap:wrap;gap:8px 18px;margin:8px 0}
.sort-control{display:flex;align-items:center;gap:7px;font-size:12px;color:var(--muted)}
.sort-control select{width:auto;padding:5px 8px;font-size:12px}
.catalog-count{margin:0 0 0 auto;font-size:11px;color:var(--faint);white-space:nowrap}
.cats{gap:5px;margin:0}.cat{padding:3px 8px;font-size:11px}.cat-count{font-size:10px}
.skillsmp-access {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  align-items: center;
  margin-bottom: 16px;
  font-size: 12px;
  color: var(--muted);
}
.skillsmp-access form {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  width: 100%;
  padding: 14px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--panel);
}
.skillsmp-access input { flex: 1; min-width: 220px; }
.skillsmp-access p { width: 100%; margin: 0; font-size: 11px; }
.install-dir-mask { z-index: 110; }
.install-dir-modal { max-width: 480px; }
.install-dir-body { display: grid; gap: 12px; }
.install-dir-summary { margin: 0; font-size: 13px; line-height: 1.65; color: var(--text); overflow-wrap: anywhere; }
.install-dir-field { display: grid; gap: 7px; font-size: 12px; color: var(--muted); }
.install-dir-preview { margin: 0; font-size: 12px; color: var(--muted); line-height: 1.6; overflow-wrap: anywhere; }
.install-dir-preview code { color: var(--accent); font-family: var(--mono, monospace); font-size: 11.5px; }
.install-dir-hint { margin: 0; font-size: 11.5px; color: var(--faint); line-height: 1.7; }
.install-dir-hint code { font-size: 11px; }
.install-dir-error { margin: 0; padding: 8px 11px; border-radius: 8px; background: var(--red-soft); border: 1px solid rgba(239, 68, 68, .25); color: var(--red); font-size: 12px; line-height: 1.6; overflow-wrap: anywhere; }
.embedded-bar { display:flex; justify-content:flex-end; margin-bottom:14px; }
.add-source {
  display: grid;
  grid-template-columns: 180px 1fr 1.4fr 1fr auto;
  gap: 8px;
  padding: 12px;
  margin-bottom: 14px;
}
.source-explain{grid-column:1/-1;margin:0;font-size:11px;color:var(--muted)}.source-actions{display:flex;align-items:center;flex-wrap:wrap;gap:12px;margin:0 0 8px;font-size:11px;color:var(--muted)}.source-actions .text-btn{border:0;background:none;color:var(--accent);font:inherit;cursor:pointer;padding:0}.source-pill small{font-size:10px;opacity:.7}.directory-source{display:flex;align-items:flex-start;gap:14px;padding:24px}.directory-source>div{flex:1;min-width:0}.directory-source h3{font-size:15px;margin:0}.directory-source p{font-size:12px;color:var(--muted);line-height:1.8}.directory-source code{font-size:11px;color:var(--faint);overflow-wrap:anywhere}@media(max-width:1000px){.add-source{grid-template-columns:1fr 1fr}.source-explain{grid-column:1/-1}}@media(max-width:620px){.add-source{grid-template-columns:1fr}.directory-source{flex-wrap:wrap}}

.sources {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 8px;
}
.source-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 10px;
  border-radius: 999px;
  border: 1px solid var(--border);
  background: var(--panel);
  color: var(--muted);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  box-shadow: var(--glass-highlight);
  transition: background-color 0.14s ease, border-color 0.14s ease, color 0.14s ease;
}
.source-pill:hover {
  border-color: color-mix(in srgb, var(--accent) 46%, var(--border));
  color: var(--accent);
  background: var(--panel-hover);
}
.source-pill.active {
  background: var(--grad);
  border-color: transparent;
  color: var(--accent-contrast);
  font-weight: 600;
  box-shadow: var(--btn-primary-shadow);
}
.pill-mark {
  font-size: 13px;
}
.pill-official {
  font-size: 10px;
  font-weight: 700;
  padding: 1px 6px;
  border-radius: 10px;
  background: rgba(0, 110, 255, 0.14);
  color: #4da3ff;
  border: 1px solid rgba(0, 110, 255, 0.3);
}
.src-del {
  opacity: 0.55;
  font-size: 11px;
  padding: 0 2px;
}
.src-del:hover {
  opacity: 1;
  color: var(--red);
}

.search-bar {
  display: flex;
  gap: 10px;
  margin-bottom: 8px;
}
.search-bar .input {
  flex: 1;
}

.err-box {
  background: var(--red-soft);
  border: 1px solid rgba(239, 68, 68, 0.35);
  color: var(--red);
  border-radius: var(--radius-sm);
  padding: 10px 14px;
  font-size: 13px;
  margin-bottom: 14px;
}

.grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}
@container (min-width:780px){.grid{grid-template-columns:repeat(3,minmax(0,1fr))}}
@container (min-width:1000px){.grid{grid-template-columns:repeat(4,minmax(0,1fr))}}
@container (min-width:1280px){.grid{grid-template-columns:repeat(5,minmax(0,1fr))}}

.load-hint {
  text-align: center;
  color: var(--faint);
  font-size: 12px;
  padding: 16px 0 6px;
}

/* 分类分组标题 */
.group-head {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 18px 0 12px;
}
.group-head:first-of-type {
  margin-top: 0;
}
.group-title {
  font-size: 14.5px;
  font-weight: 700;
  color: var(--text);
}
.group-count {
  font-size: 11.5px;
  color: var(--faint);
  padding: 1px 8px;
  border-radius: 10px;
  background: var(--bg-soft);
}
.group-line {
  flex: 1;
  height: 1px;
  background: var(--border-soft);
}

/* 安装后启用弹窗 */
.enable-tip {
  font-size: 13px;
  color: var(--muted);
  margin-bottom: 10px;
}
.risk-hint {
  font-size: 12.5px;
  color: #d97706;
  background: rgba(245, 158, 11, 0.08);
  border: 1px solid rgba(245, 158, 11, 0.3);
  border-radius: var(--radius-sm);
  padding: 8px 12px;
  margin-bottom: 10px;
  line-height: 1.6;
}
.enable-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.enable-list .assign-item {
  padding: 9px 12px;
}
.mk {
  display: flex;
  flex-direction: column;
  gap: 7px;
  height:196px;
  min-width:0;
  padding:12px;
  cursor: pointer;
  content-visibility: auto;
  contain-intrinsic-size: auto 196px;
}
.mk:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.mk-detail-link { padding: 0; border: 0; background: none; color: var(--accent); font: inherit; font-size: 11px; cursor: pointer; white-space:nowrap; }
.mk-detail-link:hover { text-decoration: underline; }
.mk.featured {
  border-color: var(--border);
}

.mk-head {
  display: flex;
  align-items: center;
  gap: 9px;
}
.mk-icon {
  width: 34px;
  height: 34px;
}
.mk-title {
  min-width: 0;
  flex: 1;
}
.mk-name-row {
  display: flex;
  align-items: center;
  gap: 6px;
}
.mk-name {
  font-size: 13px;
  min-width:0;
  flex:1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.mk-sub {
  display: flex;
  align-items: center;
  gap: 5px;
  margin-top: 4px;
  font-size: 10.5px;
  color: var(--muted);
  flex-wrap: nowrap;
  overflow:hidden;
}
.mk-owner {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 105px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.avatar {
  width: 15px;
  height: 15px;
  border-radius: 50%;
  object-fit: cover;
  background: var(--border);
}
.mk-version {
  padding: 1px 7px;
  border-radius: 10px;
  background: rgba(127, 127, 127, 0.16);
  font-family: var(--mono, monospace);
  font-size: 10.5px;
}
.mk-src {
  font-size: 10.5px;
  font-weight: 600;
  padding: 1px 7px;
  border-radius: 10px;
}
.src-skillhub {
  background: rgba(0, 110, 255, 0.14);
  color: #4da3ff;
}
.src-clawhub {
  background: rgba(124, 92, 255, 0.16);
  color: #a78bfa;
}
.src-github {
  background: rgba(148, 163, 184, 0.18);
  color: #94a3b8;
}
.src-other {
  background: rgba(127, 127, 127, 0.14);
  color: var(--muted);
}

.mk-topics {
  display: flex;
  overflow:hidden;
  white-space:nowrap;
  gap: 5px;
}
.topic {
  font-size: 10.5px;
  padding: 1px 8px;
  border-radius: 10px;
  background: rgba(124, 92, 255, 0.1);
  border: 1px solid rgba(124, 92, 255, 0.22);
  color: #a78bfa;
  min-width:0;overflow:hidden;text-overflow:ellipsis;
}

.mk-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: auto;
  padding-top: 4px;
}
.meta-left {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.meta-t {
  font-size: 11px;
  color: var(--muted);
}
.sec {
  font-size: 10.5px;
  padding: 1px 7px;
  border-radius: 10px;
}
.sec.pass {
  background: rgba(16, 185, 129, 0.13);
  color: #34d399;
}
.sec.warn {
  background: rgba(245, 158, 11, 0.14);
  color: #fbbf24;
}
.mk-actions {
  display: flex;
  align-items: center;
  gap:8px;
}
.meta-date{display:none}.meta-left{min-width:0}.mk-name-row>.badge{font-size:9px;padding:1px 5px;flex-shrink:0}
.mk-install {
  padding: 4px 14px;
  font-size: 12px;
  flex-shrink: 0;
}
.badge.gold {
  background: rgba(250, 204, 21, 0.15);
  color: #facc15;
  border-color: rgba(250, 204, 21, 0.35);
}
.badge.hot {
  background: var(--red-soft);
  color: var(--red);
  border: 1px solid rgba(239, 68, 68, 0.28);
}

.market-detail { max-width: 800px; max-height: min(88vh, 800px); border-radius: 12px; }
.market-detail-head { gap: 14px; align-items: center; }
.market-detail-head .skill-icon { width: 48px; height: 48px; }
.market-detail-title { flex: 1; min-width: 0; }
.market-detail-title h2 { font-size: 18px; line-height: 1.35; overflow-wrap: anywhere; }
.market-detail-title code { display: block; color: var(--faint); font-size: 11px; margin-top: 2px; overflow-wrap: anywhere; }
.market-detail-source { display: block; color: var(--accent); font-size: 11px; font-weight: 600; margin-bottom: 2px; }
.market-detail-body { padding: 20px 24px 24px; }
.market-detail-stats { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; }
.market-detail-stats > div { display: flex; flex-direction: column; padding: 12px 14px; border: 1px solid var(--border-soft); border-radius: 8px; background: var(--bg-soft); }
.market-detail-stats b { font: 600 16px/1.4 "Bahnschrift", "Microsoft YaHei UI", sans-serif; overflow-wrap: anywhere; }
.market-detail-stats span { color: var(--faint); font-size: 11px; margin-top: 3px; }
.market-detail-facts { display: flex; flex-wrap: wrap; gap: 8px 22px; padding: 16px 0; color: var(--muted); font-size: 11.5px; border-bottom: 1px solid var(--border-soft); }
.market-detail-facts b { color: var(--text); font-weight: 550; margin-left: 4px; }
.market-detail-topics { margin-top: 14px; }
.market-detail-summary { margin: 18px 0; }
.market-detail-summary h3 { font-size: 12px; color: var(--faint); margin-bottom: 7px; }
.market-detail-summary p { font-size: 13px; line-height: 1.75; color: var(--text); white-space: pre-wrap; overflow-wrap: anywhere; }
.market-detail-change { padding: 10px 12px; border-radius: 7px; background: var(--bg-soft); font-size: 12px; color: var(--muted); white-space: pre-wrap; overflow-wrap: anywhere; }
.market-detail-change b { color: var(--text); margin-right: 6px; }
.market-detail-notice { color: var(--muted); font-size: 12px; padding: 15px 0; }
.market-detail-notice.error { color: var(--red); }
.market-detail-notice button { margin-left: 8px; padding: 0; border: 0; background: none; color: var(--accent); cursor: pointer; font: inherit; text-decoration: underline; }
.market-detail-tabs { display: flex; gap: 20px; margin-top: 22px; border-bottom: 1px solid var(--border); }
.market-detail-tabs button { padding: 0 2px 10px; border: 0; border-bottom: 2px solid transparent; background: none; color: var(--muted); font-size: 12px; cursor: pointer; }
.market-detail-tabs button.active { border-bottom-color: var(--accent); color: var(--text); font-weight: 600; }
.market-detail-content, .market-detail-files { padding-top: 14px; }
.market-skill-source { padding: 18px; background: var(--bg-soft); border: 1px solid var(--border-soft); border-radius: 8px; color: var(--text); font: 12px/1.75 "Cascadia Code", "Consolas", "Microsoft YaHei UI", monospace; white-space: pre-wrap; overflow-wrap: anywhere; }
.market-detail-files > div { display: flex; gap: 12px; justify-content: space-between; padding: 9px 3px; border-bottom: 1px solid var(--border-soft); font-size: 11px; }
.market-detail-files code { min-width: 0; overflow-wrap: anywhere; }
.market-detail-files span { color: var(--faint); white-space: nowrap; }
.market-detail .modal-foot { align-items: center; }
.market-detail .modal-foot .badge { margin-right: auto; }
@media (max-width: 760px) { .market-detail-body { padding: 16px; } .market-detail-facts { gap: 8px 14px; } }
.head-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.git-modal { max-width: 720px; }
.git-body { display: flex; flex-direction: column; gap: 12px; }
.git-tip { color: var(--muted); font-size: 12px; line-height: 1.7; }
.git-form { display: flex; gap: 8px; align-items: center; }
.git-form .input { flex: 1; min-width: 0; }
.git-form .git-ref { flex: 0 1 210px; }
.git-error { color: var(--red); background: var(--red-soft); border: 1px solid rgba(239, 68, 68, .25); border-radius: 8px; padding: 9px 11px; font-size: 12px; white-space: pre-wrap; overflow-wrap: anywhere; }
.git-results { border: 1px solid var(--border); border-radius: 10px; overflow: hidden; }
.git-result-head { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 10px 12px; background: var(--bg-soft); font-size: 12px; }
.git-result-head > div { display: flex; gap: 6px; }
.git-row { display: flex; align-items: flex-start; gap: 10px; padding: 10px 12px; border-top: 1px solid var(--border-soft); cursor: pointer; }
.git-row:hover { background: var(--bg-soft); }
.git-row input { margin-top: 3px; }
.git-row-main { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.git-row-main b { font-size: 13px; color: var(--text); }
.git-row-main code { font-size: 11px; color: var(--accent); overflow-wrap: anywhere; }
.git-row-main small { font-size: 12px; color: var(--muted); line-height: 1.55; overflow-wrap: anywhere; }
.git-target { padding: 9px 12px; border-top: 1px solid var(--border-soft); color: var(--faint); font-size: 11px; }
@media (max-width: 680px) { .git-form { flex-wrap: wrap; } .git-form .input, .git-form .git-ref { flex: 1 1 100%; } }
</style>
