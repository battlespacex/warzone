import {installNoticeTemplates} from './notice-template-dom.js';
import {createWidgetPresentation} from '../../../dev/assets/js/warzone-widget-presentation.js';
import {desktopWorkspace} from '../../../dev/assets/js/warzone-workspace-layout.js';
import * as RealCesium from 'cesium';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {CustomDataSource,Color,StripeMaterialProperty,Cartesian3,PolygonHierarchy,BoundingSphere,Matrix4} from 'cesium';
import {NOTICE_LAYERS,matchesNoticeLayers,correlateObservation,noticeGeometryParts,noticeGeometryPoints,noticeStatus,nextNoticeBoundary,noticeGeometryClassification} from '../../shared/geospatial-notices.js';
import {createSkySpyAircraftProvider} from '../src/tracking/aircraft/providers/skyspy.js';
import {createAircraftProviders} from '../src/tracking/aircraft/registry.js';
import {createPlaneAlertMilitaryDatabase} from '../src/tracking/aircraft/providers/plane-alert-db.js';
import {mergeAircraftObservations} from '../src/tracking/merge.js';
import {createNoticeService} from '../../api/src/routes.notices.js';
import {groundPriority,readRenderPriority} from '../../../dev/assets/js/warzone-render-priority.js';

const source=fs.readFileSync(new URL('../../../dev/assets/js/warzone-notices.js',import.meta.url),'utf8');
const stylesheet=fs.readFileSync(new URL('../../../dev/assets/css/root.css',import.meta.url),'utf8');
const styleDefaults=new Map([...stylesheet.matchAll(/(--wz-(?:notam|notice)-[\w-]+):\s*([^;]+);/g)].map(match=>[match[1],match[2].trim()]));
function harness(fetchImpl){
    const enabled=new Set(),layerListeners=new Set(),regionListeners=new Set(),timers=new Map(),frames=new Map(),events=new Map(),sources=[],panels=[],handlers=[];let seq=0,flights=0;
    const focus={assetId:''};
    const widgetPresentation=createWidgetPresentation();
    widgetPresentation.set('notices','expanded');
    class Element{constructor(tag){this.tag=tag;this.children=[];this.style={};this.selectors=new Map();this.listeners=new Map();this.dataset={};this.className='';}
        addEventListener(name, fn){this.listeners.set(name,fn);}
        removeEventListener(name){this.listeners.delete(name);}
        focus(){}
        hasAttribute(name){return this.getAttribute?.(name)!=null;}
        get classList(){return {toggle:(name,enabled)=>{const names=new Set(this.className.split(' ').filter(Boolean)); if(enabled)names.add(name);else names.delete(name);this.className=[...names].join(' ');}};}
        set innerHTML(value){this.children=[];this.selectors.clear();}setAttribute(){}getContext(){return this.context||=( {fillRect(){this.fill=this.fillStyle;},beginPath(){},moveTo(){},lineTo(){},stroke(){}} );}append(...children){this.children.push(...children);}remove(){const index=panels.indexOf(this);if(index>=0)panels.splice(index,1);}querySelector(selector){if(selector==='.wz-notice-controls'){const body=this.selectors.get('.wz-widget-body')||this,controls=body.children.find(el=>el.className==='wz-notice-controls');if(controls)return controls;}if(!this.selectors.has(selector))this.selectors.set(selector,new Element(selector));return this.selectors.get(selector);}}
    class Handler{constructor(){handlers.push(this);}setInputAction(fn,type){if(type===1)this.hover=fn;else this.click=fn;}destroy(){const index=handlers.indexOf(this);if(index>=0)handlers.splice(index,1);}}
    const restores=[];
    const viewer={camera:{positionWC:new Cartesian3(7e6,1,2),directionWC:new Cartesian3(-1,0,0),upWC:new Cartesian3(0,0,1),cancelFlight(){},flyToBoundingSphere(){flights++;},flyTo(view){restores.push(view);}},dataSources:{async add(s){sources.push(s);return s;},remove(s){const index=sources.indexOf(s);if(index>=0)sources.splice(index,1);}},scene:{canvas:{},requestRender(){},pick:()=>({id:sources[0]?.entities.values[0]})},flyTo(){flights++;}};
    const context=vm.createContext({widgetPresentation,desktopWorkspace,focusWidgetTrigger(){},Cesium:{...RealCesium,ScreenSpaceEventHandler:Handler,ScreenSpaceEventType:{LEFT_CLICK:0}},groundPriority,readRenderPriority,
        NOTICE_LAYERS,matchesNoticeLayers,correlateObservation,noticeGeometryParts,noticeGeometryPoints,noticeStatus,nextNoticeBoundary,noticeGeometryClassification,getAllLiveTrackSnapshots:()=>[],getAllNavalSnapshots:()=>[],
        onLayerChange(fn){layerListeners.add(fn);return ()=>layerListeners.delete(fn);},onRegionChange(fn){regionListeners.add(fn);return ()=>regionListeners.delete(fn);},
        isLayerEnabled:id=>enabled.has(id),getActiveRegion:()=>({bounds:{minLat:20,maxLat:30,minLon:60,maxLon:70}}),getAssetFocusController:()=>({getState:()=>focus}),
        window:{__stratopsConfig:{apiBase:'https://staging.example.org'}},document:{createElement:tag=>new Element(tag),body:{append:el=>el.id==='warzone-notice-popup'?panels.unshift(el):panels.push(el)},addEventListener(name,fn){events.set(name,fn);},removeEventListener(name){events.delete(name);}},navigator:{clipboard:{writeText(){}}},
        setTimeout(fn,delay){fn.delay=delay;timers.set(++seq,fn);return seq;},clearTimeout:id=>timers.delete(id),requestAnimationFrame(fn){frames.set(++seq,fn);return seq;},cancelAnimationFrame:id=>frames.delete(id),
        performance,URLSearchParams,AbortController,fetch:fetchImpl});
    installNoticeTemplates(context);
    let customStyle = null;
    Object.defineProperty(context,'getComputedStyle',{ configurable:true,
        set(value){customStyle=value;}, get(){return element=>{
            const custom=customStyle?.(element);
            const resolve=name=>{const value=custom?.getPropertyValue(name)||styleDefaults.get(name)||'';
                return value.replace(/var\((--[\w-]+)\)/g,(_all,key)=>resolve(key));};
            return {getPropertyValue:resolve};
        };} });
 vm.runInContext(source.replace(/^import .*;\r?\n/gm,'').replace(/\bexport /g,''),context);
    return {context,enabled,viewer,sources,get panels(){return panels.filter(el=>el.style.opacity!=='0');},handlers,timers,frames,events,focus,restores,layerListeners,regionListeners,widgetPresentation,get flights(){return flights;},sync(){for(const fn of layerListeners)fn('*');},tick(){const current=[...timers];timers.clear();for(const [,fn]of current)fn();},async settle(){await new Promise(resolve=>setImmediate(resolve));while(frames.size){const current=[...frames];frames.clear();for(const [,fn]of current)fn();}}};
}
function openMore(h){h.panels[0].querySelector('.wz-widget-body').children.find(el=>el.className==='wz-notice-actions').children.find(el=>el.getAttribute('data-action')==='more').onclick();}

test('templates keep provider markup as literal text across cards, preview and full provenance',async()=>{
    const attack='<img src=x onerror="alert(1)"><script>bad()</script>';
    const row={...n,sourceId:attack,title:attack,rawText:attack,summary:attack,sourceRecords:[{provider:attack,rawText:attack}]};
    const h=harness(async()=>({ok:true,json:async()=>({notices:[row],total:1})}));h.enabled.add('aviation-notam');h.context.initNoticeLayers(h.viewer);await h.settle();
    const main=h.panels[0],card=main.querySelector('.wz-notice-card');
    assert.equal(card.querySelector('[data-field="title"]').textContent,attack);assert.equal(card.querySelector('img'),null);
    h.handlers[0].click({position:{x:100,y:100}});
    const popup=h.panels[0];assert.equal(popup.id,'warzone-notice-popup');assert.ok(popup.querySelector('[data-field="validity"]'));
    const more=popup.querySelector('[data-action="more"]');more.textContent='Read full bulletin';more.onclick();
    assert.equal(popup.querySelector('[data-field="Original notice"]').textContent,attack);
    assert.equal(popup.querySelector('script'),null);assert.equal(popup.querySelector('img'),null);
    const provenance=popup.querySelector('ul').children.at(-1);assert.equal(provenance.children[1].textContent,attack);
    const back=popup.querySelector('[data-action="back"]');back.textContent='Return to bulletins';back.onclick();assert.equal(h.panels[0],main);
    h.context.disposeNoticeLayers();
});

