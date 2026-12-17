(() => {
  "use strict";
  const one = (selector, root = document) => root.querySelector(selector);
  const all = (selector, root = document) =>
    Array.from(root.querySelectorAll(selector));
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  function animateIn(el) {
    if (!reduce.matches && el.animate)
      el.animate(
        [
          { opacity: 0.15, transform: "translateY(6px)" },
          { opacity: 1, transform: "translateY(0)" },
        ],
        { duration: 340, easing: "ease-out" },
      );
  }
  function track(event, detail) {
    // Only predefined choices are sent to the shop's existing pixel system.
    // Never include draft text, names, messages, or contact information.
    try {
      window.Shopify?.analytics
        ?.publish?.("automnia_" + event, detail)
        ?.catch?.(() => {});
    } catch {}
  }
  function bindHero(root) {
    const tilt=one('.tilt',root),view=one('.registry-view',root),modal=one('.ui-detail',root)
    if(!tilt)return
    tilt.onclick=()=>modal.showModal()
    const reset=()=>tilt.removeAttribute('style')
    view.onpointermove=e=>{
      if(reduce.matches||e.pointerType==='touch')return
      const box=view.getBoundingClientRect()
      const x=(e.clientX-box.left)/box.width,y=(e.clientY-box.top)/box.height
      tilt.style.setProperty('--rx',(0.5-y)*7+'deg')
      tilt.style.setProperty('--ry',-4+(x-.5)*10+'deg')
      tilt.style.setProperty('--sx',x*100+'%')
      tilt.style.setProperty('--sy',y*100+'%')
    }
    view.onpointerleave=reset
  }
  function bindHandoffs(root) {
    const area=one('#examples',root)
    if(!area||area.dataset.bound)return
    area.dataset.bound='true'
    const tabs=all('.scenarios button',area)
    const panels=all('.project',area)
    let current=0, timer, visible=false, cards=[]
    const brief=one('[data-brief]',area)
    const clear=()=>{ cancelAnimationFrame(timer);timer=null }
    const write=(el,txt)=>{
      if(el.textContent!==txt)el.textContent=txt
    }
    function stream(node){
      const text=one(".preview-source",node)?.textContent||node.textContent
      const source=document.createElement('span')
      source.className='preview-source'
      source.textContent=text
      const ink=document.createElement('span')
      ink.className='preview-ink'
      ink.setAttribute('aria-hidden','true')
      // Keep the whole line laid out so a half-typed word never jumps to the next line.
      const typed=document.createTextNode('')
      const rest=document.createElement('span')
      rest.className='preview-rest'
      ink.append(typed,rest)
      node.classList.add('typed-preview')
      node.replaceChildren(source,ink)
      let count=-1
      return t=>{
        const next=Math.floor(text.length*Math.max(0,Math.min(t,1)))
        if(count===next)return
        count=next
        typed.data=text.slice(0,count)
        rest.textContent=text.slice(count)
        ink.classList.toggle('writing',count>0&&count<text.length)
      }
    }
    function thread(card,index) {
      const ask=stream(one('h3',card)),reply=stream(one('.answer',card))
      const state=one('.phase',card),log=one('details',card)
      const steps=all('li span',log),progress=one('.work-line',card)
      const artifact=one('.result-file',card)
      const askTime=one('h3 .preview-source',card).textContent.length*19
      const answerTime=one('.answer .preview-source',card).textContent.length*22
      const stepTime=760
      const working=askTime+steps.length*stepTime
      const done=working+answerTime
      let elapsed=index?-index*280:24, lastStage, lastPhase
      const draw=(delta)=>{
        const held=reduce.matches||elapsed>=done&&(log.open||log.matches(':focus-within')||card.matches(':hover'))
        if(!held)elapsed+=delta
        if(elapsed>done+9500)elapsed=0
        const t=held?done+1:elapsed
        ask(t/askTime)
        reply((t-working)/answerTime)
        const stage=Math.max(-1,Math.min(steps.length,Math.floor((t-askTime)/stepTime)))
        const phase=stage<0?'Briefing':stage<steps.length?'Working':t<done?'Writing':'Complete'
        card.classList.toggle('clearing',t>done+9000)
        if(phase!==lastPhase){
          lastPhase=phase
          write(state,phase)
          card.classList.toggle('responding',t<done)
          artifact.classList.toggle('ready',t>=done)
        }
        if(stage===lastStage)return
        lastStage=stage
        steps.forEach((el,i)=>{
          el.parentElement.dataset.state=i<stage?'done':i===stage?'active':'queued'
        })
        write(progress,stage<0?'Reading instructions…':stage<steps.length?steps[stage].textContent:steps.length+' steps complete')
      }
      log.ontoggle=()=>draw(0)
      return draw
    }
    function sync(){
      clear()
      let last=performance.now()
      cards.forEach(draw=>draw(0))
      if(reduce.matches||!visible||document.hidden)return
      const tick=now=>{
        const delta=Math.max(0,Math.min(48,now-last))
        cards.forEach(draw=>draw(delta))
        last=now
        timer=requestAnimationFrame(tick)
      }
      timer=requestAnimationFrame(tick)
    }
    function choose(i,agent){
      current=i
      observer.disconnect()
      visible=false
      tabs.forEach((button,j)=>button.setAttribute('aria-pressed',String(i===j)))
      panels.forEach((panel,j)=>panel.hidden=i!==j)
      const panel=panels[i],row=one('.handoff',panel)
      const list=all('article',row).sort((a,b)=>Number(a.dataset.sequence)-Number(b.dataset.sequence))
      const focus=list.find(el=>el.dataset.actor===agent)
      if(focus)list.unshift(...list.splice(list.indexOf(focus),1))
      row.append(...list)
      observer.observe(row)
      list.forEach(el=>{
        const details=one('details',el)
        details.open=false
        el.classList.toggle('selected-task',el===focus)

      })
      // Each selection starts a new sequence, including a second click on a role.
      cards=list.map((el,n)=>thread(el,n))
      if(brief)brief.textContent=panel.dataset.request
      animateIn(panel)
      sync()
    }
    tabs.forEach((b,i)=>b.onclick=()=>choose(i))
    let jumpFrame
    function jump(index,agent){
      cancelAnimationFrame(jumpFrame)
      panels.forEach(panel=>one('.selected-task',panel)?.classList.remove('selected-task'))
      choose(index,agent)
      const target=(agent&&one('.selected-task',area))||area
      target.focus({preventScroll:true})
      // Let the new row settle before measuring it. On a phone, keep the
      // agent name and prompt below the sticky header even for tall cards.
      jumpFrame=requestAnimationFrame(()=>{
        const rect=target.getBoundingClientRect()
        const inset=agent?Math.max(84,(innerHeight-rect.height)/2):84
        window.scrollTo({top:scrollY+rect.top-inset,behavior:reduce.matches?'instant':'smooth'})
      })
    }
    const openAgent=e=>{
      const button=e.target.closest('[data-cast][data-project]')
      if(!button||button.closest('[inert]')||!panels[button.dataset.project])return
      e.preventDefault()
      jump(Number(button.dataset.project),button.dataset.cast)
      track('example_opened',{role:button.dataset.cast})
    }
    document.addEventListener('click',openAgent)
    const store=one('[data-store-example]',root)
    if(store)store.onclick=e=>{e.preventDefault();jump(3)}
    const observer=new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;sync()},{rootMargin:'0px 0px -15% 0px'})
    choose(current)
    reduce.addEventListener('change',sync)
    document.addEventListener('visibilitychange',sync)
    area.closest('.shopify-section')?.addEventListener('shopify:section:unload',()=>{
      clear();observer.disconnect()
      document.removeEventListener('click',openAgent)
      document.removeEventListener('visibilitychange',sync)
      reduce.removeEventListener('change',sync)
    },{once:true})
  }

  function bindLaunch(parent){
    const captions={"launch": "WEBVTT\n\n1\n00:00:00.300 --> 00:00:04.873\nIt's eight on Friday morning. Your store has\na weekend sale and a problem.\n\n2\n00:00:07.300 --> 00:00:12.321\nStock is running low. Twelve orders are\ndelayed. The promotion goes out at noon.\n\n3\n00:00:14.300 --> 00:00:20.921\nIn Automnia, open Recruit. Give Mira\ninventory, Leo customer care, and Iris the\ncampaign.\n\n4\n00:00:21.300 --> 00:00:27.111\nShare the stock report and order list in\nAgent Chat. Ask what needs attention before\nnoon.\n\n5\n00:00:28.300 --> 00:00:33.791\nMira checks your best seller. Twelve left,\nat four sales a day. That's three days of\nstock.\n\n6\n00:00:35.300 --> 00:00:41.025\nOpen her activity history. The next shipment\narrives in five days. The gap is two days.\n\n7\n00:00:42.300 --> 00:00:47.663\nLeo groups the delayed orders by carrier.\nThree customers need an update within the\nhour.\n\n8\n00:00:49.300 --> 00:00:55.217\nHe drafts a reply for your review, without\npromising a delivery date the carrier hasn't\nconfirmed.\n\n9\n00:00:56.300 --> 00:01:02.153\nPass the stock warning to Iris. Ask her to\nrewrite the sale email around products you\ncan ship.\n\n10\n00:01:03.300 --> 00:01:08.556\nShe features the travel bag instead. For the\nbest seller, she offers a restock alert.\n\n11\n00:01:10.300 --> 00:01:14.937\nReview the replies and the new campaign\ntogether. You decide what goes out at noon.\n\n12\n00:01:17.300 --> 00:01:22.876\nIn Monitor, schedule Mira's stock check for\neight every weekday. Start tomorrow with a\nplan.\n", "morning": "WEBVTT\n\n1\n00:00:00.290 --> 00:00:03.519\nSet up a morning brief once. Start\nby picking a day.\n\n2\n00:00:04.290 --> 00:00:07.285\nChoose Mira, and tell her which\nchanges you want to see.\n\n3\n00:00:08.290 --> 00:00:11.754\nSet the time for eight, and repeat\nthe task every weekday.\n\n4\n00:00:12.290 --> 00:00:15.690\nSave the schedule. Now Mira has a\nstanding assignment.\n\n5\n00:00:17.290 --> 00:00:22.631\nKeep Automnia running. When you\ncheck in, review the brief and\ndecide what needs a reply.\n"}
    all('[data-film]',parent).forEach(el=>{
      const film=one('video',el),id=el.dataset.film,launch=id==='launch'
      if(film.dataset.ready)return
      film.dataset.ready='true'
      const cc=document.createElement('track')
      cc.kind='captions';cc.srclang='en';cc.label='English'
      cc.src=URL.createObjectURL(new Blob([captions[id]],{type:'text/vtt'}))
      film.append(cc)
      const steps=all('[data-seek]',el)
      steps.forEach(button=>button.onclick=()=>{
        film.currentTime=Number(button.dataset.seek)
        film.play().catch(()=>{})
      })
      film.ontimeupdate=()=>{
        let active=steps.filter(b=>Number(b.dataset.seek)<=film.currentTime).pop()
        steps.forEach(b=>b.setAttribute('aria-pressed',String(b===active)))
      }
      let tried=false
      const watch=new IntersectionObserver(entries=>{
        const entry=entries[0]
        if(!entry.isIntersecting&&film.currentTime>0&&!document.pictureInPictureElement)film.pause()
        if(!launch&&!tried&&entry.intersectionRatio>=.55&&!reduce.matches&&!navigator.connection?.saveData&&film.paused&&!document.hidden&&!all('video').some(v=>!v.paused)){
          tried=true;film.muted=true;film.play().catch(()=>{})
        }
      },{threshold:[0,.55]})
      watch.observe(film)
      const start=one('.intro a[href="#launch-film"]',parent)
      if(launch&&start)start.onclick=e=>{
        e.preventDefault()
        el.scrollIntoView({block:'center',behavior:'instant'})
        film.play().catch(()=>{})
      }
      film.onplay=()=>{tried=true;track(id+'_started',{})}
      film.onended=()=>track(id+'_completed',{})
    })
    bindHandoffs(parent)
    all('.partners',parent).forEach(el=>{
      if(el.children.length>1)return
      const copy=el.firstElementChild.cloneNode(true)
      copy.setAttribute('aria-hidden','true')
      all('a',copy).forEach((link,i)=>{
        link.tabIndex=-1
        link.removeAttribute('data-catalog-open')
        link.onclick=e=>{e.preventDefault();all('a',el.firstElementChild)[i].click()}
      })
      el.append(copy)
    })
    if(!reduce.matches){
      const io=new IntersectionObserver(entries=>entries.forEach(e=>{
        if(!e.isIntersecting)return
        io.unobserve(e.target)
        if(!reduce.matches)e.target.animate?.([{opacity:.35,transform:'translateY(20px)'},{opacity:1,transform:'translateY(0)'}],{duration:620,easing:'cubic-bezier(.2,.7,.25,1)'})
      }),{rootMargin:'0px 0px 28px'})
      all('.premiere-copy,.feature-film,.playbook h2,.handoff article,.plugin-window,.academy h2,.setup-grid article,.onboarding li,.editorial,.tour-copy h2',parent).forEach(el=>io.observe(el))
    }
  }
  document.addEventListener('play',e=>{
    if(e.target.matches('.academy video,.feature-film video'))all('.academy video,.feature-film video').forEach(v=>{if(v!==e.target)v.pause()})
  },true)

  function forwardLesson(){
    if(!one('#hero-banner') || !/^#(academy|lesson-\d+)$/.test(location.hash))return
    const url=new URL(one('[data-academy-link]').href)
    if(location.hash!=='#academy')url.hash=location.hash
    location.replace(url)
  }
  forwardLesson()
  window.addEventListener('hashchange',forwardLesson)

  function bindAcademy(root){
    const q=sel=>one(sel,root),video=q('video'),list=all('[data-lesson]',root),filters=all('[data-filter]',root),box=q('.lessons')
    const tracks=JSON.parse(q('[data-tracks]').textContent),cover=q('.movie-start'),error=q('[data-error]'),next=q('[data-next]')
    const series=all('[data-path]',root),material=q('[data-material]'),links=all('[data-quick-role]',root),parts=q('[data-parts]')
    for(const row of list){
      const preview=document.createElement('img')
      preview.src=row.dataset.poster
      preview.loading='lazy'
      preview.alt=''
      preview.className='lesson-thumb'
      row.prepend(preview)
    }
    let current,group,sub,category
    const find=q('[data-find]')
    q('.chapter-box').open=innerWidth>=991
    q('.academy-browse').onclick=()=>{
      const library=q('#lesson-library')
      library.focus({preventScroll:true})
      library.scrollIntoView({block:'start',behavior:reduce.matches?'instant':'smooth'})
    }
    const labels=new Map(list.map(row=>[row, [row.textContent,row.dataset.group,row.closest('details')?.querySelector('summary')?.textContent].join(' ').toLowerCase()]))
    function search(){
      const words=find.value.trim().toLowerCase().split(/\s+/)
      const hits=group.filter(row=>words.every(w=>labels.get(row).includes(w)))
      list.forEach(row=>row.hidden=!hits.includes(row))
      for(const d of series){
        d.hidden=!all('[data-lesson]',d).some(b=>!b.hidden)
        if(find.value.trim())d.open=!d.hidden
        else d.open=d.contains(current)&&!d.hidden
      }
      q('[data-total]').textContent=hits.length+(hits.length===1?' lesson':' lessons')
      q('[data-empty]').hidden=hits.length!==0
      box.hidden=hits.length===0
      box.scrollTop=0
    }
    find.oninput=search
    q('[data-clear]').onclick=()=>{filter('All');find.focus()}
    const locate=id=>list.find(b=>b.dataset.lesson===String(id))
    function start(){
      video.controls=true
      cover.hidden=true
      video.play().catch(e=>{if(e.name!=='AbortError')cover.hidden=false})
    }
    function reveal(row){
      const node=row.closest('details')||row
      if(node.tagName==='DETAILS')node.open=true
      const a=box.getBoundingClientRect(),b=node.getBoundingClientRect()
      if(b.top<a.top||b.bottom>a.bottom)box.scrollTop+=b.top-a.top
    }
    function selectSeries(row){
      const index=row.dataset.series,part=+row.dataset.part
      const path=series.find(d=>d.dataset.path===index)
      if(path)for(const d of series)d.open=d===path
      for(const item of links)item.setAttribute('aria-pressed',String(item.dataset.quickRole===index))
      material.hidden=parts.hidden=!path
      for(const block of all('[data-kit]',material))block.hidden=block.dataset.kit!==index
      const action=q('[data-practice]')
      action.textContent=part===2?'Try the skill':part===4?'Try the calendar':'Try the task'
      const nextPart=!!path&&part<4
      next.firstChild.textContent=nextPart?'Next part ':'Next lesson '
      next.hidden=group.length<2&&!nextPart
      parts.replaceChildren()
      if(path){
        const select=document.createElement('select')
        select.setAttribute('aria-label','Choose a part for '+one('b',path).textContent)
        for(const b of all('[data-lesson]',path))select.add(new Option('Part '+b.dataset.part+' · '+b.dataset.short,b.dataset.lesson,false,b===row))
        select.onchange=()=>choose(locate(select.value),true)
        parts.append(select)
        const title=document.createElement('span');title.textContent=one('b',path).textContent;parts.prepend(title)
      }
    }
    function choose(row,play=false){
      if(!row)return
      if(row.hidden){find.value='';search()}
      current=row
      list.forEach(b=>b.setAttribute('aria-pressed',String(row===b)))
      const id=row.dataset.lesson,meta=tracks[id],title=one('strong',row).textContent
      selectSeries(row)
      q('[data-course]').textContent=one('span',row).textContent
      q('[data-length]').textContent=one('small',row).textContent
      q('.poster-title').textContent=title
      cover.setAttribute('aria-label','Play '+title)
      q('[data-title]').textContent=title;video.setAttribute('aria-label',title)
      error.hidden=true;one('a',error).href=row.dataset.movie
      const cc=video.textTracks[0]?.mode==='showing'
      video.pause();video.replaceChildren()
      if(sub)URL.revokeObjectURL(sub)
      video.controls=false;video.poster=row.dataset.poster;video.src=row.dataset.movie;cover.hidden=false
      const captionTrack=document.createElement('track');captionTrack.kind='captions';captionTrack.srclang='en';captionTrack.label='English'
      sub=URL.createObjectURL(new Blob([meta.vtt],{type:'text/vtt'}));captionTrack.src=sub
      video.append(captionTrack);video.load();if(cc)captionTrack.track.mode='showing'
      const chapters=q('.lesson-chapters');chapters.replaceChildren()
      for(const [at,text] of meta.steps){
        const btn=document.createElement('button');btn.type='button';btn.dataset.at=at
        const stamp=document.createElement('span');stamp.textContent=Math.floor(at/60)+':'+String(at%60).padStart(2,'0')
        btn.append(stamp,document.createTextNode(text));btn.onclick=()=>{video.currentTime=at;start()};chapters.append(btn)
      }
      reveal(row)
      if(!play && group.length && location.hash.startsWith('#lesson-') && location.hash!=='#lesson-'+id)history.replaceState(history.state,'','#lesson-'+id)
      if(play){
        start();track('lesson_selected',{lesson:id})
        history.replaceState(history.state,'','#lesson-'+id)
        const rect=video.getBoundingClientRect()
        if(rect.top<74||rect.bottom>innerHeight)video.scrollIntoView({block:'center'})
      }
    }
    function filter(cat,id){
      category=cat
      const select=q('.topics select')
      select.value=Array.from(select.options).some(o=>o.value===cat)?cat:'All'

      group=list.filter(b=>cat==='All'||cat===b.dataset.group||(cat==='Advanced'&&Number(b.dataset.lesson)>10&&!b.dataset.series&&b.dataset.lesson!=="34")||(cat==='Basics'&&(Number(b.dataset.lesson)<=10||b.dataset.lesson==="34"))||(cat==='Scheduling'&&b.dataset.part==='4')||(cat==='Extensions'&&b.dataset.part==='2')||(cat==='Channels'&&b.dataset.part==='3'))
      filters.forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.filter===cat)))
      find.value=''
      search()
      if(id||!group.includes(current))choose(locate(id)||group[0])
      else {selectSeries(current);reveal(current)}
    }
    q('.topics select').onchange=e=>filter(e.target.value)
    filters.forEach(b=>b.onclick=()=>filter(b.dataset.filter))
    for(const b of links)b.onclick=()=>{filter('Specialists',11+Number(b.dataset.quickRole));history.replaceState(history.state,'','#lesson-'+current.dataset.lesson);if(innerWidth<800)video.scrollIntoView({block:'center'})}
    for(const d of series)d.addEventListener('toggle',()=>{if(d.open&&d.matches(':focus-within'))reveal(d)})
    list.forEach(b=>b.onclick=()=>choose(b,true))
    all('[data-watch]').forEach(b=>b.onclick=e=>{e.preventDefault();filter(locate(b.dataset.watch)?.dataset.group || 'All',b.dataset.watch);choose(current,true);video.scrollIntoView({block:'center',behavior:'instant'})})
    next.onclick=()=>{
      if(find.value){find.value='';search()}
      const b=current.closest('[data-path]'),n=+current.dataset.part
      if(b&&n<4){
        const row=one('[data-part="'+(n+1)+'"]',b)
        if(!group.includes(row))filter('Specialists',row.dataset.lesson)
        choose(row,true)
      }else choose(group[(group.indexOf(current)+1)%group.length],true)
    }
    q('[data-practice]').onclick=()=>{
      video.pause()
      const index=+current.dataset.series,part=+current.dataset.part
      const practice=new URL(q('.academy-try').href)
      practice.hash='practice-'+index+'-'+part
      track('practice_started',{lesson:current.dataset.lesson})
      location.assign(practice)
    }
    for(const b of all('[data-copy]',root))b.onclick=async()=>{
      const text=one('pre',b.parentElement).textContent
      try{await navigator.clipboard.writeText(text);b.textContent='Copied'}catch{const range=document.createRange();range.selectNodeContents(one('pre',b.parentElement));window.getSelection().removeAllRanges();window.getSelection().addRange(range);b.textContent='Select and copy'}
      setTimeout(()=>b.textContent='Copy instructions',2100)
    }
    video.onerror=()=>{error.hidden=false;cover.hidden=true}
    video.onplay=()=>{video.controls=true;one('#launch-film video')?.pause();cover.hidden=true}
    video.onended=()=>{video.controls=false;cover.hidden=false;track('lesson_completed',{lesson:current.dataset.lesson});next.classList.add('ready')}
    video.onloadedmetadata=()=>next.classList.remove('ready')
    video.ontimeupdate=()=>{
      const buttons=all('[data-at]',root),active=buttons.filter(b=>+b.dataset.at<=video.currentTime).pop()
      buttons.forEach(b=>b.classList.toggle('current',b===active))
    }
    cover.onclick=start
    function visit(){
      const pick=list.find(b=>location.hash==='#lesson-'+b.dataset.lesson)
      if(!pick)return false
      filter(pick.dataset.series?'Specialists':'All',pick.dataset.lesson)
      if(video.getBoundingClientRect().bottom>innerHeight || video.getBoundingClientRect().top<0)video.scrollIntoView({block:'center'})
      return true
    }
    if(!visit())filter('All')
    window.addEventListener('hashchange',visit)
  }

  function bindPlans(plans) {
    all("[data-plan]", plans).forEach((button) => {
      button.addEventListener("click", () => {
        const key = button.dataset.plan;
        const tier = one('[data-tier="' + key + '"]', plans);
        if (!tier) return;
        all("[data-plan]", plans).forEach((b) =>
          b.setAttribute("aria-pressed", String(b === button)),
        );
        all("[data-tier]", plans).forEach((t) =>
          t.classList.toggle("recommended", t === tier),
        );
        if (innerWidth < 900) tier.scrollIntoView({ block: "center" });
        animateIn(tier);
        track("plan_preference", { plan: key });
      });
    });
  }
  function bindRegistry(section) {
    const rail = one(".registry-rail", section);
    const track = one(".registry-track", rail);
    const group = one("ul", track);
    let motion, drag;
    function setMotion() {
      motion?.cancel();
      motion = null;
      track.querySelector('ul[aria-hidden="true"]')?.remove();
      if (reduce.matches || !track.animate) return;
      const copy = group.cloneNode(true);
      copy.setAttribute("aria-hidden", "true");
      track.append(copy);
      rail.scrollLeft = 0;
      motion = track.animate(
        [{ transform: "translateX(0)" }, { transform: "translateX(-50%)" }],
        { duration: 95000, iterations: Infinity, easing: "linear" }
      );
    }
    rail.onscroll = () => {
      if (!motion || !rail.scrollLeft) return;
      const offset = rail.scrollLeft;
      motion.currentTime += offset * 95000 / group.getBoundingClientRect().width;
      rail.scrollLeft = 0;
      if (drag) drag.start -= offset;
    };
    rail.onpointerdown = event => {
      if (event.button !== 0) return;
      if (event.pointerType !== "mouse") return;
      rail.setPointerCapture(event.pointerId);
      drag = { x: event.clientX, start: rail.scrollLeft };
    };
    rail.onpointermove = event => {
      if (drag) rail.scrollLeft = drag.start + drag.x - event.clientX;
    };
    rail.onlostpointercapture = () => { drag = null; };
    reduce.addEventListener("change", setMotion);
    setMotion();
    section.closest(".shopify-section")?.addEventListener("shopify:section:unload", () => {
      motion?.cancel();
      reduce.removeEventListener("change", setMotion);
    }, { once: true });
  }

  function init(parent) {
    bindLaunch(parent);
    all(".registry", parent).forEach(bindRegistry);
    all(".intro", parent).forEach(bindHero);
    all(".academy", parent).forEach(bindAcademy);



    all(".plans", parent).forEach(bindPlans);
    all("dialog", parent).forEach((dialog) => {
      dialog.addEventListener("click", (e) => {
        if (
          e.target.closest("[data-close]") ||
          (e.target === dialog &&
            (e.clientX < dialog.getBoundingClientRect().left ||
              e.clientX > dialog.getBoundingClientRect().right ||
              e.clientY < dialog.getBoundingClientRect().top ||
              e.clientY > dialog.getBoundingClientRect().bottom))
        )
          dialog.close();
      });
    });
  }
  const menu = one(".mobile");
  document.addEventListener("click", (e) => {
    if (menu?.open && (!menu.contains(e.target) || e.target.closest("a")))
      menu.open = false;
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && menu?.open) {
      menu.open = false;
      one("summary", menu).focus();
    }
  });
  document.addEventListener("change", (e) => {
    const select = e.target.closest("[data-refills]");
    if (!select) return;
    one("[data-price]", select.closest(".tier")).textContent =
      select.selectedOptions[0].dataset.money;
    const address = new URL(location.href);
    address.searchParams.set("variant", select.value);
    history.replaceState(history.state, "", address);
  });
  document.addEventListener("click", (event) => {
    const link = event.target.closest('a[href="#starter-trial"],a[href="#automnia-pricing"]');
    if (!link) return;
    track("offer_clicked", {
      offer: link.hash === "#starter-trial" ? "trial" : "plans",
      source: link.closest("#first-task") ? "sample" : link.closest(".promise") ? "hero" : "store"
    });
  });
  document.addEventListener("submit", (event) => {
    const form = event.target;
    if (form.matches(".buy-form")) {
      track("plan_submitted", { plan: form.closest("[data-tier]")?.dataset.tier || "other" });
    } else if (event.submitter?.name === "checkout" && form.closest(".cart-view")) {
      track("checkout_requested", {});
    }
  });
  let pending = false;
  document.addEventListener("submit", async (event) => {
    const form = event.target.closest(".buy-form");
    if (
      !form ||
      !window.fetch ||
      !window.FormData ||
      !window.AbortSignal?.timeout
    )
      return;
    event.preventDefault();
    if (pending) return;
    const submit = one("button[type=submit]", form);
    const error = one(".purchase-error", form.closest(".buy"));
    pending = true;
    submit.disabled = true;
    submit.setAttribute("aria-busy", "true");
    error.hidden = true;
    try {
      const endpoint = new URL(form.action);
      endpoint.pathname += ".js";
      const response = await fetch(endpoint, {
        method: "POST",
        body: new FormData(form),
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(15000),
      });
      const data = await response.json();
      if (!response.ok || data.status >= 400) {
        one("span", error).textContent =
          typeof data.description === "string"
            ? data.description
            : "Please check availability and try again.";
        error.hidden = false;
        track("cart_error", { status: response.status });
        return;
      }
      track("cart_confirmed", { plan: form.closest("[data-tier]")?.dataset.tier || "other" });
      location.assign(one("a.bag").href);
    } catch {
      one("span", error).textContent =
        "We couldn’t confirm your update. Check your cart before trying again.";
      error.hidden = false;
    } finally {
      if (!error.hidden) {
        pending = false;
        submit.disabled = false;
        submit.removeAttribute("aria-busy");
      }
    }
  });
  window.addEventListener("pageshow", (e) => {
    if (e.persisted && (pending || one(".cart-view") || one(".buy")))
      location.reload();
  });
  function showTrialInfo() {
    const info = one("#trial-details");
    if (info && location.hash === "#trial-details") info.open = true;
  }
  window.addEventListener("hashchange", showTrialInfo);
  showTrialInfo();
  init(document);
  document.addEventListener("shopify:section:load", (e) => init(e.target));
  document.documentElement.classList.add("js");
})();
