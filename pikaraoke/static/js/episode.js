// Edit the original video independently of the paused karaoke stream.
(() => {
  const base=window.pikaraokeConfig.basePath;
  const clamp=(x,a,b)=>Math.max(a,Math.min(x,b));
  const time=t=>Math.floor(t/60)+':'+(Math.floor(t*10+1e-7)%600/10).toFixed(1).padStart(4,'0');
  // Follow the media clock, so a pause freezes a dissolve and a seek resets it.
  const smooth=x=>x*x*(3-2*x);
  const palette=['#ffbd62','#64ceff','#ff82ae','#98ed85','#c59aff','#ff8968','#65ebda','#efed70',
                 '#959dff','#f093ff','#56e7a0','#ff9e3e','#99d8c5','#bddfff','#d8ae85','#f6b6ce'];
  window.pkEpisodeFX={
    palette,
    gain(t,start,end){
      const fade=Math.min(.5,(end-start)/2);
      return fade>0?smooth(clamp(Math.min(t-start,end-t)/fade,0,1)):0;
    }
  };
  async function post(path,body,method='POST'){
    const r=await fetch(base+path,{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    if(method==='PUT'&&[404,409].includes(r.status))throw Error('Эпизод изменился или недоступен. Откройте карточку заново.');
    if(!r.ok)throw Error(({403:'Войдите как администратор PiKaraoke.',409:'Песня меняется. Повторите позже.',
      415:'Для игры нужна песня с видео из библиотеки.'})[r.status]||'Проверьте границы эпизода и соединение.');
    return r.status===204?null:r.json();
  }
  // Both the gallery and editor use the same server as the karaoke screens.
  // Keep media silent until the previous player has been told to yield.
  window.pkPreviewAudio=(media,notify)=>{
    media.muted=true;
    let owner=null, serial=0;
    function release(){
      const client=owner;
      owner=null; serial++;
      media.muted=true;
      if(!client)return;
      client.off('pk_yield',stop);
      client.off('disconnect',stop);
      client.off('now_playing',changed);
      if(client.connected)client.emit('pk_preview',false);
    }
    function stop(){media.pause();release()}
    function changed(np){if(np.now_playing_url&&!np.is_paused)stop()}
    function claim(){
      if(media.paused||owner)return;
      if(document.hidden||!window.socket?.connected){stop();return}
      const id=++serial;
      owner=window.socket;
      owner.on('pk_yield',stop);
      owner.on('disconnect',stop);
      owner.on('now_playing',changed);
      owner.timeout(3000).emit('pk_preview',true,(err,ok)=>{
        if(id!==serial)return;
        if(err||!ok){
          stop();notify('Проверьте соединение и поставьте основную песню на паузу.');
        }else if(media.paused||document.hidden)stop();
        else media.muted=false;
      });
    }
    media.addEventListener('play',claim);
    media.addEventListener('pause',()=>{if(media.paused)release()});
    media.addEventListener('emptied',()=>{if(media.paused)release()});
    return stop;
  };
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
  window.pkEditEpisode=item=>capture({at:item.at,song:item,item,state:()=>null});
  // The song list is replaced on each filter change and SPA navigation.
  let opening=false;
  document.addEventListener('click',async e=>{
    const btn=e.target.closest?.('button.epLibrary[data-track]');
    if(!btn||opening||document.getElementById('pkCapture'))return;
    opening=true;btn.disabled=true;
    let resume=null;
    const restore=()=>{
      if(!resume)return;
      const url=resume;resume=null;
      return fetch(base+'/pk_transport',{method:'POST',keepalive:true,
        headers:{'Content-Type':'application/json'},body:JSON.stringify({url,action:'play'})
      }).catch(()=>showNotification('Для продолжения песни нажмите ▶','is-warning'));
    };
    window.addEventListener('pagehide',restore);
    try{
      const res=await fetch(base+'/now_playing',{cache:'no-store'});
      if(!res.ok)throw Error('Нет связи с PiKaraoke.');
      const np=await res.json();
      if(np.now_playing_url&&!np.is_paused){
        await post('/pk_transport',{url:np.now_playing_url,action:'pause'});
        resume=np.now_playing_url;
      }
      await capture({at:0,song:{track:btn.dataset.track},state:()=>np,library:true});
    }catch(err){showNotification(err.message,'is-warning')}
    finally{
      window.removeEventListener('pagehide',restore);
      await restore();
      opening=false;btn.disabled=false;btn.focus({preventScroll:true});
    }
  });
  function capture({at,url,song,state,item,library=false}){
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
            <i></i><span id="epStripes"></span>
            <button id="epStart" class="epKnob left" role="slider" aria-label="Начало эпизода"></button>
            <button id="epEnd" class="epKnob right" role="slider" aria-label="Конец эпизода"></button>
            <button id="epCursor" class="epNeedle" role="slider" aria-label="Позиция воспроизведения"></button>
          </div>
          <div id="epWord">
            <div class="epLabels">
              <span id="epLabel"></span>
              <span id="epWindow"></span>
              <button id="epUndo" title="Удалить выбранную рамку" disabled>Удалить</button>
            </div>
            <div id="epTracks" aria-label="Время скрытия слов"></div>
          </div>
          <div class="epActions">
            <button id="epPlay" disabled title="С текущей позиции · Пробел">▶ Пуск</button>
            <button id="epReplay" disabled>↺ Весь эпизод</button>
            <button class="primary" id="epSave" disabled>Добавить в игру</button>
          </div>
        </footer>`;
      document.body.append(ui);
      const $=id=>ui.querySelector('#ep'+id);
      if(item){
        ui.querySelector('header b').textContent='Редактирование эпизода';
        $('Save').textContent='Сохранить';
      }
      const v=ui.querySelector('video'),shot=$('Shot'),regions=[];
      const fix=n=>Math.round(n*10)/10;
      const tip=text=>$('Tip').textContent=text;
      let total=0,a=0,b=0,t=0,selected=-1,drag=null,busy=false,done=false,raf=0,stopAt=0;
      const active=()=>regions[selected];
      const nextColor=()=>palette.find(c=>!regions.some(m=>m.color===c));
      let sliding=false;
      ui.querySelectorAll('[role=slider]').forEach(el=>{
        el.title=el.getAttribute('aria-label')+' · Колесо мыши ±0,1 с';
      });
      const timeout=setTimeout(()=>finish('Не удалось открыть видео.'),15000);
      const stopAudio=window.pkPreviewAudio(v,text=>tip(text));
      const monitor=item||library?null:setInterval(()=>{
        if(state()?.now_playing_url!==url&&!busy)finish('Песня сменилась. Эпизод не добавлен.');
      },500);
      function finish(error){
        if(done)return;
        done=true;clearTimeout(timeout);clearInterval(monitor);cancelAnimationFrame(raf);
        window.removeEventListener('keydown',key,true);
        document.removeEventListener('visibilitychange',background);
        observer.disconnect();v.onerror=v.onseeked=v.onloadedmetadata=null;
        stopAudio();v.removeAttribute('src');v.load();ui.remove();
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
        const el=typeof id==='string'?$(id):id;
        el.style.left=(value-origin)*100/length+'%';
        el.setAttribute('aria-valuemin',origin);el.setAttribute('aria-valuemax',fix(origin+length));
        el.setAttribute('aria-valuenow',fix(value));el.setAttribute('aria-valuetext',time(value));
      }
      function paint(){
        if(!total)return;
        $('Clock').textContent=time(t)+' / '+time(total);
        knob('Cursor',t,0,total);
        const cursor=clamp((t-a)/(b-a),0,1)*100+'%';
        for(const m of regions){
          m.needle.hidden=t<a||t>b;
          m.needle.style.left=cursor;
          const on=t>=m.from&&t<m.to;
          m.el.hidden=!on;
          m.row.classList.toggle('covering',on);
        }
      }
      function layout(){
        const m=active(),len=b-a;
        $('A').textContent=time(a);$('B').textContent=time(b);
        knob('Start',a,0,total);knob('End',b,0,total);
        const span=(el,x,y)=>{el.style.left=x*100+'%';el.style.width=(y-x)*100+'%'};
        span($('Range').querySelector('i'),a/total,b/total);
        $('Word').classList.toggle('empty',!m);
        $('Save').disabled=$('Undo').disabled=!m||busy;
        $('Stripes').style.height=Math.min(32,Math.max(10,regions.length*5))+'px';
        if(m){
          $('Word').style.setProperty('--selected',m.color);
          $('Label').textContent='Рамка '+m.num;
          $('Window').textContent=time(m.from)+' – '+time(m.to)+' · '+fix(m.to-m.from).toFixed(1)+' с';
        }
        for(const r of regions){
          span(r.stripe,r.from/total,r.to/total);
          span(r.bar,(r.from-a)/len,(r.to-a)/len);
          knob(r.left,r.from,a,len);knob(r.right,r.to,a,len);
          r.bar.title='Рамка '+r.num+' · '+time(r.from)+' – '+time(r.to);
          r.row.classList.toggle('chosen',r===m);
          r.el.classList.toggle('chosen',r===m);
          r.tag.setAttribute('aria-pressed',String(r===m));
        }
        paint();
      }
      function select(index){
        selected=index;
        tip(active()?'Тяните края или всю полосу. Alt — без привязки':'Обведите слово на видео');
        layout();
      }
      function addTrack(m){
        const row=document.createElement('div');
        row.className='epTrack';
        row.innerHTML=`
          <button class="epTag" aria-label="Рамка ${m.num}">${m.num}</button>
          <div class="epRail"><i data-part="Span"></i><em></em><span class="epGuide" hidden></span>
            <button class="epKnob left" data-part="In" role="slider" aria-label="Начало рамки ${m.num}"></button>
            <button class="epKnob right" data-part="Out" role="slider" aria-label="Конец рамки ${m.num}"></button>
          </div>`;
        const rail=row.querySelector('.epRail');
        Object.assign(m,{row,bar:rail.querySelector('i'),needle:rail.querySelector('em'),
          left:rail.querySelector('.left'),right:rail.querySelector('.right'),
          guide:rail.querySelector('.epGuide'),tag:row.querySelector('.epTag')});
        m.stripe=document.createElement('span');
        m.stripe.className='epStripe';
        m.stripe.style.background=m.color;
        const lane=document.createElement('span');
        lane.append(m.stripe);
        $('Stripes').append(lane);
        row.style.setProperty('--color',m.color);
        m.el.style.setProperty('--color',m.color);
        m.el.dataset.num=m.num;
        m.tag.onclick=()=>{if(!sliding&&!busy){select(regions.indexOf(m));seek(m.sample)}};
        for(const btn of [m.left,m.right]){
          btn.title=btn.getAttribute('aria-label')+' · Колесо мыши ±0,1 с';
          btn.onfocus=()=>{if(!sliding)select(regions.indexOf(m))};
        }
        $('Tracks').append(row);bindRail(rail,m);
        select(regions.length-1);
        $('Tracks').scrollTop=$('Tracks').scrollHeight;
      }
      function pause(){
        cancelAnimationFrame(raf);v.pause();$('Play').textContent='▶ Пуск';paint();
      }
      function seek(pos){
        pause();t=clamp(pos,0,total);
        v.currentTime=Math.min(t,Math.max(0,v.duration-.01));paint();
      }
      function tick(){
        if(done||v.paused)return;
        if(!v.seeking){
          t=v.currentTime;
          v.volume=window.pkEpisodeFX.gain(t,playFrom,stopAt);
          if(t>=stopAt){seek(stopAt);return}
          paint();
        }
        raf=requestAnimationFrame(tick);
      }
      let playFrom=0;
      async function play(whole=false){
        if(!total||busy)return;
        if(!whole&&!v.paused){pause();return}
        if(whole||t>=total-.01||Math.abs(t-b)<.01)seek(a);
        stopAt=t<b?b:total;
        playFrom=t;v.volume=0;
        try{
          await v.play();
          if(done||v.paused)return;
          $('Play').textContent='Ⅱ Пауза';cancelAnimationFrame(raf);tick();
        }catch(e){if(e.name!=='AbortError')tip('Не удалось запустить видео со звуком.')}
      }
      function background(){if(document.hidden)pause()}
      v.onpause=()=>{if(!done&&v.paused)$('Play').textContent='▶ Пуск'}
      document.addEventListener('visibilitychange',background);
      v.onended=()=>{pause();t=total;paint()};
      v.ontimeupdate=()=>{if(!v.paused&&!v.seeking&&v.currentTime>=stopAt)seek(stopAt)};
      v.onloadedmetadata=()=>{
        total=Math.floor(10*Math.min(v.duration,song.duration||Infinity))/10;
        if(!Number.isFinite(total)||total<.3||!v.videoWidth)return finish('Проверьте длительность видео.');
        t=clamp(at,0,total-.1);a=Math.max(0,fix(t-5));b=Math.min(total,fix(t+4));
        if(library){
          b=total;
          tip('Найдите нужный кадр и обведите слово');
        }
        if(item){
          a=item.start;b=Math.min(total,item.end);
          if(b-a<.199)return finish('Фрагмент выходит за пределы видео.');
          for(const [i,box] of item.boxes.entries()){
            const num=item.block_ids?.[i]??i+1;
            const [from,sample,to]=item.windows?.[i]??[item.hide??a,item.at,item.removeAt??b];
            const el=document.createElement('div');
            $('Marks').append(el);place(el,box);
            const m={el,box,from,sample,to,num,color:palette[num-1]};
            regions.push(m);addTrack(m);
          }
          trim();select(0);$('Tracks').scrollTop=0;t=regions[0].sample;
        }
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
      let manuallyTrimmed=false;
      function adjust(id,pos,slide){
        if(id==='Start'||id==='End')manuallyTrimmed=true;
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
      // Positions use the shared episode scale. Snap only while actually dragging.
      function guide(value){
        for(const m of regions){
          m.guide.hidden=value==null;
          if(value!=null)m.guide.style.left=(value-a)*100/(b-a)+'%';
        }
      }
      function snap(pos,slide,m,disabled){
        const part=slide.id;
        if(disabled||!m||!['In','Out','Span'].includes(part)){guide(null);return pos}
        let distance=Math.min(.45,Math.max(.05,slide.scale*10)),target=null,result=pos;
        const min=part==='Out'?fix(m.from+.1):a;
        const max=part==='In'?fix(m.to-.1):part==='Span'?fix(b-slide.width):b;
        for(const other of regions){
          if(other===m)continue;
          for(const edge of [other.from,other.to]){
            for(const offset of part==='Span'?[0,slide.width]:[0]){
              const candidate=fix(edge-offset),delta=Math.abs(candidate-pos);
              if(candidate>=min&&candidate<=max&&delta<=distance){
                distance=delta;result=candidate;target=edge;
              }
            }
          }
        }
        guide(target);
        return result;
      }
      function bindRail(rail,region=null){
        const inner=!!region;
        let slide=null;
        function move(e){
          if(!slide||e.pointerId!==slide.pointer)return;
          const dx=e.clientX-slide.x;
          if(!slide.moved&&Math.abs(dx)<2)return;
          slide.moved=true;
          const pos=slide.origin+dx*slide.scale;
          adjust(slide.id,snap(pos,slide,region,e.altKey),slide);
        }
        rail.onpointerdown=e=>{
          if(busy||sliding||!e.isPrimary||e.button!==0||!total)return;
          e.preventDefault();
          if(inner)select(regions.indexOf(region));
          const m=active();
          const r=rail.getBoundingClientRect(),scale=(inner?b-a:total)/r.width;
          const handle=e.target.closest('button,[data-part]');
          const part=handle?(handle.dataset.part||handle.id.slice(2)):'Cursor';
          const value={Start:a,End:b,In:m?.from,Out:m?.to,Span:m?.from,Cursor:t};
          const origin=handle?value[part]:(inner?a:0)+(e.clientX-r.left)*scale;
          const original=['Start','End','In','Out'].includes(part)
            ?regions.map(({from,to,sample})=>({from,to,sample})):null;
          slide={id:part,x:e.clientX,scale,origin,pointer:e.pointerId,original,
                 resume:part==='Cursor'&&!v.paused,
                 width:m?fix(m.to-m.from):0,offset:m?m.sample-m.from:0};
          sliding=true;rail.setPointerCapture(e.pointerId);pause();
          if(part==='Span')seek(m.sample);
          else if(part==='Cursor')seek(fix(origin));
          else seek(part==='Out'?origin-.04:origin);
        };
        rail.onpointermove=move;
        rail.onpointerup=e=>{move(e);if(slide?.resume)play()};
        rail.onlostpointercapture=()=>{slide=null;sliding=false;guide(null)};
        rail.addEventListener('wheel',e=>{
          if(!total||busy||sliding||!e.deltaY)return;
          const handle=e.target.closest('button');
          if(inner&&!handle&&$('Tracks').scrollHeight>$('Tracks').clientHeight)return;
          e.preventDefault();
          if(inner)select(regions.indexOf(region));
          const id=handle?.dataset.part||handle?.id.slice(2)||'Cursor';
          nudge(id,e.deltaY<0 ? .1 : -.1);
        },{passive:false});
      }
      bindRail($('Range'));
      function nudge(id,delta){
        const m=active(),value={Start:a,End:b,In:m?.from,Out:m?.to,Cursor:t}[id];
        if(value!=null)adjust(id,value+delta);
      }
      function key(e){
        if(busy||e.repeat&&e.code==='Space')return;
        if(e.key==='Escape'){finish();return}
        if(!total||sliding)return;
        if(e.code==='Space'){e.preventDefault();e.stopPropagation();play();return}
        if(!['ArrowLeft','ArrowRight'].includes(e.key))return;
        e.preventDefault();e.stopPropagation();
        const slider=e.target.closest?.('[role=slider]');
        const id=slider?.dataset.part||slider?.id.slice(2)||'Cursor';
        if(slider?.dataset.part)select(regions.findIndex(m=>m.row.contains(slider)));
        nudge(id,(e.shiftKey?1:.1)*(e.key==='ArrowRight'?1:-1));
      }
      window.addEventListener('keydown',key,true);
      function point(e){
        const r=shot.getBoundingClientRect();
        return [clamp((e.clientX-r.left)/r.width,0,1),clamp((e.clientY-r.top)/r.height,0,1)];
      }
      function rect(e){
        const [x,y]=point(e),[u,v0]=drag.point;
        if(drag.move){
          const [l,top,w,h]=drag.m.box;
          return [clamp(l+x-u,0,1-w),clamp(top+y-v0,0,1-h),w,h];
        }
        return [Math.min(x,u),Math.min(y,v0),Math.abs(x-u),Math.abs(y-v0)];
      }
      function handleAt(e){
        const m=active();
        if(!m||m.el.hidden)return null;
        const [x,y]=point(e),[l,u,w,h]=m.box;
        const mx=7/shot.clientWidth,my=7/shot.clientHeight;
        if(x<l-mx||x>l+w+mx||y<u-my||y>u+h+my)return null;
        const right=x>l+w/2,bottom=y>u+h/2;
        const edgeX=Math.abs(x-(right?l+w:l))<=mx;
        const edgeY=Math.abs(y-(bottom?u+h:u))<=my;
        if(!edgeX&&!edgeY)return null;
        const corner=edgeX&&edgeY;
        return {m,el:m.el,point:corner?[right?l:l+w,bottom?u:u+h]:[x,y],move:!corner,
          cursor:corner?(right===bottom?'nwse-resize':'nesw-resize'):'move'};
      }
      shot.onpointerdown=e=>{
        if(!e.isPrimary||e.button!==0||busy||sliding||v.seeking||!total)return;
        pause();t=v.currentTime;paint();shot.setPointerCapture(e.pointerId);
        drag=handleAt(e);
        if(drag)return;
        const el=document.createElement('div');el.className='chosen';
        el.style.setProperty('--color',nextColor()||'#fff');
        $('Marks').append(el);drag={point:point(e),el};
      };
      shot.onpointermove=e=>{
        if(drag&&e.isPrimary)place(drag.el,rect(e));
        else if(!drag)shot.style.cursor=handleAt(e)?.cursor||'crosshair';
      };
      shot.onpointerup=e=>{
        if(!drag||!e.isPrimary)return;
        if(drag.m){
          const box=rect(e),m=drag.m;
          if(Math.min(box[2],box[3])>=.005)m.box=box;
          place(m.el,m.box);drag=null;return;
        }
        const box=rect(e),{el,point:[x,y]}=drag;drag=null;
        if(Math.min(box[2],box[3])<.005||regions.length>=16){
          el.remove();
          const i=regions.findLastIndex(m=>{
            const [u,w,width,height]=m.box;
            return !m.el.hidden&&x>=u&&x<=u+width&&y>=w&&y<=w+height;
          });
          if(i>=0){select(i);regions[i].row.scrollIntoView({block:'nearest'})}else if(regions.length>=16)tip('В эпизоде уже 16 рамок.');
          return;
        }
        if(t<a||t>=b){el.remove();tip('Для выделения выберите кадр внутри эпизода.');return}
        if(library&&!regions.length&&!manuallyTrimmed){
          a=Math.max(0,fix(t-5));b=Math.min(total,fix(t+4));
        }
        const from=clamp(Math.floor(t*10)/10,a,fix(b-.1)),to=Math.min(b,fix(from+2));
        const color=nextColor(),num=palette.indexOf(color)+1;
        const m={el,box,from,to,sample:t,color,num};
        place(el,box);regions.push(m);addTrack(m);
      };
      shot.onpointercancel=()=>{if(drag?.m)place(drag.el,drag.m.box);else drag?.el.remove();drag=null};
      $('Undo').onclick=()=>{
        if(sliding)return;
        const [old]=regions.splice(selected,1);old.el.remove();old.row.remove();old.stripe.parentNode.remove();
        select(Math.min(selected,regions.length-1));
      };
      $('Cancel').onclick=()=>finish();
      $('Save').onclick=async()=>{
        pause();busy=true;$('Cancel').disabled=true;layout();
        try{
          const endpoint='/games/episodes'+(item?'/'+item.id:'');
          await post(endpoint,{url,library_track:library?song.track:undefined,revision:item?(item.revision??0):undefined,start:a,end:b,at:regions[0].sample,
            block_ids:regions.map(m=>m.num),
            boxes:regions.map(m=>m.box),windows:regions.map(m=>[m.from,m.sample,m.to])},item?'PUT':'POST');
          finish();
          const toast=document.createElement('div');toast.className='epToast';
          toast.textContent=item?'✓ Эпизод сохранён':'✓ Эпизод добавлен в «Игры»';document.body.append(toast);
          setTimeout(()=>toast.remove(),2400);
        }catch(e){busy=false;$('Cancel').disabled=false;layout();tip(e.message)}
      };
    });
  }
})();