test('template controls retain pagination, filter requests and distinct panel identities',async()=>{
    const queries=[];const h=harness(async url=>{queries.push(new URL(url).searchParams);return {ok:true,json:async()=>({notices:[n],total:450})};});
    h.enabled.add('aviation-notam');h.context.initNoticeLayers(h.viewer);await h.settle();
    assert.equal(h.panels[0].id,'warzone-notice-panel');assert.equal(h.panels[0].querySelector('[data-action="previous"]'),null);
    h.panels[0].querySelector('[data-action="next"]').onclick();await h.settle();assert.equal(queries.at(-1).get('offset'),'200');
    h.panels[0].querySelector('[data-action="previous"]').onclick();await h.settle();assert.equal(queries.at(-1).get('offset'),'0');
    const status=h.panels[0].querySelector('[data-action="status"]');status.value='all';status.onchange();await h.settle();assert.equal(queries.at(-1).get('status'),'all');
    h.panels[0].querySelector('[data-action="coverage"]').onclick();await h.settle();assert.equal(queries.at(-1).get('military'),'related');
    h.context.disposeNoticeLayers();
});
const n={id:'test:1',sourceId:'001/26',title:'Fixture only',sourceUrl:'https://example.org/notices',noticeType:'notam',isMilitaryRelated:true,status:'active',rawText:'Test fixture',metadata:{},geometry:{type:'Polygon',coordinates:[[[65,24],[66,24],[66,25],[65,24]]]}};

test('all 16 notice combinations keep full cached map coverage independent of the 200-card page',async()=>{
    const at=Date.now(), polygon={type:'Polygon',coordinates:[[[65,24],[66,24],[66,25],[65,25]]]}, point={type:'Point',coordinates:[65,24]};
    const rows=[];
    const add=(noticeType,count,geometries=[])=>{for(let i=0;i<count;i++)rows.push({provider:'fixture',issuer:'TEST',sourceId:`${noticeType}-${i}`,noticeType,
        rawText:'Synthetic regression fixture only',sourceUrl:'https://example.org/notice',isMilitaryRelated:noticeType==='exercise',
        effectiveFrom:new Date(at-86400000).toISOString(),effectiveUntil:new Date(at+86400000).toISOString(),geometry:geometries[i]||point});};
    add('notam',708);add('tfr',154,[polygon,polygon]);
    add('navarea',2,[{type:'LineString',coordinates:[[65,24],[66,25]]},{type:'Circle',coordinates:[65,24],radiusMeters:1000}]);
    add('exercise',2,[{type:'MultiPolygon',coordinates:[polygon.coordinates,[[[67,24],[68,24],[68,25],[67,25]]]]}]);
    let reads=0,requests=0;
    const service=createNoticeService({env:{NOTICES_ENABLED:'true',NOTICES_IMPORT_USAGE_APPROVED:'true',NOTICES_IMPORT_FILE:'fixture'},now:()=>at,providers:[],
        readFile:async()=>{reads++;return Buffer.from(JSON.stringify(rows));}});
    const matrix=[];
    try {
        for(let mask=0;mask<16;mask++){
            const layers=NOTICE_LAYERS.filter((_,i)=>mask&(1<<i)), expected=rows.filter(row=>matchesNoticeLayers(row,layers));
            const h=harness(async url=>{requests++;return {ok:true,json:async()=>service.list(Object.fromEntries(new URL(url).searchParams))};});
            layers.forEach(id=>h.enabled.add(id));h.context.initNoticeLayers(h.viewer);await h.settle();
            const entities=h.sources[0]?.entities.values||[], owners=new Set(entities.map(entity=>entity.__noticeId));
            assert.equal(owners.size,expected.length,`mask ${mask}: every eligible geolocated notice survives`);
            assert.equal(new Set(entities.map(entity=>entity.id)).size,entities.length);
            if(mask){
                const d=h.context.window.__stratopsNoticeDiagnostics();
                const areas=expected.filter(row=>['Polygon','MultiPolygon','Circle'].includes(row.geometry.type)).length;
                const routes=expected.filter(row=>row.geometry.type==='LineString').length;
                assert.equal(d.renderedBoundaries,areas+routes);assert.equal(d.renderedLocationMarkers,expected.length-areas-routes);
                assert.equal(d.pagination.pageOnly,false);assert.equal(d.pagination.mapExcludedByPagination,0);assert.equal(d.withGeometry,expected.length);
                assert.equal(h.panels[0].querySelector('.wz-notice-cards').children.length,Math.min(200,expected.length));
                const ids=entities.map(entity=>entity.id).sort(), references=[...entities];
                if(expected.length>200){h.panels[0].querySelector('[data-action="next"]').onclick();await h.settle();
                    assert.deepEqual(h.sources[0].entities.values.map(entity=>entity.id).sort(),ids);
                    assert.ok(references.every(entity=>h.sources[0].entities.getById(entity.id)===entity),'pagination does not recreate entities');}
                matrix.push({mask,available:expected.length,retrieved:d.received,widget:Math.min(200,expected.length),locationOnly:d.renderedLocationMarkers,
                    validAreas:areas,renderedAreas:areas,renderedRoutes:routes,boundariesAndRoutes:d.renderedBoundaries,excludedByPagination:0,entities:d.entityCount,duplicates:d.duplicateEntityIds});
            }else matrix.push({mask,available:0,retrieved:0,widget:0,locationOnly:0,boundariesAndRoutes:0,excludedByPagination:0,entities:0,duplicates:0});
            h.context.disposeNoticeLayers();assert.equal(h.sources.length,0);
        }
        assert.equal(reads,1,'all combinations and widget pages reuse the existing provider snapshot');
        assert.equal(requests,23,'one existing refresh per enabled combination plus existing next-page actions');
        console.log('Synthetic notice matrix (real Cesium entities; no WebGL): '+JSON.stringify(matrix));
    }finally{service.dispose();}
});

test('polygon outlines close exterior and hole rings without closing published routes',async()=>{
    const outer=[[64,23],[67,23],[67,26],[64,26]],hole=[[65,24],[65,25],[66,25],[66,24]];
    const rows=[{...n,id:'open-polygon',geometry:{type:'Polygon',coordinates:[outer,hole]}},
        {...n,id:'multi',geometry:{type:'MultiPolygon',coordinates:[[outer],[outer]]}},
        {...n,id:'route',geometry:{type:'LineString',coordinates:[[64,23],[65,24],[66,24]]}},
        {...n,id:'circle',geometry:{type:'Point',coordinates:[65,24]},metadata:{radiusNm:1,radiusSource:'published'}}];
    const before=JSON.stringify(rows),h=harness(async()=>({ok:true,json:async()=>({notices:rows,mapNotices:rows,total:rows.length})}));
    h.enabled.add('aviation-notam');h.context.initNoticeLayers(h.viewer);await h.settle();
    for(const entity of h.sources[0].entities.values){const p=entity.polyline?.positions.getValue();if(!p)continue;
        assert.equal(Cartesian3.equals(p[0],p.at(-1)),entity.id!=='route',entity.id);
        assert.equal(entity.polyline.width.getValue(),Number(styleDefaults.get('--wz-notice-line-width'))||2);
    }
    assert.equal(JSON.stringify(rows),before,'outline closure does not mutate provider coordinates');h.context.disposeNoticeLayers();
});

test('enabling categories and disabling them preserves TFR entities and shared exercise ownership',async()=>{
    const rows=[{...n,id:'tfr',noticeType:'tfr'}, {...n,id:'shared',noticeType:'tfr',isMilitaryRelated:true,activityType:'exercise'},
        {...n,id:'aviation'}, {...n,id:'naval',noticeType:'navarea'}];
    const h=harness(async url=>{const layers=new URL(url).searchParams.get('layers').split(','), matched=rows.filter(row=>matchesNoticeLayers(row,layers));
        return {ok:true,json:async()=>({notices:matched.slice(0,1),mapNotices:matched,total:matched.length})};});
    h.enabled.add('airspace-tfr');h.context.initNoticeLayers(h.viewer);await h.settle();
    const original=h.sources[0].entities.getById('tfr');
    for(const id of NOTICE_LAYERS){h.enabled.add(id);h.sync();await h.settle();assert.equal(h.sources[0].entities.getById('tfr'),original);}
    assert.equal(h.sources[0].entities.values.length,4);
    h.enabled.delete('airspace-tfr');h.sync();await h.settle();assert.equal(h.sources[0].entities.getById('tfr'),undefined);assert.ok(h.sources[0].entities.getById('shared'));
    h.enabled.delete('military-exercises');h.sync();await h.settle();assert.equal(h.sources[0].entities.getById('shared'),undefined);
    assert.ok(h.sources[0].entities.getById('aviation'));assert.ok(h.sources[0].entities.getById('naval'));h.context.disposeNoticeLayers();
});

