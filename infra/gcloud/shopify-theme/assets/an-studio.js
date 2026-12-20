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
    const headings = [...deck.querySelectorAll('.cast-headings .cast-intro')]
    function revealTitle(){
      const heading = headings[current]?.querySelector('h2')
      if (heading?.dataset.typed) return
      typeTitle(heading || slides[current].querySelector('.premiere-copy h2'))
    }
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
      return button
    })
    let paused=false
    const film=deck.querySelector('[data-mira-film]')
    const sound=deck.querySelector('[data-mira-sound]')
    let inView=false, resumeFilm=true
    function syncFilm(){
      if(!film)return
      if(!inView || document.hidden || !slides[current].contains(film)){
        if(!film.paused){
          resumeFilm=true
          film.pause()
        }
        return
      }
      if(resumeFilm && !paused && !reduced.matches && !film.ended && film.paused){
        resumeFilm=false
        film.play().catch(()=>{resumeFilm=true})
      }
    }
    if(film){
      sound.hidden=false
      sound.onclick=()=>{
        if(film.muted){
          film.currentTime=0
          film.muted=false
          film.play().catch(()=>{film.muted=true})
        }else{
          film.muted=true
        }
      }
      film.addEventListener('volumechange',()=>{
        sound.querySelector('span').textContent=film.muted?'Watch with sound':'Mute video'
      })
      film.addEventListener('play',()=>{
        if(!film.paused)resumeFilm=false
        clearTimeout(timer)
      })
      film.addEventListener('ended',schedule)
      film.addEventListener('error',schedule)
      new IntersectionObserver(entries=>{
        // A direct link can scroll the player into view during the initial layout.
        inView=entries[entries.length-1].intersectionRatio>=.35
        syncFilm()
      },{threshold:[0,.35]}).observe(film)
      window.addEventListener('pageshow',()=>{
        const rect=film.getBoundingClientRect()
        inView=rect.height>0 && Math.min(rect.bottom,innerHeight)-Math.max(0,rect.top)>=rect.height*.35
        syncFilm()
      })
      document.addEventListener('visibilitychange',syncFilm)
      reduced.addEventListener('change',()=>{
        if(reduced.matches && !film.paused){resumeFilm=true;film.pause()}
        else syncFilm()
      })
    }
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
        if(paused && film && !film.paused){resumeFilm=true;film.pause()}
        else syncFilm()
        schedule()
      }
      nav.append(pause)
    }
    deck.append(nav)
    function schedule(){
      clearTimeout(timer)
      if(paused || !visible || reduced.matches || document.hidden) return
      if(film && slides[current].contains(film) && !film.ended && !film.error)return
      timer = setTimeout(()=>{
        if(deck.querySelector('dialog[open], [data-slide] :focus-visible')) schedule()
        else show(current+1)
      },deck.id==="specialists"?5200:3000)
    }
    function show(index){
      const previous = current
      current = (index + slides.length) % slides.length
      if(visible && previous!==current)revealTitle()
      headings.forEach((heading,i)=>{heading.inert=i!==current})
      slides.forEach((slide,i)=>{
        slide.inert = i !== current
        slide.style.setProperty('--offset',i===current?'0%':i<current?'-104%':'104%')
        buttons[i].setAttribute('aria-pressed',String(i===current))
      })
      syncFilm()
      schedule()
    }
    show(0)
    deck.addEventListener('pointerdown',()=>clearTimeout(timer))
    ;['pointerup','pointercancel','pointerleave'].forEach(event=>deck.addEventListener(event,schedule))
    deck.addEventListener('click',schedule)
    deck.addEventListener('touchstart',e=>{start=e.target.closest('.studio-track') && !e.target.closest('video')?e.touches[0]:null}, {passive:true})
    deck.addEventListener('touchend',e=>{
      if(!start || deck.querySelector('dialog[open]'))return
      const end=e.changedTouches[0], dx=start.clientX-end.clientX
      if(Math.abs(dx)>Math.max(52,Math.abs(start.clientY-end.clientY)*1.5))show(current+Math.sign(dx))
    },{passive:true})
    const observer = new IntersectionObserver(entries=>{
      const entry=entries[entries.length-1]
      if(!visible && entry.isIntersecting && entry.intersectionRatio>=.24)revealTitle()
      visible=entry.isIntersecting && entry.intersectionRatio>=.24
      schedule()
    },{threshold:[0,.24]})
    observer.observe(deck)
    document.addEventListener('visibilitychange',schedule)
    reduced.addEventListener('change',schedule)
  })
  document.querySelectorAll('[data-dictation]').forEach(panel=>{
    const field=panel.querySelector('textarea'),toggle=panel.querySelector('button')
    const samples=[field.value,'Draft a follow-up for the customer and leave it for review.','Compare the two supplier quotes and show annual savings.']
    let visible=false,paused=false,editing=false,timer,step=0,count=0
    function sync(){
      clearTimeout(timer)
      const active=visible&&!document.hidden&&!paused&&!reduced.matches
      toggle.hidden=reduced.matches
      toggle.textContent=editing?'Replay sample':paused?'Resume':'Pause'
      toggle.setAttribute('aria-label',editing?'Replay sample dictation':paused?'Resume sample dictation':'Pause sample dictation')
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
