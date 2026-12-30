// Edit the original video independently of the paused karaoke stream.
(() => {
  const base=window.pikaraokeConfig.basePath;
  const clamp=(x,a,b)=>Math.max(a,Math.min(x,b));
  const time=t=>Math.floor(t/60)+':'+(Math.floor(t*10+1e-7)%600/10).toFixed(1).padStart(4,'0');
  async function post(path,body){
    const r=await fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    if(!r.ok)throw Error(({403:'Войдите как администратор PiKaraoke.',409:'Песня меняется. Повторите позже.',
      415:'Для игры нужна песня с видео из библиотеки.'})[r.status]||'Проверьте границы эпизода и соединение.');
    return r.status===204?null:r.json();
  }
  function button(root,state,video,notify){
    const add=document.createElement('button');
    add.type='button';add.className='pk-add';add.textContent='＋ Добавить в игру';
    root.append(add);
    add.onclick=async()=>{
      const np=state(),url=np?.now_playing_url;
      if(!url||document.getElementById('pkCapture'))return;
      if(video&&(video.seeking||video.readyState<2))return notify('Дождитесь загрузки кадра.');
      add.disabled=true;

      const at=video?video.currentTime:Number(np.now_playing_position)||0;
      let resume=false;
      const transport=action=>post('/pk_transport',{url,action});
      try{
        const song=await post('/games/current',{url});
        if(!np.is_paused){await transport('pause');resume=true}
        await capture({at,url,song,state});
      }catch(err){notify(err.message)}
      finally{
        add.disabled=false;
        if(resume&&state()?.now_playing_url===url){
          try{await transport('play')}catch{notify('Для продолжения нажмите ▶')}
        }
      }
    };
  }
  window.pkEpisodeButton=button;
  function capture({at,url,song,state}){
    return new Promise((resolve,reject)=>{
      const ui=document.createElement('div');
      ui.id='pkCapture';ui.className='ep-ui';
      ui.innerHTML=`
        <header><b>Добавить в игру</b><span id="epTip" role="status">Обведите слово на видео</span>
          <button id="epCancel">Отмена</button></header>
        <div id="epSpace"><div id="epShot"><video playsinline disablepictureinpicture preload="auto"></video><div id="epMarks"></div></div></div>
        <footer>
          <div class="epLabels"><span>Начало <b id="epA"></b></span><strong id="epClock"></strong><span>Конец <b id="epB"></b></span></div>
          <div id="epRange" class="epRail">
            <i></i><span id="epStripe"></span>
            <button id="epStart" class="epKnob left" role="slider" aria-label="Начало эпизода"></button>
            <button id="epEnd" class="epKnob right" role="slider" aria-label="Конец эпизода"></button>
            <button id="epCursor" class="epNeedle" role="slider" aria-label="Позиция воспроизведения"></button>
          </div>
          <div id="epWord">
            <div class="epLabels">
              <select id="epSelect" aria-label="Выбрать рамку"><option>Нет рамок</option></select>
              <span id="epWindow">Обведите слово</span>
              <button id="epUndo" title="Удалить выбранную рамку" disabled>Удалить</button>
            </div>
            <div class="epRail" id="epBand">
              <i id="epSpan" title="Перетащите интервал"></i><em></em>
              <button id="epIn" class="epKnob left" role="slider" aria-label="Скрыть слово с"></button>
              <button id="epOut" class="epKnob right" role="slider" aria-label="Скрывать слово до"></button>
            </div>
          </div>
          <div class="epActions">
            <button id="epPlay" disabled title="С текущей позиции · Пробел">▶ Пуск</button>
            <button id="epReplay" disabled>↺ Весь эпизод</button>
            <button class="primary" id="epSave" disabled>Добавить в игру</button>
          </div>
        </footer>`;
      document.body.append(ui);
      const $=id=>ui.querySelector('#ep'+id);
      const v=ui.querySelector('video'),shot=$('Shot'),regions=[];
      const fix=n=>Math.round(n*10)/10;
      const tip=text=>$('Tip').textContent=text;
      let total=0,a=0,b=0,t=0,selected=-1,drag=null,busy=false,done=false,raf=0,stopAt=0;
      const active=()=>regions[selected];
      ui.querySelectorAll('[role=slider]').forEach(el=>{
        el.title=el.getAttribute('aria-label')+' · Колесо мыши ±0,1 с';
      });
      const timeout=setTimeout(()=>finish('Не удалось открыть видео.'),15000);
      const monitor=setInterval(()=>{
        if(state()?.now_playing_url!==url&&!busy)finish('Песня сменилась. Эпизод не добавлен.');
      },500);
      function finish(error){
        if(done)return;
        done=true;clearTimeout(timeout);clearInterval(monitor);cancelAnimationFrame(raf);
        window.removeEventListener('keydown',key,true);
        document.removeEventListener('visibilitychange',background);
        observer.disconnect();v.onerror=v.onseeked=v.onloadedmetadata=null;
        v.pause();v.removeAttribute('src');v.load();ui.remove();
        if(error)reject(Error(error));else resolve();
      }
      function fit(){
        if(!v.videoWidth)return;
        const scale=Math.min($('Space').clientWidth/v.videoWidth,$('Space').clientHeight/v.videoHeight);
        shot.style.width=scale*v.videoWidth+'px';shot.style.height=scale*v.videoHeight+'px';
      }
      const observer=new ResizeObserver(fit);observer.observe($('Space'));
      function place(el,rect){
        ['left','top','width','height'].forEach((k,i)=>el.style[k]=100*rect[i]+'%');
      }
      function knob(id,value,origin,length){
        const el=$(id);
        el.style.left=(value-origin)*100/length+'%';
        el.setAttribute('aria-valuemin',origin);el.setAttribute('aria-valuemax',fix(origin+length));
        el.setAttribute('aria-valuenow',fix(value));el.setAttribute('aria-valuetext',time(value));
      }
      function paint(){
        if(!total)return;
        $('Clock').textContent=time(t)+' / '+time(total);
        knob('Cursor',t,0,total);
        const needle=$('Band').querySelector('em');
        needle.hidden=t<a||t>b;
        needle.style.left=clamp((t-a)/(b-a),0,1)*100+'%';
        for(const m of regions)m.el.hidden=t<m.from||t>=m.to;
      }
      function layout(){
        const m=active(),len=b-a;
        $('A').textContent=time(a);$('B').textContent=time(b);
        knob('Start',a,0,total);knob('End',b,0,total);
        const span=(el,x,y)=>{el.style.left=x*100+'%';el.style.width=(y-x)*100+'%'};
        span($('Range').querySelector('i'),a/total,b/total);
        $('Word').classList.toggle('empty',!m);
        $('Save').disabled=$('Undo').disabled=$('Select').disabled=!m||busy;
        $('Stripe').hidden=!m;
        if(m){
          $('Window').textContent=time(m.from)+' – '+time(m.to)+' · '+fix(m.to-m.from).toFixed(1)+' с';
          span($('Stripe'),m.from/total,m.to/total);
          span($('Span'),(m.from-a)/len,(m.to-a)/len);
          knob('In',m.from,a,len);knob('Out',m.to,a,len);
        }else $('Window').textContent='Обведите слово на кадре';
        paint();
      }
      function select(index){
        selected=index;
        const list=$('Select');list.replaceChildren();
        if(!regions.length)list.add(new Option('Нет рамок',''));
        regions.forEach((m,i)=>{
          m.el.classList.toggle('chosen',i===index);
          list.add(new Option('Рамка '+(i+1),String(i)));
        });
        list.selectedIndex=Math.max(0,index);
        tip(active()?'За края меняйте время, за середину двигайте интервал':'Обведите слово на видео');
        layout();
      }
      function pause(){
        cancelAnimationFrame(raf);v.pause();$('Play').textContent='▶ Пуск';
      }
      function seek(pos){
        pause();t=clamp(pos,0,total);
        v.currentTime=Math.min(t,Math.max(0,v.duration-.01));paint();
      }
      function tick(){
        if(done||v.paused)return;
        if(!v.seeking){
          t=v.currentTime;
          if(t>=stopAt){seek(stopAt);return}
          paint();
        }
        raf=requestAnimationFrame(tick);
      }
      async function play(whole=false){
        if(!total||busy)return;
        if(!whole&&!v.paused){pause();return}
        if(whole||t>=total-.01||Math.abs(t-b)<.01)seek(a);
        stopAt=t<b?b:total;
        try{
          await v.play();
          if(done||v.paused)return;
          $('Play').textContent='Ⅱ Пауза';cancelAnimationFrame(raf);tick();
        }catch(e){if(e.name!=='AbortError')tip('Не удалось запустить видео со звуком.')}
      }
      function background(){if(document.hidden)pause()}
      document.addEventListener('visibilitychange',background);
      v.onended=()=>{pause();t=total;paint()};
      v.ontimeupdate=()=>{if(!v.paused&&!v.seeking&&v.currentTime>=stopAt)seek(stopAt)};
      v.onloadedmetadata=()=>{
        total=Math.floor(10*Math.min(v.duration,song.duration||Infinity))/10;
        if(!Number.isFinite(total)||total<.3||!v.videoWidth)return finish('Проверьте длительность видео.');
        t=clamp(at,0,total-.1);a=Math.max(0,fix(t-5));b=Math.min(total,fix(t+4));
        fit();layout();v.currentTime=t;
      };
      v.onseeked=()=>{
        clearTimeout(timeout);ui.classList.add('ready');
        $('Play').disabled=$('Replay').disabled=false;
      };
      v.onerror=()=>finish('Браузер не может открыть исходное видео. Подойдёт MP4 с H.264 или WebM.');
      v.volume=clamp(Number(state()?.volume??.85),0,1);
      v.src=base+'/games/video/'+song.track;
      $('Play').onclick=()=>play();$('Replay').onclick=()=>play(true);
      function trim(){
        for(const m of regions){
          m.from=clamp(m.from,a,fix(b-.1));m.to=clamp(m.to,fix(m.from+.1),b);
          if(m.sample<m.from||m.sample>=m.to)m.sample=(m.from+m.to)/2;
        }
      }
      function adjust(id,pos,slide){
        const m=active();pos=fix(pos);
        // Reconstruct from the grab point to avoid squeezing a mask irreversibly
        // if the user overshoots a boundary and drags it back.
        if(slide?.original)slide.original.forEach((old,i)=>Object.assign(regions[i],old));
        switch(id){
          case 'Start':a=clamp(pos,0,fix(b-.2));pos=a;break;
          case 'End':b=clamp(pos,fix(a+.2),total);pos=b;break;
          case 'In':m.from=clamp(pos,a,fix(m.to-.1));pos=m.from;break;
          case 'Out':m.to=clamp(pos,fix(m.from+.1),b);pos=Math.max(m.from,m.to-.04);break;
          case 'Span':
            m.from=clamp(pos,a,fix(b-slide.width));m.to=fix(m.from+slide.width);
            m.sample=m.from+slide.offset;pos=m.sample;break;
        }
        trim();seek(pos);layout();
      }
      function bindRail(id){
        const rail=$(id),inner=id==='Band';
        let slide=null;
        function move(e){
          if(!slide||e.pointerId!==slide.pointer)return;
          const pos=slide.origin+(e.clientX-slide.x)*slide.scale;
          adjust(slide.id,pos,slide);
        }
        rail.onpointerdown=e=>{
          const m=active();
          if(busy||!e.isPrimary||e.button!==0||!total||(inner&&!m))return;
          e.preventDefault();
          const r=rail.getBoundingClientRect(),scale=(inner?b-a:total)/r.width;
          const handle=e.target.closest('button,#epSpan');
          const part=handle?handle.id.slice(2):'Cursor';
          const value={Start:a,End:b,In:m?.from,Out:m?.to,Span:m?.from,Cursor:t};
          const origin=handle?value[part]:(inner?a:0)+(e.clientX-r.left)*scale;
          const original=['Start','End','In','Out'].includes(part)
            ?regions.map(({from,to,sample})=>({from,to,sample})):null;
          slide={id:part,x:e.clientX,scale,origin,pointer:e.pointerId,original,
                 resume:part==='Cursor'&&!v.paused,
                 width:m?fix(m.to-m.from):0,offset:m?m.sample-m.from:0};
          rail.setPointerCapture(e.pointerId);pause();move(e);
        };
        rail.onpointermove=move;
        rail.onpointerup=()=>{if(slide?.resume)play()};
        rail.onlostpointercapture=()=>slide=null;
        rail.addEventListener('wheel',e=>{
          if(!total||busy||slide||!e.deltaY||(inner&&!active()))return;
          e.preventDefault();
          const id=e.target.closest('button')?.id.slice(2)||'Cursor';
          nudge(id,e.deltaY<0 ? .1 : -.1);
        },{passive:false});
      }
      bindRail('Range');bindRail('Band');
      function nudge(id,delta){
        const m=active(),value={Start:a,End:b,In:m?.from,Out:m?.to,Cursor:t}[id];
        if(value!=null)adjust(id,value+delta);
      }
      function key(e){
        if(busy||e.repeat&&e.code==='Space')return;
        if(e.key==='Escape'){finish();return}
        if(!total||e.target.tagName==='SELECT')return;
        if(e.code==='Space'){e.preventDefault();e.stopPropagation();play();return}
        if(!['ArrowLeft','ArrowRight'].includes(e.key))return;
        e.preventDefault();e.stopPropagation();
        const id=e.target.matches?.('[role=slider]')?e.target.id.slice(2):'Cursor';
        nudge(id,(e.shiftKey?1:.1)*(e.key==='ArrowRight'?1:-1));
      }
      window.addEventListener('keydown',key,true);
      function point(e){
        const r=shot.getBoundingClientRect();
        return [clamp((e.clientX-r.left)/r.width,0,1),clamp((e.clientY-r.top)/r.height,0,1)];
      }
      function rect(e){
        const [x,y]=point(e),[u,w]=drag.point;
        return [Math.min(x,u),Math.min(y,w),Math.abs(x-u),Math.abs(y-w)];
      }
      shot.onpointerdown=e=>{
        if(!e.isPrimary||e.button!==0||busy||v.seeking||!total)return;
        pause();t=v.currentTime;paint();shot.setPointerCapture(e.pointerId);
        const el=document.createElement('div');el.className='chosen';
        $('Marks').append(el);drag={point:point(e),el};
      };
      shot.onpointermove=e=>{if(drag&&e.isPrimary)place(drag.el,rect(e))};
      shot.onpointerup=e=>{
        if(!drag||!e.isPrimary)return;
        const box=rect(e),{el,point:[x,y]}=drag;drag=null;
        if(Math.min(box[2],box[3])<.005||regions.length>=16){
          el.remove();
          const i=regions.findLastIndex(m=>{
            const [u,w,width,height]=m.box;
            return !m.el.hidden&&x>=u&&x<=u+width&&y>=w&&y<=w+height;
          });
          if(i>=0)select(i);else if(regions.length>=16)tip('В эпизоде уже 16 рамок.');
          return;
        }
        if(t<a||t>=b){el.remove();tip('Для выделения выберите кадр внутри эпизода.');return}
        const from=clamp(Math.floor(t*10)/10,a,fix(b-.1)),to=Math.min(b,fix(from+2));
        place(el,box);regions.push({el,box,from,to,sample:t});select(regions.length-1);
      };
      shot.onpointercancel=()=>{drag?.el.remove();drag=null};
      $('Select').onchange=()=>{select(+$('Select').value);seek(active().sample)};
      $('Undo').onclick=()=>{
        const [old]=regions.splice(selected,1);old.el.remove();
        select(Math.min(selected,regions.length-1));
      };
      $('Cancel').onclick=()=>finish();
      $('Save').onclick=async()=>{
        pause();busy=true;$('Cancel').disabled=true;layout();
        try{
          await post('/games/episodes',{url,start:a,end:b,at:regions[0].sample,
            boxes:regions.map(m=>m.box),windows:regions.map(m=>[m.from,m.sample,m.to])});
          finish();
          const toast=document.createElement('div');toast.className='epToast';
          toast.textContent='✓ Эпизод добавлен в «Игры»';document.body.append(toast);
          setTimeout(()=>toast.remove(),2400);
        }catch(e){busy=false;$('Cancel').disabled=false;layout();tip(e.message)}
      };
    });
  }
})();