test('all notice location markers are cached CSS squares, with opacity and preserved category colors',async()=>{
 const rows=['notam','tfr','airspace','navarea'].map((noticeType,i)=>({...n,id:'square-'+i,noticeType,geometry:{type:'Point',coordinates:[65+i*.1,24]}}));
 const h=harness(async()=>({ok:true,json:async()=>({notices:rows,total:rows.length})}));
 for(const id of NOTICE_LAYERS)h.enabled.add(id);
 h.context.getComputedStyle=()=>({getPropertyValue:key=>key==='--wz-notam-marker-opacity'?'.4':''});
 h.context.initNoticeLayers(h.viewer);await h.settle();
 const entities=h.sources[0].entities.values;assert.equal(entities.length,4);
 for(const entity of entities){assert.equal(entity.point,undefined);assert.ok(entity.billboard);assert.match(decodeURIComponent(entity.billboard.image.getValue()),/<rect /);assert.equal(entity.billboard.color.getValue().alpha,.4);}
 assert.equal(entities[0].billboard.image.getValue(),entities[1].billboard.image.getValue(),'identical styles share the cached marker image');
 assert.equal(h.context.window.__stratopsNoticeDiagnostics().rendered,4);h.context.disposeNoticeLayers();assert.equal(h.context.window.__stratopsNoticeDiagnostics,undefined);
});

