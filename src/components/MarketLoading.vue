<script setup lang="ts">
import { onUnmounted, ref } from 'vue';
defineProps<{source?:string}>();
const seconds=ref(0);const started=Date.now();
const timer=setInterval(()=>{seconds.value=Math.floor((Date.now()-started)/1000);},1000);
onUnmounted(()=>clearInterval(timer));
</script>

<template>
  <div class="market-loading" role="status" aria-live="polite">
    <span class="spinner" aria-hidden="true"></span>
    <div><b>正在从{{source||'来源'}}加载列表…</b><p>{{seconds>=8?'来源响应较慢，仍在连接中。也可以随时切换到其他仓库。':'首次连接需要一点时间，加载完成后会自动显示。'}}</p></div>
    <small>已等待 {{seconds}} 秒</small>
  </div>
  <div class="market-skeletons" aria-hidden="true"><div v-for="n in 10" :key="n"><i></i><span></span><span></span><span></span></div></div>
</template>

<style scoped>
.market-loading{display:flex;gap:12px;align-items:center;padding:15px 16px;margin:12px 0;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel);color:var(--muted);font-size:12px}.market-loading b{color:var(--text);font-weight:550}.market-loading p{margin:4px 0 0;line-height:1.6}.market-loading small{margin-left:auto;white-space:nowrap;font-size:11px}.spinner{width:18px;height:18px;flex-shrink:0;border:2px solid var(--border);border-top-color:var(--accent);border-radius:50%;animation:spin .8s linear infinite}
.market-skeletons{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.market-skeletons>div{height:190px;border:1px solid var(--border);border-radius:var(--radius);padding:14px;background:var(--panel)}.market-skeletons i,.market-skeletons span{display:block;background:var(--bg-soft);border-radius:5px}.market-skeletons i{width:34px;height:34px;margin-bottom:18px}.market-skeletons span{height:10px;margin:10px 0}.market-skeletons span:last-child{width:65%}
@container (min-width:780px){.market-skeletons{grid-template-columns:repeat(3,minmax(0,1fr))}}@container (min-width:1000px){.market-skeletons{grid-template-columns:repeat(4,minmax(0,1fr))}}@container (min-width:1280px){.market-skeletons{grid-template-columns:repeat(5,minmax(0,1fr))}}
@keyframes spin{to{transform:rotate(360deg)}}@media(prefers-reduced-motion:reduce){.spinner{animation:none}}
</style>
