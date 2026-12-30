const path = require('node:path');
const fs = require('node:fs');
const webpack = require('webpack');
const HtmlWebpackPlugin = require('html-webpack-plugin');
const CopyPlugin = require('copy-webpack-plugin');
const MiniCssExtractPlugin = require('mini-css-extract-plugin');
const CssMinimizerPlugin = require('css-minimizer-webpack-plugin');
const domains = require('./apps/shared/stratops-domains.json');
const contactSettings = require('./dev/marketing/config/contact.json');
const publicRoutes = require('./dev/marketing/config/public-routes.cjs');
const marketingRoutes = publicRoutes.routes;

class CleanMarketingUrlsPlugin {
  apply(compiler) {
    compiler.hooks.compilation.tap('CleanMarketingUrlsPlugin', compilation => {
      HtmlWebpackPlugin.getHooks(compilation).beforeEmit.tap('CleanMarketingUrlsPlugin', data => {
        data.html = publicRoutes.normalizeHtml(data.html);
        return data;
      });
    });
  }
}

// Marketing output is always separate from the operational app's production/ directory.
// Both builds reuse dev/assets/fonts/stratops without modifying that source directory.
module.exports = (_env = {}, argv = {}) => {
  const root = __dirname;
  const isDev = argv.mode === 'development';
  const environment = isDev ? require('./scripts/dev-environment.cjs').getDevelopmentEnvironment(root) : null;
  const siteRoot = path.join(root, 'dev/marketing');
  const privacyPolicyPartial = path.join(root, 'dev/partials/stratops-privacy-policy.html');
  const output = path.join(root, 'public-site');
  const marketingWebAssets = path.join(siteRoot, 'assets/images/web');
  const illustrationAssets = path.join(siteRoot, 'assets/images/illustration');
  const portalDomains = isDev ? { ...domains, portalOrigin: 'http://localhost:4173' } : domains;
  const configuredContact = (process.env.STRATOPS_CONTACT_API_URL || contactSettings.contactApiBaseUrl || '').trim().replace(/\/+$/, '');
  if (configuredContact && !/^https:\/\/[\w.-]+(?::\d+)?(?:\/[\w/-]*)?$/.test(configuredContact) &&
    !(isDev && /^http:\/\/localhost:\d+$/.test(configuredContact))) {
    throw new Error('STRATOPS_CONTACT_API_URL must be a public HTTPS API base URL (localhost HTTP is allowed for dev only).');
  }
  const partials = (name, page) => {
    if (name === 'stratops-privacy-policy') return fs.readFileSync(privacyPolicyPartial, 'utf8');
    if (!['header', 'footer', 'icons', 'dialogs', 'illustration'].includes(name)) throw new Error('Unknown marketing partial: ' + name);
    const raw = fs.readFileSync(path.join(siteRoot, 'partials', name + '.html'), 'utf8');
    return raw
      .replace("{{STRATOPS_NEWSLETTER_FORM}}", () => fs.readFileSync(path.join(root, 'dev/partials/stratops-newsletter.html'), 'utf8'))
      .replace("{{STRATOPS_ACCOUNT_DIALOG}}", () => fs.readFileSync(path.join(root, 'dev/partials/stratops-account.html'), 'utf8'))
      .replace(/{{PORTAL_ORIGIN}}/g, portalDomains.portalOrigin)
      .replace(/{{HOME_PREFIX}}/g, page === 'index' ? '' : '/')
      .replace(/{{DOMAIN_LINK_(\w+)}}/g, (_, domain) => page === 'index' ? '#domains' : '/capabilities#' + domain)
      .replace(/{{NAV_GROUP_(\w+)}}/g, (_, section) => marketingRoutes.find(r => r.name === page)?.parent === section.toLowerCase() ? 'data-current-section' : '')
      .replace(/{{NAV_ROUTE_([\w-]+)}}/g, (_, route) => page === route ? 'aria-current="page"' : '')
      .replace(/{{NAV_(HOME|ADVANTAGE|CAPABILITIES|INTELLIGENCE|ABOUT|PARTNERS|CONTACT|LEGAL)}}/g,
        (_, section) => (page === (section === 'HOME' ? 'index' : section.toLowerCase()) ? 'aria-current="page"' : ''));
  };
  const buildPage = (name) => new HtmlWebpackPlugin({
    template: path.join(siteRoot, 'pages', name + '.html'),
    filename: 'pages/' + name + '.html',
    inject: 'body',
    scriptLoading: 'defer',
    templateParameters: compilation => {
      if (name === 'index') compilation?.fileDependencies.add(path.join(siteRoot, 'partials/illustration.html'));
      compilation?.fileDependencies.add(privacyPolicyPartial);
      for (const part of ['header', 'footer', 'icons', 'dialogs']) compilation?.fileDependencies.add(path.join(siteRoot, 'partials', part + '.html'));
      compilation?.fileDependencies.add(path.join(siteRoot, 'config/routes.json'));
      compilation?.fileDependencies.add(path.join(siteRoot, 'config/legacy-anchors.json'));
      return { domains: portalDomains, pageName: name, partials: part => partials(part, name) };
    }
  });
  return {
    mode: isDev ? 'development' : 'production',
    entry: path.join(siteRoot, 'assets/js/site.js'),
    output: { path: output, filename: isDev ? 'assets/site.js' : 'assets/site.[contenthash:8].js', publicPath: '/', clean: true },
    ...(isDev ? { watchOptions: environment.watchOptions } : {}),
    module: { rules: [{ test: /\.css$/i, use: [isDev ? 'style-loader' : MiniCssExtractPlugin.loader, { loader: 'css-loader', options: { url: false, import: true } }] }] },
    optimization: { minimizer: ['...', new CssMinimizerPlugin({ parallel: false })] },
    plugins: [
      new webpack.DefinePlugin({
        STRATOPS_CONTACT_API_BASE: JSON.stringify(configuredContact),
        STRATOPS_AUDIENCE_ANALYTICS_TOKEN: JSON.stringify(process.env.STRATOPS_MARKETING_ANALYTICS_TOKEN || ""),
        STRATOPS_NEWSLETTER_PUBLIC: JSON.stringify((process.env.STRATOPS_NEWSLETTER_PUBLIC ?? "true") === "true"),
        STRATOPS_ACCOUNTS_PUBLIC: JSON.stringify((process.env.STRATOPS_ACCOUNTS_PUBLIC ?? "true") === "true"),
      }),
      ...(!isDev ? [new MiniCssExtractPlugin({ filename: 'assets/site.[contenthash:8].css' })] : []),
      new CleanMarketingUrlsPlugin(),
      // Build only the active marketing pages declared in config/routes.json.
      ...marketingRoutes.map(route => buildPage(route.name)),
      new HtmlWebpackPlugin({ template: path.join(siteRoot, 'pages/404.html'), filename: 'pages/404.html', inject: false }),
      new CopyPlugin({
        patterns: [
          { from: 'dev/marketing/assets/videos', to: 'assets/videos' },
          { from: 'dev/assets/images/web/stratops-og-preview.jpg', to: 'assets/web/stratops-og-preview.jpg' },
          { from: 'dev/assets/fonts/Chakra_Petch/ChakraPetch-SemiBold.ttf', to: 'assets/chakra-semibold.ttf' },
          { from: 'dev/assets/fonts/Chakra_Petch/OFL.txt', to: 'assets/chakra-OFL.txt' },
          { from: 'dev/assets/fonts/stratops', to: 'assets/fonts/stratops', globOptions: { ignore: ['**/*.json'] } },
          { from: 'dev/assets/Branding/StratOps-Branding/stratops-full-logo.svg', to: 'assets/stratops.svg' },
          { from: 'dev/assets/Branding/Battlespacex-Branding/battlespacex-full-logo.svg', to: 'assets/battlespacex.svg' },
          // Marketing owns its footer logo. Use the shared branding file only as a fallback.
          ...(!fs.existsSync(path.join(marketingWebAssets, 'battlespacex-full-logo.svg')) ? [{
            from: 'dev/assets/Branding/Battlespacex-Branding/battlespacex-full-logo.svg',
            to: 'assets/images/web/battlespacex-full-logo.svg'
          }] : []),
          { from: 'dev/marketing/seo/robots.txt', to: 'robots.txt' },
          { from: 'dev/marketing/seo/sitemap.xml', to: 'sitemap.xml', transform: content => publicRoutes.normalizeSitemap(content.toString('utf8')) },
          ...['mkt-report-dashboard.webp', 'mkt-notam-shot.webp', 'mkt-military-3d.webp', 'mkt-operational-globe.webp'].map(name => ({
            from: 'dev/assets/images/web/' + name,
            to: 'assets/images/web/' + name,
            noErrorOnMissing: true
          })),
          // Real, user-supplied StratOps screenshots optimized for the marketing website.
          { from: marketingWebAssets, to: 'assets/images/web', noErrorOnMissing: false },
          { from: illustrationAssets, to: 'assets/images/illustration', noErrorOnMissing: false },
          ...['stratops-full-logo.png', 'header-1.jpg', 'header-2.jpg', 'header-3.jpg'].map(name => ({
            from: path.join(siteRoot, 'assets/images/email', name), to: 'assets/images/email/' + name
          })),
          {
            from: 'dev/assets/images/web/mkt-footer-bg-1.jpg', to: 'assets/images/web/mkt-footer-bg-1.jpg'
          },
        ].map(pattern => ({
          ...pattern,
          globOptions: {
            ...(pattern.globOptions || {}),
            ignore: [...((pattern.globOptions || {}).ignore || []), '**/[Tt][Hh][Uu][Mm][Bb][Ss].[Dd][Bb]'],
          },
        }))
      })
    ],
    // App dev server stays on 4173. Marketing dev server stays on 4174.
    devServer: {
      port: 4174, open: { target: ['/'] },
      static: [
        { directory: marketingWebAssets, publicPath: '/assets/images/web', watch: false },
        { directory: illustrationAssets, publicPath: '/assets/images/illustration', watch: false },
        { directory: path.join(root, 'dev/assets/fonts/stratops'), publicPath: '/assets/fonts/stratops', watch: false }
      ],
      // Resolve clean marketing URLs before webpack's asset middleware.
      // Unknown URLs must not fall back to the homepage.
      historyApiFallback: false,
      hot: true, liveReload: true, headers: { 'Cache-Control': 'no-store' },
      setupMiddlewares(middlewares, devServer) {
        require('./scripts/dev-stratops-accounts.cjs').mountDevStratOpsAccounts(devServer.app);
        middlewares.unshift({ name: 'clean-marketing-routes', middleware: (req, res, next) => {
          if ((req.method === 'GET' || req.method === 'HEAD') && /^\/404\/?(?:\?|$)/.test(req.url)) {
            req.url = req.url.replace(/^\/404\/?/, '/pages/404.html');
            return next();
          }
          return publicRoutes.routeMiddleware(req, res, next);
        } });
        return middlewares;
      },
      client: { overlay: { errors: true, warnings: false, runtimeErrors: true } }
    },
    performance: { hints: 'warning' },
    devtool: false
  };
};
