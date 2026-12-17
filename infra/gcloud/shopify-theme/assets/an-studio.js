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
      glyph.animate([{opacity:0},{opacity:1}],{duration:95,delay:110+i*39,fill:'backwards'})
    })
  }
  document.querySelectorAll('[data-deck]').forEach(deck => {
    const slides = [...deck.querySelectorAll('[data-slide]')]
    const nav = document.createElement('div')
    nav.className = 'studio-nav'
    nav.setAttribute('role','group')
    nav.setAttribute('aria-label',deck.classList.contains('film-deck')?'Select a film':'Select a preview')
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
    deck.append(nav)
    function schedule(){
      clearTimeout(timer)
      if(!visible || reduced.matches || document.hidden) return
      timer = setTimeout(()=>{
        if(deck.querySelector('dialog[open], [data-slide] :focus-visible') || [...deck.querySelectorAll('video')].some(v=>!v.paused)) schedule()
        else show(current+1)
      },deck.id==="specialists"?5200:8500)
    }
    function show(index){
      const previous = current
      current = (index + slides.length) % slides.length
      if(visible && previous!==current)typeTitle(slides[current].querySelector('.premiere-copy h2'))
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
      if(!visible && entry.isIntersecting)typeTitle(slides[current].querySelector('.premiere-copy h2'))
      visible=entry.isIntersecting
      if(!visible)deck.querySelector('.experts video')?.pause()
      schedule()
    })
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
})()