test('derived circles show automatically, approximate circles are dashed, and all collection/holes parts survive camera movement',async()=>{
 const polygon={type:'Polygon',coordinates:[[[65,24],[67,24],[67,26],[65,26],[65,24]],[[65.3,24.3],[65.5,24.3],[65.5,24.5],[65.3,24.3]]]};
 const rows=[{...n,id:'derived-circle',geometry:{type:'Point',coordinates:[65,24]},metadata:{radiusNm:3,radiusSource:'derived'},geometrySource:'derived circle'},
 {...n,id:'approx',geometry:{type:'Point',coordinates:[66,24]},metadata:{radiusNm:3,radiusSource:'q-line'}},
 {...n,id:'collection',geometry:{type:'GeometryCollection',geometries:[polygon,{type:'Point',coordinates:[68,24],radiusMeters:5000},{type:'MultiLineString',coordinates:[[[65,24],[67,24]],[[65,25],[67,25]]]}]}}];
 const h=harness(async()=>({ok:true,json:async()=>({notices:rows,total:3})}));h.enabled.add('aviation-notam');h.context.getComputedStyle=()=>({getPropertyValue:key=>key==='--wz-notice-show-radius'?'1':''});
 h.context.initNoticeLayers(h.viewer);await h.settle();const entities=h.sources[0].entities;
 assert.equal(entities.getById('derived-circle').ellipse.semiMajorAxis.getValue(),3*1852);
 assert.ok(entities.getById('approx').polyline.material instanceof RealCesium.PolylineDashMaterialProperty);
 assert.equal(entities.getById('collection').polygon.hierarchy.getValue().holes.length,1);
 assert.ok(entities.getById('collection::hole:0').polyline);
 assert.equal(entities.getById('collection::part:1').ellipse.semiMajorAxis.getValue(),5000);
 assert.ok(entities.getById('collection::part:3').polyline);
 const original=entities.getById('collection');for(let i=0;i<10;i++)h.viewer.scene.requestRender();await h.settle();assert.equal(entities.getById('collection'),original);
 h.context.disposeNoticeLayers();
});
test('restored unconfigured notices stay silent and do not refetch on region entry; explicit user opening remains available',async()=>{
    let calls=0;const h=harness(async()=>{calls++;return {ok:true,json:async()=>({state:'unconfigured',notices:[]})};});
    h.enabled.add('aviation-notam');h.widgetPresentation.set('notices','closed');h.context.initNoticeLayers(h.viewer);await h.settle();assert.equal(calls,1);assert.equal(h.panels.length,0);assert.equal(h.sources.length,0);
    for(let i=0;i<20;i++){for(const fn of h.regionListeners)fn();h.tick();await h.settle();}assert.equal(calls,1);assert.equal(h.timers.size,0);
    for(const fn of h.layerListeners)fn('aviation-notam');await h.settle();assert.equal(calls,2);assert.equal(h.panels.length,0);h.widgetPresentation.set('notices','expanded');assert.equal(h.panels.length,1);assert.equal(h.panels[0].querySelector('h3').textContent,'No permitted provider configured');
    h.context.disposeNoticeLayers();assert.equal(h.panels.length,0);assert.equal(h.events.size,0);
});
test('closing a notice widget survives ordinary refreshes without stopping its valid overlays',async()=>{
    const h=harness(async()=>({ok:true,json:async()=>({notices:[n],total:1})}));h.enabled.add('aviation-notam');h.context.initNoticeLayers(h.viewer);await h.settle();
    const list=h.panels[0], close=list.querySelector('[data-widget-close]');
    list.listeners.get('click')({target:{closest:()=>close}});assert.equal(list.inert,true);
    h.tick();await h.settle();assert.equal(h.panels[0],list);assert.equal(list.inert,true);
    assert.equal(h.sources[0].entities.values.length,1);h.context.disposeNoticeLayers();
});
test('minimizing the notice list leaves its detail open and restoring retains the filter and scroll',async()=>{
    const h=harness(async()=>({ok:true,json:async()=>({notices:[n],total:1})}));
    h.enabled.add('aviation-notam');h.context.initNoticeLayers(h.viewer);await h.settle();
    const main=h.panels[0],status=main.querySelector('[data-action="status"]');
    status.value='all';status.onchange();await h.settle();
    const body=main.querySelector('.wz-widget-body');body.scrollTop=93;
    h.handlers[0].click({position:{}});const detail=h.panels[0];
    h.widgetPresentation.set('notices','minimized');
    h.tick();await h.settle();
    assert.equal(main.inert,true);assert.equal(h.panels[0],detail);
    detail.querySelector('[data-action="close"]').onclick();
    assert.equal(h.panels[0],main);assert.equal(main.inert,true);
    h.widgetPresentation.set('notices','expanded');
    assert.equal(main.inert,false);assert.equal(main.querySelector('[data-action="status"]').value,'all');
    assert.equal(body.scrollTop,93);h.context.disposeNoticeLayers();
});
for (const viewport of ["tablet", "phone portrait", "phone landscape"]) test(`${viewport} notice Back restores the original list, controls, focus and scroll`, async () => {
    const h = harness(async () => ({ ok: true, json: async () => ({ notices: [n], total: 1 }) }));
    const readerState = new Set();
    const document = h.context.document;
    document.body.setAttribute = name => readerState.add(name);
    document.body.removeAttribute = name => readerState.delete(name);
    h.context.desktopWorkspace = {
        getCompactLayout: () => viewport === "phone landscape" ? "landscape" : "portrait",
        getMobileLayout: () => viewport === "tablet" ? null : viewport.split(" ")[1],
        isConstrainedLayout: () => true,
        getBounds: () => ({ left: 24, top: 100, right: 744, bottom: 900 }),
        schedule: () => h.widgetPresentation.reflowPositions(),
    };
    h.enabled.add('aviation-notam');
    h.context.initNoticeLayers(h.viewer);
    await h.settle();
    const list = h.panels[0];
    const status = list.querySelector('[data-action="status"]');
    status.value = 'all';
    status.onchange();
    await h.settle();
    const body = list.querySelector('.wz-widget-body');
    body.scrollTop = 93;
    const card = list.querySelector('[data-action="view"]');
    card.isConnected = true;
    card.focus = () => { document.activeElement = card; };
    card.onclick();
    const detail = h.panels[0];
    const back = detail.querySelector('[data-action="return-list"]');
    assert.equal(back.hidden, false);
    assert.equal(readerState.has('data-tablet-notice-reader'), true);
    assert.equal(list.inert, true);
    assert.equal(h.widgetPresentation.get('notices'), 'expanded');
    back.onclick();
    assert.equal(h.panels[0], list);
    assert.equal(list.inert, false);
    assert.equal(document.activeElement, card);
    assert.equal(list.querySelector('[data-action="status"]').value, 'all');
    assert.equal(body.scrollTop, 93);
    assert.equal(h.enabled.has('aviation-notam'), true);
    card.onclick();
    h.widgetPresentation.set('notices', 'closed');
    h.panels[0].querySelector('[data-action="return-list"]').onclick();
    assert.equal(list.inert, true);
    assert.equal(h.widgetPresentation.get('notices'), 'closed');
    if (viewport !== "tablet") {
        h.handlers[0].click({ position: {} });
        assert.equal(readerState.has('data-tablet-notice-reader'), false, 'the compact map preview leaves room for widgets');
        h.panels[0].querySelector('[data-action="more"]').onclick();
        assert.equal(readerState.has('data-tablet-notice-reader'), true, 'full map details use the same phone reading space');
        h.panels[0].querySelector('[data-action="close"]').onclick();
        assert.equal(readerState.has('data-tablet-notice-reader'), false);
        assert.equal(h.widgetPresentation.get('notices'), 'closed');
    }
    h.context.disposeNoticeLayers();
});
test('region notice work waits for camera settlement and cancels deferred callbacks on disable',async()=>{
    let ready=true,calls=0;const h=harness(async()=>{calls++;return {ok:true,json:async()=>({notices:[n]})};});
    h.enabled.add('aviation-notam');h.context.initNoticeLayers(h.viewer,{canRefresh:()=>ready});await h.settle();assert.equal(calls,1);
    for(const fn of h.regionListeners)fn();ready=false;assert.equal(calls,1,'region callback does not fetch before flight starts');
    h.tick();await h.settle();assert.equal(calls,1);assert.equal(h.timers.size,0);
    ready=true;h.events.get('wz:region-camera-settled')();await h.settle();assert.equal(calls,2);assert.equal(h.sources.length,1);
    for(const fn of h.regionListeners)fn();h.enabled.clear();h.sync();h.tick();await h.settle();assert.equal(calls,2);
    h.context.disposeNoticeLayers();assert.equal(h.events.size,0);assert.equal(h.timers.size,0);assert.equal(h.frames.size,0);
});
test('metadata refresh preserves notice geometry, drag binding, collapsed widget and latest detail values',async()=>{
    let row=n,binds=0;const h=harness(async()=>({ok:true,json:async()=>({notices:[row],total:1})}));h.enabled.add('aviation-notam');
    h.context.initNoticeLayers(h.viewer,{bindFloatingPanel:()=>{binds++;}});await h.settle();
    const entity=h.sources[0].entities.values[0],panel=h.panels[0],before=binds;
    const minimize=panel.querySelector('[data-panel-collapse]');
    panel.listeners.get('click')({target:{closest:()=>minimize}});
    row={...n,metadata:{lastUpdated:'new timestamp'},rawText:'Updated original notice'};h.tick();await h.settle();
    assert.equal(h.sources[0].entities.values[0],entity);assert.equal(h.panels[0],panel);assert.equal(binds,before);assert.equal(panel.inert,true);
    h.widgetPresentation.set('notices','expanded');
    const cards=panel.querySelector('.wz-widget-body').children.find(el=>el.className==='wz-notice-cards');cards.children[0].children.find(el=>el.textContent==='View notice').onclick();
    assert.ok(h.panels[0].querySelector('ul').children.some(el=>el.children.some(child=>child.textContent==='Updated original notice')));
    h.context.disposeNoticeLayers();
});
test('unconfigured and permanently denied notices stop polling; transient errors have one bounded backoff',async()=>{
    for(const status of [200,401,403,404,503]){
        const h=harness(async()=>({ok:status===200,status,json:async()=>({state:'unconfigured',notices:[]})}));h.enabled.add('aviation-notam');h.context.initNoticeLayers(h.viewer);await h.settle();
        assert.equal(h.sources.length,0);assert.equal(h.handlers.length,0);
        if(status===503){for(const delay of [60000,120000,240000,300000,300000]){assert.equal(h.timers.size,1);assert.equal([...h.timers.values()][0].delay,delay);h.tick();await h.settle();}}
        else assert.equal(h.timers.size,0);
        h.context.disposeNoticeLayers();assert.equal(h.timers.size,0);
    }
});
test('notice owner reuses viewer, bounds requests, prevents duplicate init and cleans 25 toggles',async()=>{
    let calls=0;const h=harness(async url=>{calls++;assert.match(url,/minLat=20/);return {ok:true,json:async()=>({notices:[n],total:1})};});
    const unrelated={name:'existing tracker data'};h.sources.push(unrelated);h.context.initNoticeLayers(h.viewer);h.context.initNoticeLayers(h.viewer);
    assert.equal(calls,0);assert.equal(h.layerListeners.size,1);
    for(let i=0;i<25;i++){h.enabled.add('aviation-notam');h.sync();await h.settle();assert.equal(h.sources.length,2);assert.equal(h.handlers.length,1);assert.equal(h.timers.size,1);assert.equal(h.panels.length,1);
        h.enabled.clear();h.sync();await h.settle();assert.deepEqual(h.sources,[unrelated]);assert.equal(h.handlers.length,0);assert.equal(h.timers.size,0);assert.equal(h.panels.length,1);assert.equal(h.panels[0].querySelector('h3').textContent,'Published Notices');assert.equal(h.frames.size,0);}
    h.context.disposeNoticeLayers();assert.equal(h.layerListeners.size,0);assert.equal(h.regionListeners.size,0);assert.equal(h.flights,0);
});
test('stale fetch completion after disable cannot restore resources',async()=>{
    let finish;const h=harness(()=>new Promise(resolve=>{finish=resolve;}));h.context.initNoticeLayers(h.viewer);h.enabled.add('aviation-notam');h.sync();h.enabled.clear();h.sync();
    finish({ok:true,json:async()=>({notices:[n]})});await h.settle();assert.equal(h.sources.length,0);assert.equal(h.handlers.length,0);assert.equal(h.panels.length,1);h.context.disposeNoticeLayers();
});
test('unconfigured/empty/error states contain no fabricated notice fields and use the drag binder',async()=>{
    for(const [payload,status,title]of [[{state:'unconfigured',notices:[]},200,'No permitted provider configured'],[{state:'ready',notices:[]},200,'No notices in selected area'],[{},403,'Notice access denied'],[{},503,'Provider temporarily unavailable']]){
        let binds=0,disposals=0;const h=harness(async()=>({ok:status===200,status,json:async()=>payload}));h.enabled.add('aviation-notam');h.context.initNoticeLayers(h.viewer,{bindFloatingPanel:()=>{binds++;return ()=>disposals++;}});await h.settle();
        assert.equal(h.panels[0].querySelector('h3').textContent,title);assert.equal(h.panels[0].querySelector('ul').children.length,0);assert.ok(binds>=1);
        const list=h.panels[0], collapse=list.querySelector('[data-panel-collapse]');list.listeners.get('click')({target:{closest:()=>collapse}});assert.equal(list.inert,true);h.widgetPresentation.set('notices','expanded');assert.equal(list.inert,false);
        assert.ok(parseFloat(h.panels[0].style.left)>320,'default placement clears a left-side Map Layers panel');
        h.context.disposeNoticeLayers();assert.equal(disposals,binds);assert.equal(h.panels.length,0);
    }
});
test('notice focus preserves existing shared aircraft/naval focus and never changes models',async()=>{
    const h=harness(async()=>({ok:true,json:async()=>({notices:[n]})}));h.enabled.add('aviation-notam');h.context.initNoticeLayers(h.viewer);await h.settle();
    h.handlers[0].click({position:{}});openMore(h);const button=h.panels[0].querySelector('.wz-widget-body').children.find(el=>el.className==='wz-notice-actions').children.find(el=>el.textContent==='Focus area');assert.ok(button);
    h.focus.assetId='existing-aircraft';button.onclick();assert.equal(h.flights,0);h.focus.assetId='existing-vessel';button.onclick();assert.equal(h.flights,0);
    h.focus.assetId='';button.onclick();assert.equal(h.flights,1);h.context.disposeNoticeLayers();
});
test('notice changes reuse unchanged entities, update geometry and prune removed IDs',async()=>{
    let rows=[n];const h=harness(async()=>({ok:true,json:async()=>({notices:rows})}));h.enabled.add('aviation-notam');h.context.initNoticeLayers(h.viewer);await h.settle();const entity=h.sources[0].entities.values[0];
    h.sync();await h.settle();assert.equal(h.sources[0].entities.values[0],entity);
    rows=[{...n,geometry:{type:'Point',coordinates:[66,24]}}];h.sync();await h.settle();assert.notEqual(h.sources[0].entities.values[0],entity);
    rows=[];h.sync();await h.settle();assert.equal(h.sources[0].entities.values.length,0);h.context.disposeNoticeLayers();
});
test('disabling one notice category unloads it before a slow refresh while other notices remain',async()=>{
    let slow=false,finish;const h=harness(()=>slow?new Promise(resolve=>{finish=resolve;}):Promise.resolve({ok:true,json:async()=>({notices:[n,{...n,id:'naval:1',noticeType:'navarea'}]})}));
    h.enabled.add('aviation-notam');h.enabled.add('naval-warnings');h.context.initNoticeLayers(h.viewer);await h.settle();assert.equal(h.sources[0].entities.values.length,2);
    slow=true;h.enabled.delete('aviation-notam');h.sync();assert.equal(h.sources[0].entities.values.length,1);assert.equal(h.sources[0].entities.values[0].id,'naval:1');
    h.context.disposeNoticeLayers();finish({ok:true,json:async()=>({notices:[]})});await h.settle();assert.equal(h.sources.length,0);
});
test('notice toggles coexist with operational trackers, GNSS, orbital assets and basemap rules',()=>{
    const text=fs.readFileSync(new URL('../../../dev/assets/js/warzone-layers.js',import.meta.url),'utf8');
    const c=vm.createContext({isStratOpsFeatureEnabled:()=>true,getStratOpsLayerFeaturePath:()=>'',window:{__stratopsAuthState:{isAuthenticated:true}},document:{body:{classList:{contains:()=>false}},querySelector:()=>null,getElementById:()=>null},localStorage:{setItem(){},getItem:()=>null}});
    vm.runInContext(text.replace(/^import[\s\S]*?from "[^"]+";\r?\n/gm,'').replace(/import\.meta\.env\?\.DEV/g,'false').replace(/export \{[^}]+\};/g,'').replace(/\bexport /g,''),c);
    for(const id of NOTICE_LAYERS)c.setLayer(id,true);
    for(let i=0;i<15;i++){for(const id of ['aircraft','naval','gnss','orbital-assets'])c.setLayer(id,true);
        for(const id of NOTICE_LAYERS)assert.equal(c.isLayerEnabled(id),true);
        c.setLayer('naval-warnings',false);assert.equal(c.isLayerEnabled('naval'),true);c.setLayer('naval-warnings',true);
        c.setLayer('aviation-notam',false);assert.equal(c.isLayerEnabled('aircraft'),true);c.setLayer('aviation-notam',true);}
    for(const id of ['orbital-assets','aircraft','naval']){c.setLayer(id,false);for(const notice of NOTICE_LAYERS)assert.equal(c.isLayerEnabled(notice),true,`Leaving ${id} preserves ${notice}`);}
});
const env={SKYSPY_ENABLED:'true',SKYSPY_AIRCRAFT_ENABLED:'true',SKYSPY_USAGE_APPROVED:'true',SKYSPY_BASE_URL:'https://feed.example.org',SKYSPY_ALLOWED_HOSTS:'feed.example.org'};
const at=Date.parse('2026-11-15T12:00:00Z');
test('SkySpy aircraft timestamps, units and strict ICAO24 pass existing identity fusion without military promotion',async()=>{
    const p=createSkySpyAircraftProvider({env,now:()=>at,fetchImpl:async()=>new Response(JSON.stringify({now:at/1000,aircraft:[{hex:'AE1234',flight:'TEST1',type:'C17',alt:12000,gs:320,lat:24,lon:65,military:true},{hex:'bad',lat:24,lon:65}]}))});
    const {observations}=await p.fetchObservations();assert.equal(observations.length,1);const row=observations[0];assert.equal(row.altitude_ft,12000);assert.equal(row.aircraft_type,'C17');assert.equal(row.military_hint,false);assert.equal(row.metadata.provider_military_claim,true);assert.equal(row.observed_at,new Date(at).toISOString());
    const merged=mergeAircraftObservations([row,{...row,source:'adsb_lol'}],{now:at});assert.equal(merged.length,1);p.dispose();
    const database=createPlaneAlertMilitaryDatabase({initialCsv:'$ICAO,$Registration,$Operator,$Type,$ICAO Type,#CMPG\nAE1234,82-1234,United States Air Force,Boeing C-17,C17,Mil'});
    const enriched=await database.enrichObservations([row]);assert.equal(enriched.observations[0].metadata.aircraft_identity.confidence,'strongly_supported_military');
});
test('SkySpy disabled defaults and 403 source isolation preserve other configured providers',async()=>{
    let calls=0;const disabled=createSkySpyAircraftProvider({fetchImpl:()=>{calls++;throw Error('no fetch');}});assert.equal(disabled.enabled,false);await disabled.fetchObservations();assert.equal(calls,0);
    const p=createSkySpyAircraftProvider({env,now:()=>at,fetchImpl:async()=>{calls++;return new Response('',{status:403});}});
    await assert.rejects(p.fetchObservations(),error=>error.status===403);await assert.rejects(p.fetchObservations());assert.equal(calls,1);
    const providers=createAircraftProviders({});assert.ok(providers.some(p=>p.id==='adsb_lol'));assert.ok(providers.some(p=>p.id==='airplanes_live'));assert.equal(providers.find(p=>p.id==='skyspy').enabled,false);p.dispose();
});
test('SkySpy rejects absent/stale source timestamps instead of fabricating fresh observations',async()=>{
    for(const now of [undefined,(at-600000)/1000]){const p=createSkySpyAircraftProvider({env,now:()=>at,fetchImpl:async()=>new Response(JSON.stringify({now,aircraft:[{hex:'AE1234',lat:24,lon:65}]}))});assert.equal((await p.fetchObservations()).observations.length,0);p.dispose();}
});

test('NOTAM polygons preserve source rings and CSS line width; Q-line radius defaults to a point',async()=>{
    const point={...n,id:'point:1',geometry:{type:'Point',coordinates:[65,24]},metadata:{radiusNm:300}};
    const h=harness(async()=>({ok:true,json:async()=>({notices:[n,point]})}));
    const css=new Map([['--wz-notice-line-width','4'],['--wz-notice-fill-opacity','.12']]);
    h.context.getComputedStyle=()=>({getPropertyValue:key=>css.get(key)||''});
    h.enabled.add('aviation-notam');h.context.initNoticeLayers(h.viewer);await h.settle();
    const polygon=h.sources[0].entities.getById(n.id),marker=h.sources[0].entities.getById(point.id);
    assert.equal(polygon.polyline.width.getValue(),4);assert.equal(polygon.polygon.hierarchy.getValue().positions.length,4);
    assert.equal(polygon.polygon.height,undefined,'published area uses the terrain-clamped Entity path');assert.equal(polygon.polyline.clampToGround.getValue(),true);
    assert.match(polygon.polygon.material.image.getValue().context.fill,/0\.12\)/);assert.ok(marker.billboard);assert.equal(marker.point,undefined);assert.equal(marker.ellipse,undefined);
    css.set('--wz-notice-line-width','3');css.set('--wz-notice-marker-size','14');h.events.get('wz:notice-style-refresh')();
    assert.equal(h.sources[0].entities.getById(n.id),polygon);assert.equal(polygon.polyline.width.getValue(),3);assert.equal(marker.billboard.width.getValue(),14);
    h.context.disposeNoticeLayers();assert.equal(h.events.size,0);
});
test('notice popup persists outside and on Escape; releases owned handlers',async()=>{
    const h=harness(async()=>({ok:true,json:async()=>({notices:[n]})}));h.enabled.add('aviation-notam');h.context.initNoticeLayers(h.viewer);await h.settle();
    h.handlers[0].click({position:{x:20,y:20}});assert.match(h.panels[0].className,/wz-notice-preview/);
    const panel=h.panels[0];panel.contains=target=>target===panel;
    h.events.get('pointerdown')({type:'pointerdown',target:panel});assert.equal(h.panels.length,2);
    h.events.get('pointerdown')({type:'pointerdown',target:{}});assert.equal(h.panels.length,2);assert.notEqual(h.panels[0].className,'wz-notice-popup');
    h.handlers[0].click({position:{}});h.events.get('keydown')({type:'keydown',key:'Enter'});assert.equal(h.panels.length,2);
    h.events.get('keydown')({type:'keydown',key:'Escape'});assert.equal(h.panels.length,2);assert.notEqual(h.panels[0].className,'wz-notice-popup');
    h.context.disposeNoticeLayers();assert.equal(h.events.size,0);assert.equal(h.handlers.length,0);assert.equal(h.sources.length,0);
});

