(() => {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  function typeTitle(title){
    if(!title || reduced.matches || !title.animate)return
    if(!title.dataset.typed){
      title.setAttribute('aria-label',title.innerHTML.replace(/<br\s*\/?>/gi,' '))
      for(const node of [...title.childNodes]){
        if(node.nodeType!==Node.TEXT_NODE)continue
        const run=document.createElement('span')
        run.setAttribute('aria-hidden','true')
        for(const char of node.data){
          const glyph=document.createElement('span')
          glyph.textContent=char
          run.append(glyph)
        }
        node.replaceWith(run)
      }
      title.dataset.typed='true'
    }
    title.querySelectorAll('span>span').forEach((glyph,i)=>{
      glyph.getAnimations().forEach(a=>a.cancel())
      glyph.animate([{opacity:0},{opacity:1}],{duration:95,delay:70+i*24,fill:'backwards'})
    })
  }
  document.querySelectorAll('[data-deck]').forEach(deck => {
    const slides = [...deck.querySelectorAll('[data-slide]')]
    const nav = document.createElement('div')
    nav.className = 'studio-nav'
    nav.setAttribute('role','group')
    nav.setAttribute('aria-label',deck.classList.contains('film-deck')?'Select a team':'Select a preview')
    let current = 0, visible = false, start, timer
    const buttons = slides.map((slide,i) => {
      const button = document.createElement('button')
      button.type = 'button'
      button.setAttribute('aria-label',slide.dataset.slide)
      if(!deck.classList.contains('film-deck'))button.textContent = slide.dataset.slide
      button.onclick = () => show(i)
      nav.append(button)
      slide.querySelector('video')?.addEventListener('play',()=>show(i))
      return button
    })
    let paused=false
    if(deck.classList.contains('film-deck')){
      const pause=document.createElement('button')
      pause.type='button'
      pause.className='team-pause'
      pause.textContent='Ⅱ'
      pause.setAttribute('aria-label','Pause team slides')
      pause.onclick=()=>{
        paused=!paused
        pause.textContent=paused?'▶':'Ⅱ'
        pause.setAttribute('aria-label',paused?'Resume team slides':'Pause team slides')
        schedule()
      }
      nav.append(pause)
    }
    deck.append(nav)
    function schedule(){
      clearTimeout(timer)
      if(paused || !visible || reduced.matches || document.hidden) return
      timer = setTimeout(()=>{
        if(deck.querySelector('dialog[open], [data-slide] :focus-visible') || [...deck.querySelectorAll('video')].some(v=>!v.paused)) schedule()
        else show(current+1)
      },deck.id==="specialists"?5200:3000)
    }
    function show(index){
      const previous = current
      current = (index + slides.length) % slides.length
      if(visible && previous!==current)typeTitle(slides[current].querySelector('.premiere-copy h2, .cast-intro h2'))
      const swapping = deck.id==='specialists' && previous<slides.length-1 && current<slides.length-1
      deck.classList.toggle('swap-agents',swapping)
      slides.forEach((slide,i)=>{
        slide.inert = i !== current
        slide.style.setProperty('--offset',i===current || swapping && i<slides.length-1?'0%':i<current?'-104%':'104%')
        buttons[i].setAttribute('aria-pressed',String(i===current))
        if(i!==current)slide.querySelector('video')?.pause()
      })
      schedule()
    }
    show(0)
    deck.addEventListener('pointerdown',()=>clearTimeout(timer))
    ;['pointerup','pointercancel','pointerleave'].forEach(event=>deck.addEventListener(event,schedule))
    deck.addEventListener('click',schedule)
    deck.addEventListener('touchstart',e=>{start=e.target.closest('video')?null:e.touches[0]}, {passive:true})
    deck.addEventListener('touchend',e=>{
      if(!start || deck.querySelector('dialog[open]'))return
      const end=e.changedTouches[0], dx=start.clientX-end.clientX
      if(Math.abs(dx)>Math.max(52,Math.abs(start.clientY-end.clientY)*1.5))show(current+Math.sign(dx))
    },{passive:true})
    const observer = new IntersectionObserver(([entry])=>{
      if(!visible && entry.isIntersecting && entry.intersectionRatio>=.24)typeTitle(slides[current].querySelector('.premiere-copy h2, .cast-intro h2'))
      visible=entry.isIntersecting && entry.intersectionRatio>=.24
      if(!visible)deck.querySelector('.experts video')?.pause()
      schedule()
    },{threshold:[0,.24]})
    observer.observe(deck)
    document.addEventListener('visibilitychange',schedule)
    reduced.addEventListener('change',schedule)
  })
  const film = document.querySelector('.experts video')
  const chapters = document.querySelectorAll('[data-expert-time]')
  chapters.forEach(button=>button.onclick=()=>{
    film.currentTime=Number(button.dataset.expertTime)
    film.play().catch(()=>{})
  })
  film?.addEventListener('timeupdate',()=>chapters.forEach((button,i)=>
    button.setAttribute('aria-pressed',String(i===Math.min(4,Math.floor(film.currentTime/5))))))
  document.querySelectorAll('[data-dictation]').forEach(panel=>{
    const field=panel.querySelector('textarea'),toggle=panel.querySelector('button')
    const samples=[field.value,'Draft a follow-up for the customer and leave it for review.','Compare the two supplier quotes and show annual savings.']
    let visible=false,paused=false,editing=false,timer,step=0,count=0
    function sync(){
      clearTimeout(timer)
      const active=visible&&!document.hidden&&!paused&&!reduced.matches
      panel.classList.toggle('is-speaking',active && count<samples[step].length)
      toggle.hidden=reduced.matches
      toggle.textContent=editing?'Replay sample':paused?'Resume':'Pause'
      if(!active)return
      if(count===samples[step].length){
        timer=setTimeout(()=>{step=(step+1)%samples.length;count=0;sync()},2800)
      }else{
        timer=setTimeout(()=>{field.value=samples[step].slice(0,++count);sync()},46)
      }
    }
    field.onfocus=field.oninput=()=>{editing=paused=true;sync()}
    toggle.onclick=()=>{
      if(editing){editing=false;count=0}
      paused=!paused
      sync()
    }
    new IntersectionObserver(([entry])=>{
      visible=entry.isIntersecting && entry.intersectionRatio>=.25
      sync()
    },{threshold:[0,.25]}).observe(panel)
    reduced.addEventListener('change',sync)
    document.addEventListener('visibilitychange',sync)
  })
})()
