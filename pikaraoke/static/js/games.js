// One gallery. The original video stays in the local library.
(() => {
  const $=id=>document.getElementById('ep'+id);
  const gallery=document.getElementById('episodes');
  if(!gallery)return;
  const root=gallery.dataset.root,base=window.pikaraokeConfig.basePath;
  // In PiKaraoke's built-in menu the parent owns the screen.
  const menu=window.frameElement?.closest('#menu-container');
  if(menu){
    menu.classList.add('epGallery');
    const back=document.createElement('button');
    back.textContent='‹ Караоке';
    back.onclick=()=>menu.ownerDocument.querySelector('#menu a').click();
    gallery.querySelector('.epTop').prepend(back);
    window.addEventListener('pagehide',()=>menu.classList.remove('epGallery'));
  }
  const src=item=>root+'/video/'+item.track;
  const v=$('Video'),picture=$('Picture'),player=$('Player');
  const message=text=>$('Notice').textContent=text;
  const stopAudio=window.pkPreviewAudio(v,message);
  const stamp=t=>Math.floor(t/60)+':'+String(Math.floor(t%60)).padStart(2,'0');
  const textRange=item=>stamp(item.start)+' – '+stamp(item.end);
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  let items=[],run=null,raf,timer,previewQueue=[],previewCount=0;
  document.querySelectorAll('nav a').forEach(a=>a.classList.add('no-spa'));

  async function request(path,method='GET',body){
    const res=await fetch(path,{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    if(!res.ok)throw Error('Проверьте соединение с PiKaraoke и права администратора.');
    if(res.status!==204)return res.json();
  }
  function seek(media,at){
    return new Promise((resolve,reject)=>{
      function finish(e){
        clearTimeout(limit);
        media.onseeked=media.onerror=null;
        if(e?.type==='seeked'&&media.readyState>=2)resolve();
        else reject(Error('Видео недоступно. Проверьте файл и поддержку его формата в браузере.'));
      }
      const limit=setTimeout(finish,12000);
      media.onseeked=media.onerror=finish;
      media.currentTime=at;
    });
  }
  function frameAt(media,item){
    return new Promise((resolve,reject)=>{
      const fail=()=>{clearTimeout(limit);reject(Error('Не удалось открыть видео из библиотеки.'))};
      const limit=setTimeout(fail,15000);
      media.onloadedmetadata=()=>{
        clearTimeout(limit);media.onloadedmetadata=null;
        if(!Number.isFinite(media.duration)||item.start>=media.duration||item.at>=media.duration)return fail();
        seek(media,item.at).then(resolve,reject);
      };
      media.onerror=fail;
      media.src=src(item);
    });
  }
  function release(media){
    media.pause();media.onerror=media.onseeked=media.onloadedmetadata=null;
    media.removeAttribute('src');media.load();
  }
  // Decode only visible cards, with at most two simultaneous range requests.
  async function thumbnail(card){
    const media=document.createElement('video');
    media.preload='metadata';media.muted=true;media.playsInline=true;
    const item=card.episode;
    try{
      await frameAt(media,item);
      if(!card.isConnected)return;
      const canvas=card.querySelector('canvas'),ctx=canvas.getContext('2d');
      const k=Math.min(canvas.width/media.videoWidth,canvas.height/media.videoHeight);
      const w=media.videoWidth*k,h=media.videoHeight*k,x=(canvas.width-w)/2,y=(canvas.height-h)/2;
      ctx.drawImage(media,x,y,w,h);
      ctx.fillStyle='#102832';
      for(const [a,b,c,d] of item.boxes)ctx.fillRect(x+a*w-1,y+b*h-1,c*w+2,d*h+2);
    }catch{card.querySelector('small').textContent='Нет предпросмотра · '+textRange(item)}
    finally{release(media)}
  }
  function pump(){
    while(previewCount<2&&previewQueue.length&&!run){
      const card=previewQueue.shift();if(!card.isConnected)continue;
      previewCount++;
      thumbnail(card).finally(()=>{previewCount--;pump()});
    }
  }
  const observer=new IntersectionObserver(entries=>{
    for(const e of entries)if(e.isIntersecting){
      observer.unobserve(e.target);previewQueue.push(e.target);
    }
    pump();
  });
  function draw(){
    observer.disconnect();previewQueue=[];$('Grid').replaceChildren();
    const query=$('Search').value.trim().toLowerCase();
    const visible=items.filter(item=>item.name.toLowerCase().includes(query));
    $('Count').textContent=String(items.length);
    message(!items.length?'Включите песню и нажмите «Добавить в игру» на панели проигрывателя.':
      visible.length?'':'Нет эпизодов с таким названием.');
    for(const item of visible){
      const card=$('Tile').content.firstElementChild.cloneNode(true);
      const btn=card.querySelector('.epCard');card.episode=item;
      btn.querySelector('strong').textContent=item.name;btn.title=item.name;
      btn.querySelector('small').textContent=item.available?textRange(item)+'  ·  '+(item.boxes.length===1?'1 область':item.boxes.length+' обл.'):'Файл не найден';
      btn.querySelector('time').textContent=stamp(Math.ceil(item.end-item.start));
      btn.disabled=!item.available;btn.onclick=()=>start(item);
      const pencil=card.querySelector('.epEdit');
      pencil.disabled=!item.available;
      pencil.onclick=()=>edit(item);
      card.querySelector('.epDelete').onclick=async()=>{
        if(!confirm('Удалить эпизод «'+item.name+'» ('+textRange(item)+')? Песня останется в библиотеке.'))return;
        try{await request(root+'/episodes','DELETE',{id:item.id});await refresh()}
        catch(e){message(e.message)}
      };
      $('Grid').append(card);
      if(item.available)observer.observe(card);
    }
  }
  async function refresh(){
    try{items=await request(root+'/episodes');draw()}catch(e){message(e.message)}
  }
  $('Search').oninput=draw;
  window.addEventListener('focus',()=>{if(!run)refresh()});
  window.addEventListener('pagehide',()=>{
    if(run?.resume)fetch(base+'/pk_transport',{
      method:'POST',keepalive:true,headers:{'Content-Type':'application/json'},
      body:JSON.stringify({url:run.resume,action:'play'})
    }).catch(()=>{});
    stop();run=null;
  });
  window.addEventListener('pageshow',e=>{if(e.persisted){player.hidden=true;refresh()}});
  $('Expand').onclick=async()=>{
    try{
      if(document.fullscreenElement)await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    }catch{message('Полноэкранный режим недоступен в этом браузере.')}
  };
  document.addEventListener('fullscreenchange',()=>$('Expand').textContent=document.fullscreenElement?'Свернуть':'На весь экран');
  function fit(){
    if(!v.videoWidth)return;
    const scale=Math.min(player.clientWidth/v.videoWidth,Math.max(1,player.clientHeight-52)/v.videoHeight);
    picture.style.width=scale*v.videoWidth+'px';picture.style.height=scale*v.videoHeight+'px';
  }
  new ResizeObserver(fit).observe(player);
  function position(el,rect){
    el.hidden=!rect;
    if(rect)['left','top','width','height'].forEach((p,i)=>el.style[p]=100*rect[i]+'%');
  }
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
    const x0=x,y0=y;
    return (before=false)=>{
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
      if(before){
        // Do not cover a different lyric line during the lead-in.
        if(best<.41){x=x0;y=y0;return null}
        return [bx/W,by/H,rect[2],rect[3]];
      }
      if(best>.5){x=bx;y=by;miss=0}else if(++miss>=3)return null;
      return [x/W,y/H,rect[2],rect[3]];
    };
  }
  async function prepare(s){
    $('Crops').replaceChildren();
    s.masks=[];
    const samples = s.item.windows;
    for(const [i,rect] of s.item.boxes.entries()){
      const windowTimes=samples?.[i];
      // A later lyric may not even be present in the first selected frame.
      if(windowTimes && Math.abs(v.currentTime-windowTimes[1])>.001){
        await seek(v,windowTimes[1]);
        if(run!==s)return;
      }
      const [x,y,w,h]=rect;
      const c=document.createElement('canvas');
      c.width=Math.max(1,Math.round(w*v.videoWidth));c.height=Math.max(1,Math.round(h*v.videoHeight));
      c.getContext('2d').drawImage(v,x*v.videoWidth,y*v.videoHeight,c.width,c.height,0,0,c.width,c.height);
      const num=s.item.block_ids?.[i]??i+1;
      const color=window.pkEpisodeFX.palette[num-1];
      const answer=document.createElement('div');
      answer.className='epSolution';
      const label=document.createElement('span');
      label.textContent='Блок '+num;
      answer.append(label,c);
      $('Crops').append(answer);
      const el=document.createElement('div');el.className='epCover';
      el.dataset.num=num;
      el.setAttribute('aria-label','Блок '+num);
      for(const node of [answer,el])node.style.setProperty('--block-color',color);
      picture.append(el);
      const follow=windowTimes||s.item.follow===false?null:tracker(rect);
      follow?.(); // Use the exact selected word as the reference, not the first frame.
      // A hidden element still needs geometry before the first visible frame.
      position(el,rect);
      el.hidden=true;
      const m={el,rect,follow,windowTimes};
      el.tabIndex=0;el.role='button';el.title='Открыть блок '+num;
      el.onclick=()=>{
        const deadline=m.windowTimes?.[2]??s.item.removeAt??s.end;
        if(run!==s||s.finished||s.drag||el.hidden||v.currentTime>=deadline)return;
        m.peek=v.currentTime;
        shatter(m);
      };
      el.onkeydown=e=>{
        if(e.code==='Space'||e.key==='Enter'){
          e.preventDefault();e.stopPropagation();el.click();
        }
      };
      s.masks.push(m);
    }
  }
  // Scatter a grid of rotating facets, with brighter edges and a short gravity arc.
  function shatter(m){
    const el=m.el;
    if(el.hidden)return;
    const x=el.offsetLeft,y=el.offsetTop,w=el.offsetWidth,h=el.offsetHeight;
    el.hidden=true;
    if(!w||!h||!el.animate||matchMedia('(prefers-reduced-motion: reduce)').matches)return;
    const tint=el.style.getPropertyValue('--block-color');
    const cols=Math.min(14,Math.max(5,Math.round(w/16)));
    const rows=Math.min(7,Math.max(3,Math.round(h/16)));
    const dx=w/cols,dy=h/rows;
    const cloud=document.createElement('div');
    cloud.className='epBurst';
    picture.append(cloud);
    for(let i=0;i<cols;i++)for(let j=0;j<rows;j++){
      const shard=document.createElement('i');
      const edge=!i||!j||i===cols-1||j===rows-1;
      const bright=edge||Math.random()<.32;
      Object.assign(shard.style,{left:x+i*dx+'px',top:y+j*dy+'px',width:dx+1+'px',height:dy+1+'px',
        background:bright?tint:'#172d40',color:tint,
        clipPath:Math.random()<.5?'polygon(0 0,100% 12%,70% 100%,0 85%)':'polygon(25% 0,100% 0,94% 90%,0 100%)'});
      cloud.append(shard);
      const angle=Math.atan2((j+.5)/rows-.5,(i+.5)/cols-.5)+(Math.random()-.5)*1.4;
      const speed=(.35+Math.random()*.75)*Math.min(150,55+h*.65);
      const vx=Math.cos(angle)*speed,vy=Math.sin(angle)*speed-24;
      const spin=(Math.random()-.5)*540;
      const pose=(t,k)=>'translate('+vx*t+'px,'+(vy*t+42*t*t)+'px) rotate('+spin*t+'deg) scale('+k+')';
      shard.animate([{transform:pose(0,1),opacity:1},
        {transform:pose(.65,bright ? .43 : .29),opacity:bright ? .98 : .65,offset:.44},
        {transform:pose(1,0),opacity:0}],{duration:300+Math.random()*135,fill:'forwards'});
    }
    setTimeout(()=>cloud.remove(),455);
  }
  // Retire the interactive block immediately. Only its inert silhouette fades.
  function expire({el}){
    if(el.hidden)return;
    const ghost=el.cloneNode(false);
    el.hidden=true;
    ghost.classList.add('epExpired');
    ghost.inert=true;
    ghost.removeAttribute('title');
    ghost.setAttribute('aria-hidden','true');
    picture.append(ghost);
    ghost.onanimationend=()=>ghost.remove();
    setTimeout(()=>ghost.remove(),600);
  }
  function reveal(s){
    if(run!==s||!s.finished)return;
    $('Status').textContent='';$('Answer').hidden=false;
  }
  const slider=$('Progress');
  function clock(t){
    const d=Math.round(t*10);
    return Math.floor(d/600)+':'+String(Math.floor(d/10)%60).padStart(2,'0')+'.'+d%10;
  }
  function render(s,t,seeking=false){
    const item=s.item;
    v.volume=window.pkEpisodeFX.gain(t,item.start,s.end);
    if(!s.drag)slider.value=t-item.start;
    $('Elapsed').textContent=clock(Math.max(0,Math.min(s.end,t)-item.start));
    if(!item.windows&&!seeking&&(v.seeking||v.readyState<2||t-s.last<.06))return;
    s.last=t;
    for(const m of s.masks){
      if(m.peek!=null){
        if(t>=m.peek-.001){m.el.hidden=true;continue}
        m.peek=null;
      }
      const [from,,to]=m.windowTimes??[item.hide??item.start,item.at,item.removeAt??s.end];
      if(t<from){m.el.hidden=true;continue}
      if(to<s.end&&t>=to){
        if(seeking)m.el.hidden=true;
        else expire(m);
        continue;
      }
      if(m.windowTimes||!m.follow){m.el.hidden=false;continue}
      if(seeking){m.lost=false;position(m.el,m.rect);continue}
      if(m.lost)continue;
      const early=t<item.at-.15;
      const box=m.follow(early);
      if(box)position(m.el,box);
      else if(early)m.el.hidden=true;
      else{expire(m);m.lost=true}
    }
  }
  function tick(s){
    if(s!==run||s.finished||s.drag)return;
    const t=v.currentTime;
    render(s,t);
    if(t>=s.end-.005||v.ended){
      s.finished=true;v.volume=0;v.pause();
      s.masks.forEach(expire);
      slider.value=slider.max;
      $('Pause').textContent='↻ Сначала';
      $('Status').textContent='Сейчас откроется ответ…';
      timer=setTimeout(()=>reveal(s),1000*(s.item.delay??2));return;
    }
    raf=requestAnimationFrame(()=>tick(s));
  }
  function scrub(s){
    clearTimeout(timer);cancelAnimationFrame(raf);
    picture.querySelectorAll('.epBurst,.epExpired').forEach(el=>el.remove());
    $('Status').textContent='';$('Answer').hidden=true;
    s.finished=false;
    const target=s.item.start+Number(slider.value);
    v.currentTime=target;
    render(s,target,true);
    $('Pause').textContent='▶ Пуск';
  }
  function beginScrub(){
    if(!run?.ready||run.drag)return;
    run.drag={resume:!v.paused};
    v.pause();clearTimeout(timer);cancelAnimationFrame(raf);
  }
  function finishScrub(){
    const s=run;
    if(!s?.drag)return;
    const {resume}=s.drag;
    scrub(s);s.drag=null;
    tick(s);
    if(resume&&!s.finished)v.play().catch(()=>{});
  }
  slider.onpointerdown=e=>{
    if(e.button!==0)return;
    beginScrub();slider.setPointerCapture(e.pointerId);
  };
  slider.oninput=()=>{beginScrub();if(run?.drag)scrub(run)};
  slider.onchange=slider.onpointerup=slider.onlostpointercapture=slider.onpointercancel=slider.onblur=finishScrub;
  function transport(url,action){return request(base+'/pk_transport','POST',{url,action})}
  async function pauseSong(s){
    const np=await request(base+'/now_playing');
    if(run!==s||!np.now_playing_url||np.is_paused)return;
    await transport(np.now_playing_url,'pause');
    if(run!==s){await transport(np.now_playing_url,'play');return}
    s.resume=np.now_playing_url;
    await wait(1020);
  }
  async function edit(item){
    if(run)return;
    const s=run={editing:true};
    try{
      await pauseSong(s);
      if(run===s)await window.pkEditEpisode(item);
    }catch(e){s.error=e.message}
    finally{
      if(run===s){
        run=null;
        await refresh();
        if(s.error)message(s.error);
        if(s.resume)try{await transport(s.resume,'play')}catch{message('Для продолжения песни нажмите ▶')}
      }
    }
  }
  function stop(){
    clearTimeout(timer);cancelAnimationFrame(raf);
    if(run){
      run.finished=true;v.onerror=null;stopAudio();release(v);v.remove();
      picture.replaceChildren();picture.style.visibility='hidden';
    }
    $('Answer').hidden=true;
  }
  async function start(item,replay=false){
    if(run&&!replay)return;
    const resume=run?.resume;
    stop();
    const s=run={item,resume,last:-1,finished:false,ready:false};
    player.hidden=false;picture.style.visibility='hidden';$('Transport').hidden=true;
    $('Title').textContent=item.name;$('Pause').hidden=true;
    $('Status').textContent='Загрузка…';$('Progress').value=0;
    try{
      if(!replay)await pauseSong(s);
      if(run!==s)return;
      picture.replaceChildren(v);
      await frameAt(v,item);
      if(run!==s)return;
      s.end=Math.min(item.end,v.duration);
      fit();await prepare(s);
      if(run!==s)return;
      await seek(v,item.start);
      if(run!==s)return;
      slider.max=s.end-item.start;slider.value=0;
      $('Length').textContent=clock(s.end-item.start);
      $('Transport').hidden=false;
      s.ready=true;
      $('Status').textContent='';$('Pause').hidden=false;
      v.onerror=()=>{if(run===s)closePlayer('Не удалось воспроизвести видео.')};
      tick(s);
      picture.style.visibility='visible';
      try{await v.play()}catch{if(run===s)$('Pause').textContent='▶ Начать'}
    }catch(e){if(run===s)closePlayer(e.message)}
  }
  async function closePlayer(error){
    const resume=run?.resume;
    stop();run=null;player.hidden=true;pump();
    if(error)message(error);
    if(resume){
      try{await transport(resume,'play')}catch{message('Проверьте воспроизведение основной песни.')}
    }
  }
  function toggle(){
    if(!run?.ready||run.drag)return;
    if(run.finished){slider.value=0;scrub(run);tick(run)}
    if(!v.paused)v.pause();
    else {
      const s=run;
      v.play().catch(e=>{if(run===s&&e.name!=='AbortError')closePlayer('Видео не воспроизводится.')});
    }
  }
  // Also enforce the stop point when the browser throttles animation frames.
  v.ontimeupdate=v.onended=()=>{
    if(run?.ready&&!run.drag&&!run.finished&&(v.ended||v.currentTime>=run.end)){
      cancelAnimationFrame(raf);tick(run);
    }
  };
  v.onplay=v.onpause=()=>$('Pause').textContent=run?.finished?'↻ Сначала':v.paused?'▶ Пуск':'Ⅱ Пауза';
  $('Pause').onclick=toggle;
  $('Back').onclick=$('Next').onclick=()=>closePlayer();
  $('Repeat').onclick=()=>start(run.item,true);
  document.addEventListener('keydown',e=>{
    if(!run||run.editing||e.repeat)return;
    if(e.key==='Escape')closePlayer();
    if(e.code==='Space'&&e.target.tagName!=='BUTTON'){e.preventDefault();toggle()}
  });
  document.addEventListener('visibilitychange',()=>{if(document.hidden&&run)v.pause()});
  refresh();
})();
