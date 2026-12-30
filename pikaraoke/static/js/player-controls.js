// Shared by the full-screen player and the "Now playing" remote.
function pkSeekBar(root,send,notice) {
  const paths={
    previous:'M4 5h2.5v14H4z M20 5v14L8 12z',
    next:'M17.5 5H20v14h-2.5z M4 5l12 7-12 7z',
    pause:'M5 4h5v16H5z M14 4h5v16h-5z',
    play:'M6 3v18l15-9z'
  };
  const icon=k=>'<svg width="23" height="23" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"><path d="'+paths[k]+'"/></svg>';
  root.innerHTML=`
    <div style="color:#effafa;font:500 14px/1.2 system-ui,sans-serif;font-variant-numeric:tabular-nums;user-select:none">
      <div style="display:flex;align-items:center;gap:12px">
        <span>0:00</span>
        <div style="position:relative;flex:1;min-width:36px">
        <div class="pkMarkers"></div>
        <input type="range" aria-label="Перемотка песни" min="0" step="0.1" value="0" style="display:block;width:100%;height:30px;margin:0;cursor:pointer;accent-color:#44e0bc;touch-action:pan-y"></div>
        <span>0:00</span>
      </div>
      <div style="display:flex;align-items:center;justify-content:space-between;max-width:328px;margin:4px auto 1px;gap:3px">
        <button data-pk="previous" type="button"></button>
        <button data-pk="back" type="button">−10 с</button>
        <button data-pk="toggle" type="button"></button>
        <button data-pk="forward" type="button">+10 с</button>
        <button data-pk="next" type="button"></button>
      </div>
    </div>`;
  const [prev,back,toggle,forward,next]=root.querySelectorAll('button');
  const [current,end]=root.querySelectorAll('span');
  const slider=root.querySelector('input');
  const markers=root.querySelector('.pkMarkers');
  let revision=0;
  async function refreshMarkers(){
    const request=++revision;
    markers.replaceChildren();
    if(!total||!stream)return;
    try{
      const res=await fetch(window.pikaraokeConfig.basePath+'/games/markers',{cache:'no-store'});
      if(!res.ok)return;
      const spans=await res.json();
      if(request!==revision)return;
      const colors=['#ffbd62','#64ceff','#ff82ae','#a8e36d','#bc9bff','#f89879'];
      const ends=[];
      for(const [id,start,stop] of spans.sort((a,b)=>a[1]-b[1])){
        if(start>=total)continue;
        let lane=ends.findIndex(end=>end<=start);
        if(lane<0)lane=ends.length;
        ends[lane]=stop;
        const bar=document.createElement('div');
        bar.title='Эпизод '+id+' · '+time(start)+' – '+time(stop);
        Object.assign(bar.style,{left:start/total*100+'%',width:(Math.min(stop,total)-start)/total*100+'%',
          background:colors[(id-1)%colors.length]});
        bar.dataset.lane=lane;
        markers.append(bar);
      }
      for(const bar of markers.children){
        bar.style.top=100*bar.dataset.lane/ends.length+'%';
        bar.style.height=100/ends.length+'%';
      }
    }catch{ /* Markers are optional when the game library is unavailable. */ }
  }
  markers.refresh=refreshMarkers;
  const time=n=>Math.floor(n/60)+':'+String(Math.floor(n%60)).padStart(2,'0');
  let dragging=false,stream=null,last=0,total=0,paused=false,busy=false;
  let canPrev=false,canNext=false;
  function label(btn,t){btn.title=t;btn.setAttribute('aria-label',t);}
  for(const btn of [prev,back,toggle,forward,next]){
    btn.style.cssText='display:grid;place-items:center;font:650 14px system-ui;white-space:nowrap;color:#e6f6f7;background:#203640;border:1px solid #35515b;border-radius:12px;height:42px;padding:0;min-width:0;width:44px;cursor:pointer;touch-action:manipulation';
    btn.onpointerdown=()=>btn.style.transform='scale(.94)';
    btn.onpointerup=btn.onpointerleave=btn.onpointercancel=()=>btn.style.transform='';
  }
  Object.assign(toggle.style,{width:'48px',height:'48px',borderRadius:'50%',background:'#55e6c1',color:'#082224',border:'0'});
  for(const [button,delta] of [[back,-10],[forward,10]]){
    button.style.width='60px';button.style.color='#7bf0d1';
    label(button,delta<0?'Назад на 10 секунд':'Вперёд на 10 секунд');
    button.onclick=()=>{if(stream) send({delta},stream);};
  }
  prev.innerHTML=icon('previous');next.innerHTML=icon('next');
  label(prev,'Предыдущая песня');label(next,'Следующая песня');
  function enable(){
    for(const [btn,ok] of [[prev,canPrev],[next,canNext],[toggle,true],[back,true],[forward,true]]){
      btn.disabled=busy||!stream||!ok;
      btn.style.opacity=btn.disabled?'.36':'1';
      btn.style.cursor=btn.disabled?'default':'pointer';
    }
    slider.disabled=busy||!stream||!total;
  }
  async function transport(action){
    if(busy||!stream) return;
    const url=stream;
    busy=true;enable();
    try{
      const res=await fetch(window.pikaraokeConfig.basePath+'/pk_transport',{
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({url,action})
      });
      if(stream!==url)return;
      if(!res.ok) notice(res.status===403?'Войдите на пульте как администратор PiKaraoke':
        res.status===412?'Нет доступной песни в этом направлении':'Песня меняется. Подождите немного.');
    }catch{notice('Нет связи с PiKaraoke');}
    finally{if(stream===url){busy=false;enable();}}
  }
  prev.onclick=()=>transport('previous');
  next.onclick=()=>transport('next');
  toggle.onclick=()=>transport(paused?'play':'pause');
  function display(n){
    slider.value=n;current.textContent=time(n);
    slider.setAttribute('aria-valuetext',time(n));
  }
  slider.oninput=()=>{dragging=true;display(+slider.value);};
  slider.onchange=()=>{
    const commit=dragging && stream;
    dragging=false;
    if(commit)send({at:+slider.value},stream);
  };
  function release(){dragging=false;display(last);}
  slider.onpointercancel=slider.onblur=release;
  slider.onpointerup=()=>setTimeout(()=>{if(dragging)release();},100);
  return {
    get dragging(){return dragging;},
    toggle:()=>toggle.click(),
    update(url,pos,duration,np){
      const changed=stream!==url||(!total&&duration>0);
      if(stream!==url){dragging=false;busy=false;stream=url;last=0;}
      if(np){
        canPrev=!!np.pk_has_previous;canNext=!!np.up_next;
        paused=!!np.is_paused;
        const key=paused?'play':'pause';
        if(toggle.dataset.mode!==key){
          toggle.innerHTML=icon(key);toggle.dataset.mode=key;
          label(toggle,paused?'Продолжить':'Пауза');
        }
        if(np.up_next)next.title='Следующая песня · '+np.up_next;
        else next.title='Дальше очередь пуста';
      }
      total=Number.isFinite(+duration)&&duration>0?+duration:0;
      if(changed)refreshMarkers();
      last=Math.max(0,Number(pos)||0);
      if(!dragging){
        enable();
        slider.max=total||Math.max(last,1);
        end.textContent=total?time(total):'–:––';
        display(last);
      }
    }
  };
}

$(function(){
  const refresh=()=>document.querySelectorAll('.pkMarkers').forEach(el=>el.refresh?.());
  window.socket?.on('pk_episodes_changed',refresh);
  window.socket?.on('connect',refresh);
});
