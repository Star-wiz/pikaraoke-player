// One frozen frame over the current player. Scrubbing does not seek its live HLS stream.
(() => {
  const base=window.pikaraokeConfig.basePath;
  const clamp=(x,a,b)=>Math.max(a,Math.min(x,b));
  const time=t=>Math.floor(t/60)+':'+(Math.floor(t*10)%600/10).toFixed(1).padStart(4,'0');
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
      const still=document.createElement('canvas');
      const at=video?video.currentTime:Number(np.now_playing_position)||0;
      let resume=false;
      const transport=action=>post('/pk_transport',{url,action});
      try{
        if(video){
          still.dataset.live='yes';still.width=video.videoWidth;still.height=video.videoHeight;
          still.getContext('2d').drawImage(video,0,0);
        }
        const song=await post('/games/current',{url});
        if(!np.is_paused){await transport('pause');resume=true}
        await capture({still,at,url,song,state});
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
  function capture({still,at,url,song,state}){
    return new Promise((resolve,reject)=>{
      const ui=document.createElement('div');
      ui.id='pkCapture';ui.className='ep-ui';
      ui.innerHTML=`
        <header><b>Добавить в игру</b><span id="epTip" role="status">Обведите одно или несколько слов</span>
          <button id="epCancel">Отмена</button></header>
        <div id="epSpace"><div id="epShot"><canvas></canvas><div id="epMarks"></div></div></div>
        <footer>
          <div class="epLabels"><label for="epStart">Начало <b></b></label><span></span><label for="epEnd">Конец <b></b></label></div>
          <div id="epRange"><i></i><em></em>
            <input type="range" id="epStart" aria-label="Начало эпизода" min="0" step="0.1">
            <input type="range" id="epEnd" aria-label="Конец эпизода" min="0" step="0.1">
          </div>
          <div class="epActions"><button id="epUndo" disabled>↶ Отменить рамку</button>
            <button class="primary" id="epSave" disabled>Сохранить эпизод</button></div>
        </footer>`;
      document.body.append(ui);
      const $=id=>ui.querySelector('#ep'+id);
      const canvas=ui.querySelector('canvas'),ctx=canvas.getContext('2d'),shot=$('Shot');
      const preview=document.createElement('video');
      preview.muted=true;preview.playsInline=true;preview.preload='metadata';
      const start=$('Start'),end=$('End'),boxes=[];
      let duration,anchor,drag=null,busy=false,done=false,peek=null,reset;
      const loadLimit=setTimeout(()=>finish('Не удалось получить кадр песни.'),15000);
      const observer=new ResizeObserver(fit);
      observer.observe($('Space'));
      const monitor=setInterval(()=>{
        if(state()?.now_playing_url!==url&&!busy)finish('Песня сменилась. Эпизод не добавлен.');
      },500);
      function key(e){
        if(e.key==='Escape'&&!busy)finish();
        if(e.key===' '&&e.target===document.body)e.preventDefault();
      }
      window.addEventListener('keydown',key,true);
      function finish(error){
        if(done)return;
        done=true;clearTimeout(loadLimit);clearTimeout(reset);clearInterval(monitor);
        window.removeEventListener('keydown',key,true);
        observer.disconnect();preview.onerror=null;preview.onseeked=null;
        preview.removeAttribute('src');preview.load();ui.remove();
        if(error)reject(Error(error));else resolve();
      }
      function fit(){
        const k=Math.min($('Space').clientWidth/canvas.width,$('Space').clientHeight/canvas.height);
        shot.style.width=k*canvas.width+'px';shot.style.height=k*canvas.height+'px';
      }
      function restore(){
        peek=null;ctx.drawImage(still,0,0,canvas.width,canvas.height);
        $('Marks').hidden=false;
      }
      // The two handles face outward so even a short excerpt has two hit targets.
      function drawRange(){
        const a=+start.value,b=+end.value;
        const range=$('Range');
        range.style.setProperty('--lo',100*a/duration+'%');
        range.style.setProperty('--hi',100*b/duration+'%');
        range.style.setProperty('--mark',100*anchor/duration+'%');
        ui.querySelector('[for=epStart] b').textContent=time(a);
        ui.querySelector('[for=epEnd] b').textContent=time(b);
        ui.querySelector('.epLabels span').textContent=(b-a).toFixed(1)+' с';
      }
      function init(){
        clearTimeout(loadLimit);canvas.width=still.width;canvas.height=still.height;
        start.disabled=end.disabled=false;fit();restore();drawRange();ui.classList.add('ready');
      }
      start.disabled=end.disabled=true;
      preview.onloadedmetadata=()=>{
        duration=Math.floor(10*Math.min(preview.duration,song.duration||Infinity))/10;
        if(!Number.isFinite(duration)||duration<.3||at>duration+.5)return finish('Проверьте длительность видео.');
        anchor=clamp(at,0,duration-.1);
        start.max=end.max=duration;
        start.value=Math.max(0,anchor-5);end.value=Math.min(duration,anchor+4);

        if(still.dataset.live)init();
        else preview.currentTime=anchor;
      };
      preview.onseeked=()=>{
        if(!ui.classList.contains('ready')){
          still.width=preview.videoWidth;still.height=preview.videoHeight;
          still.getContext('2d').drawImage(preview,0,0);
          init();
        }else if(peek!==null){
          ctx.drawImage(preview,0,0,canvas.width,canvas.height);$('Marks').hidden=true;
        }
      };
      preview.onerror=()=>finish('Браузер не может открыть исходное видео. Подойдёт MP4 с H.264 или WebM.');
      preview.src=base+'/games/video/'+song.track;
      for(const input of [start,end]){
        input.oninput=()=>{
          if(input===start)start.value=Math.min(+start.value,Math.floor(anchor*10)/10,+end.value-.2);
          else end.value=Math.max(+end.value,Math.floor(anchor*10+1)/10,+start.value+.2);
          drawRange();
          peek=+input.value;preview.currentTime=Math.max(0,peek-(input===end ? .06 : 0));
          clearTimeout(reset);reset=setTimeout(restore,950);
        };
        input.onchange=()=>{clearTimeout(reset);reset=setTimeout(restore,300)};
      }
      function render(extra){
        $('Marks').replaceChildren();
        for(const box of extra?[...boxes,extra]:boxes){
          const m=document.createElement('div');
          ['left','top','width','height'].forEach((k,i)=>m.style[k]=100*box[i]+'%');
          $('Marks').append(m);
        }
        $('Undo').disabled=$('Save').disabled=busy||!boxes.length;
      }
      function point(e){
        const r=shot.getBoundingClientRect();
        return [clamp((e.clientX-r.left)/r.width,0,1),clamp((e.clientY-r.top)/r.height,0,1)];
      }
      function rect(e){
        const [x,y]=point(e),[u,w]=drag;
        return [Math.min(x,u),Math.min(y,w),Math.abs(x-u),Math.abs(y-w)];
      }
      shot.onpointerdown=e=>{
        if(!e.isPrimary||e.button!==0||busy||boxes.length>=16||!ui.classList.contains('ready'))return;
        clearTimeout(reset);restore();shot.setPointerCapture(e.pointerId);drag=point(e);
      };
      shot.onpointermove=e=>{if(drag&&e.isPrimary)render(rect(e))};
      shot.onpointerup=e=>{
        if(!drag||!e.isPrimary)return;
        const box=rect(e);drag=null;
        if(Math.min(box[2],box[3])>=.005)boxes.push(box);
        render();
      };
      shot.onpointercancel=()=>{drag=null;render()};
      $('Undo').onclick=()=>{boxes.pop();render()};
      $('Cancel').onclick=()=>finish();
      $('Save').onclick=async()=>{
        busy=true;$('Cancel').disabled=true;render();
        try{
          await post('/games/episodes',{url,start:+start.value,end:+end.value,at:anchor,boxes});
          finish();
          const toast=document.createElement('div');toast.className='epToast';
          toast.textContent='✓ Эпизод добавлен в «Игры»';document.body.append(toast);
          setTimeout(()=>toast.remove(),2400);
        }catch(e){busy=false;$('Cancel').disabled=false;$('Tip').textContent=e.message;render()}
      };
    });
  }
})();
