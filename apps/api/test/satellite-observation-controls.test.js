import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mountObservationControls, closeObservationControls, observationAvailabilityMessage } from '../../../dev/assets/js/warzone-observation-controls.js';

test('imagery empty states distinguish successful search, partial results and provider outage', () => {
    const empty = { enabled: true, status: 'no_imagery' };
    const outage = { enabled: true, status: 'temporarily_unavailable' };
    assert.match(observationAvailabilityMessage([empty]), /sources checked/);
    assert.match(observationAvailabilityMessage([empty, outage]), /Some sources could not be checked/);
    assert.match(observationAvailabilityMessage([outage]), /could not be verified/);
    assert.match(observationAvailabilityMessage([]), /could not be verified/);
});

// Small DOM fixture exercises event handlers; it is not a browser rendering test.
class Element {
  constructor(tag){this.tag=tag;this.children=[];this.attributes={};this.listeners={};this.style={};this.textContent='';this.clientWidth=600;this.clientHeight=400;this.offsetWidth=250;this.offsetHeight=100;this.className='';this.classList={add:name=>{this.className+=' '+name;}};}
  append(...children){for(const child of children){if(child.tag==='#fragment'){this.append(...[...child.children]);continue;}child.remove();child.parent=this;this.children.push(child);}}
  replaceChildren(...children){this.children=[];this.append(...children);}
  setAttribute(key,value){this.attributes[key]=value;if(key==='class')this.className=value;if(key==='id')this.id=value;if(key==='hidden')this.hidden=true;}
  addEventListener(name,fn){(this.listeners[name]??=[]).push(fn);}
  fire(name,extra={}){for(const fn of this.listeners[name]||[])fn({target:this,...extra});}
  remove(){if(this.parent)this.parent.children=this.parent.children.filter(c=>c!==this);}
  querySelector(selector){for(const child of this.children){if(selector.startsWith('.')?child.className.split(' ').includes(selector.slice(1)):selector.startsWith('[')?Object.hasOwn(child.attributes,selector.slice(1,-1)):child.tag===selector)return child;const result=child.querySelector(selector);if(result)return result;}return null;}
  getBoundingClientRect(){return {left:790,top:590};}
  setPointerCapture(){}
  focus(){document.activeElement=this;}
  cloneNode(){const copy=new Element(this.tag);copy.className=this.className;copy.attributes={...this.attributes};copy.hidden=this.hidden;copy.textContent=this.textContent;copy.append(...this.children.map(c=>c.cloneNode()));return copy;}
}
const html=readFileSync(new URL('../../../dev/partials/popups.html',import.meta.url),'utf8').match(/<template id="tpl-wz-observation-controls">([\s\S]*?)<\/template>/)[1];
function templateContent(){const root=new Element('#fragment'),stack=[root];for(const token of html.match(/<[^>]+>|[^<]+/g)){if(token.startsWith('</')){stack.pop();continue;}if(token.startsWith('<')){const match=token.match(/^<([\w-]+)([^>]*)>/),el=new Element(match[1]);for(const attr of match[2].matchAll(/([\w-]+)(?:="([^"]*)")?/g))el.setAttribute(attr[1],attr[2]||'');stack.at(-1).append(el);stack.push(el);}else stack.at(-1).textContent+=token.trim();}return root;}
function setup(){const viewer=new Element('section'),wrap=new Element('div'),image=new Element('img'),footer=new Element('div');wrap.className='wz-satellite-imagery-viewer__image-wrap';footer.className='wz-satellite-imagery-viewer__image-footer';image.setAttribute('data-satellite-imagery-image','');wrap.append(image,footer);viewer.append(wrap);globalThis.document={createElement:tag=>new Element(tag),getElementById:()=>({content:templateContent()}),querySelector:s=>viewer.querySelector(s)};globalThis.window={innerWidth:800,innerHeight:600};return {viewer,image,footer,wrap};}
const first={id:'one',status:'available',provider:'Copernicus',providerId:'copernicus',imageUrl:'https://example.test/a',collection:'S2',imageryType:'Optical'};
const second={id:'two',status:'available',provider:'ASF',providerId:'asf',imageUrl:'https://example.test/b',collection:'S1',imageryType:'SAR radar'};
const detail={id:'11111111-1111-4111-8111-111111111111'};
const flush=()=>new Promise(r=>setImmediate(r));
test('unified previous/next navigation keeps image metadata together without refetching',async()=>{
  const {viewer,footer}=setup();let calls=0,last=null;const load=async()=>{calls++;return {providers:[{id:'copernicus',status:'operational'},{id:'asf',status:'operational'},{id:'usgs',status:'authentication_required'}],observations:[first,second]};};
  const render=(observation,session)=>{last=observation;mountObservationControls({viewer,detail,context:observation,session,load,render});};
  try{
    mountObservationControls({viewer,detail,context:first,load,render});await flush();assert.equal(calls,1);
    let next=footer.querySelector('[data-observation-next]');assert.equal(next.disabled,false);next.fire('click');assert.equal(last.providerId,'asf');assert.equal(last.collection,'S1');assert.equal(last.imageUrl,second.imageUrl);
    assert.equal(footer.querySelector('[data-observation-provider]').textContent,'ASF');assert.equal(footer.querySelector('[data-observation-count]').textContent,'2 / 2');assert.equal(footer.querySelector('[data-observation-next]').disabled,true);
    footer.querySelector('[data-observation-previous]').fire('click');assert.equal(last.id,'one');assert.equal(calls,1);assert.equal(footer.querySelector('select'),null);
  }finally{closeObservationControls();delete globalThis.document;delete globalThis.window;}
});
test('closing cancels outstanding discovery and ignores late responses',async()=>{
  const {viewer}=setup();let resolve,signal,renders=0;
  try{mountObservationControls({viewer,detail:{id:'22222222-2222-4222-8222-222222222222'},context:first,load:(_,options)=>{signal=options.signal;return new Promise(r=>{resolve=r;});},render:()=>renders++});closeObservationControls();assert.equal(signal.aborted,true);resolve({observations:[second]});await flush();assert.equal(renders,0);}
  finally{delete globalThis.document;delete globalThis.window;}
});
test('a single successful image hides navigation and suppresses other-source failures',async()=>{
  const {viewer,footer}=setup();
  const render=(observation,session)=>mountObservationControls({viewer,detail,context:observation,session,load:async()=>{throw Error('unused');},render});
  try{mountObservationControls({viewer,detail:{id:'33333333-3333-4333-8333-333333333333'},context:first,load:async()=>{throw Error('provider unavailable');},render});await flush();assert.equal(footer.querySelector('[data-observation-navigation]').hidden,true);assert.equal(footer.querySelector('[data-observation-provider]').textContent,'Copernicus');assert.equal(footer.querySelector('select'),null);assert.equal(footer.querySelector('.wz-observation-source-status'),null);}
  finally{closeObservationControls();delete globalThis.document;delete globalThis.window;}
});
test('the full viewer opens a stored independent observation without discovery', () => {
  const { viewer, footer } = setup();
  try {
    const session = mountObservationControls({
      viewer, context: first,
      detail: { id: '33333333-3333-4333-8333-333333333333', independentObservation: true },
      load: () => assert.fail('Stored independent imagery must not start discovery'),
      render: () => assert.fail('The initial stored image is already rendered'),
    });
    assert.equal(session.loading, false);
    assert.equal(footer.querySelector('[data-observation-provider]').textContent, 'Copernicus');
    assert.equal(footer.querySelector('[data-observation-count]').textContent, '1 / 1');
    assert.equal(footer.querySelector('[data-observation-navigation]').hidden, true);
    assert.equal(viewer.querySelector('.wz-observation-view-tools').hidden, false);
  } finally {
    closeObservationControls();
    delete globalThis.document;
    delete globalThis.window;
  }
});
test('image rendering failures are removed and the next valid image is selected',()=>{
  const {viewer,image}=setup();let selected;
  try{const session=mountObservationControls({viewer,detail:{id:'local-failure'},context:first,load:async()=>({}),render:observation=>{selected=observation;}});session.items.push(second);image.fire('error');assert.equal(selected.id,'two');assert.equal(session.failed.has(first.imageUrl),true);}
  finally{closeObservationControls();delete globalThis.document;delete globalThis.window;}
});
test('editable toolbar template has no source/filter dropdown or unavailable-source notification',()=>{
  assert.doesNotMatch(html,/<select|Additional sources temporarily unavailable/);assert.match(html,/data-observation-provider/);assert.match(html,/stratops-ico-previous-1/);assert.match(html,/stratops-ico-next-1/);
});
test('image zoom/pan/reset and keyboard tooltip work on the existing viewer',()=>{
  const {viewer,footer,image,wrap}=setup();
  try{
    mountObservationControls({viewer,detail:{id:'local-preview'},context:first,load:async()=>({}),render:()=>{}});
    wrap.querySelector('[data-observation-zoom-in]').fire('click');assert.match(image.style.transform,/scale\(1.25\)/);
    wrap.fire('pointerdown',{target:image,clientX:10,clientY:10,pointerId:1});image.fire('pointermove',{clientX:20,clientY:30});assert.match(image.style.transform,/translate\(10px,20px\)/);
    wrap.querySelector('[data-observation-reset]').fire('click');assert.equal(image.style.transform,'translate(0px,0px) scale(1)');
    const info=footer.querySelector('[data-observation-info]');info.fire('focus');const tip=viewer.querySelector('.wz-observation-tooltip');assert.equal(tip.hidden,false);assert.ok(Number.parseInt(tip.style.left)<=800-250-8);info.fire('keydown',{key:'Escape'});assert.equal(tip.hidden,true);
  }finally{closeObservationControls();delete globalThis.document;delete globalThis.window;}
});
