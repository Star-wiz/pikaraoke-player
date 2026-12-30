// Games run in this tab. Neither editing nor scoring mutates the karaoke queue.
(() => {
  const $ = id => document.getElementById(id);
  const root = $('wg');
  if (!root) return;
  const v=$('clip'), frame=$('frame'), mask=$('mask'), stage=$('stage'), track=$('track');
  const times=['start','hide','until','end','delay'];
  const controls=['style','follow','removeAt',...times];
  // Leaving this editor must stop its independent video and release listeners.
  document.querySelectorAll('nav a').forEach(a=>a.classList.add('no-spa'));
  $('autoRemove').onclick=()=>{$('removeAt').value='';dirty=true};
  const options=Array.from(track.options).slice(1);
  const names=new Map(options.map(o=>[o.value,o.text]));
  const note=text=>$('message').textContent=text;
  const clamp=(x,a,b)=>Math.max(a,Math.min(x,b));
  const round=t=>Math.round(t*100)/100;
  let games=[],id=null,levels=[],edit=-1,box=null,anchor=null,dirty=false,changed=false;
  let session=null,raf=0,timeout=0,loading=null;
  const clear=()=>{cancelAnimationFrame(raf);clearTimeout(timeout);};
  const source=key=>root.dataset.root+'/video/'+key;
  const warn=()=>!dirty||confirm('Отменить изменения текущего уровня?');
  function place(rect) {
    mask.hidden=!rect;
    if(!rect)return;
    ['left','top','width','height'].forEach((key,i)=>mask.style[key]=100*rect[i]+'%');
  }
  function fit(){
    if(!v.videoWidth)return;
    const scale=Math.min(stage.clientWidth/v.videoWidth,stage.clientHeight/v.videoHeight);
    frame.style.width=scale*v.videoWidth+'px';
    frame.style.height=scale*v.videoHeight+'px';
  }
  new ResizeObserver(fit).observe(stage);
  function stamp(t){
    return Math.floor(t/60)+':'+(t%60).toFixed(1).padStart(4,'0');
  }
  function load(key,at,defaults=false){
    v.pause();
    $('hint').hidden=!!key;
    if(!key){v.removeAttribute('src');v.load();return}
    loading={key,at,defaults};
    v.src=source(key);
  }
  v.onloadedmetadata=()=>{
    fit();
    if(!loading)return;
    const {key,at,defaults}=loading;
    if(v.getAttribute('src')!==source(key))return;
    loading=null;
    $('position').max=v.duration;
    if(defaults){
      $('start').value=0;
      $('end').value=Math.floor(v.duration*100)/100;
      $('hide').value=0;
      $('until').value=Math.min(3,+$('end').value);
    }
    if(at>v.duration||!Number.isFinite(v.duration)){
      if(session)exit();
      note('Проверьте длительность выбранного видео.');return;
    }
    v.currentTime=at;
    if(session){
      const run=session;
      if(run.level.end>v.duration+.05){exit();note('Видео стало короче уровня.');return}
      v.play().catch(()=>{if(session===run)$('pauseGame').textContent='▶ Начать'});
      tick();
    }
  };
  v.onerror=()=>{
    if(!v.hasAttribute('src'))return;
    if(session)exit();
    note('Видео недоступно или браузер не поддерживает кодек. Попробуйте MP4 (H.264) или WebM.');
  };
  v.ontimeupdate=()=>{
    $('clock').textContent=stamp(v.currentTime);
    $('position').value=v.currentTime;
  };
  v.onplay=v.onpause=()=>{
    $('playClip').textContent=v.paused?'▶':'Ⅱ';
    $('pauseGame').textContent=v.paused?'▶ Продолжить':'Ⅱ Пауза';
  };
  function toggle(){
    if(v.readyState<1||session?.finished)return;
    if(v.paused)v.play().catch(()=>note('Не удалось начать воспроизведение.'));
    else v.pause();
  }
  $('playClip').onclick=$('pauseGame').onclick=toggle;
  $('position').oninput=e=>{v.pause();v.currentTime=+e.target.value};
  for(const [key,step] of [['backFrame',-.1],['forwardFrame',.1]]){
    $(key).onclick=()=>{if(v.readyState){v.pause();v.currentTime=clamp(v.currentTime+step,0,v.duration)}};
  }
  root.querySelectorAll('[data-set]').forEach(btn=>btn.onclick=()=>{
    $(btn.dataset.set).value=round(v.currentTime);dirty=true;
  });
  controls.forEach(k=>$(k).oninput=()=>dirty=true);
  $('gameName').oninput=()=>changed=true;
  $('filter').oninput=()=>{
    const q=$('filter').value.trim().toLowerCase();
    track.length=1;
    for(const opt of options)if(opt.value===track.dataset.current||opt.text.toLowerCase().includes(q))track.add(opt);
    track.value=track.dataset.current||'';
  };
  track.onchange=()=>{
    track.dataset.current=track.value;
    box=null;place(null);dirty=true;note('');
    load(track.value,0,true);
  };
  function point(e){
    const r=frame.getBoundingClientRect();
    return [clamp((e.clientX-r.left)/r.width,0,1),clamp((e.clientY-r.top)/r.height,0,1)];
  }
  frame.onpointerdown=e=>{
    if(session||!v.videoWidth||e.button!==0||!e.isPrimary)return;
    mask.className='';v.pause();frame.setPointerCapture(e.pointerId);anchor=point(e);
  };
  frame.onpointermove=e=>{
    if(!anchor||!e.isPrimary)return;
    const [x,y]=point(e),[a,b]=anchor;
    box=[Math.min(a,x),Math.min(b,y),Math.abs(x-a),Math.abs(y-b)];
    dirty=true;place(box);
  };
  frame.onlostpointercapture=()=>anchor=null;
  $('resetBox').onclick=()=>{box=null;place(null);dirty=true};
  function prepare(index,standby=false){
    mask.className='';edit=index;dirty=false;note('');
    const level=levels[index];
    track.dataset.current=level?.track||'';
    $('filter').value='';$('filter').oninput();
    for(const k of controls){
      if(k==='follow')$(k).checked=level?.follow||false;
      else $(k).value=level?.[k]??({delay:2,style:'blur',removeAt:''}[k]??0);
    }
    box=level?.box||null;place(box);
    $('deleteLevel').hidden=!level;
    $('apply').textContent=level?'✓ Обновить уровень':'＋ Добавить уровень';
    load(track.value,(standby?level?.start:level?.hide)||0);
    if(standby&&level)mask.className='standby';
    if(level&&!track.value)note('Песня отсутствует в библиотеке. Выберите замену.');
    const tabs=$('levels');tabs.replaceChildren();
    for(let i=0;i<=levels.length;i++){
      const b=document.createElement('button');
      b.textContent=i===levels.length?'＋ Уровень':'Уровень '+(i+1);
      b.title=names.get(levels[i]?.track)||'';
      if(i===index||(index===-1&&i===levels.length))b.className='chosen';
      b.onclick=()=>{if(warn())prepare(i===levels.length?-1:i)};
      tabs.append(b);
    }
  }
  function read(){
    const level={track:track.value,style:$('style').value,follow:$('follow').checked,box};
    for(const k of times)level[k]=$(k).valueAsNumber;
    const {start,hide,until,end,delay}=level;
    if(!track.value||!v.videoWidth||loading||v.error){note('Сначала выберите доступное видео.');return}
    if(!(0<=start&&start<=hide&&hide<until&&until<=end&&end<=v.duration+.01&&delay>=0&&delay<=10)){
      note('Проверьте время. Слово должно попадать внутрь отрывка. Задержка от 0 до 10 секунд.');return
    }
    if(!box||Math.min(box[2],box[3])<.005){note('Обведите слово на кадре.');return}
    if($('removeAt').value!==''){
      level.removeAt=$('removeAt').valueAsNumber;
      if(!(hide<level.removeAt&&level.removeAt<=end)){
        note('Маску можно снять после начала скрытия и до конца отрывка.');return
      }
    }
    return level;
  }
  function apply(){
    const level=read();if(!level)return false;
    if(edit<0&&levels.length>=100){note('В игре может быть до 100 уровней.');return false}
    const index=edit<0?levels.length:edit;
    levels[index]=level;changed=true;
    prepare(index);note('Уровень готов. Сохраните игру или добавьте ещё один уровень.');return true;
  }
  $('apply').onclick=apply;
  $('deleteLevel').onclick=()=>{
    if(edit>=0&&confirm('Удалить уровень из игры?')){
      levels.splice(edit,1);changed=true;prepare(levels.length?0:-1);
    }
  };
  async function api(method='GET',data){
    const res=await fetch(root.dataset.root+'/saved',{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
    if(!res.ok)throw Error('Не удалось выполнить действие. Проверьте доступ и наличие песен.');
    return res.json();
  }
  async function refresh(){
    games=await api();
    const list=$('library');list.length=1;
    for(const g of games)list.add(new Option(g.name+' · '+g.levels.length,g.id));
    list.value=id||'';
  }
  function select(next){
    if((dirty||changed)&&!confirm('Оставить игру без сохранения?')){$('library').value=id||'';return}
    const g=games.find(item=>item.id===next);
    id=g?.id||null;levels=structuredClone(g?.levels||[]);
    $('gameName').value=g?.name||'';$('library').value=id||'';
    $('removeGame').disabled=!id;changed=false;prepare(levels.length?0:-1,true);
  }
  $('library').onchange=()=>select(+$('library').value);
  $('newGame').onclick=()=>select(null);
  $('saveGame').onclick=async()=>{
    const name=$('gameName').value.trim();
    if(!name){note('Введите название игры.');$('gameName').focus();return}
    if(dirty&&!apply())return;
    if(!levels.length){note('Добавьте хотя бы один уровень.');return}
    $('saveGame').disabled=true;
    try{
      id=(await api('POST',{id,name,levels})).id;
      changed=false;$('removeGame').disabled=false;
      await refresh();note('Игра сохранена.');
    }catch(e){note(e.message)}finally{$('saveGame').disabled=false}
  };
  $('removeGame').onclick=async()=>{
    if(!id||!confirm('Удалить сохранённую игру?'))return;
    try{await api('DELETE',{id});changed=dirty=false;select(null);await refresh()}catch(e){note(e.message)}
  };
  refresh().catch(e=>note(e.message));
  window.addEventListener('beforeunload',e=>{if(changed||dirty){e.preventDefault();e.returnValue=''}});
  // Compare edge patterns instead of raw colours, so lyric highlighting is less disruptive.
  function tracker(rect){
    const c=document.createElement('canvas'),ctx=c.getContext('2d',{willReadFrequently:true});
    const W=c.width=480,H=Math.max(1,Math.round(W*v.videoHeight/v.videoWidth));
    if(H>1600)return null;
    c.height=H;
    let [x,y,w,h]=rect.map((n,i)=>Math.round(n*(i%2?H:W)));
    if(w<8||h<6)return null;
    const offsets=[];
    for(let j=1;j<h-1;j+=Math.ceil(h/16))
      for(let i=1;i<w-1;i+=Math.ceil(w/36))offsets.push(j*W+i);
    let ref=null,miss=0;
    return ()=>{
      ctx.drawImage(v,0,0,W,H);
      const pixels=ctx.getImageData(0,0,W,H).data;
      const edges=new Uint16Array(W*H);
      for(let j=Math.max(1,y-13);j<Math.min(H-1,y+h+14);j++){
        for(let i=Math.max(1,x-19);i<Math.min(W-1,x+w+20);i++){
          const p=j*W+i,k=4*p;
          edges[p]=Math.abs(pixels[k+5]-pixels[k-3])+Math.abs(pixels[k+4*W+1]-pixels[k-4*W+1]);
        }
      }
      if(!ref){
        ref=offsets.map(o=>edges[y*W+x+o]);
        if(ref.reduce((s,a)=>s+a,0)<8*ref.length)ref=[];
        return rect;
      }
      if(!ref.length)return rect;
      let best=0,bx=x,by=y;
      function test(a,b){
        if(a<0||b<0||a+w>W||b+h>H)return;
        const p=b*W+a;let dot=0,sum=0;
        for(let i=0;i<offsets.length;i++){
          const r=ref[i],e=edges[p+offsets[i]];dot+=2*r*e;sum+=r*r+e*e;
        }
        const score=dot/(sum+1)-.002*(Math.abs(a-x)+Math.abs(b-y));
        if(score>best){best=score;bx=a;by=b}
      }
      for(let dy=-12;dy<=12;dy+=2)for(let dx=-18;dx<=18;dx+=2)test(x+dx,y+dy);
      const cx=bx,cy=by;
      for(let j=-1;j<=1;j++)for(let i=-1;i<=1;i++)test(cx+i,cy+j);
      if(best>.5){x=bx;y=by;miss=0}else if(++miss>=3)return null;
      return [x/W,y/H,rect[2],rect[3]];
    };
  }
  function capture(rect){
    const c=$('crop'),[x,y,w,h]=rect;
    c.width=Math.max(1,Math.round(w*v.videoWidth));c.height=Math.max(1,Math.round(h*v.videoHeight));
    c.getContext('2d').drawImage(v,x*v.videoWidth,y*v.videoHeight,c.width,c.height,0,0,c.width,c.height);
  }
  function reveal(){
    if(!session)return;
    session.revealed=true;place(null);
    $('answer').hidden=false;
    $('crop').hidden=!session.captured;
    if(!session.captured)$('counter').textContent='Не удалось захватить слово. Повторите уровень.';
  }
  function tick(){
    const s=session;if(!s||s.finished)return;
    const l=s.level,t=v.currentTime;
    if(!v.seeking&&v.readyState>=2){
      if(!s.revealed&&t>=l.hide&&t<l.end){
        if(!s.captured){
          capture(l.box);s.captured=true;
          s.track=l.follow?tracker(l.box):null;
          place(l.box);
        }
        if(l.removeAt!=null&&t>=l.removeAt){place(null);s.track=null}
        if(s.track&&t-s.last>.055){
          s.last=t;
          const rect=s.track();place(rect);
          if(!rect)s.track=null;
        }
      }
      if(!s.revealed&&t>=l.until+l.delay)reveal();
      if(t>=l.end-.012||v.ended){
        v.pause();s.finished=true;$('pauseGame').hidden=true;
        if(!s.revealed)timeout=setTimeout(reveal,Math.max(0,(l.until+l.delay-l.end)*1000));
        return;
      }
    }
    raf=requestAnimationFrame(tick);
  }
  function step(index){
    clear();v.pause();place(null);
    $('answer').hidden=true;$('pauseGame').hidden=false;
    const s=session;
    s.index=index;s.level=s.list[index];s.captured=s.revealed=s.finished=false;s.last=-1;
    $('counter').textContent=(s.preview?'Проверка':'Уровень '+(index+1)+' / '+s.list.length)+'  ·  ✓ '+s.points;
    mask.className=s.level.style;
    // Cover the first frame of levels that start with the hidden word.
    if(s.level.hide===s.level.start)place(s.level.box);
    load(s.level.track,s.level.start);
  }
  function start(list,preview){
    if(!list.length){note('Добавьте уровень.');return}
    if(list.some(l=>!names.has(l.track))){note('В игре есть недоступное видео. Замените его.');return}
    note('');session={list,points:0,preview,returnAt:v.currentTime};
    $('hud').hidden=false;$('hint').hidden=true;
    $('result').hidden=true;stage.classList.add('playing');
    $('yes').textContent=preview?'В редактор':'✓ Угадал';
    $('no').hidden=preview;
    step(0);
  }
  function exit(){
    if(!session)return;
    clear();v.pause();
    const at=session.returnAt;session=null;
    if(document.fullscreenElement===stage)document.exitFullscreen().catch(()=>{});
    $('hud').hidden=true;stage.classList.remove('playing');
    mask.className='';place(box);load(track.value,at);
  }
  function judge(correct){
    if(!session?.revealed)return;
    if(session.preview){exit();return}
    session.revealed=false;
    if(correct)session.points++;
    if(session.index+1<session.list.length){step(session.index+1);return}
    clear();v.pause();session.finished=true;
    $('answer').hidden=$('pauseGame').hidden=true;
    $('result').hidden=false;
    $('result').textContent='Угадано слов  ·  '+session.points+' из '+session.list.length;
    $('counter').textContent='Игра завершена';
  }
  $('preview').onclick=()=>{const l=read();if(l)start([l],true)};
  $('run').onclick=()=>{if(!dirty||apply())start(levels,false)};
  $('again').onclick=()=>step(session.index);
  $('yes').onclick=()=>judge(true);
  $('no').onclick=()=>judge(false);
  $('exitGame').onclick=exit;
  $('full').onclick=async()=>{
    try{if(document.fullscreenElement)await document.exitFullscreen();else await stage.requestFullscreen()}
    catch{$('full').hidden=true}
  };
  document.addEventListener('fullscreenchange',()=>$('full').textContent=document.fullscreenElement?'Свернуть':'На весь экран');
  document.addEventListener('keydown',e=>{
    if(!session||e.repeat)return;
    if(e.key==='Escape')exit();
    if(e.code==='Space'&&e.target.tagName!=='BUTTON'){e.preventDefault();toggle()}
  });
  document.addEventListener('visibilitychange',()=>{if(document.hidden)v.pause()});
  prepare(-1);
})();
