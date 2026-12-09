<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, useId, watchEffect } from 'vue';
import { ensureTranslate, transMap } from '../store';
import { prefs } from '../composables/usePreferences';

const props=defineProps<{text:string;title?:string}>();
const element=ref<HTMLElement|null>(null);
const visible=ref(false);const opened=ref(false);const position=ref({left:'0px',top:'0px',width:'400px',maxHeight:'320px'});
const tooltipId=useId();
const description=computed(()=>(prefs.autoTranslate&&transMap[props.text])||props.text||'发布者未提供说明');
let observer:IntersectionObserver|undefined;let timer:ReturnType<typeof setTimeout>|undefined;
watchEffect(()=>{if(visible.value)ensureTranslate(props.text);});
function close(){clearTimeout(timer);opened.value=false;document.removeEventListener('scroll',scrolled,true);document.removeEventListener('keydown',keydown,true);window.removeEventListener('resize',close);}
function keydown(event:KeyboardEvent){if(event.key==='Escape')close();}
function scrolled(event:Event){if(!(event.target instanceof HTMLElement&&event.target.closest('.market-description-popup')))close();}
function hide(){clearTimeout(timer);timer=setTimeout(close,150);}
function keepOpen(){clearTimeout(timer);}
async function show(){
  clearTimeout(timer);if(opened.value)return;
  timer=setTimeout(async()=>{
    if(!element.value)return;
    const rect=element.value.getBoundingClientRect();const width=Math.min(420,innerWidth-24);
    const below=innerHeight-rect.bottom-20;const above=rect.top-20;const height=Math.min(320,Math.max(below,above));
    position.value={left:`${Math.max(12,Math.min(rect.left,innerWidth-width-12))}px`,top:`${below>=Math.min(height,220)?rect.bottom+8:Math.max(12,rect.top-height-8)}px`,width:`${width}px`,maxHeight:`${Math.max(120,height)}px`};
    opened.value=true;await nextTick();
    document.addEventListener('scroll',scrolled,true);document.addEventListener('keydown',keydown,true);window.addEventListener('resize',close);
  },250);
}
onMounted(()=>{
  observer=new IntersectionObserver(entries=>{if(entries.some(entry=>entry.isIntersecting)){visible.value=true;observer?.disconnect();}},{rootMargin:'80px'});
  if(element.value)observer.observe(element.value);
});
onUnmounted(()=>{observer?.disconnect();close();});
</script>

<template>
  <div ref="element" class="market-description" tabindex="0" :aria-describedby="opened?tooltipId:undefined" @mouseenter="show" @mouseleave="hide" @focus="show" @blur="hide" @keydown.esc.stop="close">
    <p>{{description}}</p>
    <Teleport to="body"><div v-if="opened" :id="tooltipId" class="market-description-popup" :style="position" role="tooltip" @mouseenter="keepOpen" @mouseleave="hide" @click.stop @keydown.esc.stop="close"><strong v-if="title">{{title}}</strong><p>{{description}}</p></div></Teleport>
  </div>
</template>

<style scoped>
.market-description{width:100%;min-width:0;color:var(--muted);font-size:12px;line-height:1.6;outline-offset:3px}
.market-description>p{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere;height:3.2em;margin:0}
.market-description-popup{position:fixed;z-index:180;overflow:auto;padding:14px 16px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--panel-solid);box-shadow:var(--shadow-modal);color:var(--text);font-size:12px;line-height:1.8;overflow-wrap:anywhere}
.market-description-popup strong{display:block;margin-bottom:6px}.market-description-popup p{margin:0;white-space:pre-wrap}
</style>
