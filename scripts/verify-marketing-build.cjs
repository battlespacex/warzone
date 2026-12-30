"use strict";
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const site = path.join(root, 'public-site');
const test = (relative) => fs.existsSync(path.join(site,relative));
const { routes, publicOrigin, canonicalPath, artifactPath, normalizeHtml, normalizeSitemap } = require('../dev/marketing/config/public-routes.cjs');
const pageFiles = routes.map(({name}) => artifactPath(name).slice(1));
const required = [...pageFiles, 'pages/404.html','sitemap.xml','robots.txt','assets/stratops.svg',
 'assets/fonts/stratops/stratops-icon-font.woff'];
let errors = [];
for (const rel of required) if (!test(rel)) errors.push('Missing marketing artifact: public-site/'+rel);
if (!fs.existsSync(path.join(site,'assets'))) errors.push('Marketing assets directory missing');
else {
 const assetNames = fs.readdirSync(path.join(site,'assets'));
 if (!assetNames.some(n => /^site\.[a-f0-9]{8}\.js$/.test(n))) errors.push('Compiled marketing JS missing');
 if (!assetNames.some(n => /^site\.[a-f0-9]{8}\.css$/.test(n))) errors.push('Compiled marketing CSS missing');
}
for(const {name} of routes){
 const p=artifactPath(name).slice(1);
 const filename=path.join(site,p);
 if (!fs.existsSync(filename)) continue;
 const content=fs.readFileSync(filename,'utf8');
 if (/\<\%[=-]?|\{\{NAV_/.test(content)) errors.push('Unresolved template in '+p);
 if(!/<title>/.test(content) || !/rel="canonical"/.test(content)) errors.push('Missing SEO metadata in '+p);
 const canonical = content.match(/<link\b[^>]*\brel=["']canonical["'][^>]*>/i)?.[0];
 const href = canonical?.match(/\bhref=["']([^"']+)["']/i)?.[1];
 // Advantage is a non-indexable legacy page whose existing SEO canonical points
 // to Capabilities. Its public route remains /advantage; preserve that SEO policy.
 const expectedCanonical = publicOrigin + canonicalPath(name === 'advantage' ? 'capabilities' : name);
 if (href !== expectedCanonical) errors.push('Incorrect canonical URL in '+p+': '+href+' (expected '+expectedCanonical+')');
 if (normalizeHtml(content) !== content) errors.push('Non-canonical marketing links in '+p);
}
if (test('sitemap.xml')) {
 const sitemap = fs.readFileSync(path.join(site,'sitemap.xml'),'utf8');
 if (normalizeSitemap(sitemap) !== sitemap) errors.push('Non-canonical marketing URLs in sitemap.xml');
}
if(!process.argv.includes('--marketing-only') && !fs.existsSync(path.join(root,'production/pages/index.html'))) errors.push('Operational production/pages/index.html is missing');
if(errors.length){errors.forEach(e=>console.error('[build-check] '+e));process.exit(1)}
console.log('[build-check] Marketing pages/ HTML files, assets, icon font and bundled JS/CSS present.');
if(!process.env.STRATOPS_CONTACT_API_URL){
 try{const c=require('../dev/marketing/config/contact.json'); if(!c.contactApiBaseUrl) console.warn('[build-check] Contact form requires AWS API endpoint configuration before live submissions work.')}catch{}
}