test('duplicate layer notifications share one pending request and a mid-drag response waits for release',async()=>{
    let calls=0,finish;const h=harness(()=>{calls++;return new Promise(resolve=>finish=resolve);});
    h.enabled.add('aviation-notam');h.context.initNoticeLayers(h.viewer);for(let i=0;i<100;i++)h.sync();assert.equal(calls,1);
    h.events.get('pointerdown')({type:'pointerdown',target:h.viewer.scene.canvas});finish({ok:true,json:async()=>({notices:[n]})});await h.settle();
    assert.equal(h.sources[0].entities.values.length,0,'no geometry submitted during held drag');
    h.events.get('pointerup')({type:'pointerup'});await h.settle();assert.equal(h.sources[0].entities.values.length,1);
    h.events.get('wheel')({target:h.viewer.scene.canvas});h.sync();assert.equal(calls,1,'wheel burst defers notice refresh');
    h.enabled.clear();h.sync();h.tick();await h.settle();assert.equal(calls,1);assert.equal(h.sources.length,0);
    h.context.disposeNoticeLayers();assert.equal(h.events.size,0);assert.equal(h.frames.size,0);assert.equal(h.timers.size,0);
});

test('notice category toggles preserve the shared list and close only an ineligible detail',async()=>{
    const naval={...n,id:'naval:1',noticeType:'navarea'};
    const h=harness(async()=>({ok:true,json:async()=>({notices:[n,naval]})}));h.enabled.add('aviation-notam');h.context.initNoticeLayers(h.viewer);await h.settle();
    h.handlers[0].click({position:{}});h.events.get('pointerdown')({type:'pointerdown',target:{}});
    h.enabled.add('naval-warnings');h.sync();await h.settle();assert.equal(h.panels.length,2);assert.equal(h.sources[0].entities.values.length,2);
    h.enabled.delete('aviation-notam');h.sync();await h.settle();assert.equal(h.panels.length,1);assert.deepEqual(h.sources[0].entities.values.map(e=>e.id),['naval:1']);
    h.enabled.clear();h.sync();assert.equal(h.panels.length,1);assert.equal(h.sources.length,0);
    h.enabled.add('aviation-notam');h.enabled.add('naval-warnings');h.sync();await h.settle();assert.equal(h.panels.length,1);assert.equal(h.sources[0].entities.values.length,2);
    h.context.disposeNoticeLayers();assert.equal(h.events.size,0);assert.equal(h.frames.size,0);
});
test('notice Focus toggles to Unfocus and restores an independent snapshot of the real previous view',async()=>{
    const h=harness(async()=>({ok:true,json:async()=>({notices:[n]})}));h.enabled.add('aviation-notam');h.context.initNoticeLayers(h.viewer);await h.settle();h.handlers[0].click({position:{}});openMore(h);
    const button=h.panels[0].querySelector('.wz-widget-body').children.find(el=>el.className==='wz-notice-actions').children.find(el=>el.textContent==='Focus area');
    const previous=Cartesian3.clone(h.viewer.camera.positionWC);button.onclick();assert.equal(button.textContent,'Unfocus');assert.equal(h.flights,1);
    h.viewer.camera.positionWC.x=999;button.onclick();assert.equal(button.textContent,'Focus area');assert.equal(h.restores.length,1);
    assert.deepEqual(h.restores[0].destination,previous);assert.deepEqual(h.restores[0].orientation.direction,new Cartesian3(-1,0,0));assert.deepEqual(h.restores[0].orientation.up,new Cartesian3(0,0,1));
    button.onclick();h.panels[0].querySelector('button').onclick();
    const controls=h.panels[0].querySelector('.wz-widget-body').children.find(el=>el.className==='wz-notice-controls');assert.ok(controls.children.some(el=>el.textContent==='Unfocus'));
    h.enabled.clear();h.sync();assert.equal(h.restores.length,2,'turning off the focused notice restores its previous view');h.context.disposeNoticeLayers();
});
test('region changes and other tracker focus invalidate notice return views without camera theft',async()=>{
    const h=harness(async()=>({ok:true,json:async()=>({notices:[n]})}));h.enabled.add('aviation-notam');h.context.initNoticeLayers(h.viewer);await h.settle();
    const open=()=>{h.handlers[0].click({position:{}});openMore(h);return h.panels[0].querySelector('.wz-widget-body').children.find(el=>el.className==='wz-notice-actions').children.find(el=>el.textContent==='Focus area');};
    const button=open();button.onclick();h.focus.assetId='aircraft';h.events.get('wz:asset-focus-changed')();assert.equal(button.textContent,'Focus area');assert.equal(h.restores.length,0);
    h.focus.assetId='';button.onclick();for(const fn of h.regionListeners)fn();assert.equal(h.restores.length,0);h.enabled.clear();h.sync();assert.equal(h.restores.length,0);h.context.disposeNoticeLayers();
});

