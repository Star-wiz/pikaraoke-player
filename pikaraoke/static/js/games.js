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
    const scale=Math.min(player.clientWidth/v.videoWidth,player.clientHeight/v.videoHeight);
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
      s.masks.push({el,rect,follow,windowTimes});
    }
  }
  function reveal(s){
    if(run!==s)return;
    $('Status').textContent='';$('Answer').hidden=false;
    for(const m of s.masks){
      if(m.el.hidden)continue;
      if(!m.el.animate){m.el.hidden=true;continue}
      const fade=m.el.animate([{opacity:getComputedStyle(m.el).opacity},{opacity:0}],
        {duration:500,easing:'ease-in-out',fill:'forwards'});
      fade.onfinish=()=>{m.el.hidden=true};
    }
  }
  function tick(s){
    if(s!==run||s.finished)return;
    const t=v.currentTime,item=s.item;
    v.volume=window.pkEpisodeFX.gain(t,item.start,s.end);
    $('Progress').value=Math.max(0,(t-item.start)/(s.end-item.start));
    if(item.windows){
      // Explicit intervals are authoritative, just as in the editor preview.
      for(const m of s.masks){
        const [from,,to]=m.windowTimes;
        // On a frozen final frame keep the answer covered until reveal().
        window.pkEpisodeFX.cover(m.el,t,from,to>=s.end?Infinity:to);
      }
    }
    if(t>=s.end-.012||v.ended){
      s.finished=true;v.volume=0;v.pause();$('Pause').hidden=true;
      $('Progress').value=1;
      $('Status').textContent='Сейчас откроется ответ…';
      timer=setTimeout(()=>reveal(s),1000*(item.delay??2));return;
    }
    if(!item.windows&&!v.seeking&&v.readyState>=2&&t-s.last>.06){
      s.last=t;
      for(const m of s.masks){
        if(item.hide!=null&&t<item.hide){position(m.el,null);continue}
        if(item.removeAt!=null&&t>=item.removeAt){
          if(!m.lost)window.pkEpisodeFX.cover(m.el,t,item.hide??item.start,item.removeAt);
          continue;
        }
        if(t<item.at){
          const early=m.follow && t<item.at-.15;
          position(m.el,early?m.follow(true):m.rect);continue;
        }
        if(!m.lost){
          const box=m.follow?m.follow():m.rect;
          position(m.el,box);
          if(!box)m.lost=true;
        }
      }
    }
    raf=requestAnimationFrame(()=>tick(s));
  }
  function transport(url,action){return request(base+'/pk_transport','POST',{url,action})}
  async function pauseSong(s){
    const np=await request(base+'/now_playing');
    if(run!==s||!np.now_playing_url||np.is_paused)return;
    await transport(np.now_playing_url,'pause');
    if(run!==s){await transport(np.now_playing_url,'play');return}
    s.resume=np.now_playing_url;
    await wait(1020);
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
    player.hidden=false;picture.style.visibility='hidden';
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
    if(!run?.ready||run.finished)return;
    if(!v.paused)v.pause();
    else v.play().catch(()=>closePlayer('Видео не воспроизводится.'));
  }
  // Also enforce the stop point when the browser throttles animation frames.
  v.ontimeupdate=v.onended=()=>{
    if(run?.ready&&!run.finished&&(v.ended||v.currentTime>=run.end)){
      cancelAnimationFrame(raf);tick(run);
    }
  };
  v.onplay=v.onpause=()=>$('Pause').textContent=v.paused?'▶ Продолжить':'Ⅱ Пауза';
  $('Pause').onclick=toggle;
  $('Back').onclick=$('Next').onclick=()=>closePlayer();
  $('Repeat').onclick=()=>start(run.item,true);
  document.addEventListener('keydown',e=>{
    if(!run||e.repeat)return;
    if(e.key==='Escape')closePlayer();
    if(e.code==='Space'&&e.target.tagName!=='BUTTON'){e.preventDefault();toggle()}
  });
  document.addEventListener('visibilitychange',()=>{if(document.hidden&&run)v.pause()});
  refresh();
})();
