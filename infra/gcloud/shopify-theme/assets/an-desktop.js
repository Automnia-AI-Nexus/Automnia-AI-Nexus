/* MIT License

Copyright (c) 2020 Phosphor Icons

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
 */
(()=>{
const script=document.currentScript,css=script.dataset.css,curve=[0,0.00391,0.01467,0.03114,0.05249,0.07808,0.10743,0.14015,0.17594,0.21456,0.25583,0.2996,0.34582,0.39446,0.44564,0.5,0.55436,0.60554,0.65418,0.7004,0.74417,0.78544,0.82406,0.85985,0.89257,0.92192,0.94751,0.96886,0.98533,0.99609,1]
const esc=s=>String(s).replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]))
const people=['Mira','Leo','Iris','Finn','Elena','Marcus'],roles=['Research','Customer support','Content creator','Developer','Architect','Analyst'],badges=['⌕','✦','✎','‹›']
const titles=['Agent Chat','Agent Chat','Conversations','Agent Chat','Recruit agent','Agents','Agent Chat','Automnia Assistant','Settings','Plugins']
const topics=[
[['mira','Choose Mira for a supplier review'],['brief','Add the sample quote request'],['send','Send the comparison to Mira'],['activity','Inspect the work behind the answer'],['table','Open the annual cost breakdown']],
[['finn','Choose Finn for the code review'],['brief','Describe a search bug'],['send','Run the sample review'],['activity','Inspect the two test results'],['diff','View the change to search.js']],
[['history','Open conversation history'],['find','Search for “supplier”'],['thread','Read the supplier decision'],['resume','Bring this thread back to chat']],
[['model','Open the model picker'],['pro','Choose Pro for a complex brief'],['backup','Choose a fallback model'],['swift','Use Swift as the backup'],['save','Apply the model pair']],
[['recruit','Open Recruit'],['blank','Pick a template or start from scratch'],['picture','Give your agent a photo'],['name','Name your agent'],['role','Describe its job'],['hire-tools','Choose model and access'],['review','Review permissions and placement'],['hire','Recruit in the sandbox']],
[['agents','Open Agents'],['add0','Deploy Mira for research'],['add1','Add Leo for support'],['add3','Add Finn for code review'],['teams','Save this team as Launch crew'],['party','Confirm and open your party chat']],
[['leo','Select Leo'],['brief','Prepare a monthly price comparison'],['send','Ask Leo to compare the rates'],['follow','Ask for the yearly difference'],['send','Send the follow-up']],
[['help','Open Automnia Assistant'],['brief','Ask how to repeat a task'],['send','Read the scheduling steps'],['monitor','Open the sample calendar'],['friday','Choose Friday, January 15'],['schedule','Check the time and select Schedule']],
[['settings','Open Settings'],['appearance','Choose Appearance'],['large','Increase text size'],['contrast','Switch on high contrast'],['behavior','Open Agent Behavior'],['ready','Keep agents ready between tasks']],
[['plugins','Open the plugin library'],['filter','Find Telegram in the registry'],['inspect','Review the connection status'],['catalog','Switch to ClawHub'],['browse','Look for Browser'],['details','Inspect the package before installing']]
]
const prompts=['Compare Cedar at $100 a month with Elm at $120. Include Oak at $95 plus a $180 setup fee.','Search misses “ Lamp ”. Ignore spaces and case, then test both.','','','','','Which costs less, $120 or $100 a month?','How can I run this comparison every Friday?']
const replies=['Cedar costs $1,200 for the first year. That saves $240 over Elm. Oak’s setup fee puts it $120 above Cedar.','The query kept its spaces and mixed case. I normalized it before the lookup. Both regression tests pass.','','','','','The $100 plan costs $20 less per month.','Open Monitor and select a day in the calendar. Choose a time, set the repeat interval to weekly, then check the agent and the next run.']
// Reuse the workspace markup and controller, with private scene state for each window.
const original=document.getElementById('capabilities')
if(original)document.querySelectorAll('.studio-lab[data-window]:not([data-lab-ready])').forEach((host,i)=>{
 const box=original.querySelector('.film-box').cloneNode(true)
 const dialog=original.querySelector('dialog').cloneNode(true)
 dialog.id='studio-room-'+i
 dialog.classList.add('studio-room')
 box.querySelector('.film-stage img')?.remove()
 const guide=document.createElement('div')
 guide.hidden=true
 original.querySelectorAll('details[data-scene]').forEach(scene=>{
  const row=scene.cloneNode(true)
  row.open=false
  row.setAttribute('name','studio-guide-'+i)
  guide.append(row)
 })
 host.append(guide,box,dialog)
 host.querySelector('[data-open-window]')?.setAttribute('aria-controls',dialog.id)
})
for(const tour of document.querySelectorAll('.tour:not([data-lab-ready]), .studio-lab:not([data-lab-ready])')){
 tour.dataset.labReady='true'
 const calendarOnly=tour.dataset.calendarOnly==='true'
 const sample=tour.dataset.window,mini=tour.querySelector('[data-open-window]')
 const q=(s,r=tour)=>r.querySelector(s),box=q('.film-box'),frame=q('.film-stage'),modal=q('dialog'),rows=[...tour.querySelectorAll('details[data-scene]')],root=q('an-sandbox').attachShadow({mode:'open'})
 root.innerHTML=`<link rel="stylesheet" href="${css}"><div class="shell"><section></section><svg aria-hidden="true" style="display:none" class="pointer" viewBox="0 0 28 32"><path d="M3 2L24 17L16 18L21 27L16 30L11 20L4 26Z" stroke="#0b1318" stroke-linejoin="round" stroke-width="2" fill="white"/></svg></div>`
 const shell=root.querySelector('.shell'),pane=q('section',root),pointer=q('.pointer',root),tip=q('[data-instruction]'),play=q('[data-auto]'),bar=q('[data-guide]'),small=matchMedia('(max-width:899px)'),reduced=matchMedia('(prefers-reduced-motion: reduce)')
 const btn=(id,label,cls='',attrs='')=>`<button type="button" data-k="${id}" class="${cls}" ${attrs}>${label}</button>`
 const portraits=people.map(n=>script.dataset[n.toLowerCase()])

const icons={"PaperPlaneTilt":"<path d=\"M227.32,28.68a16,16,0,0,0-15.66-4.08l-.15,0L19.57,82.84a16,16,0,0,0-2.49,29.8L102,154l41.3,84.87A15.86,15.86,0,0,0,157.74,248q.69,0,1.38-.06a15.88,15.88,0,0,0,14-11.51l58.2-191.94c0-.05,0-.1,0-.15A16,16,0,0,0,227.32,28.68ZM157.83,231.85l-.05.14,0-.07-40.06-82.3,48-48a8,8,0,0,0-11.31-11.31l-48,48L24.08,98.25l-.07,0,.14,0L216,40Z\"></path>","Gear":"<path d=\"M128,80a48,48,0,1,0,48,48A48.05,48.05,0,0,0,128,80Zm0,80a32,32,0,1,1,32-32A32,32,0,0,1,128,160Zm88-29.84q.06-2.16,0-4.32l14.92-18.64a8,8,0,0,0,1.48-7.06,107.21,107.21,0,0,0-10.88-26.25,8,8,0,0,0-6-3.93l-23.72-2.64q-1.48-1.56-3-3L186,40.54a8,8,0,0,0-3.94-6,107.71,107.71,0,0,0-26.25-10.87,8,8,0,0,0-7.06,1.49L130.16,40Q128,40,125.84,40L107.2,25.11a8,8,0,0,0-7.06-1.48A107.6,107.6,0,0,0,73.89,34.51a8,8,0,0,0-3.93,6L67.32,64.27q-1.56,1.49-3,3L40.54,70a8,8,0,0,0-6,3.94,107.71,107.71,0,0,0-10.87,26.25,8,8,0,0,0,1.49,7.06L40,125.84Q40,128,40,130.16L25.11,148.8a8,8,0,0,0-1.48,7.06,107.21,107.21,0,0,0,10.88,26.25,8,8,0,0,0,6,3.93l23.72,2.64q1.49,1.56,3,3L70,215.46a8,8,0,0,0,3.94,6,107.71,107.71,0,0,0,26.25,10.87,8,8,0,0,0,7.06-1.49L125.84,216q2.16.06,4.32,0l18.64,14.92a8,8,0,0,0,7.06,1.48,107.21,107.21,0,0,0,26.25-10.88,8,8,0,0,0,3.93-6l2.64-23.72q1.56-1.48,3-3L215.46,186a8,8,0,0,0,6-3.94,107.71,107.71,0,0,0,10.87-26.25,8,8,0,0,0-1.49-7.06Zm-16.1-6.5a73.93,73.93,0,0,1,0,8.68,8,8,0,0,0,1.74,5.48l14.19,17.73a91.57,91.57,0,0,1-6.23,15L187,173.11a8,8,0,0,0-5.1,2.64,74.11,74.11,0,0,1-6.14,6.14,8,8,0,0,0-2.64,5.1l-2.51,22.58a91.32,91.32,0,0,1-15,6.23l-17.74-14.19a8,8,0,0,0-5-1.75h-.48a73.93,73.93,0,0,1-8.68,0,8,8,0,0,0-5.48,1.74L100.45,215.8a91.57,91.57,0,0,1-15-6.23L82.89,187a8,8,0,0,0-2.64-5.1,74.11,74.11,0,0,1-6.14-6.14,8,8,0,0,0-5.1-2.64L46.43,170.6a91.32,91.32,0,0,1-6.23-15l14.19-17.74a8,8,0,0,0,1.74-5.48,73.93,73.93,0,0,1,0-8.68,8,8,0,0,0-1.74-5.48L40.2,100.45a91.57,91.57,0,0,1,6.23-15L69,82.89a8,8,0,0,0,5.1-2.64,74.11,74.11,0,0,1,6.14-6.14A8,8,0,0,0,82.89,69L85.4,46.43a91.32,91.32,0,0,1,15-6.23l17.74,14.19a8,8,0,0,0,5.48,1.74,73.93,73.93,0,0,1,8.68,0,8,8,0,0,0,5.48-1.74L155.55,40.2a91.57,91.57,0,0,1,15,6.23L173.11,69a8,8,0,0,0,2.64,5.1,74.11,74.11,0,0,1,6.14,6.14,8,8,0,0,0,5.1,2.64l22.58,2.51a91.32,91.32,0,0,1,6.23,15l-14.19,17.74A8,8,0,0,0,199.87,123.66Z\"></path>","Trash":"<path d=\"M216,48H176V40a24,24,0,0,0-24-24H104A24,24,0,0,0,80,40v8H40a8,8,0,0,0,0,16h8V208a16,16,0,0,0,16,16H192a16,16,0,0,0,16-16V64h8a8,8,0,0,0,0-16ZM96,40a8,8,0,0,1,8-8h48a8,8,0,0,1,8,8v8H96Zm96,168H64V64H192ZM112,104v64a8,8,0,0,1-16,0V104a8,8,0,0,1,16,0Zm48,0v64a8,8,0,0,1-16,0V104a8,8,0,0,1,16,0Z\"></path>","ArrowsOut":"<path d=\"M216,48V96a8,8,0,0,1-16,0V67.31l-42.34,42.35a8,8,0,0,1-11.32-11.32L188.69,56H160a8,8,0,0,1,0-16h48A8,8,0,0,1,216,48ZM98.34,146.34,56,188.69V160a8,8,0,0,0-16,0v48a8,8,0,0,0,8,8H96a8,8,0,0,0,0-16H67.31l42.35-42.34a8,8,0,0,0-11.32-11.32ZM208,152a8,8,0,0,0-8,8v28.69l-42.34-42.35a8,8,0,0,0-11.32,11.32L188.69,200H160a8,8,0,0,0,0,16h48a8,8,0,0,0,8-8V160A8,8,0,0,0,208,152ZM67.31,56H96a8,8,0,0,0,0-16H48a8,8,0,0,0-8,8V96a8,8,0,0,0,16,0V67.31l42.34,42.35a8,8,0,0,0,11.32-11.32Z\"></path>","ArrowsIn":"<path d=\"M144,104V64a8,8,0,0,1,16,0V84.69l42.34-42.35a8,8,0,0,1,11.32,11.32L171.31,96H192a8,8,0,0,1,0,16H152A8,8,0,0,1,144,104Zm-40,40H64a8,8,0,0,0,0,16H84.69L42.34,202.34a8,8,0,0,0,11.32,11.32L96,171.31V192a8,8,0,0,0,16,0V152A8,8,0,0,0,104,144Zm67.31,16H192a8,8,0,0,0,0-16H152a8,8,0,0,0-8,8v40a8,8,0,0,0,16,0V171.31l42.34,42.35a8,8,0,0,0,11.32-11.32ZM104,56a8,8,0,0,0-8,8V84.69L53.66,42.34A8,8,0,0,0,42.34,53.66L84.69,96H64a8,8,0,0,0,0,16h40a8,8,0,0,0,8-8V64A8,8,0,0,0,104,56Z\"></path>","CaretDown":"<path d=\"M213.66,101.66l-80,80a8,8,0,0,1-11.32,0l-80-80A8,8,0,0,1,53.66,90.34L128,164.69l74.34-74.35a8,8,0,0,1,11.32,11.32Z\"></path>","CaretRight":"<path d=\"M181.66,133.66l-80,80a8,8,0,0,1-11.32-11.32L164.69,128,90.34,53.66a8,8,0,0,1,11.32-11.32l80,80A8,8,0,0,1,181.66,133.66Z\"></path>","CaretLeft":"<path d=\"M165.66,202.34a8,8,0,0,1-11.32,11.32l-80-80a8,8,0,0,1,0-11.32l80-80a8,8,0,0,1,11.32,11.32L91.31,128Z\"></path>","UsersThree":"<path d=\"M244.8,150.4a8,8,0,0,1-11.2-1.6A51.6,51.6,0,0,0,192,128a8,8,0,0,1-7.37-4.89,8,8,0,0,1,0-6.22A8,8,0,0,1,192,112a24,24,0,1,0-23.24-30,8,8,0,1,1-15.5-4A40,40,0,1,1,219,117.51a67.94,67.94,0,0,1,27.43,21.68A8,8,0,0,1,244.8,150.4ZM190.92,212a8,8,0,1,1-13.84,8,57,57,0,0,0-98.16,0,8,8,0,1,1-13.84-8,72.06,72.06,0,0,1,33.74-29.92,48,48,0,1,1,58.36,0A72.06,72.06,0,0,1,190.92,212ZM128,176a32,32,0,1,0-32-32A32,32,0,0,0,128,176ZM72,120a8,8,0,0,0-8-8A24,24,0,1,1,87.24,82a8,8,0,1,0,15.5-4A40,40,0,1,0,37,117.51,67.94,67.94,0,0,0,9.6,139.19a8,8,0,1,0,12.8,9.61A51.6,51.6,0,0,1,64,128,8,8,0,0,0,72,120Z\"></path>","Star":"<path d=\"M239.18,97.26A16.38,16.38,0,0,0,224.92,86l-59-4.76L143.14,26.15a16.36,16.36,0,0,0-30.27,0L90.11,81.23,31.08,86a16.46,16.46,0,0,0-9.37,28.86l45,38.83L53,211.75a16.38,16.38,0,0,0,24.5,17.82L128,198.49l50.53,31.08A16.4,16.4,0,0,0,203,211.75l-13.76-58.07,45-38.83A16.43,16.43,0,0,0,239.18,97.26Zm-15.34,5.47-48.7,42a8,8,0,0,0-2.56,7.91l14.88,62.8a.37.37,0,0,1-.17.48c-.18.14-.23.11-.38,0l-54.72-33.65a8,8,0,0,0-8.38,0L69.09,215.94c-.15.09-.19.12-.38,0a.37.37,0,0,1-.17-.48l14.88-62.8a8,8,0,0,0-2.56-7.91l-48.7-42c-.12-.1-.23-.19-.13-.5s.18-.27.33-.29l63.92-5.16A8,8,0,0,0,103,91.86l24.62-59.61c.08-.17.11-.25.35-.25s.27.08.35.25L153,91.86a8,8,0,0,0,6.75,4.92l63.92,5.16c.15,0,.24,0,.33.29S224,102.63,223.84,102.73Z\"></path>","Wrench":"<path d=\"M226.76,69a8,8,0,0,0-12.84-2.88l-40.3,37.19-17.23-3.7-3.7-17.23,37.19-40.3A8,8,0,0,0,187,29.24,72,72,0,0,0,88,96,72.34,72.34,0,0,0,94,124.94L33.79,177c-.15.12-.29.26-.43.39a32,32,0,0,0,45.26,45.26c.13-.13.27-.28.39-.42L131.06,162A72,72,0,0,0,232,96,71.56,71.56,0,0,0,226.76,69ZM160,152a56.14,56.14,0,0,1-27.07-7,8,8,0,0,0-9.92,1.77L67.11,211.51a16,16,0,0,1-22.62-22.62L109.18,133a8,8,0,0,0,1.77-9.93,56,56,0,0,1,58.36-82.31l-31.2,33.81a8,8,0,0,0-1.94,7.1L141.83,108a8,8,0,0,0,6.14,6.14l26.35,5.66a8,8,0,0,0,7.1-1.94l33.81-31.2A56.06,56.06,0,0,1,160,152Z\"></path>","ShieldCheck":"<path d=\"M208,40H48A16,16,0,0,0,32,56v56c0,52.72,25.52,84.67,46.93,102.19,23.06,18.86,46,25.26,47,25.53a8,8,0,0,0,4.2,0c1-.27,23.91-6.67,47-25.53C198.48,196.67,224,164.72,224,112V56A16,16,0,0,0,208,40Zm0,72c0,37.07-13.66,67.16-40.6,89.42A129.3,129.3,0,0,1,128,223.62a128.25,128.25,0,0,1-38.92-21.81C61.82,179.51,48,149.3,48,112l0-56,160,0ZM82.34,141.66a8,8,0,0,1,11.32-11.32L112,148.69l50.34-50.35a8,8,0,0,1,11.32,11.32l-56,56a8,8,0,0,1-11.32,0Z\"></path>","Plus":"<path d=\"M224,128a8,8,0,0,1-8,8H136v80a8,8,0,0,1-16,0V136H40a8,8,0,0,1,0-16h80V40a8,8,0,0,1,16,0v80h80A8,8,0,0,1,224,128Z\"></path>","Check":"<path d=\"M229.66,77.66l-128,128a8,8,0,0,1-11.32,0l-56-56a8,8,0,0,1,11.32-11.32L96,188.69,218.34,66.34a8,8,0,0,1,11.32,11.32Z\"></path>","X":"<path d=\"M205.66,194.34a8,8,0,0,1-11.32,11.32L128,139.31,61.66,205.66a8,8,0,0,1-11.32-11.32L116.69,128,50.34,61.66A8,8,0,0,1,61.66,50.34L128,116.69l66.34-66.35a8,8,0,0,1,11.32,11.32L139.31,128Z\"></path>","ClockCounterClockwise":"<path d=\"M136,80v43.47l36.12,21.67a8,8,0,0,1-8.24,13.72l-40-24A8,8,0,0,1,120,128V80a8,8,0,0,1,16,0Zm-8-48A95.44,95.44,0,0,0,60.08,60.15C52.81,67.51,46.35,74.59,40,82V64a8,8,0,0,0-16,0v40a8,8,0,0,0,8,8H72a8,8,0,0,0,0-16H49c7.15-8.42,14.27-16.35,22.39-24.57a80,80,0,1,1,1.66,114.75,8,8,0,1,0-11,11.64A96,96,0,1,0,128,32Z\"></path>","MagnifyingGlass":"<path d=\"M229.66,218.34l-50.07-50.06a88.11,88.11,0,1,0-11.31,11.31l50.06,50.07a8,8,0,0,0,11.32-11.32ZM40,112a72,72,0,1,1,72,72A72.08,72.08,0,0,1,40,112Z\"></path>","PushPin":"<path d=\"M235.32,81.37,174.63,20.69a16,16,0,0,0-22.63,0L98.37,74.49c-10.66-3.34-35-7.37-60.4,13.14a16,16,0,0,0-1.29,23.78L85,159.71,42.34,202.34a8,8,0,0,0,11.32,11.32L96.29,171l48.29,48.29A16,16,0,0,0,155.9,224c.38,0,.75,0,1.13,0a15.93,15.93,0,0,0,11.64-6.33c19.64-26.1,17.75-47.32,13.19-60L235.33,104A16,16,0,0,0,235.32,81.37ZM224,92.69h0l-57.27,57.46a8,8,0,0,0-1.49,9.22c9.46,18.93-1.8,38.59-9.34,48.62L48,100.08c12.08-9.74,23.64-12.31,32.48-12.31A40.13,40.13,0,0,1,96.81,91a8,8,0,0,0,9.25-1.51L163.32,32,224,92.68Z\"></path>","FileText":"<path d=\"M213.66,82.34l-56-56A8,8,0,0,0,152,24H56A16,16,0,0,0,40,40V216a16,16,0,0,0,16,16H200a16,16,0,0,0,16-16V88A8,8,0,0,0,213.66,82.34ZM160,51.31,188.69,80H160ZM200,216H56V40h88V88a8,8,0,0,0,8,8h48V216Zm-32-80a8,8,0,0,1-8,8H96a8,8,0,0,1,0-16h64A8,8,0,0,1,168,136Zm0,32a8,8,0,0,1-8,8H96a8,8,0,0,1,0-16h64A8,8,0,0,1,168,168Z\"></path>","BookmarkSimple":"<path d=\"M184,32H72A16,16,0,0,0,56,48V224a8,8,0,0,0,12.24,6.78L128,193.43l59.77,37.35A8,8,0,0,0,200,224V48A16,16,0,0,0,184,32Zm0,177.57-51.77-32.35a8,8,0,0,0-8.48,0L72,209.57V48H184Z\"></path>","DotsThree":"<path d=\"M140,128a12,12,0,1,1-12-12A12,12,0,0,1,140,128Zm56-12a12,12,0,1,0,12,12A12,12,0,0,0,196,116ZM60,116a12,12,0,1,0,12,12A12,12,0,0,0,60,116Z\"></path>","Stop":"<path d=\"M200,40H56A16,16,0,0,0,40,56V200a16,16,0,0,0,16,16H200a16,16,0,0,0,16-16V56A16,16,0,0,0,200,40Zm0,160H56V56H200V200Z\"></path>","CircleNotch":"<path d=\"M232,128a104,104,0,0,1-208,0c0-41,23.81-78.36,60.66-95.27a8,8,0,0,1,6.68,14.54C60.15,61.59,40,93.27,40,128a88,88,0,0,0,176,0c0-34.73-20.15-66.41-51.34-80.73a8,8,0,0,1,6.68-14.54C208.19,49.64,232,87,232,128Z\"></path>","ChatCircle":"<path d=\"M128,24A104,104,0,0,0,36.18,176.88L24.83,210.93a16,16,0,0,0,20.24,20.24l34.05-11.35A104,104,0,1,0,128,24Zm0,192a87.87,87.87,0,0,1-44.06-11.81,8,8,0,0,0-6.54-.67L40,216,52.47,178.6a8,8,0,0,0-.66-6.54A88,88,0,1,1,128,216Z\"></path>","Code":"<path d=\"M69.12,94.15,28.5,128l40.62,33.85a8,8,0,1,1-10.24,12.29l-48-40a8,8,0,0,1,0-12.29l48-40a8,8,0,0,1,10.24,12.3Zm176,27.7-48-40a8,8,0,1,0-10.24,12.3L227.5,128l-40.62,33.85a8,8,0,1,0,10.24,12.29l48-40a8,8,0,0,0,0-12.29ZM162.73,32.48a8,8,0,0,0-10.25,4.79l-64,176a8,8,0,0,0,4.79,10.26A8.14,8.14,0,0,0,96,224a8,8,0,0,0,7.52-5.27l64-176A8,8,0,0,0,162.73,32.48Z\"></path>","PencilSimple":"<path d=\"M227.31,73.37,182.63,28.68a16,16,0,0,0-22.63,0L36.69,152A15.86,15.86,0,0,0,32,163.31V208a16,16,0,0,0,16,16H92.69A15.86,15.86,0,0,0,104,219.31L227.31,96a16,16,0,0,0,0-22.63ZM92.69,208H48V163.31l88-88L180.69,120ZM192,108.68,147.31,64l24-24L216,84.68Z\"></path>","Headset":"<path d=\"M201.89,54.66A103.43,103.43,0,0,0,128.79,24H128A104,104,0,0,0,24,128v56a24,24,0,0,0,24,24H64a24,24,0,0,0,24-24V144a24,24,0,0,0-24-24H40.36A88.12,88.12,0,0,1,190.54,65.93,87.39,87.39,0,0,1,215.65,120H192a24,24,0,0,0-24,24v40a24,24,0,0,0,24,24h24a24,24,0,0,1-24,24H136a8,8,0,0,0,0,16h56a40,40,0,0,0,40-40V128A103.41,103.41,0,0,0,201.89,54.66ZM64,136a8,8,0,0,1,8,8v40a8,8,0,0,1-8,8H48a8,8,0,0,1-8-8V136Zm128,56a8,8,0,0,1-8-8V144a8,8,0,0,1,8-8h24v56Z\"></path>","Lightning":"<path d=\"M215.79,118.17a8,8,0,0,0-5-5.66L153.18,90.9l14.66-73.33a8,8,0,0,0-13.69-7l-112,120a8,8,0,0,0,3,13l57.63,21.61L88.16,238.43a8,8,0,0,0,13.69,7l112-120A8,8,0,0,0,215.79,118.17ZM109.37,214l10.47-52.38a8,8,0,0,0-5-9.06L62,132.71l84.62-90.66L136.16,94.43a8,8,0,0,0,5,9.06l52.8,19.8Z\"></path>","CalendarBlank":"<path d=\"M208,32H184V24a8,8,0,0,0-16,0v8H88V24a8,8,0,0,0-16,0v8H48A16,16,0,0,0,32,48V208a16,16,0,0,0,16,16H208a16,16,0,0,0,16-16V48A16,16,0,0,0,208,32ZM72,48v8a8,8,0,0,0,16,0V48h80v8a8,8,0,0,0,16,0V48h24V80H48V48ZM208,208H48V96H208V208Z\"></path>","Eye":"<path d=\"M247.31,124.76c-.35-.79-8.82-19.58-27.65-38.41C194.57,61.26,162.88,48,128,48S61.43,61.26,36.34,86.35C17.51,105.18,9,124,8.69,124.76a8,8,0,0,0,0,6.5c.35.79,8.82,19.57,27.65,38.4C61.43,194.74,93.12,208,128,208s66.57-13.26,91.66-38.34c18.83-18.83,27.3-37.61,27.65-38.4A8,8,0,0,0,247.31,124.76ZM128,192c-30.78,0-57.67-11.19-79.93-33.25A133.47,133.47,0,0,1,25,128,133.33,133.33,0,0,1,48.07,97.25C70.33,75.19,97.22,64,128,64s57.67,11.19,79.93,33.25A133.46,133.46,0,0,1,231.05,128C223.84,141.46,192.43,192,128,192Zm0-112a48,48,0,1,0,48,48A48.05,48.05,0,0,0,128,80Zm0,80a32,32,0,1,1,32-32A32,32,0,0,1,128,160Z\"></path>","Table":"<path d=\"M224,48H32a8,8,0,0,0-8,8V192a16,16,0,0,0,16,16H216a16,16,0,0,0,16-16V56A8,8,0,0,0,224,48ZM40,112H80v32H40Zm56,0H216v32H96ZM216,64V96H40V64ZM40,160H80v32H40Zm176,32H96V160H216v32Z\"></path>","ArrowCounterClockwise":"<path d=\"M224,128a96,96,0,0,1-94.71,96H128A95.38,95.38,0,0,1,62.1,197.8a8,8,0,0,1,11-11.63A80,80,0,1,0,71.43,71.39a3.07,3.07,0,0,1-.26.25L44.59,96H72a8,8,0,0,1,0,16H24a8,8,0,0,1-8-8V56a8,8,0,0,1,16,0V85.8L60.25,60A96,96,0,0,1,224,128Z\"></path>"}
 const nav=[['recruit','Recruit',4],['workspace','Workspace',0],['agents','Agents',5],['monitor','Monitor',7],['plugins','Plugins',9],['settings','Settings',8],['help','Assistant',7]]
const icon=n=>`<svg viewBox="0 0 256 256" aria-hidden="true" fill="currentColor">${icons[n]}</svg>`
const tool=(k,n,label,on=false)=>btn(k,icon(n),'tool'+(on?' on':''),`title="${label}" aria-label="${label}"`)
const face=i=>`<span class="face"><img alt="" src="${portraits[i]}"></span>`
const identity=i=>`${face(i)}<span><strong>${people[i]}</strong><small>${(s.practice===i&&byAgent(i)?byAgent(i).role:roles[i])}</small></span>`
const symbols=['MagnifyingGlass','Headset','PencilSimple','Code','Lightning','Table']
const keys=people.map(n=>n.toLowerCase())
const prefs={model:'Swift',fallback:'None',access:'Ask for approval',effort:'Automatic',parallel:false,large:false,contrast:false,ready:false}
let idx=0,step=0,s,auto=!reduced.matches,seen=false,anim,delay,work,timeout,cycle=0,previous,hand=false
let saved=[],pinned=new Set(),archive=new Map(),team=[],bookmarks=[],layout='Simple'
const active=()=>s?.free?undefined:topics[idx][step],find=k=>q('[data-k="'+k+'"]',pane),allowed=()=>!document.hidden&&(seen||modal.open)
const label=a=>a===-3?'Automnia Assistant':a===-2?'Active party':people[a]||'Choose an agent'
const recipient=()=>s.agent===-2?s.group:s.agent<0?[]:[s.agent]
const channel=()=>s.agent===-2?'team-'+s.group.join('-'):String(s.agent)
const row=(title,detail='')=>`<span>${title}${detail?'<small>'+detail+'</small>':''}</span>`
const state=()=>({agent:-1,view:'chat',draft:'',group:[...team],log:[],name:'',role:'',query:'',filter:'',search:'',sort:'default',pane:'',...prefs})
function top(){
 if(calendarOnly)return ''
 if(s.view!=='chat'){
 const title={agents:'Agent Operations',calendar:'Monitor',hire:'Recruit agent',history:'Conversations',plugins:'Plugins',settings:'Settings'}[s.view]
 return `<header class="ops"><div><strong>${title}</strong>${tool('workspace','ChatCircle','Return to Agent Chat')}</div><div class="stats">Agents <b>6</b> In Party <b>${s.group.length}</b> Running <b>0</b> Gateway <b class="good">● On</b> ${btn('quick','Quick Links')}</div></header>`
 }
 return `<header><strong>${s.agent===-3?'Automnia Assistant':'Agent Chat'}<i></i></strong><div class="head-actions"><div>${btn('parallel','<span class="switch"></span>Parallel','switcher','aria-pressed="'+s.parallel+'"')+btn('recipients',(s.agent===-3?'Assistant':s.agent===-1?'Recipient':label(s.agent))+(s.agent===-2?' ('+s.group.length+')':'')+icon('CaretDown'),'recipient')+tool('history','ClockCounterClockwise','Conversation history')+tool('info','Gear','Agent settings')+tool('clear','Trash','Clear conversation')+tool('enlarge',modal.open?'ArrowsIn':'ArrowsOut',modal.open?'Exit full screen':'Expand chat')}</div><div class="shortcuts">${btn('bookmarks','Bookmarks')+btn('quick','Quick Links')}</div></div></header>`
}
const press=on=>'aria-pressed="'+on+'"'
function cast(agent=s.agent,compact=false){
 const recipients=compact?people.slice(0,4):people
 return '<div class="cast">'+(compact?'':btn('party',icon('UsersThree')+'Party','',press(agent===-2)))+recipients.map((n,i)=>btn(keys[i],face(i)+n,'',press(agent===i))).join('')+'</div>'
}
function modelChoices(model){
 return btn('pro',row('Pro','Advanced reasoning'),'item',press(model==='Pro'))+btn('primary',row('Swift','Everyday tasks'),'item',press(model==='Swift'))
}
function message(m,j){
 const who=m.agent,latest=j===s.log.length-1
 const detail=m.kind==='quote'?btn('table',icon('Table')+' Annual comparison','result'):m.kind==='code'?btn('diff',icon('Code')+' View change','result'):''
 return `<article class="turn" data-index="${j}">${m.prompt?'<div class="sent"><span>'+esc(m.prompt)+'</span><b>You</b></div>':''}
 <div class="author">${who>=0?identity(who):icon('ChatCircle')+label(who)}<span class="fill"></span>${m.busy?'':tool('star'+j,'BookmarkSimple','Bookmark this answer',bookmarks.includes(m))}</div>
 ${m.busy?'<div class="working"><i></i><span>'+esc(m.status)+'</span></div>':btn(latest?'activity':'work'+j,icon('Wrench')+(m.stopped?' Stopped':' Worked for '+m.seconds+'s')+' <span class="fill"></span>'+icon(m.expanded?'CaretDown':'CaretRight'),'disclose','aria-expanded="'+!!m.expanded+'"')}
 ${m.expanded?'<div class="log">'+m.actions.map(t=>'<div>'+icon('Check')+esc(t)+'</div>').join('')+detail+'</div>':''}
 <div class="reply">${esc(m.text)}</div>
 ${m.open&&m.kind==='quote'?'<table><thead><tr><th>Supplier</th><th>Monthly</th><th>Setup</th><th>Year one</th></tr></thead><tbody><tr><td>Cedar</td><td>$100</td><td>—</td><td>$1,200</td></tr><tr><td>Oak</td><td>$95</td><td>$180</td><td>$1,320</td></tr><tr><td>Elm</td><td>$120</td><td>—</td><td>$1,440</td></tr></tbody></table>':''}
 ${m.open&&m.kind==='code'?'<pre>search.js<br><del>− find(query)</del><br><ins>+ find(query.trim().toLowerCase())</ins></pre>':''}</article>`
}
function chat(){
 const has=s.log.length>0,last=s.log.at(-1),a=s.agent,who=a===-2?'we':label(a)
 const suggest=a===-3?'Set a weekly schedule':a===-2?'Review supplier quotes':a===3?'Test the search fix':a===1?'Compare two prices':a===2?'Write launch copy':a===4?'Plan a handoff':a===5?'Check the annual cost':'Compare supplier quotes'
 const chip=practiceChip(last)||(work?'':last?.kind==='price'?btn('follow','What’s the yearly difference?','suggest'):last?.kind==='schedule'?btn('monitor',icon('CalendarBlank')+' Open Monitor','suggest'):!has&&a!==-1?btn('brief',icon('FileText')+suggest,'suggest'):'')
 return `${cast()}${a===-1?'':`<div class="to">To ${recipient().map(i=>btn('drop'+i,face(i)+row(people[i],s.model)+icon('X'),'tag','aria-label="Remove '+people[i]+' from chat"')).join('')}${a===-3?'Automnia Assistant':''}</div>`}
 <div class="thread">${has?'<div class="day">Today</div>'+s.log.map(message).join(''):`<div class="empty"><img src="${script.dataset.logo}" alt="Automnia"><strong>${a===-1?'What can I help with?':a===-3?'How can I help?':'What should '+who+' build?'}</strong>${a===-1?btn('pick','Choose an agent '+icon('CaretDown'),'choose'):''}</div>`}</div>
 <div class="entry">${chip}<div class="compose"><textarea aria-label="Command console message" maxlength="500" data-field="draft" placeholder="Message your agent…">${esc(s.draft)}</textarea><div class="row">${tool('examples','Plus','Add sample context')+btn('access',icon('ShieldCheck')+accessModes[grants[currentId()].mode],'access')}<span class="fill"></span>${btn('model',s.model+(s.fallback==='None'?'':' + '+s.fallback)+'<span>'+s.effort+'</span>'+icon('CaretRight'),'model','aria-label="Model and thinking level"')+(work?tool('stop','Stop','Stop response'):tool('send','PaperPlaneTilt','Send message'))}</div></div></div>`
}
function registry(){
 const ids=people.map((_,i)=>i).filter(i=>(!s.favorites||pinned.has(i))&&(people[i]+' '+(s.practice===i&&byAgent(i)?byAgent(i).role:roles[i])).toLowerCase().includes(s.search.trim().toLowerCase()))
 if(s.sort==='az')ids.sort((i,j)=>people[i].localeCompare(people[j]))
 if(s.sort==='party')ids.sort((i,j)=>Number(s.group.includes(j))-Number(s.group.includes(i)))
 return `<div class="row partybar"><h2>Active Party <small>${s.group.length} / 6</small></h2><span class="fill"></span>${btn('teams',s.team?'✓ Launch crew':'Teams','outline','title="Save this group as Launch crew"')+btn('empty','Clear','outline',!s.group.length?'disabled':'')+btn('party',icon('Check')+'Confirm','outline',!s.group.length?'disabled':'')}</div>
 <div class="slots">${Array.from({length:6},(_,j)=>s.group[j]===undefined?`<div>Slot ${j+1}<small>Available</small></div>`:btn('remove'+s.group[j],identity(s.group[j])+icon('X'),'filled','aria-label="Remove '+people[s.group[j]]+'"')).join('')}</div>
 <div class="row regbar"><h2>Agent Registry</h2><span class="fill"></span><small>${ids.length} ${ids.length===1?'agent':'agents'}</small></div>
 <div class="filters row"><label>${icon('MagnifyingGlass')}<input aria-label="Search agents" data-field="search" value="${esc(s.search)}" placeholder="Search agents by name or role…"></label>${btn('favorites',icon('Star')+pinned.size,'outline','aria-label="Show pinned agents" '+press(s.favorites||false))+btn('sort',({default:'Sort',az:'A–Z',party:'Party first'})[s.sort]+icon('CaretDown'),'outline')}<div class="seg">${['Simple','Detailed','List'].map(v=>btn('layout'+v,v,'',press(layout===v))).join('')}</div></div>
 <div class="cards ${layout}">${ids.map(i=>`<div class="profile">${tool('pin'+i,'Star','Pin '+people[i],pinned.has(i))}${btn('profile'+i,face(i),'portrait','aria-label="View '+people[i]+' profile"')}<div class="bio"><strong>${icon(symbols[i])}${people[i]}</strong><small>${(s.practice===i&&byAgent(i)?byAgent(i).role:roles[i])}</small>${layout==='Detailed'?'<small>Model · '+s.model+'</small>':''}</div><div class="row">${btn('add'+i,s.group.includes(i)?'− Remove':'+ Deploy','deploy',press(s.group.includes(i)))+tool('talk'+i,'ChatCircle','Chat with '+people[i])}</div></div>`).join('')||'<p>No matching agents. '+btn('showAll','Show all')+'</p>'}</div>`
}
function popover(){
 const k=s.pane;if(!k)return ''
 let title='',content=''
 if(k==='model'){
 title='Model & reasoning'
 content='<div class="seg">'+['Automatic','Low','Medium','High'].map(v=>btn('effort'+v,v,'',press(s.effort===v))).join('')+'</div>'+modelChoices(s.model)+btn('backup','Fallback · '+s.fallback+icon('CaretDown'),'item')+(s.backup?btn('swift',s.model==='Swift'?'Pro':'Swift','item')+btn('none','None','item'):'')+btn('save','Apply','action')
 }else if(k==='info'){
 const i=s.profile??(s.agent<0?0:s.agent)
 const r=byAgent(i),on=skillsOn.has(i);title='Agent settings';content='<div class="author">'+identity(i)+'</div>'+(r?btn('skillToggle',row(r.skill,'Practice skill')+'<span class="fill"></span><span>'+(on?'Enabled':'Enable')+'</span>','item',press(on))+(on?btn('tryAgent','Test this skill →','item'):''):'')+btn('talk'+i,'Message '+people[i],'item')+btn('model','Model · '+s.model,'item')+btn('access','Permissions · '+accessModes[grants[i].mode],'item')+btn('settings','Open Settings','item')
 }else if(k==='access'){
 title='Workspace access';content=['Ask for approval','Read only'].map((v,i)=>btn('policy'+i,v,'item',press(grants[currentId()].mode===i))).join('')+'<small>Practice only. No files or tools are connected.</small>'
 }else if(k==='clear'){title='Clear conversation?';content=btn('erase','Clear this sample chat','item')+btn('close','Cancel','item')}
 else if(k==='recipients'||k==='pick'){title='Choose a recipient';content=btn('party','Active party · '+s.group.length,'item')+people.map((n,i)=>btn('talk'+i,identity(i),'item')).join('')}
 else if(k==='bookmarks'){title='Bookmarks';content=bookmarks.map((m,i)=>btn('jump'+i,esc(m.text),'item')).join('')||'<p>Use the bookmark beside an answer to save it here.</p>'}
 else if(k==='examples'){title='Sample context';content=btn('brief','Use suggested task','item')+btn('price','Compare $80 and $120 a month','item')+btn('question','Plan a Friday report','item')}
 else {title='Quick Links';content=nav.filter(([n])=>n!=='workspace').map(([key,n])=>btn(key,n,'item')).join('')+btn('history','History','item')+(saved.length?btn('restore','Load Launch crew','item'):'')}
 return `<div class="backdrop"><div class="popup" role="dialog" aria-label="${title}"><div class="row"><strong>${title}</strong><span class="fill"></span>${tool('close','X','Close panel')}</div>${content}</div></div>`
}


 function field(k,label,v,hint){return `<label>${label}<input data-field="${k}" data-k="${k}" value="${esc(v)}" placeholder="${hint}" maxlength="76"></label>`}
// Practice settings live for this page only. No accounts, devices or files are connected.
const accessModes = ['Ask for approval','Read only']
const grants = people.map(() => ({mode:0, folder:0, web:false, files:true}))
const folders = ['Store reports','Supplier bids','Client proofs']
const practicePrefs = {mic:false, silence:true, noise:true, delivery:false, progress:true, reactions:true}
const templates = [
 ['Procurement analyst','Compare supplier bids and flag annual minimums.',0],
 ['Escalation lead','Group tickets by cause and draft the priority replies.',1],
 ['Campaign strategist','Draft a three-email series for our weekend sale.',2],
 ['Release engineer','Review checkout retries and prepare a regression plan.',3]
]
const pages = [
 ['appearance','Appearance','Eye'],
 ['behavior','Agent Behavior','Lightning'],
 ['permissions','Permissions','ShieldCheck'],
 ['voice','Voice','Headset'],
 ['telegramTab','Channels & Telegram','PaperPlaneTilt']
]
const currentId = () => s.profile ?? (s.agent >= 0 ? s.agent : 0)
const chooseOne = (prefix, options, value) =>
 '<div class="pick-list">'+options.map((text,i)=>btn(prefix+i,text,'pick-option',press(value===i))).join('')+'</div>'
function toggle(key,title,detail,on){
 return btn(key,row(title,detail)+'<span class="switch-track" aria-hidden="true"></span>',
  'pref-toggle','role="switch" aria-checked="'+on+'"')
}
function accessControls(item,prefix){
 return '<div class="scope-select"><strong>Project folder</strong>'+
  chooseOne(prefix+'folder',folders,item.folder)+
  '<strong>Workspace access</strong>'+chooseOne(prefix+'mode',accessModes,item.mode)+'</div>'+
  toggle(prefix+'files','Project files',item.files?folders[item.folder]+' · '+accessModes[item.mode]:'No project files shared',item.files)+
  toggle(prefix+'web','Web search','Look up public sources',item.web)
}
function settingsView(){
 const page=s.page||'appearance'
 const menu=pages.map(([key,title,symbol])=>
  btn(key,icon(symbol)+title,'pref-tab',press(page===key))).join('')
 const head=(title,sub)=>'<div class="pref-head"><h2>'+title+'</h2><small>'+sub+'</small></div>'
 const pref=(key,name,description)=>toggle('pref-'+key,name,description,practicePrefs[key])
 let body=''
 if(page==='appearance'){
  body=head('Appearance','Text size, colors and contrast')+
   '<div class="sample-text"><span>Aa</span>'+row('Agent Chat','Your morning stock check is ready.')+'</div>'+
   '<strong>Text size</strong><div class="pick-list">'+
   btn('medium','Default','pick-option',press(!s.large))+btn('large','Large','pick-option',press(s.large))+'</div>'+
   toggle('contrast','High contrast','Increase contrast on labels and borders',s.contrast)
 }else if(page==='behavior'){
  body=head('Agent Behavior','Availability and teamwork')+
   toggle('ready','Stay ready between tasks','Keep the sample workspace available',s.ready)+
   toggle('parallel','Parallel replies','Let the active party reply together',s.parallel)+
   '<div class="pref-note">'+icon('UsersThree')+(s.parallel?'Team replies together':'One agent replies at a time')+'</div>'
 }else if(page==='permissions'){
  const id=s.permit??0
  body=head('Agent permissions','Choose an agent and set access for this demo.')+
   '<div class="permit-agents">'+people.map((name,i)=>btn('permit-'+i,face(i)+name,'permit-agent',press(i===id))).join('')+'</div>'+
   accessControls(grants[id],'grant-')+
   btn('talk'+id,'Message '+people[id]+icon('CaretRight'),'primary-link')
 }else if(page==='voice'){
  body=head('Voice','Microphone and dictation')+
   pref('mic','Enable microphone','Simulate dictation in Agent Chat')+
   pref('noise','Noise suppression','Reduce background noise')+
   pref('silence','Stop after silence','End dictation after a pause')+
   '<div class="pref-note">'+icon('Headset')+'Sample audio only. Your microphone stays off.</div>'+
   (practicePrefs.mic?btn('dictate',icon('ChatCircle')+'Try a sample dictation','primary-link'):'')
 }else{
  body=head('Channels & Telegram','Connections and delivery')+
   '<div class="pref-note">'+icon('PaperPlaneTilt')+'Telegram · Practice channel</div>'+
   pref('delivery','Channel updates','Preview replies in a sample chat')+
   pref('progress','Show activity','Include agent progress')+
   pref('reactions','Reactions','Mark completed work')+
   (practicePrefs.delivery?'<div class="message-preview">'+face(0)+row('Mira'+(practicePrefs.reactions?' ✓':''),(practicePrefs.progress?'Checked inventory.csv · ':'')+'Three days of stock left.')+'</div>':'<small>No Telegram account is connected.</small>')
 }
 return '<div class="prefs-layout"><nav aria-label="Practice settings"><strong>Preferences</strong>'+menu+'</nav>'+
  '<div class="pref-content">'+body+'</div></div>'
}
function defaultHire(){
 return {page:0,id:0,model:0,files:true,web:false,mode:0,folder:1}
}
function recruitView(){
 const draft=s.hireDraft??=defaultHire()
 const stage=draft.page
 const labels=['Template','Profile','Tools','Review']
 const heading=['Choose a starting point','Name and role','Model and access','Review setup']
 const head='<div class="hire-progress">'+labels.map((label,i)=>
  '<span class="'+(stage===i?'current':stage>i?'past':'')+'">'+(stage>i?icon('Check'):'')+label+'</span>').join('')+'</div>'
 const footer=(key,title,prev)=>'<div class="hire-foot">'+
  (prev?btn(prev,icon('CaretLeft')+'Back','back-link'):'')+
  btn(key,title+icon('CaretRight'),'primary-link')+'</div>'
 let body
 if(s.hired){
  return '<div class="hire-result">'+face(draft.id)+'<h2>'+esc(s.name)+' joined the active party.</h2>'+
   '<p>'+esc(s.role)+'</p><small>Practice profile · '+people[draft.id]+'’s sample chat</small>'+
   footer('talk'+draft.id,'Open Agent Chat','new-hire')+'</div>'
 }
 if(stage===0){
  body='<small>Pick a specialist or build your own profile.</small>'+
   '<div class="template-list">'+templates.map(([title,desc,id])=>
    btn('template-'+id,face(id)+row(title,desc),'hire-tile')).join('')+'</div>'+
    btn('blank',icon('Plus')+'Start from scratch','blank-start')
 }else if(stage===1){
  body='<div class="pic-row">'+btn('picture',s.pic?face(draft.id):icon('Plus'),'add-pic','aria-label="Choose a portrait"')+
   '<div><strong>'+(s.pic?'Agent portrait':'Add a photo')+'</strong>'+
   '<div class="portrait-row">'+templates.map(([, ,i])=>btn('portrait-'+i,face(i),'',press(s.pic&&draft.id===i)+' aria-label="Use '+people[i]+' portrait"')).join('')+'</div></div></div>'+
   field('name','Name',s.name,'Mira')+field('role','What should this agent do?',s.role,'Compare supplier quotes')+
   footer('hire-tools','Model and access','new-hire')
 }else if(stage===2){
  body=chooseOne('hire-model',['Swift','Pro'],draft.model)+
   accessControls(draft,'hire-')+footer('review','Review agent','edit')
 }else{
  body='<div class="pic-row">'+face(draft.id)+row(esc(s.name),esc(s.role))+'</div>'+
   '<dl class="review-list">'+[
    ['Model',draft.model?'Pro':'Swift'],
    ['Folder',draft.files?folders[draft.folder]:'None'],
    ['Access',accessModes[draft.mode]],
    ['Web search',draft.web?'On':'Off'],
    ['Placement','Active party']
   ].map(([name,value])=>'<div><dt>'+name+'</dt><dd>'+value+'</dd></div>').join('')+'</dl>'+
   footer('hire','Recruit agent','hire-tools')
 }
 return head+'<div class="hire-panel"><h2>'+heading[stage]+'</h2>'+body+'</div>'
}
function panelAction(k,num){
 if(k==='permissions'||k==='voice'||k==='telegramTab'){
  s.page=k
  s.permit??=currentId()
  s.free=true
 }else if(k==='dictate'){
  choose(0)
  s.free=true
  s.draft=prompts[0]
 }else if(k.startsWith('pref-')){
  const key=k.slice(5)
  practicePrefs[key]=!practicePrefs[key]
 }else if(k.startsWith('permit-')){
  s.permit=num
 }else if(/^(grant|hire)-(mode|folder|web|files)/.test(k)){
  const item=k.startsWith('grant')?grants[s.permit??0]:s.hireDraft
  const key=k.split('-')[1].replace(/\d+$/,'')
  item[key]=Number.isFinite(num)?num:!item[key]
 }else if(k==='blank'||k.startsWith('template-')){
  const custom=k==='blank'
  const draft=s.hireDraft={...defaultHire(),id:custom?0:num,page:1}
  s.name=custom?'':people[draft.id]
  s.role=custom?'':templates[draft.id][1]
  s.pic=!custom
  step=custom?2:5
 }else if(k==='new-hire'){
  s.hired=false
  s.hireDraft=defaultHire()
  step=1
 }else if(k==='picture'||k.startsWith('portrait-')){
  if(k!=='picture')s.hireDraft.id=num
  s.pic=true
  advance('picture')
 }else if(k==='hire-tools'){
  if(!(s.name.trim()&&s.role.trim()&&s.pic)){
   tip.textContent='Choose a portrait, a name and a job.'
   return true
  }
  s.hireDraft.page=2
  step=6
 }else if(k.startsWith('hire-model')){
  s.hireDraft.model=num
 }else if(k==='review'){
  s.hireDraft.page=3
  step=7
 }else if(k==='edit'){
  s.hireDraft.page=1
  step=5
 }else if(k==='hire'){
  const {id,mode,folder,files,web,model}=s.hireDraft
  grants[id]={mode,folder,files,web}
  s.hired=true
  s.group=[id,...s.group.filter(n=>n!==id)]
  s.model=model?'Pro':'Swift'
  step=topics[idx].length
 }else return false
 remember()
 render()
 return true
}

 function panels(){
 switch(s.view){
 case 'history':return `<h2>Conversations</h2>${field('find','Search history',s.query,'Search by topic')+[['Supplier decision','Mira · Three annual quotes'],['Shipping response','Leo · Customer support'],['Launch copy','Iris · Waitlist']].map(([t,d],i)=>(t+d).toLowerCase().includes(s.query.toLowerCase())?btn(['thread','shipping','launch'][i],face(i)+'<span>'+t+'<small>'+d+'</small></span>','item'):'').join('')}${s.note?`<article>${s.note}${btn('resume','Continue in chat','action')}</article>`:''}`
 case 'hire':return recruitView()
 case 'agents':return registry()
 case 'calendar':return calendar()
 case 'settings':return settingsView()
 case 'plugins':return pluginsPanel()
 default:return chat()
 }}


const specialists=[{"actor":"Iris","role":"Content creator","skill":"Launch storyboard","tag":"storyboard","plugin":"Telegram","desc":"Turn an approved brief into three visual beats, one hook and one action.","titles":["Give Iris a storyboard skill","Direct a three-shot launch","Set a daily creative brief"],"q":"Read lamp-brief.md. Draft three shots for a fold-flat lamp. Waitlist only.","a":"### Launch storyboard\n**1 · Problem** A mug competes with a desk lamp for space.\n**2 · Reveal** Fold the lamp flat in one motion.\n**3 · Payoff** Set down the mug. Join the waitlist.","q2":"Try a shorter opening. What should stay out of this post?","a2":"**Hook** Can your lamp do this?\\n\\nStart on the fold. Leave out prices and ship dates. The brief only approves a waitlist.","q3":"Send the hook and shot order to my linked Telegram for review. No public post.","summary":"Iris · Lamp preview — Can your lamp do this? Fold, clear the desk, set down the mug. End with Join the waitlist. Awaiting review.","title":"Daily storyboard","task":"Read the newest approved brief. Send three shots and a waitlist hook to my Telegram. Skip repeats. Never publish.","day":11,"repeat":"Daily"},{"actor":"Leo","role":"Store manager","skill":"Stock cover","tag":"stock","plugin":"Telegram","desc":"Compare available units with daily demand and lead time. Flag shortfalls without buying.","titles":["Equip Leo for stock checks","Catch a stockout before delivery","Schedule a Monday stock alert"],"q":"Read stock.csv. Count paid reservations. Will the mugs last until delivery?","a":"### Mugs · stock alert\n16 on hand minus 4 reserved leaves **12 available**. At 4 per day that covers 3 days. Delivery takes 5 days. We need **8 more mugs**.","q2":"What if delivery slips by one day? Do not place any orders.","a2":"**Six days** at four mugs a day means 24 needed. With 12 available the new gap is **12 mugs**. Ask about a split shipment.","q3":"Send both gaps to my linked Telegram. Include the delivery assumption. No orders.","summary":"Leo · Mugs — 8 short at five days, 12 short if delivery slips to six. Ask the supplier about a split shipment. No order placed.","title":"Monday stock alert","task":"Read the latest stock.csv. Subtract reservations. Send shortages and lead times to my Telegram. No purchases.","day":11,"repeat":"Weekly"},{"actor":"Mira","role":"TikTok strategist","skill":"Hook comparison","tag":"hook","plugin":"Browser","desc":"Compare three-second hold for two matched TikTok clips. Save the stronger opening for review.","titles":["Prepare Mira for TikTok research","Run a TikTok hook test","Set a Friday TikTok review"],"q":"Check my linked TikTok analytics. Compare clutter vs clean at 3 seconds for the desk reset.","a":"### Hook test · 1,000 starts each\nClutter kept **640 viewers**. Clean kept **760**. Three-second hold rose from 64% to 76%. The clean opening leads by **12 points**.","q2":"Which cut should we try next? Keep one variable and draft the caption.","a2":"Use **clean-desk.mp4**. Change only the first two seconds. Keep the music and ending fixed. Caption: A clear desk in fifteen seconds.","q3":"Post approved clean-desk.mp4 to the test account. Send a receipt to my linked Telegram.","summary":"Mira · Test account — Posted clean-desk.mp4. Caption “A clear desk in fifteen seconds.” Compare three-second hold after 1,000 starts.","title":"Friday hook review","task":"Check linked TikTok analytics. Compare matched hooks at 3 seconds. Send my Telegram a draft. Approval before posting.","day":15,"repeat":"Weekly"},{"actor":"Finn","role":"Video optimizer","skill":"Retention audit","tag":"retention","plugin":"Browser","desc":"Match a retention drop to the edit timeline. Recommend one cut and define a control.","titles":["Set up a retention audit","Turn a viewer drop into an edit","Plan a monthly video audit"],"q":"Review desk-tour.csv and the timeline. Where do viewers leave? Give one edit.","a":"### Desk tour · retention\n90% at 0:03 falls to 51% at 0:12. The **39 point drop** overlaps a logo at 0:04–0:11. Test a shorter logo over the first desk shot.","q2":"Version B keeps 63% at twelve seconds. How much did that improve?","a2":"At 0:12 the new cut holds **12 percentage points** more than the original 51%. Match audience and traffic source before drawing a conclusion.","q3":"Send the timecode, change and metric to my linked Telegram. Keep the original.","summary":"Finn · Edit note — Trim the logo at 0:04–0:11. Retention at 0:12 rose from 51% to 63%. Check the traffic mix. Preserve the original.","title":"Monthly edit audit","task":"Review the latest retention export and timeline. Send one cut, timecode and metric to my Telegram. Keep originals.","day":1,"repeat":"Monthly"}]
const byAgent=i=>specialists.find(r=>r.actor===people[i])
const sampleToday='2027-01-01',dayNames=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'],two=n=>String(n).padStart(2,'0')
const dateOf=k=>new Date(k+'T12:00:00'),dayKey=d=>d.getFullYear()+'-'+two(d.getMonth()+1)+'-'+two(d.getDate())
function shiftDay(key,n){const d=dateOf(key);d.setDate(d.getDate()+n);return dayKey(d)}
function pretty(key){return dateOf(key).toLocaleDateString('en-US',{weekday:'short',month:'short',day:'numeric'})}
function clockText(t){return (+t.slice(0,2)%12||12)+t.slice(2)+(t<'12'?' AM':' PM')}
function applies(j,key){
 if(key<sampleToday||key<j.date)return false
 const d=dateOf(key),w=d.getDay()
 return j.repeat==='Once'?j.dates.includes(key):j.repeat==='Weekly'?j.days.includes(w):j.repeat==='Monthly'?key.slice(-2)===j.date.slice(-2):j.repeat==='Weekdays'?w>0&&w<6:j.repeat==='Weekends'?w===6||w===0:true
}
const options=(a,v)=>a.map(n=>'<option '+(n===v?'selected':'')+'>'+esc(n)+'</option>').join('')
// The guided calendar uses the same form, recurrence rules and in-memory jobs
// as manual practice. A null step means the visitor owns the workspace.
const weekendJob={title:'Weekend inbox',task:'Find delayed orders and draft replies. Leave them for my review.',repeat:'Weekends'}
const weekendSteps=[
 ['calDay2027-01-09','Start on Saturday, January 9.'],
 ['agent','Choose who will handle the inbox.'],
 ['calPickLeo','Assign Leo from customer support.'],
 ['title','Name the task.',weekendJob.title],
 ['task','Describe the work and who approves it.',weekendJob.task],
 ['repeat','Make the task repeat.'],
 ['calPickWeekends','Choose Saturdays and Sundays.'],
 ['hour','Set the start time to 8 AM.','08:00'],
 ['schedule','Check the next runs and schedule the task.']
]
let guideAt=calendarOnly?0:null,exampleRun
const takeOver=q('[data-take-over]')
let cal,drag,runId=3
let runs=[['2027-01-05','10:00',2,'Shot list'],['2027-01-13','14:00',1,'Stock check'],['2027-01-21','11:00',3,'Edit audit']].map(([date,hour,agent,title],i)=>({id:i+1,title,hour,agent,task:byAgent(agent).task,date,dates:[date],repeat:'Once',days:[dateOf(date).getDay()]}))
function openCalendar(agent,example){
 cal={anchor:'2027-01-15',view:'Month',filter:'All agents',agent:agent<0?0:agent,example,selected:[],multi:false,form:null,notice:''}
 s.view='calendar'
}
function startJob(keys,hour){
 const dates=keys.slice().sort(),date=dates[0]
 const guided=calendarOnly&&guideAt!==null
 let preset=cal.example?byAgent(cal.agent):null
 if(guided)preset={title:'',task:'',repeat:'Once'}
 else if(calendarOnly)preset=[0,6].includes(dateOf(date).getDay())
  ? weekendJob
  : {title:'Morning sales and delivery brief',task:'Check sales against incoming deliveries. Flag products likely to sell out before the next shipment.',repeat:'Weekdays'}
 cal.form={
  date,dates,days:[...new Set(dates.map(d=>dateOf(d).getDay()))],
  hour:hour||(calendarOnly&&!guided?'08:00':'09:00'),agent:cal.agent,
  title:preset?.title??'Weekly quote review',
  task:preset?.task??'Compare supplier quotes. Include setup fees and report the best annual price.',
  repeat:dates.length>1?'Once':preset?.repeat||'Weekly'
 }
 cal.notice='';step=5
}
function nextRuns(j){
 let times=[]
 for(let n=0;n<380&&times.length<3;n++){
  const key=shiftDay(j.date,n)
  if(!applies(j,key))continue
  times.push(pretty(key)+' · '+clockText(j.hour))
 }
 return times
}
// A browser's native select popup cannot be opened by the animated cursor.
// Mirror its real options for these two steps and feed clicks back to the select.
function calendarChoices(field,values){
 if(cal.menu!==field)return ''
 return '<div class="cal-choices" role="group" aria-label="Choose '+field+'">'+values.map((value,i)=>
  btn('calPick'+value,(field==='agent'?face(i):'')+esc(value),'',press(field==='agent'?cal.form.agent===i:cal.form.repeat===value))
 ).join('')+'</div>'
}
function schedulePanel(){
 const j=cal.form
 if(!j)return ''
 const batch=j.dates.length>1, reps=batch?['Once','Weekly']:['Once','Daily','Weekdays','Weekends','Weekly','Monthly']
 return `<div class="backdrop booking"><div class="popup" role="dialog" aria-label="Schedule an agent">
 <div class="row"><strong>${j.id?'Edit schedule':'Schedule an agent'}</strong><span class="fill"></span>${tool('calClose','X','Close schedule')}</div>
 <div class="job-fields"><label>Agent<div class="row">${face(j.agent)}<select data-job="agent">${options(people,people[j.agent])}</select></div></label>
 <label>Title<input data-job="title" value="${esc(j.title)}" maxlength="64"></label>${calendarChoices('agent',people)}</div>
 <label>Task<textarea data-job="task" maxlength="500">${esc(j.task)}</textarea></label>
 <div class="timing"><label>Repeat<select data-job="repeat">${options(reps,j.repeat)}</select></label>
 ${batch?'<label>Selected days<small>'+j.dates.map(d=>pretty(d)).join(' · ')+'</small></label>':!['Daily','Weekdays','Weekends'].includes(j.repeat)?'<label>'+(j.repeat==='Weekly'?'Pick weekday':j.repeat==='Monthly'?'Day of month':'Date')+'<input type="date" data-job="date" min="'+sampleToday+'" value="'+j.date+'"></label>':''}
 <label>Time<input data-job="hour" type="time" value="${j.hour}"></label>${calendarChoices('repeat',reps)}</div>
 <small class="zone">America/New York · Practice only</small>
 <div class="upcoming" aria-live="polite"></div>
 <div class="row">${j.id?btn('calDelete','Remove','outline'):''}<span class="fill"></span>${btn('calClose','Close','outline')+btn('schedule',j.id?'Save changes':'Schedule','action')}</div>
 </div></div>`
}
function syncRuns(){
 const j=cal?.form,up=q('.upcoming',pane)
 if(!up||!j)return
 const valid=!!(j.date&&j.date>=sampleToday&&j.hour&&j.task.trim().length>=5)
 find('schedule').disabled=!valid
 if(calendarOnly&&guideAt!==null&&!valid){
  up.textContent='Add a task to preview upcoming runs.'
  return
 }
 up.innerHTML=valid?'<strong>Next runs</strong><div>'+nextRuns(j).join(' &nbsp; · &nbsp; ')+'</div>':'Choose a valid day, time and task of at least five characters.'
}
function calendar(){
 const c=cal,m=c.view==='Month',at=dateOf(c.anchor),month=at.getMonth(),first=new Date(at.getFullYear(),month,1,12),start=dayKey(new Date(at.getFullYear(),month,1-first.getDay(),12))
 const title=m?at.toLocaleDateString('en-US',{month:'long',year:'numeric'}):pretty(c.anchor)
 const events=(key,h)=>runs.filter(j=>(c.filter==='All agents'||people[j.agent]===c.filter)&&applies(j,key)&&(!h||j.hour.slice(0,2)===h)).map(j=>{
  const time=clockText(j.hour),title=j.title||'Agent task'
  const accessible=esc(people[j.agent]+' · '+title+' · '+pretty(key)+' · '+time)
  const featured=calendarOnly&&j===exampleRun
  const summary=featured?time.replace(':00','')+'<span class="owner"> · '+people[j.agent]+'</span>':time+' '+esc(title)
  return btn('calEdit'+j.id,face(j.agent)+'<span>'+summary+'</span>',featured?'event weekend-run':'event','title="'+accessible+'" aria-label="'+accessible+'"')
 }).join('')
 const grid=m?`<div class="month-grid">${dayNames.map(n=>'<small>'+n+'</small>').join('')}${Array.from({length:42},(_,i)=>{
 const key=shiftDay(start,i),d=dateOf(key)
 return `<div class="date ${d.getMonth()!==month?'other':''} ${key===sampleToday?'today':''} ${c.selected.includes(key)?'marked':''}" data-date="${key}">${btn(key==='2027-01-15'?'friday':'calDay'+key,d.getDate(),'date-hit','aria-label="Schedule on '+pretty(key)+'" '+(key<sampleToday?'disabled':''))}${events(key)}</div>`
 }).join('')}</div>`:`<div class="hours">${Array.from({length:c.view==='Day'?24:12},(_,i)=>{const h=two(i+(c.view==='Day'?0:7)),t=h+':00';return '<div>'+btn('calHour'+h,clockText(t)+' ＋')+events(c.anchor,h)+'</div>'}).join('')}</div>`
 return `<div class="calhead row"><div>${icon('CalendarBlank')}</div><div><strong>Agent calendar</strong><small>America/New York</small></div><span class="fill"></span><select aria-label="Filter by agent" data-owner-filter>${options(['All agents',...people],c.filter)}</select><div class="seg">${['Month','Day','12 hours'].map(v=>btn('calView'+v,v,'',press(c.view===v))).join('')}</div>${btn('calNew','+ Schedule'+(c.selected.length?' ('+c.selected.length+')':' task'),'outline')}</div>
 <div class="calnav row">${tool('calPrev','CaretLeft','Previous calendar period')+btn('calToday','Today','outline')+tool('calNext','CaretRight','Next calendar period')}<strong>${title}</strong><span class="fill"></span>${m?btn('calMulti',c.multi?'Exit selection':'Select days','outline',press(c.multi)):''}</div>
 ${c.notice?'<div class="notice" role="status">'+esc(c.notice)+'</div>':''}${grid}${schedulePanel()}`
}
function calAction(k){
 const c=cal
 if(k.startsWith('calPick')&&c.menu){
  const field=q('[data-job="'+c.menu+'"]',pane)
  c.menu=null
  field.value=k.slice(7)
  field.dispatchEvent(new Event('change',{bubbles:true}))
  return true
 }
 c.menu=null
 if(k==='friday'||k.startsWith('calDay')){
  const key=k==='friday'?'2027-01-15':k.slice(6)
  c.anchor=key
  if(c.multi)c.selected=c.selected.includes(key)?c.selected.filter(x=>x!==key):[...c.selected,key]
  else startJob([key])
 }else if(k==='calClose'){c.form=null;step=4}
 else if(k==='calNew')startJob(c.selected.length?c.selected:[c.anchor])
 else if(k==='calMulti'){c.multi=!c.multi;c.selected=[];c.notice=''}
 else if(k==='calToday')c.anchor=sampleToday
 else if(k==='calPrev'||k==='calNext'){
  const d=dateOf(c.anchor),n=k==='calNext'?1:-1
  if(c.view==='Month')d.setMonth(d.getMonth()+n,1);else d.setDate(d.getDate()+n)
  c.anchor=dayKey(d)<sampleToday?sampleToday:dayKey(d)
  c.notice='';c.selected=[]
 }else if(k.startsWith('calView')){c.view=k.slice(7);c.multi=false;c.selected=[];c.notice=''}
 else if(k.startsWith('calHour'))startJob([c.anchor],k.slice(7)+':00')
 else if(k.startsWith('calEdit')){c.form={...runs.find(j=>j.id===+k.slice(7))};step=5}
 else if(k==='calDelete'||k==='schedule'){
  const j=c.form
  if(!j)return
  if(j.id)runs=runs.filter(a=>a.id!==j.id)
  if(k!=='calDelete'){
   c.anchor=j.date;c.agent=j.agent;c.filter=people[j.agent];c.view='Month'
   const copy=runs.find(a=>['agent','title','task','hour','repeat'].every(v=>a[v]===j[v])&&nextRuns(a).join()===nextRuns(j).join())
   if(!copy){
    const savedRun={...j,id:j.id||++runId}
    runs.push(savedRun)
    if(calendarOnly&&guideAt!==null)exampleRun=savedRun
   }
   c.notice=(copy?'Already scheduled':'Task scheduled')+' · '+people[j.agent]+' · '+j.repeat+' · '+clockText(j.hour)+'  /  Practice only'
   if(calendarOnly&&guideAt!==null)c.notice='Weekend inbox · Leo · Sat & Sun at 8 AM · Practice only'
   step=6
  }else {c.notice='Schedule removed';step=4}
  c.form=null;c.selected=[];c.multi=false
 }else return false
 render();return true
}
pane.addEventListener('change',e=>{
 const el=e.target,j=cal?.form,k=el.dataset.job
 if(el.hasAttribute('data-owner-filter')){cal.filter=el.value;cal.agent=Math.max(0,people.indexOf(el.value));cal.example=el.value!=='All agents';render();return}
 if(!k||!j)return
 if(k==='agent'){const old=byAgent(j.agent),n=byAgent(people.indexOf(el.value));if(n&&(j.task===old?.task||j.title==='Weekly quote review'&&j.task.startsWith('Compare supplier quotes.'))){j.task=n.task;j.title=n.title;if(j.dates.length===1)j.repeat=n.repeat}j.agent=people.indexOf(el.value);render()}
 else if(k==='repeat'){j.repeat=el.value;render()}
})
pane.addEventListener('input',e=>{
 const el=e.target,j=cal?.form,k=el.dataset.job
 if(!j||!['title','task','date','hour'].includes(k))return
 j[k]=el.value
 if(k==='date'&&j.date){j.dates=[j.date];j.days=[dateOf(j.date).getDay()]}
 syncRuns()
})
pane.addEventListener('pointerdown',e=>{
 const key=e.target.closest('.date-hit:not(:disabled)')?.parentElement.dataset.date
 if(key&&e.button===0)drag={key,from:cal.selected.slice(),id:e.pointerId}
})
pane.addEventListener('pointermove',e=>{
 if(!drag||drag.id!==e.pointerId||s.view!=='calendar')return
 const key=root.elementFromPoint(e.clientX,e.clientY)?.closest('[data-date]')?.dataset.date
 if(!key||key<sampleToday||key===drag.key&&!drag.moved)return
 drag.moved=true
 const [lo,hi]=[key,drag.key].sort()
 cal.selected=[...new Set([...drag.from,...[...pane.querySelectorAll('[data-date]')].filter(n=>n.dataset.date>=lo&&n.dataset.date<=hi).map(n=>n.dataset.date)])].sort()
 pane.querySelectorAll('[data-date]').forEach(n=>n.classList.toggle('marked',cal.selected.includes(n.dataset.date)))
})
function dropDays(e){
 if(!drag||drag.id!==e.pointerId)return
 const moved=drag.moved;drag=null
 if(moved&&s.view==='calendar'){cal.multi=true;render()}
}
window.addEventListener('pointerup',dropDays,true)
window.addEventListener('pointercancel',dropDays,true)


const catalog=[
 ['telegram','Telegram','Channel','Link a bot and approve the receiving chat before sending an update.'],
 ['browser','Browser','Tool','Review authorized web pages. Sign in separately. Publishing requires a supported integration and account permission.'],
 ['openai','OpenAI','Provider','Connect a provider account, then select an available model in Agent Chat.'],
 ['codex','Codex','Coding','Check Codex availability and authentication in your environment before assigning code work.'],
 ['imessage','iMessage','Channel','Requires a compatible Mac setup and Messages permissions. Availability varies by installation.'],
 ['anthropic','Anthropic','Provider','Use a configured Anthropic account to choose an available Claude model.'],
 ['google','Google','Provider','Choose an available Gemini model after connecting your account.'],
 ['elevenlabs','ElevenLabs','Voice','Prepare speech with an authorized voice and a connected account.'],
 ['openrouter','OpenRouter','Provider','Connect an account to access its available model catalog.'],
 ['githubcopilot','GitHub Copilot','Coding','Sign in with a supported GitHub account and plan.'],
 ['deepgram','Deepgram','Voice','Transcribe audio with your configured provider.'],
 ['huggingface','Hugging Face','Provider','Use the models enabled for your account.'],
 ['ollama','Ollama','Local','Run a downloaded model through your local service.'],
 ['lmstudio','LM Studio','Local','Choose a model served by your local desktop installation.'],
 ['cloudflare','Cloudflare','Provider','Check your account and model access before running inference.'],
 ['nvidia','NVIDIA','Provider','Use the models available through your configured service.'],
 ['mistral','Mistral','Provider','Connect a model with the features needed for your task.'],
 ['minimax','MiniMax','Provider','Check account availability before selecting a model.'],
 ['alibaba','Alibaba','Provider','Choose a supported model with your connected provider.'],
 ['x','X','Social','Check connected account permissions before taking any public action.']
]
let enabledPlugins=new Set(['telegram','openai']),skillsOn=new Set()
function pluginsPanel(){
 const all=s.catalog?[catalog[1],['calendar','Calendar','Example','Review the publisher, scope and dependencies before installing.']]:catalog
 return `<div class="row"><h2>Plugin library</h2><small>${enabledPlugins.size} enabled in practice</small></div>
 <div class="plughead"><div class="seg">${btn('plugins','Registry','',press(!s.catalog))+btn('catalog','ClawHub','',press(!!s.catalog))}</div>
 ${field(s.catalog?'browse':'filter','',s.filter,s.catalog?'Search sample packages':'Filter plugins by name or type')}</div>
 <small class="hint">Sample catalog · Availability varies by device and account.</small>
 ${all.filter(a=>a.slice(1,3).join(' ').toLowerCase().includes(s.filter.trim().toLowerCase())).map(([id,name,type,description])=>{
 const open=s.inspect===id,on=enabledPlugins.has(id)
 const key=s.catalog?id==='browser'?'details':'cal':id==='telegram'?'inspect':'plug-'+id
 return `<div class="pitem"><div class="row">${id==='calendar'?icon('CalendarBlank'):'<img src="'+script.dataset['plug'+id]+'" alt="">'}<div><strong>${name}</strong><small>${type}${s.catalog?' · Sample package':on?' · Enabled':' · Inactive'}</small></div><span class="fill"></span>${s.catalog?'':btn('power-'+id,on?'Stop':'Start','outline',press(on))}${btn(key,open?'Close':s.catalog?'Inspect':'Manage','outline','aria-expanded="'+open+'"')}</div>
 ${open?'<p>'+description+'</p><small>Practice only. No connection or account changes.</small>':''}</div>`
 }).join('')||'<p>No matches. '+btn('clearFilter','Clear search','outline')+'</p>'}`
}
function plugAction(k){
 if(k==='catalog'){s.catalog=true;s.filter='';s.inspect='';step=4}
 else if(k==='clearFilter')s.filter=''
 else if(k.startsWith('power-')){
  const id=k.slice(6);enabledPlugins.has(id)?enabledPlugins.delete(id):enabledPlugins.add(id);s.inspect=id
 }else if(k==='inspect'||k==='details'||k==='cal'||k.startsWith('plug-')){
  const id=({inspect:'telegram',details:'browser',cal:'calendar'})[k]||k.slice(5)
  s.inspect=s.inspect===id?'':id;advance(k)
 }else return false
 render();return true
}
function practiceAnswer(m,i){
 const r=byAgent(i)
 if(!r||!(s.practice===i||skillsOn.has(i)))return null
 let text
 if(m===r.q||m===r.q2||m===r.q3)text=m===r.q?r.a:m===r.q2?r.a2:r.summary
 else if(i===0&&/hook|tiktok|clip/i.test(m))text=/caption|cut|next/i.test(m)?r.a2:r.a
 else if(i===1&&/stock|mugs?|delivery/i.test(m))text=/six|slip|late/i.test(m)?r.a2:r.a
 else if(i===2&&/lamp|storyboard|shot/i.test(m))text=/shorter|opening/i.test(m)?r.a2:r.a
 else if(i===3&&/video|logo|retention/i.test(m))text=/63|improve/i.test(m)?r.a2:r.a
 if(!text)return null
 return {kind:m===r.q3?'receipt':m===r.q2?'revision':'mission',text:text.replaceAll('**','').replace('### ','').replaceAll('\\n','\n'),actions:['Read the sample brief',r.skill,m===r.q3?'Simulated a Telegram update':'Prepared the result for review']}
}
function practiceChip(last){
 const r=byAgent(s.agent)
 if(!r||s.practice!==s.agent||work)return ''
 if(!last)return btn('mission',icon('FileText')+' Use sample task','suggest')
 return '<div class="row">'+(last.kind==='mission'?btn('revise','Ask a follow-up','suggest'):last.kind==='revision'?btn('receipt','Try a sample handoff','suggest'):'')+btn('plan',icon('CalendarBlank')+' Schedule this task','suggest')+'</div>'
}
function specialistContext(){
 return s.practice>=0&&((s.view==='chat'&&s.agent===s.practice)||s.view==='calendar'&&cal?.example&&cal.agent===s.practice)?byAgent(s.practice):null
}
function replayRole(){
 const r=specialistContext()
 if(!r)return false
 tour.dispatchEvent(new CustomEvent('practice-role',{detail:{index:specialists.indexOf(r),part:s.view==='calendar'?4:s.pane==='info'?2:3}}))
 return true
}

tour.addEventListener('practice-role',e=>{
 if(calendarOnly)return
 const r=specialists[e.detail.index]
 if(!r)return

 const id=people.indexOf(r.actor)
 stop();reset(0,true);choose(id);resumeGuide()
 s.practice=id;s.free=true;s.profile=id;if(e.detail.part===2)skillsOn.delete(id)
 if(e.detail.part===2)s.pane='info'
 else if(e.detail.part===4){enter('monitor');openCalendar(id,true);cal.anchor='2027-01-'+two(r.day);startJob([cal.anchor])}
 else s.draft=r.q
 render();position()
 requestAnimationFrame(()=>box.scrollIntoView({block:'center',behavior:reduced.matches?'instant':'smooth'}))
})


function persist(){
 if(s.view==='chat')archive.set(channel(),{draft:s.draft,log:s.log})
}
function finishWork(){
 if(!work)return
 clearTimeout(timeout)
 for(const m of work.items)if(m.busy){m.busy=false;m.stopped=true;m.text=m.text||'Response stopped.';m.actions=['Stopped by you']}
 work=null
}
function reset(i,manual=false){
 finishWork();idx=i;step=0;archive.clear();s=state()
 if(calendarOnly){s.agent=0;s.free=true;openCalendar(0,false)}
 if(i===4||i===8||i===2)enter(({4:'recruit',8:'settings',2:'history'})[i])
 if(i===3)s.agent=0
 if(i===5){s.group=[];team=[]}
 if(manual)stop()
 render()
}
function go(i){rows[i].open=true;reset(i);position()}
function remember(){for(const k of Object.keys(prefs))prefs[k]=s.original?.[k]??s[k];team=[...s.group]}
function choose(i){
 const pending=s.agent===-1?s.draft:''
 finishWork();persist()
 if(pending)archive.delete('-1')
 s.agent=i;s.view='chat';s.pane='';s.profile=null
 const old=archive.get(channel())
 s.log=old?.log||[];s.draft=pending||old?.draft||''
}
function changeTopic(i,at){s.free=false;idx=i;step=at;rows[i].open=true;q('[data-now]').textContent=rows[i].dataset.alt}
function resumeGuide(){
 const id=s.agent,last=s.log.at(-1)
 const topic=id===-3?7:id===-2?5:id===3?1:id===1?6:0
 changeTopic(topic,id===-1?0:id===-2?6:s.draft?2:1)
 if(id===2||id===4||id===s.practice){s.free=true;return}
 if(!last||s.draft||id===-2)return
 if(last.stopped){s.free=true;return}
 if((topic===0&&last.kind==='quote')||(topic===1&&last.kind==='code'))step=last.open?5:last.expanded?4:3
 else if(topic===6&&last.kind==='price'||topic===7&&last.kind==='schedule')step=3
 else s.free=true
}
function enter(k){
 if(calendarOnly)return
 finishWork();persist();s.pane='';s.profile=null
 const destinations={history:[2,'history'],recruit:[4,'hire'],agents:[5,'agents'],monitor:[7,'calendar'],settings:[8,'settings'],plugins:[9,'plugins']}
 if(k==='workspace'||k==='help'){
  const i=k==='help'?-3:s.agent===-3||s.agent===-2&&!s.group.length?-1:s.agent
  choose(i)
  resumeGuide()
 }else{
  const [i,v]=destinations[k];changeTopic(i,k==='monitor'?4:1);s.view=v
  if(k==='monitor')openCalendar(s.agent,s.practice===s.agent);if(k==='recruit')Object.assign(s,{hired:false,hireDraft:defaultHire(),pic:false,name:'',role:''})
  if(k==='settings'){s.page='appearance';s.permit=currentId()}
  if(k==='history')Object.assign(s,{query:'',note:''})
  if(k==='plugins')Object.assign(s,{catalog:false,filter:'',inspect:''})
  if(k==='agents'){s.search='';s.favorites=false;s.team=!!saved.length&&saved.join()===s.group.join();teamStep()}
 }
}
function teamStep(){const i=[0,1,3].findIndex(n=>!s.group.includes(n));step=i===-1?(s.team?5:4):i+1}
function advance(k){if(k===active()?.[0])step++}
function promptFor(i){return [prompts[0],prompts[6],'Write a preview for a fold-flat lamp. Invite readers to join the waitlist.',prompts[1],'Plan a handoff for a desk lamp launch.',prompts[0]][i]||prompts[i===-3?7:0]}
function answer(m,i){const custom=practiceAnswer(m,i);if(custom)return custom
 const costs=Array.from(m.replace(/(\d),(\d{3})/g,'$1$2').matchAll(/\$\s*(\d+(?:\.\d+)?)/g),r=>Number(r[1]))
 let text,kind='chat',actions=['Read the request','Prepared the response']
 const price=[...s.log].reverse().find(a=>a.kind==='price')
 const money=v=>'$'+v.toLocaleString('en-US',{maximumFractionDigits:2})
 if(m===prompts[0]||/cedar/i.test(m)&&/oak/i.test(m)){
  text=[replies[0],'Cedar saves $240 over Elm. I’d send the customer a one-year quote with setup included.','Suggested headline — Save $240 in year one with Cedar.','All three totals check out. Oak’s setup fee puts it $120 above Cedar.','Choose Cedar, then confirm the annual rate with the supplier before signing.','First year totals — Cedar $1,200, Oak $1,320, Elm $1,440.'][i]||replies[0]
  actions=['Read the three quotes','Multiplied monthly rates by 12','Included Oak’s $180 setup fee'];kind='quote'
 }else if(costs.length===2){
  const diff=Math.round(Math.abs(costs[0]-costs[1])*100)/100
  return {kind:'price',diff,text:diff?money(Math.min(...costs))+' is cheaper by '+money(diff)+' a month.':'Both plans cost the same.',actions:['Read both rates','Compared monthly prices']}
 }else if(price&&/annual|year|12 months/i.test(m)){
  text='Over a year you would save '+money(price.diff*12)+' at those monthly rates.';actions=['Reused the last two prices','Multiplied the monthly difference by 12']
 }else if(/schedul|friday|weekly|every (day|week)/i.test(m)){text=replies[7];kind='schedule';actions=['Checked calendar options','Found the weekly repeat setting']}
 else if(i===3||/search|bug|code/i.test(m)){text=replies[1];kind='code';actions=['Reproduced the failed search','Trimmed the query and normalized case','Passed whitespace and mixed-case tests']}
 else if(i===2){text='A little more room to think. See our fold-flat lamp turn a crowded desk into a clear workspace. Join the preview waitlist.';actions=['Read the creative brief','Drafted one call to action']}
 else if(i===4){text='Start with Mira’s cost comparison. Have Leo check stock before Iris drafts a launch post. Keep the final version for approval.'}
 else if(/hello|^hi\b/i.test(m))text='Hi! Try comparing two monthly prices, or ask how to schedule a weekly report.'
 else text='I can practice price comparisons, a search fix or a weekly schedule here. Try “Compare $80 and $120 a month.”'
 return {text,kind,actions}
}
function send(){
 if(s.agent===-1){s.pane='recipients';render();return}
 const text=s.draft.trim();if(!text||work){if(!work)q('textarea',pane)?.focus({preventScroll:true});return}
 const list=s.agent===-2?s.group:[s.agent]
 if(!list.length){enter('agents');render();return}
 const items=list.map((agent,i)=>{
  const a=answer(text,agent)
  return {...a,agent,prompt:i?'':text,final:a.text,text:'',status:'Thinking…',busy:true,seconds:0}
 })
 s.log.push(...items);s.draft='';s.pane=''
 advance('send')
 const last=items.at(-1)
 if((idx===0&&last.kind!=='quote')||(idx===1&&last.kind!=='code')||(idx===6&&last.kind!=='price')||(idx===7&&last.kind!=='schedule'))step=topics[idx].length
 if(s.agent===-2)step=topics[idx].length
 const stamp=performance.now()
 work={items};render()
 const thread=q('.thread',pane),nodes=[...pane.querySelectorAll('.turn')].slice(-items.length)
 const follow=()=>thread.scrollHeight-thread.clientHeight-thread.scrollTop<24
 const tick=()=>{
  const elapsed=performance.now()-stamp
  const stick=follow()
  let done=true
  for(const [j,m] of items.entries()){
   const t=reduced.matches?1e6:elapsed-(s.parallel?0:j*2850)
   const n=Math.max(0,Math.floor((t-970)/12))
   m.status=t<0?'Queued':t<300?'Thinking…':t<660?m.actions[0]:t<970?m.actions.at(-1):'Writing…'
   m.text=m.final.slice(0,n)
   m.busy=n<m.final.length
   m.seconds=Math.ceil((970+12*m.final.length)/1000)
   if(m.busy)done=false
   const node=nodes[j]
   q('.working span',node).textContent=m.busy?m.status:'Worked for '+m.seconds+'s'
   q('.reply',node).textContent=m.text
  }
  if(stick)thread.scrollTop=thread.scrollHeight
  if(done){
   const y=thread.scrollTop,focused=root.activeElement?.matches('textarea')
   work=null;render()
   if(!stick)q('.thread',pane).scrollTop=y
   if(focused){const t=q('textarea',pane);t.focus({preventScroll:true});t.setSelectionRange(t.value.length,t.value.length)}
  }else timeout=setTimeout(tick,28)
 }
 tick()
}
function act(k,bot=false,el=find(k)){
 if(!bot)stop()
 if(work&&k!=='stop'&&k!=='enlarge')finishWork()
 if(s.original&&nav.some(([key])=>key===k)){Object.assign(s,s.original);s.original=null}
 const i=keys.indexOf(k),num=Number(k.match(/\d+$/)?.[0])
 const clicked=active()?.[0]===k
 if((s.view==='settings'||s.view==='hire')&&panelAction(k,num))return
 if(s.view==='calendar'&&calAction(k))return
 if(s.view==='plugins'&&plugAction(k))return
 if(k==='skillToggle'){
  const agent=s.profile??(s.agent<0?0:s.agent)
  if(skillsOn.has(agent))skillsOn.delete(agent);else skillsOn.add(agent)
  render();return
 }
 if(k==='tryAgent'){
  const id=s.profile??(s.agent<0?0:s.agent);choose(id);resumeGuide();s.practice=id;s.free=true;s.draft=byAgent(id).q;render();return
 }
 if(k==='mission'||k==='revise'||k==='receipt'){
  const r=byAgent(s.agent);s.draft=k==='mission'?r.q:k==='revise'?r.q2:r.q3;render();return
 }
 if(k==='plan'){
  const r=byAgent(s.agent);enter('monitor');cal.anchor='2027-01-'+two(r.day);startJob([cal.anchor]);render();return
 }
 if(k==='stop'){finishWork();s.free=true}
 else if(k==='enlarge'){modal.open?modal.close():expand();return}
 else if(k==='send'){send();return}
 else if(k==='brief'||k==='follow'||k==='question'||k==='price'){
  const msg=k==='follow'?'How much would that save in a year?':k==='question'?prompts[7]:k==='price'?'Compare $80 and $120 a month.':promptFor(s.agent)
  s.pane=''
  if(s.agent===-1){choose(0);resumeGuide()}
  s.draft=msg;if(['brief','follow'].includes(active()?.[0]))step++
  render();return
 }else if(k==='model'){
  if(s.view!=='chat')choose(s.profile??0)
  if(!clicked)changeTopic(3,0)
  s.original={model:s.model,fallback:s.fallback,effort:s.effort};s.pane='model';s.backup=false;advance(k)
 }else if(k==='primary'||k==='pro'){s.model=k==='pro'?'Pro':'Swift';if(s.fallback===s.model)s.fallback='None';step=2}
 else if(k==='backup'){s.backup=!s.backup;step=s.backup?3:2}
 else if(k==='swift'||k==='none'){s.fallback=k==='none'?'None':s.model==='Pro'?'Swift':'Pro';s.backup=false;step=4}
 else if(k==='save'){s.original=null;s.pane='';step=topics[idx].length}
 else if(k.startsWith('effort'))s.effort=k.slice(6)
 else if(k.startsWith('policy')){grants[currentId()].mode=num;s.pane=''}
 else if(k==='parallel')s.parallel=!s.parallel
 else if(k==='close'){
  if(s.pane==='model'){Object.assign(s,s.original);s.original=null;step=0}
  s.pane='';s.profile=null
 }
 else if(k==='erase'){s.log=[];s.draft='';s.pane='';resumeGuide()}
 else if(['recipients','pick','access','clear','info','examples','bookmarks','quick'].includes(k))s.pane=k
 else if(k.startsWith('profile')){s.profile=num;s.pane='info'}
 else if(i>=0||k.startsWith('talk')){
  const id=i>=0?i:num
  choose(id)
  resumeGuide()
 }else if(k.startsWith('drop')){
  if(s.agent===-2&&s.group.length>1){
   persist();s.view='agents';s.group=s.group.filter(n=>n!==num);s.team=false
   choose(s.group.length===1?s.group[0]:-2);resumeGuide()
  }
  else {choose(-1);changeTopic(0,0)}
 }else if(k.startsWith('star')){
  const m=s.log[num];bookmarks=bookmarks.includes(m)?bookmarks.filter(x=>x!==m):[...bookmarks,m]
 }else if(k.startsWith('jump')){
  const m=bookmarks[num];choose(m.agent);if(!s.log.includes(m))s.log.push(m);changeTopic(0,topics[0].length)
 }else if(k==='activity'||/^work\d+$/.test(k)){
  const m=s.log[k==='activity'?s.log.length-1:num];m.expanded=!m.expanded
  if(k==='activity'&&[0,1].includes(idx)&&['quote','code'].includes(m.kind))step=m.expanded?4:3
 }else if(k==='table'||k==='diff'){
  const m=s.log[Number(el.closest('.turn')?.dataset.index)]||s.log.at(-1);m.open=!m.open;if(m===s.log.at(-1))advance(k)
 }else if(k==='restore'){s.group=[...saved];s.team=true;choose(-2);changeTopic(5,6)}
 else if(k==='agents'||k==='history'||nav.some(([n])=>n===k)){enter(k)}
 else if(k.startsWith('add')||k.startsWith('remove')){
  s.group=s.group.includes(num)?s.group.filter(x=>x!==num):[...s.group,num];s.team=false;teamStep()
 }else if(k==='empty'){s.group=[];s.team=false;teamStep()}
 else if(k==='teams'){
  if(s.group.length){s.team=true;saved=[...s.group];step=5}
  else if(saved.length){s.group=[...saved];s.team=true;step=5}
  else{tip.textContent='Deploy a specialist before saving a team.';return}
 }else if(k==='party'){
  if(!s.group.length)enter('agents')
  else{choose(-2);changeTopic(5,6)}
 }else if(k==='sort')s.sort=({default:'az',az:'party',party:'default'})[s.sort]
 else if(k.startsWith('pin'))pinned.has(num)?pinned.delete(num):pinned.add(num)
 else if(k.startsWith('layout'))layout=k.slice(6)
 else if(k==='showAll'){s.search='';s.favorites=false}
 else if(['name','role','find','filter','browse'].includes(k)){
  if(!bot){el.focus();return}
  const [key,value]=({name:['name','Mira'],role:['role','Compare supplier quotes and flag annual costs.'],find:['query','supplier'],filter:['filter','Telegram'],browse:['filter','Browser']})[k];s[key]=value;advance(k)
 }else if(['thread','shipping','launch'].includes(k)){
  s.note=({thread:'Cedar is our first choice at $1,200 for the year.',shipping:'Your order ships on Friday.',launch:'Join the lamp preview waitlist.'})[k]
  s.source=['thread','shipping','launch'].indexOf(k);step=3
 }else if(k==='resume'){choose(s.source);s.log=[...s.log,{prompt:'What did we decide?',agent:s.source,text:s.note,seconds:1,actions:['Read the saved decision']}];step=topics[idx].length}
 else if(k==='appearance'||k==='behavior'){s.free=false;s.page=k;s.behavior=k==='behavior';s.appearance=!s.behavior;step=s.behavior?5:2}
 else if(k==='medium'||k==='large'){s.large=k==='large';advance(k)}
 else {s[k]=!s[k];advance(k)}
 remember();render()
}


const cursorOff=()=>{pointer.style.display='none';anim?.cancel();anim=null}
function clearGuide(){cycle++;clearTimeout(delay);cursorOff()}
let recruitDelay
function cancelRecruitGuide(){clearTimeout(recruitDelay)}
function waitForRecruit(){
 cancelRecruitGuide()
 if(reduced.matches)return
 const draft=s.hireDraft
 recruitDelay=setTimeout(()=>{
  if(s.view!=='hire'||s.hireDraft!==draft||draft.page!==0||auto||reduced.matches)return
  auto=true
  update()
  point()
 },3000)
}
for(const event of ['pointerdown','keydown','input','focusin'])box.addEventListener(event,cancelRecruitGuide,true)
function stop(){cancelRecruitGuide();auto=false;clearGuide();update()}
function takeCalendar(event){
 if(!calendarOnly)return
 if(cal.menu&&!event?.target?.closest('.cal-choices')){
  cal.menu=null
  q('.cal-choices',pane)?.remove()
 }
 if(guideAt===null)return
 guideAt=null
 stop()
}
function runCalendarStep(key,el,token){
 const text=weekendSteps[guideAt][2]
 function advance(){
  guideAt++
  if(guideAt===weekendSteps.length)auto=false
  if(key==='agent'||key==='repeat'){cal.menu=key;render()}
  else if(text){update();point()}
  else calAction(key)
 }
 if(!text){advance();return}
 // Type into the real inputs. Pausing, resizing or leaving the section can
 // interrupt a word, so resume at the last character already in the draft.
 let length=key==='hour'||reduced.matches ? text.length-1 : el.value.length
 const type=()=>{
  if(token!==cycle||!auto||!allowed())return
  el.value=text.slice(0,++length)
  el.dispatchEvent(new Event('input',{bubbles:true}))
  if(length<text.length)delay=setTimeout(type,32)
  else advance()
 }
 type()
}
function update(){
 if(calendarOnly){
  const current=weekendSteps[guideAt],complete=guideAt===weekendSteps.length
  q('[data-full]').hidden=modal.open
  play.hidden=guideAt===null&&!!cal.form
  play.textContent=!current?'Replay demo':auto?'Pause':guideAt?'Resume':'Play demo'
  takeOver.hidden=!current
  q('[data-count]').textContent=current?(guideAt+1)+' / '+weekendSteps.length:complete?'Done':'Practice'
  bar.style.setProperty('--progress',100*(guideAt||0)/weekendSteps.length+'%')
  if(current)tip.textContent=current[1]
  else if(complete)tip.textContent='Leo is scheduled. Select a weekend entry to edit it.'
  else if(cal.form)tip.textContent='Edit the task, repeat interval and time.'
  else tip.textContent=cal.selected.length?'Select + Schedule to use the highlighted days.':'Choose a day or edit an existing task.'
  return
 }
 play.textContent=!active()?'Replay':auto?'Pause':'Auto'
 play.setAttribute('aria-pressed',String(auto&&!!active()))
 q('[data-full]').hidden=modal.open
 const chosenRole=specialistContext();q('[data-now]').textContent=s.view==='calendar'?'Agent calendar':s.view==='hire'?'Recruit an agent':s.view==='settings'?'Practice settings':chosenRole?chosenRole.actor+' · '+chosenRole.role:rows[idx].dataset.alt
 tip.textContent=s.view==='settings'&&s.free?'Changes stay on this page':s.free&&s.view==='plugins'?'Inspect a plugin or clear the filter to explore more':chosenRole&&s.view==='calendar'&&!active()?'Scheduled in practice · '+chosenRole.title:s.free&&s.practice===s.agent?(s.pane==='info'?(skillsOn.has(s.agent)?'Select Test this skill to prepare a request':'Enable the skill, then test it in chat'):s.draft?'Send the sample request to '+label(s.agent):s.log.at(-1)?.kind==='receipt'?'Select Schedule this task to choose a repeat':'Ask a follow-up or schedule the task'):s.free?'Message '+label(s.agent)+' or choose another agent':active()?.[1]||'Complete · '+rows[idx].dataset.alt
 q('[data-count]').textContent=s.free?'Practice':active()?(step+1)+' / '+topics[idx].length:'✓'
 bar.style.setProperty('--progress',100*step/topics[idx].length+'%')
}
function render(){
 clearGuide()
 const old=q('.body',pane)
 const scene=[s.view,s.page,s.hireDraft?.page,s.hired].join('-')
 const scroll=old?.dataset.scene===scene?old.scrollTop:0
 const oldActive=root.activeElement?.dataset.k
 const section=({hire:'recruit',calendar:'monitor',history:'workspace',chat:s.agent===-3?'help':'workspace'})[s.view]||s.view
 shell.className='shell'+(s.contrast?' hc':'')+(s.large?' lg':'')
 pane.innerHTML=`${calendarOnly?'':`<aside>${nav.map(([k,title],i)=>(i===5?'<span class="fill"></span>':'')+btn(k,`<img src="${script.dataset[k]}" alt="">`,section===k?'chosen':'',`aria-label="${title}" title="${title}"`)).join('')}</aside>`}<main>${top()}<div class="body ${s.view}">${panels()}</div>${popover()}</main>`
 const thread=q('.thread',pane),body=q('.body',pane)
 box.dataset.panel=s.view
 body.dataset.scene=scene
 if(thread)thread.scrollTop=thread.scrollHeight
 body.scrollTop=s.note&&s.view==='history'?body.scrollHeight:scroll
 if(hand&&oldActive&&find(oldActive))find(oldActive).focus({preventScroll:true})
 if(s.view==='calendar')syncRuns();update();requestAnimationFrame(point)
}
function point(){
 clearGuide()
 if(!auto||!allowed()||work||(s.free&&!calendarOnly))return
 const key=(calendarOnly?weekendSteps[guideAt]:active())?.[0]
 const el=key&&(calendarOnly
  ? q('[data-job="'+key+'"]',pane)||find(key)
  : [...pane.querySelectorAll('[data-k="'+key+'"]')].at(-1))
 if(!key){
  if(calendarOnly){stop();return}
  if(sample==='chat')delay=setTimeout(()=>reset(6),3600)
  else if(!small.matches)delay=setTimeout(()=>go((idx+1)%rows.length),4400)
  return
 }
 if(!el){
  stop();tip.textContent='Restart this exercise to follow the guide.';return
 }
 const token=cycle
 if(el.disabled){stop();return}
 for(let parent=el.parentElement;parent&&parent!==shell;parent=parent.parentElement){
  if(parent.scrollHeight>parent.clientHeight+1||parent.scrollWidth>parent.clientWidth+1){
   const a=parent.getBoundingClientRect(),t=el.getBoundingClientRect()
   if(t.top<a.top||t.bottom>a.bottom)parent.scrollTop+=t.top-a.top-(a.height-t.height)/2
   if(t.left<a.left||t.right>a.right)parent.scrollLeft+=t.left-a.left-(a.width-t.width)/2
  }
 }
 const b=shell.getBoundingClientRect(),r=el.getBoundingClientRect()
 if(!b.width||!r.width)return
 const x=(r.left-b.left+r.width*.52)/b.width,y=(r.top-b.top+r.height*.55)/b.height
 if(x<0||y<0||x>1||y>1){stop();return}
 const pause=calendarOnly ? (guideAt===0||key==='schedule' ? 1400 : 740) : (step===0 ? 1200 : 625)
 delay=setTimeout(()=>{
  if(token!==cycle||!allowed()||!auto)return
  if(!reduced.matches){
   const [sx,sy]=previous||[.52,.58]
   const frames=curve.map((u,i)=>({left:100*(sx+(x-sx)*u)+'%',top:100*(sy+(y-sy)*u-.026*Math.sin(u*Math.PI))+'%',opacity:Math.min(1,i/4,(30-i)/3),transform:'scale('+(i>=24&&i<=27?.78:1)+')'}))
   pointer.style.left=x*100+'%';pointer.style.top=y*100+'%'
   anim=pointer.animate(frames,{duration:1060,fill:'both'})
   pointer.style.display='block';previous=[x,y]
  }
  delay=setTimeout(()=>{
   if(token!==cycle||!allowed()||!auto)return
   cursorOff()
   if(!reduced.matches){
    const tap=document.createElement('i');tap.className='tap';tap.style.left=x*100+'%';tap.style.top=y*100+'%';shell.append(tap)
    tap.animate([{transform:'scale(.25)',opacity:.75},{transform:'scale(1.5)',opacity:0}],{duration:360,fill:'forwards'}).onfinish=()=>tap.remove()
   }
   if(calendarOnly){runCalendarStep(key,el,token);return}
   if(!reduced.matches&&['brief','follow','name','role','filter','browse','find'].includes(key)){
    const input=['brief','follow'].includes(key)?q('textarea',pane):el
    const text=({name:'Mira',role:'Compare supplier quotes and flag annual costs.',find:'supplier',filter:'Telegram',browse:'Browser',brief:promptFor(s.agent),follow:'How much would that save in a year?'})[key]
    let i=0
    const type=()=>{
     if(token!==cycle)return
     input.value=text.slice(0,++i);s[({find:'query',browse:'filter'})[key]||input.dataset.field]=input.value
     input.scrollTop=input.scrollHeight
     if(i<text.length)delay=setTimeout(type,21);else act(key,true,el)
    }
    type()
   }else act(key,true)
  },reduced.matches?850:1020)
 },pause)
}
if(calendarOnly){
 for(const event of ['pointerdown','focusin','keydown','click','input','change']){
  pane.addEventListener(event,e=>{if(e.isTrusted)takeCalendar(e)},true)
 }
 takeOver.onclick=()=>takeCalendar()
 reduced.addEventListener('change',()=>{if(reduced.matches)stop()})
}
pane.addEventListener('pointerdown',()=>{hand=false;stop()})
pane.addEventListener('focusin',()=>{cancelRecruitGuide();if(auto)stop()})
pane.addEventListener('click',e=>{
 const el=e.target.closest('button')
 if(el){hand=e.detail===0;act(el.dataset.k,false,el)}
 else if(e.target.classList.contains('backdrop'))act(s.view==='calendar'&&cal.form?'calClose':'close')
})
pane.addEventListener('keydown',e=>{
 if(e.key==='Escape'&&s.view==='calendar'&&cal.form){e.preventDefault();e.stopPropagation();act('calClose');return}if(e.key==='Escape'&&s.pane){e.preventDefault();e.stopPropagation();act('close')}
 if(s.view==='chat'&&e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&e.target.matches('textarea')){e.preventDefault();if(!work)act('send')}
})
pane.addEventListener('input',e=>{
 const el=e.target,k=el.dataset.k,v=el.value,field=({find:'query',filter:'filter',browse:'filter'})[k]||el.dataset.field
 if(!field)return
 s[field]=v
 if(v.trim()){if(field==='draft'&&['brief','follow'].includes(active()?.[0]))step++;else advance(k)}
 if(field==='draft'&&!v.trim()&&active()?.[0]==='send')step--
 if(['query','filter','search'].includes(field)){
  const caret=el.selectionStart;render()
  const next=q('[data-field="'+el.dataset.field+'"]',pane)
  next.focus({preventScroll:true});next.setSelectionRange(caret,caret)
 }else update()
})
function position(){
 if(modal.open)return
 if(calendarOnly||sample){if(box.parentElement!==tour)modal.before(box);return}
 if(small.matches){if(box.nextElementSibling!==rows[0])rows[0].before(box)}
 else if(box.nextElementSibling!==modal)tour.insertBefore(box,modal)
 point()
}
rows.forEach((r,i)=>{
 q('summary',r).onclick=e=>{
  e.preventDefault()
  r.open=true

  auto=!reduced.matches;reset(i);position();if(small.matches)box.scrollIntoView({block:'center',behavior:reduced.matches?'instant':'smooth'})
 }
 r.addEventListener('toggle',()=>{if(!r.open)return;if(i!==idx){;reset(i)}position()})
})
q('[data-skip]').onclick=()=>{auto=!reduced.matches;go(sample==='chat'?(idx===6?0:6):(idx+1)%rows.length)}
play.onclick=()=>{
 if(calendarOnly){
  if(auto){stop();return}
  auto=true
  if(!weekendSteps[guideAt]){
   // Remove only the unedited demo entry. Visitor-created and edited jobs survive replay.
   runs=runs.filter(run=>run!==exampleRun)
   exampleRun=null;previous=null;hand=false;guideAt=0
   reset(0)
  }else{update();point()}
  return
 }
 if(!active()&&replayRole())return
 if(!active()){auto=true;reset(idx)}
 else if(auto)stop()
 else{auto=true;if(s.pane&&s.pane!=='model')s.pane='';if(!find(active()[0])||find(active()[0]).disabled||s.view==='calendar'&&cal.multi)reset(idx);else render()}
 update();point()
}
if(!calendarOnly)q('[data-reset-tour]').onclick=()=>{if(!replayRole())reset(idx,true)}

let scale=1
const room=q('.screen-room')
const stage=q('.film-stage',box)
const sandbox=q('an-sandbox',stage)
if(tour.classList.contains('chat-lab'))sandbox.dataset.compact=''
const responsive=document.createElement('style')
responsive.textContent=`
 :host([data-calendar]) :is(.job-fields,.timing){position:relative}
 :host([data-calendar]) .calendar .weekend-run{background:#2a5048;border-left-color:var(--mint);color:#d5fff0}
 :host([data-calendar]) .calendar .weekend-run:hover{background:#316057}
 :host([data-calendar]) .date:has(.weekend-run){background:#202e2e}
 @media(prefers-reduced-motion:no-preference){
  :host([data-calendar]) .date .weekend-run{animation:reveal-job .32s ease-out}
  @keyframes reveal-job{from{opacity:0;transform:translateY(3px)}}
 }
 .cal-choices{position:absolute;z-index:2;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:3px;width:min(84%,335px);padding:5px;background:#202829;border:1px solid #c7ffed3d;border-radius:10px;box-shadow:0 8px 22px #0006}
 .job-fields .cal-choices{top:100%}
 .timing .cal-choices{bottom:100%}
 .cal-choices button{min-height:clamp(25px,4.6cqw,47px);justify-content:start;gap:6px;padding:2px 8px;font-size:clamp(11px,1.9cqw,17px);border-radius:6px}
 .cal-choices button[aria-pressed=true]{color:var(--mint);background:#abffdc14}
 :host([data-calendar]) .cal-choices .face{width:clamp(18px,3.3cqw,31px);height:clamp(18px,3.3cqw,31px)}
 :host([data-calendar]) .pointer{height:auto;width:clamp(17px,3cqw,34px)}
 :host([data-calendar]) .tap{border:2px solid var(--mint);background:#77ffcb26;width:clamp(21px,4.4cqw,45px);height:auto;aspect-ratio:1;margin:0;translate:-50% -50%}
 :host([data-calendar]) .booking .popup{margin:0}
 :host([data-calendar]) .booking .timing:has(>label:nth-child(2):last-of-type){grid-template-columns:1fr 1fr}
 @container(max-width:650px){
  :host([data-calendar]) .booking .popup{width:min(95cqw,485px);padding:9px 12px;font-size:clamp(11px,2.55cqw,13px)}
  :host([data-calendar]) .calendar .booking label{font-size:1em;margin:5px 0}
  :host([data-calendar]) .calendar .booking :is(select,input,textarea){font-size:1.04em;min-height:28px;padding:4px}
  :host([data-calendar]) .calendar .booking textarea{height:4em}
  :host([data-calendar]) .booking .timing{grid-template-columns:1fr 1.23fr 1fr}
  :host([data-calendar]) .booking .row button{min-height:28px}
  :host([data-calendar]) .booking .upcoming{font-size:.92em;padding:6px}
  :host([data-calendar]) .job-fields .face{width:19px;height:19px}
  :host([data-calendar]) .notice{font-size:11px;line-height:1.35;padding:6px 0}
  :host([data-calendar]) .date-hit{font-size:11px}
  :host([data-calendar]) .date-hit:not(:last-child){height:17px}
  :host([data-calendar]) .event{min-height:16px;font-size:9px}
  :host([data-calendar]) .event .face{width:11px;height:11px}
  :host([data-calendar]) .calendar .weekend-run{justify-content:center;min-height:23px}
  :host([data-calendar]) .weekend-run .owner{display:none}
 }

 :host([data-compact]:not([data-expanded])) .empty img{width:10cqw}
 :host([data-compact]:not([data-expanded])) .empty strong{font-size:3.4cqw}
 :host([data-compact]:not([data-expanded])) .to{display:none}
 :host([data-compact]:not([data-expanded])) .thread{padding-block:1cqw}
 :host([data-compact]:not([data-expanded])) .entry{margin-block:.5cqw 1cqw}
 @container(max-width:550px){
  :host([data-expanded]) .thread{font-size:clamp(13px,3.5cqw,16px)}
  :host([data-expanded]) .cast button{height:14cqw;font-size:2.55cqw}
  :host([data-expanded]) .cast .face{width:8cqw;height:8cqw}
  :host([data-expanded]) .compose textarea{font-size:16px;height:3em}
  :host([data-expanded]) .compose .tool{width:8cqw;height:8cqw}
  :host([data-expanded]) .compose .tool svg{width:5cqw;height:5cqw}
  :host([data-expanded]) aside button{min-height:8cqw}
  :host([data-expanded]) .body{min-width:0}
  :host([data-expanded]) .body:is(.settings,.hire,.agents,.plugins){overflow-wrap:anywhere}
 }`
root.append(responsive)
const fitButton=q('[data-zoom="0"]',modal)
fitButton.setAttribute('aria-label','Fit workspace to screen')
function zoom(direction){
 const mid=(stage.scrollLeft+stage.clientWidth/2)/Math.max(1,stage.scrollWidth)
 scale=direction===0?1:Math.min(2,Math.max(1,scale+direction*.25))
 // Size the responsive desktop against the actual room, including in landscape.
 sandbox.style.width=(scale*100)+'%'
 sandbox.style.height='100%'
 stage.style.overflow=scale===1?'hidden':'auto'
 stage.scrollLeft=scale===1?0:mid*stage.scrollWidth-stage.clientWidth/2
 stage.scrollTop=0
 fitButton.textContent=scale===1?'Fit':'Fit · '+Math.round(scale*100)+'%'
 fitButton.setAttribute('aria-pressed',String(scale===1))
 q('[data-zoom="1"]',modal).disabled=scale>=2
 q('[data-zoom="-1"]',modal).disabled=scale<=1
 point()
}
modal.querySelectorAll('[data-zoom]').forEach(button=>button.onclick=()=>zoom(+button.dataset.zoom))
window.addEventListener('resize',()=>{if(modal.open)zoom(0)})

function expand(){sandbox.dataset.expanded='';modal.showModal();room.append(box);zoom(0);if(!work)render();update();point()}
q('[data-full]').onclick=expand
q('[data-close]',modal).onclick=()=>modal.close()
modal.addEventListener('close',()=>{
 delete sandbox.dataset.expanded
 sandbox.style.removeProperty('width')
 sandbox.style.removeProperty('height')
 stage.style.removeProperty('overflow')
 if(mini){stop();box.inert=true}
 position();if(!work)render();update()
 ;(mini||q('[data-full]')).focus({preventScroll:true})
})
const minimumVisible=calendarOnly ? .4 : .18
new IntersectionObserver(entries=>{
 const entry=entries[entries.length-1]
 seen=entry.isIntersecting&&(!calendarOnly||entry.intersectionRatio>=minimumVisible)
 point()
},{threshold:minimumVisible}).observe(box)
document.addEventListener('visibilitychange',point)
small.addEventListener('change',position)
new ResizeObserver(point).observe(shell)
q('link',root).onload=point
if(calendarOnly){
 sandbox.dataset.calendar=''
 reset(0)
 continue
}
if(sample==='chat'&&!mini&&!reduced.matches){
 // The price comparison includes a second message that uses the first answer.
 auto=true
 reset(6)
 continue
}
if(sample){
 auto=false
 s=state()
 if(sample==='chat'){
  s.agent=0
  s.free=true
  s.draft='Compare Cedar at $100 a month with Elm at $120.'
 }else enter(sample)
 render()
 if(mini){
  box.inert=true
  const fit=()=>{
   if(modal.open||!tour.clientWidth)return
   tour.style.setProperty('--window-scale',String(tour.clientWidth/820))
  }
  new ResizeObserver(fit).observe(tour)
  fit()
  mini.onclick=()=>{box.inert=false;expand()}
 }
 continue
}
document.querySelectorAll('[data-catalog-open],[data-recruit-demo],[data-jump]').forEach(link=>link.onclick=e=>{
 e.preventDefault();
 stop()
 const jump=link.dataset.jump
 if(jump==='permissions'){
  enter('settings')
  s.page='permissions'
  s.free=true
 }else if(jump==='history')enter('history')
 else if(jump==='recruit'||link.hasAttribute('data-recruit-demo'))enter('recruit')
 else{
  enter('plugins');s.inspect=link.dataset.catalogOpen
  s.filter=s.inspect==='x'?'X Social':catalog.find(p=>p[0]===s.inspect)?.[1]||''
  s.free=true
 }
 render();position()
 if(jump)q('.body',pane)?.setAttribute('tabindex','-1')
 if(jump)q('.body',pane)?.focus({preventScroll:true})
 if(link.hasAttribute('data-recruit-demo'))waitForRecruit()
 box.scrollIntoView({block:'center',behavior:reduced.matches?'instant':'smooth'})
})
const startScene=rows.findIndex(row=>row.dataset.scene==='recruit')
go(startScene<0?0:startScene)
function openAcademyPractice(){
 const match=/^#practice-([0-3])-([1-4])$/.exec(location.hash)
 if(match)tour.dispatchEvent(new CustomEvent('practice-role',{detail:{index:Number(match[1]),part:Number(match[2])}}))
}
window.addEventListener('hashchange',openAcademyPractice)
openAcademyPractice()
}
})()
