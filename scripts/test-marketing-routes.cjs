'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const r = require('../dev/marketing/config/public-routes.cjs');
const edge = vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(__dirname,'cloudfront/marketing-clean-urls.js'),'utf8'),edge);
assert.deepEqual(Array.from(edge.marketingPages),r.routes.map(x=>x.name));
const request = (uri, querystring={}, host='stratops.space', method='GET') => edge.handler({request:{uri,method,querystring,headers:{host:{value:host}}}});
for (const {name} of r.routes) {
  const canonical = r.canonicalPath(name), artifact = r.artifactPath(name);
  assert.equal(r.resolvePath(canonical).artifact,artifact);
  assert.equal(request(canonical).uri,artifact);
  for (const alias of [`/${name}.html`, `/pages/${name}.html`, `/${name}/`, `/pages/${name}`, `/pages/${name}/`]) {
    assert.equal(r.normalizeUrl(alias+'?a=1#section'),canonical+'?a=1#section');
    const response=request(alias,{a:{value:'1'}});
    assert.equal(response.statusCode,301);
    assert.equal(response.headers.location.value,canonical+'?a=1');
    let redirect;
    r.routeMiddleware({method:'GET',url:alias+'?a=1'},{redirect:(status,url)=>{redirect=[status,url]}},()=>assert.fail('Alias must redirect'));
    assert.deepEqual(redirect,[301,canonical+'?a=1']);
  }
  const req={method:'HEAD',url:canonical+'?a=1'};
  let called=false;
  r.routeMiddleware(req,{},()=>{called=true});
  assert(called); assert.equal(req.url,artifact+'?a=1');
}
for(const url of ['/assets/site.js','/api/stratops','/unknown','/dashboard','/pages/missing.html','/404']){
  assert.equal(r.resolvePath(url),null);assert.equal(r.normalizeUrl(url),url);assert.equal(request(url).uri,url);
}
assert.equal(request('/pages/legal.html',{},'app.stratops.space').uri,'/pages/legal.html');
assert.equal(request('/pages/legal.html',{},'stratops.space','POST').uri,'/pages/legal.html');
assert.equal(request('/pages/legal.html',{tag:{value:'a',multiValue:[{value:'a'},{value:'b%20c'}]}}).headers.location.value,'/legal?tag=a&tag=b%20c');
assert.equal(r.normalizeHtml(`<a href="/pages/legal.html#privacy">Legal</a><link rel="canonical" href="https://stratops.space/legal/"><meta property="og:url" content="https://stratops.space/pages/legal.html"><a href="https://app.stratops.space/pages/legal.html">App</a><script src="/assets/site.js"></script>`),`<a href="/legal#privacy">Legal</a><link rel="canonical" href="https://stratops.space/legal"><meta property="og:url" content="https://stratops.space/legal"><a href="https://app.stratops.space/pages/legal.html">App</a><script src="/assets/site.js"></script>`);
assert.equal(r.normalizeSitemap('<loc>https://stratops.space/pages/legal.html</loc>'),'<loc>https://stratops.space/legal</loc>');
assert.equal(r.normalizeUrl('https://external.example/pages/legal.html'),'https://external.example/pages/legal.html');
assert.equal(r.normalizeUrl('//external.example/legal/'),'//external.example/legal/');
assert.equal(r.normalizeUrl('#privacy'),'#privacy');
for (const uri of ['/advantages','/advantages/','/pages/advantages.html','/legal//']) {
  const target = uri.includes('advantage') ? '/advantage' : '/legal';
  assert.equal(request(uri).headers.location.value,target);
  assert.equal(r.normalizeUrl(uri),target);
}
assert.equal(request('/pages/legal.html',{a:{value:'1'}},'www.stratops.space').headers.location.value,'https://stratops.space/legal?a=1');
assert.equal(request('/assets/site.js',{},'www.stratops.space').headers.location.value,'https://stratops.space/assets/site.js');
assert.equal(request('/',{},'www.stratops.space').headers.location.value,'https://stratops.space/');
assert.equal(request('/api/contact',{},'stratops.space','POST').uri,'/api/contact');
assert.equal(request('/advantages/',{},'stratops.space','POST').uri,'/pages/advantage.html');
assert.equal(request('/pages/legal.html',{},'stratops.space','HEAD').headers.location.value,'/legal');
console.log('All marketing route tests passed.');
