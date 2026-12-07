import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {setTimeout as pause} from 'node:timers/promises';

export async function verifyCatalogLayout({dom,cdp,output,checks,skills=false}){
  const root=skills?'.skill-market':'.market';
  const card=skills?'.card.mk':'.market .grid article';
  const geometry=()=>dom((root,card)=>{
    const container=document.querySelector(root);const grid=container.querySelector('.grid');const items=[...document.querySelectorAll(card)];
    const main=document.querySelector('.main');const row=items.slice(0,6).map(el=>el.getBoundingClientRect());
    const columns=getComputedStyle(grid).gridTemplateColumns.split(' ').length;
    const controls=container.querySelector('.market-controls');
    return{columns,maxHeight:Math.max(...row.map(r=>r.height)),firstTop:row[0]?.top,controlsHeight:controls?.getBoundingClientRect().height,overflow:main.scrollWidth>main.clientWidth+2};
  },root,card);
  for(const [width,height,columns]of [[1320,840,4],[1920,1080,5],[2560,1440,5]]){
    await cdp('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
    await dom(()=>document.querySelector('.main').scrollTop=0);await pause(250);
    const actual=await geometry();
    assert.equal(actual.columns,columns,`${root} ${width}px列数：`+JSON.stringify(actual));
    assert(actual.maxHeight<=210,'长说明不应撑高卡片：'+JSON.stringify(actual));
    assert(!actual.overflow,'页面不能横向溢出');
    if(skills)assert(actual.controlsHeight<=150,'筛选区应压缩：'+JSON.stringify(actual));
    const screenshot=await cdp('Page.captureScreenshot',{format:'png'});
    await writeFile(output.replace(/\.png$/,`-${skills?'skills':'mcp'}-compact-${width}.png`),Buffer.from(screenshot.data,'base64'));
  }
  await cdp('Emulation.setDeviceMetricsOverride',{width:1320,height:840,deviceScaleFactor:1,mobile:false});
  await dom(()=>document.querySelector('.main').scrollTop=0);await pause(150);
  const hover=await dom(card=>{const el=document.querySelector(card+' .market-description');el.scrollIntoView({block:'center'});const rect=el.getBoundingClientRect();return{x:rect.x+rect.width/2,y:rect.y+rect.height/2,text:el.innerText,height:document.querySelector(card).getBoundingClientRect().height};},card);
  await cdp('Input.dispatchMouseEvent',{type:'mouseMoved',x:hover.x,y:hover.y});
  for(let n=0;n<30;n++){if(await dom(()=>!!document.querySelector('.market-description-popup')))break;await pause(50);}
  assert(await dom(text=>document.querySelector('.market-description-popup')?.textContent.includes(text),hover.text),'悬停需要显示完整说明');
  assert.equal((await geometry()).maxHeight,hover.height,'浮层不能改变卡片高度');
  const screenshot=await cdp('Page.captureScreenshot',{format:'png'});
  await writeFile(output.replace(/\.png$/,`-${skills?'skills':'mcp'}-description-hover.png`),Buffer.from(screenshot.data,'base64'));
  await cdp('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});await pause(100);
  assert(!await dom(()=>!!document.querySelector('.market-description-popup')),'Escape应关闭悬停浮层');
  await cdp('Input.dispatchMouseEvent',{type:'mouseMoved',x:100,y:100});
  await cdp('Emulation.clearDeviceMetricsOverride');
  checks.push(`${skills?'Skills':'MCP'} 紧凑布局：1320宽4列、1920/2560宽5列，卡片不超过210px，悬停全文/Escape且不撑高`);
}