test('notice polygons share immutable style materials and refresh them together without recreating entities',async()=>{
    const h=harness(async()=>({ok:true,json:async()=>({notices:[n,{...n,id:'other'}]})}));
    const css=new Map();h.context.getComputedStyle=()=>({getPropertyValue:key=>css.get(key)||''});h.enabled.add('aviation-notam');h.context.initNoticeLayers(h.viewer);await h.settle();
    const [a,b]=h.sources[0].entities.values,old=a.polygon.material;assert.equal(a.polygon.material,b.polygon.material);
    css.set('--wz-notice-fill-opacity','.3');h.events.get('wz:notice-style-refresh')();
    assert.equal(h.sources[0].entities.getById(a.id),a);assert.equal(a.polygon.material,b.polygon.material);assert.notEqual(a.polygon.material,old);assert.match(a.polygon.material.image.getValue().context.fill,/0\.3\)/);
    h.context.disposeNoticeLayers();assert.equal(h.sources.length,0);
});

test('published circles, multipart areas, routes and real-width corridors render without inventing Q-line areas',async()=>{
 const rows=[{...n,id:'circle',geometry:{type:'Point',coordinates:[65,24]},metadata:{radiusNm:5,radiusSource:'published'}},
 {...n,id:'qline',geometry:{type:'Point',coordinates:[66,24]},metadata:{radiusNm:100,radiusSource:'q-line'}},
 {...n,id:'multi',geometry:{type:'MultiPolygon',coordinates:[n.geometry.coordinates,[[[70,24],[71,24],[71,25],[70,24]]]]}},
 {...n,id:'route',geometry:{type:'LineString',coordinates:[[65,24],[67,26]]}},
 {...n,id:'corridor',geometry:{type:'LineString',coordinates:[[65,24],[67,26]]},metadata:{corridorWidthMeters:2000}}];
 const h=harness(async()=>({ok:true,json:async()=>({notices:rows})}));h.enabled.add('aviation-notam');h.context.initNoticeLayers(h.viewer);await h.settle();
 assert.equal(h.sources[0].entities.getById('circle').ellipse.semiMajorAxis.getValue(),5*1852);assert.ok(h.sources[0].entities.getById('circle').polyline.positions.getValue().length>8);
 assert.equal(h.sources[0].entities.getById('qline').ellipse,undefined);assert.ok(h.sources[0].entities.getById('multi::part:1').polygon);
 assert.equal(h.sources[0].entities.getById('route').polyline.positions.getValue().length,2);assert.equal(h.sources[0].entities.getById('corridor').corridor.width.getValue(),2000);
 const ids=h.sources[0].entities.values.map(e=>e.id);h.tick();await h.settle();assert.deepEqual(h.sources[0].entities.values.map(e=>e.id),ids);
 h.enabled.clear();h.sync();assert.equal(h.sources.length,0);h.context.disposeNoticeLayers();assert.equal(h.timers.size,0);
});
test('camera settlement never auto-selects; explicit preview persists and Take Shot cancels on OFF',async()=>{
 const h=harness(async()=>({ok:true,json:async()=>({notices:[n]})}));const moving=new RealCesium.Event(),settled=new RealCesium.Event();
 h.viewer.camera.moveStart=moving;h.viewer.camera.moveEnd=settled;h.viewer.camera.positionWC=Cartesian3.multiplyByScalar(Cartesian3.fromDegrees(65,24),1.1,new Cartesian3());
 Object.assign(h.viewer.scene.canvas,{clientWidth:800,clientHeight:600,getBoundingClientRect:()=>({left:0,top:0})});
 h.context.Cesium.SceneTransforms={worldToWindowCoordinates:()=>({x:400,y:300})};h.context.Cesium.EllipsoidalOccluder=class{isPointVisible(){return true;}};
 let captures=0,cancelled=0;h.enabled.add('aviation-notam');h.context.initNoticeLayers(h.viewer,{loadCapture:async()=>({startNoticeCapture(_viewer,notice){assert.equal(notice.id,n.id);captures++;return ()=>cancelled++;}})});await h.settle();
 const firePreview=()=>{for(const [id,fn]of [...h.timers])if(fn.delay===180){h.timers.delete(id);fn();}};
 moving.raiseEvent();firePreview();assert.notEqual(h.panels[0].className,'wz-notice-popup wz-notice-preview');settled.raiseEvent();firePreview();assert.notEqual(h.panels[0].className,'wz-notice-popup wz-notice-preview');h.handlers[0].click({position:{x:400,y:300}});assert.match(h.panels[0].className,/wz-notice-preview/);
 const panel=h.panels[0];moving.raiseEvent();assert.notEqual(panel.style.display,'none');settled.raiseEvent();firePreview();assert.equal(h.panels[0],panel);assert.notEqual(panel.style.display,'none');
 const actions=panel.querySelector('.wz-widget-body').children.find(el=>el.className==='wz-notice-actions');assert.ok(actions.children.some(el=>el.getAttribute('data-action')==='more'));actions.children.find(el=>el.getAttribute('data-action')==='shot').onclick();await new Promise(resolve=>setImmediate(resolve));assert.equal(captures,1);
 h.enabled.clear();h.sync();assert.equal(cancelled,1);h.context.disposeNoticeLayers();assert.equal(moving.numberOfListeners,0);assert.equal(settled.numberOfListeners,0);assert.equal(h.timers.size,0);
});
test('local expiry removes expired geometry without fetching or resurrecting multipart notices',async()=>{
 let now=Date.now(),calls=0;const row={...n,id:'expiry',effectiveFrom:new Date(now-1000).toISOString(),effectiveUntil:new Date(now+1000).toISOString(),geometry:{type:'MultiPolygon',coordinates:[n.geometry.coordinates,n.geometry.coordinates]}};
 const h=harness(async()=>{calls++;return {ok:true,json:async()=>({notices:[row]})};});class Clock extends Date{static now(){return now;}}
 h.context.Date=Clock;h.context.noticeStatus=notice=>noticeStatus(notice,now);h.context.nextNoticeBoundary=notice=>nextNoticeBoundary(notice,now);
 h.enabled.add('aviation-notam');h.context.initNoticeLayers(h.viewer);await h.settle();assert.equal(h.sources[0].entities.values.length,2);
 now+=1002;for(const [id,fn]of [...h.timers])if(fn.delay<2000){h.timers.delete(id);fn();}
 await h.settle();assert.equal(h.sources[0].entities.values.length,0);assert.equal(calls,1);h.context.disposeNoticeLayers();
});

