const express = require('express');
const path = require('node:path');
const { routeMiddleware } = require('../dev/marketing/config/public-routes.cjs');
const app = express();
// Independent static preview: no environment loading, API proxy, authentication or polling.
const directory = path.resolve(__dirname, '../public-site');
const pages = path.join(directory, 'pages');
// Redirect old URLs before static serving; internally resolve clean URLs to generated HTML.
app.use(routeMiddleware);
app.get(['/404', '/404/', '/404.html', '/pages/404.html'], (_req, res) => res.status(404).sendFile(path.join(pages, '404.html')));
app.use(express.static(directory, { index: false, redirect: false }));
app.use((_req, res) => res.status(404).sendFile(path.join(pages, '404.html')));
app.listen(4175, '127.0.0.1', () => console.log('Public website preview: http://127.0.0.1:4175'));
