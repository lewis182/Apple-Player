'use strict';
const $ = id => document.getElementById(id);
const audio = $('audio');
function uid() {
  if (typeof crypto.randomUUID==='function') return crypto.randomUUID();
  return Array.from(crypto.getRandomValues(new Uint8Array(16)),byte=>byte.toString(16).padStart(2,'0')).join('');
}
const initial = {id:'rehearsal', name:'Rehearsal', tracks:[]};
let db, songs = new Map(), lists = new Map(), view = 'rehearsal', current = '', origin = '', serial = 0;
let audioURL, artTarget, importTarget, noticeTimer, offline = 'Checking offline readiness…';
const covers = new Map();
function element(tag, text, cls) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
function button(label, action, cls) {
  const node = element('button', label, cls);
  node.onclick = guard(action);
  return node;
}
function notify(message) {
  clearTimeout(noticeTimer);
  $('notice').textContent = message;
  noticeTimer = setTimeout(() => $('notice').textContent = '', 6500);
}
function guard(action) {
  return async (...args) => {
    try { await action(...args); }
    catch (error) { notify(error.name === 'QuotaExceededError' ? 'Storage is full. Free space and try again.' : 'Could not finish. ' + error.message); }
  };
}
const ready = request => new Promise((resolve,reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
function write(stores, action) {
  return new Promise((resolve,reject) => {
    const tx = db.transaction(stores,'readwrite');
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error || new Error('The change could not be saved.'));
    action(name => tx.objectStore(name));
  });
}
const read = (table,id) => ready(db.transaction(table).objectStore(table).get(id));
async function reload() {
  const all = name => ready(db.transaction(name).objectStore(name).getAll());
  const [s,p] = await Promise.all([all('songs'),all('lists')]);
  songs = new Map(s.map(song => [song.id,song]));
  lists = new Map(p.map(list => [list.id,list]));
  render();
}
function modify(store,table,id,fn) {
  const target = store(table);
  const request = target.get(id);
  request.onsuccess = () => { if (request.result) {fn(request.result); target.put(request.result);} };
}
const queue = id => id === 'all' ? [...songs.values()].sort((a,b)=>a.name.localeCompare(b.name)).map(s=>s.id) : (lists.get(id) || {}).tracks || [];
const time = n => Number.isFinite(n) && n >= 0 ? Math.floor(n/60)+':'+String(Math.floor(n%60)).padStart(2,'0') : '–:––';
function cover(key, fallback) {
  const img = element('img');
  img.alt = '';
  img.src = './icon-512.png';
  const ids = [key,fallback].filter(Boolean);
  (async () => {
    for (const id of ids) {
      if (!covers.has(id)) covers.set(id,read('art',id).then(blob => blob ? URL.createObjectURL(blob) : null));
      const url = await covers.get(id);
      if (url) { img.src = url; break; }
    }
  })().catch(()=>{});
  return img;
}
function go(id) {view=id; render(); $('content').scrollTop=0;}
let cancelDrag, openTrack;
function closeTrack() {
  if (openTrack) openTrack.classList.remove('show-delete');
  openTrack=null;
}
document.addEventListener('pointerdown',e=>{
  if(openTrack && !openTrack.contains(e.target)) closeTrack();
},true);
function attachTrackActions(row, playlistId, songId, canReorder) {
  const remove=button('Delete',async()=>{
    await write(['lists'],s=>modify(s,'lists',playlistId,p=>{
      p.tracks=p.tracks.filter(id=>id!==songId);
    }));
    if(current===songId && origin===playlistId) {
      serial++;
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      URL.revokeObjectURL(audioURL);
      audioURL=null; current=''; origin='';
    }
    await reload();
    notify('Song removed from playlist.');
  },'delete-track');
  remove.setAttribute('aria-label','Remove '+songs.get(songId).name+' from playlist');
  const grip=element('span','≡','grip');
  grip.setAttribute('aria-hidden','true');
  grip.title='Drag to reorder';
  if(canReorder) row.append(grip);
  row.append(remove);
  function startDrag(startY) {
    let releaseInput=()=>{};
    const rows=Array.from(row.parentNode.children);
    const others=rows.filter(item=>item!==row);
    let y=startY, frame, dragging=false, marker, before;
    const offset=startY-row.getBoundingClientRect().top;
    function position() {
      const rect=row.getBoundingClientRect();
      // A relative top offset leaves the original slot available for hit testing.
      const slotTop=rect.top-(parseFloat(row.style.top)||0);
      row.style.top=(y-offset-slotTop)+'px';
      const next=others.find(item=>{
        const bounds=item.getBoundingClientRect();
        return y<bounds.top+bounds.height/2;
      });
      const target=next || others[others.length-1];
      if(marker) marker.classList.remove('insert-before','insert-after');
      marker=target;
      marker.classList.add(next?'insert-before':'insert-after');
      before=next && next.dataset.song;
    }
    function tick() {
      const pane=$('content'), bounds=pane.getBoundingClientRect();
      const edge=Math.min(64,bounds.height/4);
      if(y<bounds.top+edge) pane.scrollTop-=Math.min(16,Math.ceil((bounds.top+edge-y)/4));
      if(y>bounds.bottom-edge) pane.scrollTop+=Math.min(16,Math.ceil((y-bounds.bottom+edge)/4));
      position();
      frame=requestAnimationFrame(tick);
    }
    function move(clientY, held=false) {
      y=clientY;
      if(!dragging && (held || Math.abs(y-startY)>=4)) {
        dragging=true;
        row.classList.add('lifted');
        tick();
      }
    }
    function clean() {
      cancelAnimationFrame(frame);
      releaseInput();
      if(marker) marker.classList.remove('insert-before','insert-after');
      row.classList.remove('lifted');
      row.style.top='';
      cancelDrag=null;
    }
    cancelDrag=clean;
    const drop=guard(async clientY=>{
      y=clientY;
      if(dragging) position();
      clean();
      if(!dragging || before===(row.nextElementSibling && row.nextElementSibling.dataset.song || undefined)) return;
      await write(['lists'],s=>modify(s,'lists',playlistId,p=>{
        if(!p.tracks.includes(songId) || (before && !p.tracks.includes(before))) return;
        p.tracks=p.tracks.filter(id=>id!==songId);
        p.tracks.splice(before?p.tracks.indexOf(before):p.tracks.length,0,songId);
      }));
      await reload();
    });
    return {move, drop, clean, onRelease(fn){releaseInput=fn;}};
  }
  grip.onpointerdown=event=>{
    if(event.pointerType==='touch' || event.button!==0 || !event.isPrimary || cancelDrag) return;
    event.preventDefault();
    const pointer=event.pointerId, drag=startDrag(event.clientY);
    grip.setPointerCapture(pointer);
    grip.onpointermove=e=>{if(e.pointerId===pointer) drag.move(e.clientY);};
    grip.onpointerup=e=>{if(e.pointerId===pointer) drag.drop(e.clientY);};
    grip.onpointercancel=grip.onlostpointercapture=e=>{if(e.pointerId===pointer) drag.clean();};
    drag.onRelease(()=>{
      grip.onpointermove=grip.onpointerup=grip.onpointercancel=grip.onlostpointercapture=null;
      if(grip.hasPointerCapture(pointer)) grip.releasePointerCapture(pointer);
    });
  };
  let holdTimer, finger, drag, x, y, swiping=false;
  function resetTouch() {
    clearTimeout(holdTimer);
    drag=null; finger=undefined; swiping=false;
  }
  row.addEventListener('touchstart',e=>{
    if(remove.contains(e.target)) return;
    if(e.touches.length!==1 || cancelDrag) {
      if(drag) drag.clean(); resetTouch(); return;
    }
    const touch=e.changedTouches[0];
    finger=touch.identifier; x=touch.clientX; y=touch.clientY;
    function lift(){
      if(!row.isConnected || cancelDrag) return;
      drag=startDrag(y); drag.onRelease(resetTouch); drag.move(y,true);
    }
    if(grip.contains(e.target)) {e.preventDefault();lift();}
    else if(canReorder && openTrack!==row) holdTimer=setTimeout(lift,400);
  },{passive:false});
  row.addEventListener('touchmove',e=>{
    const touch=Array.from(e.changedTouches).find(t=>t.identifier===finger);
    if(!touch) return;
    if(drag && e.cancelable){e.preventDefault();drag.move(touch.clientY);}
    else if(drag) drag.clean();
    else {
      const dx=touch.clientX-x, dy=touch.clientY-y;
      if(!swiping && Math.max(Math.abs(dx),Math.abs(dy))<=8) return;
      clearTimeout(holdTimer);
      if(!e.cancelable || (!swiping && Math.abs(dx)<=Math.abs(dy))) return resetTouch();
      swiping=true;
      e.preventDefault();
    }
  },{passive:false});
  row.addEventListener('touchend',e=>{
    const touch=Array.from(e.changedTouches).find(t=>t.identifier===finger);
    if(!touch) return;
    if(drag) {e.preventDefault();drag.drop(touch.clientY);}
    else if(swiping) {
      e.preventDefault();
      const dx=touch.clientX-x;
      if(dx < -32) {
        closeTrack();
        openTrack=row;
        row.classList.add('show-delete');
      } else if(dx > 32) closeTrack();
    } else if(openTrack===row) {e.preventDefault();closeTrack();}
    resetTouch();
  },{passive:false});
  row.addEventListener('touchcancel',()=>{if(drag) drag.clean();resetTouch();});
  row.oncontextmenu=e=>e.preventDefault();
}
function render() {
  closeTrack();
  if(cancelDrag) cancelDrag();
  const nav = $('nav'), content = $('content');
  const scrollPosition=content.scrollTop;
  nav.textContent='';
  const link = (name,id) => nav.append(button(name,()=>go(id),view===id?'selected':''));
  link('♫　 All Songs','all'); link('▱　 Playlists','lists'); nav.append(element('hr'));
  for (const p of lists.values()) link('☷　 '+p.name,p.id);
  nav.append(button('＋　New Playlist',newPlaylist,'accent'));
  content.textContent='';
  const catalogue = view === 'lists', list = lists.get(view);
  $('back').style.visibility = catalogue?'hidden':'';
  if (catalogue) {
    const head = element('div',undefined,'collection');
    head.append(element('h2','Playlists'),button('＋ New Playlist',newPlaylist,'primary'),button('♫ All Songs',()=>go('all'),'accent'));
    content.append(head);
    for (const p of lists.values()) {
      const row=button('',()=>go(p.id),'listitem');
      row.append(cover(p.id),element('span',p.name)); content.append(row);
    }
  } else {
    const hero=element('div',undefined,'hero'), info=element('div');
    const here = origin === view && current;
    hero.append(cover(here || null,list && list.id),info);
    info.append(element('h2',list && list.name || 'All Songs'),button('＋ Add Songs',addMenu,'primary'));
    content.append(hero);
    const ids=queue(view);
    if (!ids.length) content.append(element('p','Add MP3 or M4A songs from Files to get started.','empty'));
    const tracks=element('div');
    content.append(tracks);
    ids.forEach((id,i)=>{
      const s=songs.get(id); if (!s) return;
      const active = current===id && origin===view;
      const row=button('',()=>start(id,view),'track'+(active?' active':''));
      row.append(element('span',String(i+1)),element('span',active?'▮▥':'','bars'),element('span',s.name,'name'),element('span',time(s.duration),'time'));
      if(list) {
        const wrapper=element('div',undefined,'playlist-track');
        wrapper.dataset.song=id;
        wrapper.append(row);
        attachTrackActions(wrapper,list.id,id,ids.length>1);
        tracks.append(wrapper);
      } else tracks.append(row);
    });
  }
  $('player').hidden = catalogue && !current;
  $('playing').textContent = current && origin!==view ? 'Now playing · '+(songs.get(current) || {}).name : '';
  $('play').disabled = !current && !queue(view).length;
  $('prev').disabled = $('next').disabled = !current && !queue(view).length;
  updatePlayer();
  content.scrollTop=scrollPosition;
}
function modal(title,...nodes) {
  const dialog=$('dialog');
  $('heading').textContent=title; $('body').textContent=''; $('body').append(...nodes);
  if (dialog.hasAttribute('open')) return;
  if (typeof dialog.showModal==='function') dialog.showModal();
  else {
    dialog.setAttribute('open','');
    dialog.setAttribute('role','dialog');
    dialog.setAttribute('aria-modal','true');
    dialog.setAttribute('aria-labelledby','heading');
    document.body.classList.add('dialog-open');
    $('close').focus();
  }
}
function closeDialog() {
  const dialog=$('dialog');
  if(typeof dialog.close==='function' && !document.body.classList.contains('dialog-open')) dialog.close();
  else {
    dialog.removeAttribute('open');
    document.body.classList.remove('dialog-open');
  }
}
const action = (label,fn) => button(label,fn,'action');
function newPlaylist() {
  const input=element('input'); input.className='field'; input.placeholder='Playlist name'; input.setAttribute('aria-label','Playlist name'); input.maxLength=100; input.required=true;
  const form=element('form'); const submit=element('button','Create Playlist','primary');
  form.append(input,submit); form.onsubmit=guard(async e=>{
    e.preventDefault(); const name=input.value.trim(); if (!name) {input.focus();return;}
    submit.disabled=true;
    try {const id=uid(); await write(['lists'],s=>s('lists').add({id,name,tracks:[]})); closeDialog(); view=id; await reload();}
    finally {submit.disabled=false;}
  });
  modal('New Playlist',form); input.focus();
}
function addMenu() {
  importTarget=view;
  const choices=[action('Choose from Files…',()=>{closeDialog();$('files').click();})];
  if (view!=='all' && songs.size) choices.push(action('Choose from All Songs…',()=>fromLibrary(view)));
  modal('Add Songs',...choices);
}
function fromLibrary(id) {
  const options=element('div'), selected=new Set();
  for (const song of songs.values()) {
    const label=element('label',undefined,'choice'), box=element('input'); box.type='checkbox';
    box.disabled=box.checked=lists.get(id).tracks.includes(song.id);
    box.onchange=()=>box.checked?selected.add(song.id):selected.delete(song.id);
    label.append(box,element('span',song.name)); options.append(label);
  }
  modal('Choose songs',options,button('Add to Playlist',async()=>{
    await write(['lists'],s=>modify(s,'lists',id,p=>p.tracks=[...new Set([...p.tracks,...selected])]));
    closeDialog(); await reload();
  },'primary'));
}
function chooseArt(id) {artTarget=id; closeDialog(); $('jpeg').click();}
$('jpeg').onchange=guard(async()=>{
  const file=$('jpeg').files[0], id=artTarget; $('jpeg').value='';
  if (!file) return;
  const sig=new Uint8Array(await file.slice(0,3).arrayBuffer());
  if (sig[0]!==255 || sig[1]!==216 || sig[2]!==255) return notify('Choose a JPEG image.');
  await write(['art'],s=>s('art').put(file,id));
  const old=await covers.get(id); if(old) URL.revokeObjectURL(old);
  covers.delete(id); render(); notify('Artwork saved.');
});
function editTracks() {
  const ids=queue(view), panel=element('div');
  ids.forEach((id,i)=>{
    const row=element('div',undefined,'editrow'); row.append(element('span',songs.get(id).name));
    if (lists.has(view)) for (const step of [-1,1]) {
      const move=button(step<0?'↑':'↓',async()=>{
        await write(['lists'],s=>modify(s,'lists',view,p=>{
          const a=p.tracks.indexOf(id), b=a+step;
          if(a>=0 && b>=0 && b<p.tracks.length) [p.tracks[a],p.tracks[b]]=[p.tracks[b],p.tracks[a]];
        }));
        await reload(); editTracks();
      });
      move.disabled=i+step<0 || i+step>=ids.length; move.setAttribute('aria-label','Move '+songs.get(id).name+(step<0?' up':' down')); row.append(move);
    }
    row.append(button('Art',()=>chooseArt(id)));panel.append(row);
  });
  modal('Edit tracks',panel);
}
function options() {
  const nodes=[];
  if(lists.has(view)) nodes.push(action('Choose playlist artwork…',()=>chooseArt(view)));
  if(queue(view).length) nodes.push(action('Edit tracks and artwork…',editTracks));
  nodes.push(action('Offline readiness',()=>{
    const status=element('p',offline);
    modal('Offline readiness',status,element('p',songs.size+' songs stored in this library.'));
    checkOffline().then(()=>status.textContent=offline);
  }));
  modal('Options',...nodes);
}
async function measure(file) {
  const probe=document.createElement('audio'), url=URL.createObjectURL(file);
  try {
    return await new Promise(resolve=>{
      const finish=n=>{clearTimeout(timer);resolve(n);};
      const timer=setTimeout(()=>finish(null),1800);
      probe.onloadedmetadata=()=>finish(Number.isFinite(probe.duration)?probe.duration:null);
      probe.onerror=()=>finish(null);probe.preload='metadata';probe.src=url;
    });
  } finally {probe.onloadedmetadata=probe.onerror=null;probe.removeAttribute('src');probe.load();URL.revokeObjectURL(url);}
}
$('files').onchange=guard(async()=>{
  const files=Array.from($('files').files), dest=importTarget; $('files').value='';
  let count=0, skipped=0, failure='';
  for(const file of files) {
    if(!/\.(mp3|m4a)$/i.test(file.name)){skipped++;continue;}
    notify('Importing '+file.name+'…');
    try {
      const id=uid(), duration=await measure(file);
      await write(['songs','media','lists'],s=>{
        s('songs').add({id,name:file.name.replace(/\.[^.]+$/,''),duration});
        s('media').add(file,id);
        if(dest!=='all') modify(s,'lists',dest,p=>p.tracks.push(id));
      });
      count++;
    } catch(e) {failure=e.name==='QuotaExceededError'?'Device storage is full.':e.message;break;}
  }
  await reload(); notify(count+' song'+(count===1?'':'s')+' imported.'+(skipped?' '+skipped+' unsupported.':'')+(failure?' Import stopped. '+failure:''));
});
function updatePlayer() {
  const paused=audio.paused;
  $('play').textContent=paused?'▶':'Ⅱ'; $('play').setAttribute('aria-label',paused?'Play':'Pause');
  $('seek').disabled=!Number.isFinite(audio.duration) || !audio.duration;
  $('seek').max=audio.duration || 1; $('seek').value=audio.currentTime || 0;
  $('elapsed').textContent=time(audio.currentTime); $('length').textContent=time(audio.duration);
}
async function start(id,from) {
  if(!id) return;
  const token=++serial;
  if(id!==current || audio.error || !audioURL) {
    const blob=await read('media',id); if(token!==serial) return;
    if(!blob) throw new Error('The audio file is missing. Import it again.');
    audio.pause(); const old=audioURL; audioURL=URL.createObjectURL(blob); audio.src=audioURL;
    if(old) URL.revokeObjectURL(old);
  } else audio.currentTime=0;
  current=id; origin=from; render();
  try {await audio.play();} catch(e){if(token===serial && e.name!=='AbortError') notify('Playback could not start. Tap Play or try another audio file.');}
}
function step(delta,automatic=false) {
  const from=current?origin:view, ids=queue(from), i=ids.indexOf(current);
  if(automatic && i+1>=ids.length) return;
  if(ids.length) return start(ids[i<0?0:(i+delta+ids.length)%ids.length],from);
}
$('play').onclick=guard(()=>!current?start(queue(view)[0],view):audio.paused?audio.play():audio.pause());
$('prev').onclick=guard(()=>step(-1)); $('next').onclick=guard(()=>step(1));
audio.onended=guard(()=>step(1,true));
audio.onerror=()=>notify('This file could not be played. Check its audio format.');
$('seek').oninput=()=>{if(Number.isFinite(audio.duration)) audio.currentTime=Number($('seek').value);};
for(const event of ['timeupdate','durationchange','loadedmetadata']) audio.addEventListener(event,updatePlayer);
let lock=null, requesting=false;
const wantsLock=()=>$('awake').checked && !audio.paused && document.visibilityState==='visible';
async function syncWake() {
  if(!navigator.wakeLock){$('awake').disabled=true;$('wakeStatus').textContent='Screen wake lock is unavailable in this browser.';return;}
  if(!wantsLock()) {
    if(lock){const held=lock;lock=null;await held.release().catch(()=>{});}
    $('wakeStatus').textContent=$('awake').checked?'Applies during playback while the app is visible.':'';
  } else if(!lock && !requesting) {
    requesting=true;
    try {
      const held=await navigator.wakeLock.request('screen');
      if(!wantsLock()) {await held.release();return;}
      lock=held;$('wakeStatus').textContent='Screen wake lock active.';
      held.addEventListener('release',()=>{if(lock===held){lock=null;$('wakeStatus').textContent='Screen wake lock released by device.';}});
    } catch {$('wakeStatus').textContent='The device did not grant a screen wake lock.';}
    finally {requesting=false;}
  }
}
$('awake').onchange=()=>{localStorage.setItem('myMusicAwake',String($('awake').checked));syncWake();};
for(const event of ['play','pause','ended']) audio.addEventListener(event,()=>{updatePlayer();syncWake();});
document.addEventListener('visibilitychange',syncWake);
$('back').onclick=()=>go('lists'); $('more').onclick=options; $('close').onclick=closeDialog;
async function checkOffline() {
  try {
    let registration=await navigator.serviceWorker.getRegistration(new URL('./',location.href));
    if(!registration || registration.scope!==new URL('./',location.href).href || !registration.active) registration=await navigator.serviceWorker.register('./sw.js');
    if(!registration.active) {
      const worker=registration.installing || registration.waiting;
      await new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>finish(false),15000);
        const finish=success=>{
          clearTimeout(timer); if(worker) worker.removeEventListener('statechange',changed);
          if(success) resolve(); else reject(new Error('Offline installation failed.'));
        };
        const changed=()=>{
          if(registration.active || (worker && worker.state==='activated')) finish(true);
          else if(!worker || worker.state==='redundant') finish(false);
        };
        if(worker) worker.addEventListener('statechange',changed); changed();
      });
    }
    const channel=new MessageChannel();
    const verified=await new Promise(resolve=>{
      const timer=setTimeout(()=>resolve(false),6000);
      channel.port1.onmessage=e=>{clearTimeout(timer);resolve(e.data===true);};
      registration.active.postMessage('check-shell',[channel.port2]);
    });
    channel.port1.close();
    offline=verified?'Ready for offline use. The app files are saved on this device.':'Offline files are incomplete. Reopen the app online.';
  } catch {offline='Offline setup failed. Open the app over HTTPS and try again.';}
}
async function init() {
  const request=indexedDB.open('my-music:'+new URL('./',location.href).pathname,1);
  request.onupgradeneeded=()=>{
    const database=request.result;
    database.createObjectStore('lists',{keyPath:'id'}).add(initial);
    database.createObjectStore('songs',{keyPath:'id'});
    database.createObjectStore('media');database.createObjectStore('art');
  };
  db=await ready(request);
  await reload();
  $('awake').checked=!!navigator.wakeLock && localStorage.getItem('myMusicAwake')==='true';
  syncWake();checkOffline();
}
guard(init)();