function anchoredHarness(fetchImpl){
 const h=harness(fetchImpl),render=new RealCesium.Event();let point={x:400,y:300},visible=true;
 h.viewer.scene.postRender=render;h.viewer.scene.canvas.getBoundingClientRect=()=>({left:0,top:0,right:1600,bottom:1000});
 Object.assign(h.context.window,{innerWidth:1600,innerHeight:1000});
 h.context.Cesium.SceneTransforms={worldToWindowCoordinates:()=>point};h.context.Cesium.EllipsoidalOccluder=class{isPointVisible(){return visible;}};
 return Object.assign(h,{render,setPoint(p){point=p;},hideAnchor(){visible=false;},position(){const popup=h.panels[0];popup.offsetWidth=300;popup.offsetHeight=200;popup.getBoundingClientRect=()=>{const left=parseFloat(popup.style.left),top=parseFloat(popup.style.top);return {left,top,right:left+300,bottom:top+200,width:300,height:200};};render.raiseEvent();render.raiseEvent();return popup;}});
}

test('NOTAM preview placement prefers left, falls back right, avoids panels and clamps small viewports',()=>{
 const h=harness(async()=>({ok:true,json:async()=>({notices:[]})})),place=h.context.placeNoticePreview;
 const bounds={left:11,top:11,right:1589,bottom:989};
 assert.deepEqual(JSON.parse(JSON.stringify(place(800,500,300,200,bounds,55))),{left:445,top:400});
 assert.equal(place(100,500,300,200,bounds,55).left,155);
 const panel={left:400,right:760,top:100,bottom:900};
 const result=place(800,500,300,200,bounds,55,[panel]);assert.equal(result.left,855);
 const small=place(100,80,280,220,{left:11,top:11,right:309,bottom:249},55);
 assert.ok(small.left>=11&&small.left+280<=309&&small.top>=11&&small.top+220<=249);
});

test('MORE and return to preview share a side and right-edge anchor through repeated expansion',async()=>{
 const h=anchoredHarness(async()=>({ok:true,json:async()=>({notices:[n]})}));
 h.enabled.add('aviation-notam');h.context.initNoticeLayers(h.viewer);await h.settle();
 h.setPoint({x:900,y:400});h.handlers[0].click({position:{x:900,y:400}});const popup=h.position();
 for(let i=0;i<5;i++){
  const right=parseFloat(popup.style.left)+popup.offsetWidth,top=popup.style.top;
  popup.offsetWidth=500;popup.offsetHeight=400;openMore(h);h.render.raiseEvent();
  assert.equal(parseFloat(popup.style.left)+500,right);assert.equal(popup.style.top,top);
  assert.equal(h.panels[0],popup);assert.equal(h.render.numberOfListeners,1);
  popup.offsetWidth=300;popup.offsetHeight=200;h.handlers[0].click({position:{x:900,y:400}});h.render.raiseEvent();
  assert.equal(parseFloat(popup.style.left)+300,right);
 }
 popup.querySelector('[data-action="close"]').onclick();assert.equal(h.render.numberOfListeners,0);h.context.disposeNoticeLayers();
});

test('CSS controls actual billboard dimensions, independent colors, geometry and live style refresh',async()=>{
 const rows=[{...n,id:'normal',geometry:{type:'Point',coordinates:[65,24]}},{...n,id:'critical',geometry:{type:'Point',coordinates:[66,24]},metadata:{severity:'critical'}}];
 const h=harness(async()=>({ok:true,json:async()=>({notices:rows})}));const css=new Map();let observer,disconnected=0;
 h.context.getComputedStyle=()=>({getPropertyValue:name=>css.get(name)||''});
 h.context.MutationObserver=class{constructor(fn){this.callback=fn;observer=this;}observe(){}disconnect(){disconnected++;}};
 h.enabled.add('aviation-notam');h.context.initNoticeLayers(h.viewer);await h.settle();
 const normal=h.sources[0].entities.getById('normal'),critical=h.sources[0].entities.getById('critical');
 const image=entity=>decodeURIComponent(entity.billboard.image.getValue().split(',')[1]);
 assert.equal(normal.billboard.width.getValue(),12);assert.equal(normal.billboard.height.getValue(),12);
 assert.notEqual(image(normal),image(critical),'status colors remain distinct without an override');
 for(const [key,value]of Object.entries({'marker-width':'24px','marker-height':'16px','marker-border-width':'3px',
  'marker-radius':'5px','marker-background':'#123456','marker-color':'#abcdef','popup-gap':'80px'}))css.set('--wz-notam-'+key,value);
 for(let i=0;i<20;i++)observer.callback();assert.equal(h.frames.size,1);await h.settle();assert.equal(h.frames.size,0);
 assert.equal(h.sources[0].entities.getById('normal'),normal);assert.equal(normal.billboard.width.getValue(),24);assert.equal(normal.billboard.height.getValue(),16);
 assert.match(image(normal),/viewBox="0 0 24 16"/);assert.match(image(normal),/rx="5"/);assert.match(image(normal),/stroke-width="3"/);
 assert.match(image(normal),/fill="rgb\(18,52,86\)"/);assert.match(image(normal),/stroke="rgb\(171,205,239\)"/);
 assert.equal(image(normal),image(critical),'an explicit color override applies to both');
 css.delete('--wz-notam-marker-color');observer.callback();await h.settle();assert.notEqual(image(normal),image(critical));
 const componentCss=fs.readFileSync(new URL('../../../dev/assets/css/warzone-components.css',import.meta.url),'utf8');
 assert.match(componentCss,/opacity:\s*var\(--wz-notam-connector-opacity\)/);assert.match(componentCss,/stroke-width:\s*var\(--wz-notam-connector-width\)/);
 h.context.disposeNoticeLayers();assert.equal(disconnected,1);assert.equal(h.frames.size,0);
});

