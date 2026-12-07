import { onMounted, onUnmounted, type Ref } from 'vue';

/** 仅在用户滚动到当前列表底部时取下一页，挂载和布局变化不会预取全库。 */
export function useMarketScroll(marker: Ref<HTMLElement | null>, canLoad: () => boolean, load: () => void) {
  let intentUntil=0;
  function scrollContainer(){
    let container=marker.value?.parentElement;
    while(container&&!/auto|scroll/.test(getComputedStyle(container).overflowY))container=container.parentElement;
    return container||document.documentElement;
  }
  function arm(event?:Event){
    if(event instanceof WheelEvent&&event.deltaY<=0){intentUntil=0;return;}
    const dialog=event?.target instanceof HTMLElement?event.target.closest('[role="dialog"],.market-description-popup'):null;
    if(dialog&&!dialog.contains(marker.value))return;
    const container=scrollContainer();
    if(event?.target instanceof Node&&!container.contains(event.target))return;
    intentUntil=performance.now()+1500;
    // 已在底部时继续滚轮不会再产生scroll，也应允许用户取下一页。
    requestAnimationFrame(()=>{
      check(container);
    });
  }
  function keydown(event:KeyboardEvent){
    intentUntil=0;
    if(['ArrowDown','PageDown','End',' '].includes(event.key)&&!event.shiftKey&&!(event.target instanceof HTMLElement&&event.target.closest('input,textarea,select,[contenteditable="true"]')))arm();
  }
  function pointer(event:PointerEvent){
    if(event.type==='pointerdown')intentUntil=0;
    if(event.buttons!==1)return;
    const target=event.target instanceof HTMLElement?event.target:document.documentElement;
    const rect=target.getBoundingClientRect();
    if(target.scrollHeight>target.clientHeight&&/auto|scroll/.test(getComputedStyle(target).overflowY)&&event.clientX>=rect.right-20)arm();
  }
  function scroll(event: Event) {
    check(event.target instanceof HTMLElement ? event.target : document.documentElement);
  }
  function check(container:HTMLElement){
    const element = marker.value;
    // 筛选/换列触发的滚动锚定也会发出 scroll，只有真实滚动输入才允许翻页。
    if (!element || !canLoad() || performance.now()>intentUntil) return;
    if (!container.contains(element)) return;
    intentUntil=performance.now()+1500;
    const bottom = Math.min(innerHeight, container.getBoundingClientRect().bottom);
    const rect = element.getBoundingClientRect();
    if (rect.top <= bottom && rect.bottom >= 0) {intentUntil=0;load();}
  }
  onMounted(() => {
    document.addEventListener('scroll',scroll,true);document.addEventListener('wheel',arm,{capture:true,passive:true});document.addEventListener('touchmove',arm,{capture:true,passive:true});
    document.addEventListener('keydown',keydown,true);document.addEventListener('pointerdown',pointer,true);document.addEventListener('pointermove',pointer,true);
  });
  onUnmounted(() => {
    document.removeEventListener('scroll',scroll,true);document.removeEventListener('wheel',arm,true);document.removeEventListener('touchmove',arm,true);
    document.removeEventListener('keydown',keydown,true);document.removeEventListener('pointerdown',pointer,true);document.removeEventListener('pointermove',pointer,true);
  });
}