test('NOTAM hover coalesces pointer events and preserves selected scale without a continuous loop',async()=>{
 const h=harness(async()=>({ok:true,json:async()=>({notices:[{...n,geometry:{type:'Point',coordinates:[65,24]}}]})}));
 h.context.Cesium.ScreenSpaceEventType.MOUSE_MOVE=1;h.enabled.add('aviation-notam');h.context.initNoticeLayers(h.viewer);await h.settle();
 const marker=h.sources[0].entities.getById(n.id);
 for(let i=0;i<50;i++)h.handlers[0].hover({endPosition:{x:i,y:50}});
 assert.equal(h.frames.size,1);await h.settle();assert.equal(h.frames.size,0);assert.equal(marker.billboard.scale.getValue(),1.08);
 h.handlers[0].click({position:{}});assert.equal(marker.billboard.scale.getValue(),Number(styleDefaults.get('--wz-notam-marker-selected-scale')));
 h.viewer.scene.pick=()=>undefined;h.handlers[0].hover({endPosition:{x:0,y:0}});await h.settle();assert.equal(marker.billboard.scale.getValue(),Number(styleDefaults.get('--wz-notam-marker-selected-scale')));
 h.handlers[0].hover({endPosition:{x:1,y:1}});h.context.disposeNoticeLayers();assert.equal(h.frames.size,0);
});

test('unchanged camera skips popup layout while ResizeObserver invalidates it and disconnects on close',async()=>{
 const h=anchoredHarness(async()=>({ok:true,json:async()=>({notices:[n]})}));let observer,disconnected=0;
 h.context.ResizeObserver=class{constructor(callback){this.callback=callback;observer=this;}observe(){}disconnect(){disconnected++;}};
 h.viewer.camera.viewMatrix=RealCesium.Matrix4.clone(RealCesium.Matrix4.IDENTITY);
 h.enabled.add('aviation-notam');h.context.initNoticeLayers(h.viewer);await h.settle();h.handlers[0].click({position:{x:400,y:300}});
 const popup=h.position();let reads=0;const rect=popup.getBoundingClientRect;popup.getBoundingClientRect=()=>{reads++;return rect();};
 for(let i=0;i<20;i++)h.render.raiseEvent();assert.equal(reads,0);
 observer.callback();popup.offsetHeight=250;h.render.raiseEvent();assert.equal(popup.style.top,'190px');
 popup.querySelector('[data-action="close"]').onclick();assert.equal(disconnected,1);assert.equal(h.render.numberOfListeners,0);h.context.disposeNoticeLayers();
});

test('selected NOTAM connector follows its projected anchor, fades toward preview, reuses one SVG and cleans up',async()=>{
 const h=anchoredHarness(async()=>({ok:true,json:async()=>({notices:[{...n,geometry:{type:'Point',coordinates:[65,24]}}]})}));
 const css=new Map([['--wz-notam-connector-color','#00ff00']]);h.context.getComputedStyle=()=>({getPropertyValue:key=>css.get(key)||''});
 h.context.document.createElementNS=(_ns,tag)=>{const el=h.context.document.createElement(tag);Object.defineProperty(el,'classList',{value:{add:name=>{el.className=name;}}});return el;};
 h.enabled.add('aviation-notam');h.context.initNoticeLayers(h.viewer);await h.settle();
 h.handlers[0].click({position:{x:400,y:300}});const popup=h.position();
 const svg=h.panels.find(el=>el.className==='wz-notice-preview-leader'),line=svg.querySelector('line');
 assert.ok(svg);assert.equal(line.getAttribute('x1'),'400');assert.equal(line.getAttribute('y1'),'300');
 assert.equal(svg.style.color,'rgb(0,255,0)');
 assert.equal(line.getAttribute('x2'),String(parseFloat(popup.style.left)+300));
 assert.deepEqual(svg.querySelectorAll('stop').map(stop=>stop.getAttribute('offset')),['0%','75%','100%']);
 assert.equal(svg.getAttribute('aria-hidden'),'true');
 const marker=h.sources[0].entities.getById(n.id);assert.equal(marker.point,undefined);assert.equal(marker.billboard.scale.getValue(),Number(styleDefaults.get('--wz-notam-marker-selected-scale')));
 const image=decodeURIComponent(marker.billboard.image.getValue().split(',')[1]);assert.match(image,/<rect /);assert.match(image,/fill="rgba\(0,0,0,0\)"/);assert.match(image,/rx="2"/);
 h.setPoint({x:700,y:450});h.render.raiseEvent();assert.equal(line.getAttribute('x1'),'700');assert.equal(line.getAttribute('y1'),'450');
 css.set('--wz-notam-connector-color','#ff0000');css.set('--wz-notam-popup-gap','80px');h.events.get('wz:notice-style-refresh')();h.render.raiseEvent();
 assert.equal(svg.style.color,'rgb(255,0,0)');assert.equal(popup.style.left,'320px');
 assert.equal(h.panels.filter(el=>el.className==='wz-notice-preview-leader').length,1);
 popup.querySelector('[data-action="close"]').onclick();assert.equal(h.panels.includes(svg),false);assert.equal(h.render.numberOfListeners,0);
 assert.equal(marker.billboard.scale.getValue(),1);h.context.disposeNoticeLayers();
});
test('anchored selection retains the main DOM, binds no popup drag, follows camera and closes at every edge',async()=>{
 for(const point of [{x:-10,y:300},{x:1600,y:300},{x:400,y:-20},{x:400,y:1000},null]){
  let binds=0;const h=anchoredHarness(async()=>({ok:true,json:async()=>({notices:[n]})}));h.enabled.add('aviation-notam');h.context.initNoticeLayers(h.viewer,{bindFloatingPanel:()=>{binds++;}});await h.settle();
  const main=h.panels[0],before=binds;main.querySelector('.wz-widget-body').scrollTop=123;h.handlers[0].click({position:{x:400,y:300}});const popup=h.position();
  assert.equal(binds,before);assert.equal(main.inert,false);assert.equal(popup.id,'warzone-notice-popup');assert.equal(popup.querySelector('[data-action="collapse"]'),null);assert.ok(popup.querySelector('[data-action="close"]'));assert.equal(h.render.numberOfListeners,1);
  h.setPoint({x:500,y:400});h.render.raiseEvent();assert.equal(popup.style.left,'145px');assert.equal(popup.style.top,'290px');assert.equal(h.panels[0],popup);
  if(point)h.setPoint(point);else h.hideAnchor();h.render.raiseEvent();assert.equal(h.panels[0],main);assert.equal(main.querySelector('.wz-widget-body').scrollTop,123);assert.equal(h.render.numberOfListeners,0);
  h.context.disposeNoticeLayers();assert.equal(h.panels.length,0);
 }
});
test('selected record survives updates, primitive replacement and disappearance; X restores the same widget',async()=>{
 let rows=[n];const h=anchoredHarness(async()=>({ok:true,json:async()=>({notices:rows,total:rows.length})}));h.enabled.add('aviation-notam');h.context.initNoticeLayers(h.viewer);await h.settle();const main=h.panels[0];
 h.handlers[0].click({position:{x:400,y:300}});const popup=h.position();openMore(h);
 rows=[{...n,rawText:'Updated selected notice',geometry:{type:'Point',coordinates:[65,24]}}];h.tick();await h.settle();assert.equal(h.panels[0],popup);assert.equal(main.inert,false);
 assert.ok(popup.querySelector('ul').children.some(el=>el.children.some(child=>child.textContent==='Updated selected notice')));assert.equal(h.render.numberOfListeners,1);
 rows=[];h.tick();await h.settle();assert.equal(h.panels[0],popup);assert.equal(h.sources[0].entities.values.length,0);h.render.raiseEvent();assert.equal(h.panels[0],popup);
 popup.querySelector('button').onclick();assert.equal(h.panels[0],main);assert.equal(h.render.numberOfListeners,0);h.context.disposeNoticeLayers();
});
