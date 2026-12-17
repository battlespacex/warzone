'use strict';

const { readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { Script } = require('node:vm');

const hooks = {
    'app-default': ['docs/04-development/stratops-entry-cloudfront.js', 'stratOpsEntryAliasRedirect'],
    marketing: ['deploy/cloudfront-marketing-rewrites.example.js', 'stratOpsMarketingPosterRedirect'],
};

function prepareEntryEdge(mode, live) {
    if (!Object.hasOwn(hooks, mode)) throw new Error('Select app-default or marketing.');
    const [template, hook] = hooks[mode];
    const definition = readFileSync(join(__dirname, '..', template), 'utf8').split('\nfunction handler(event) {')[0];
    const handlers = [...live.matchAll(/(^[ \t]*)(async[ \t]+)?function[ \t]+handler(?=[ \t]*\()/gm)];
    if (handlers.length !== 1 || live.includes('stratOpsPreviousViewerRequest') || live.includes(hook)) {
        throw new Error('The live function needs manual review before merging.');
    }
    const [, indent, asyncKeyword = ''] = handlers[0];
    const previous = live.replace(handlers[0][0], indent + asyncKeyword + 'function stratOpsPreviousViewerRequest');
    const code = [previous, definition, asyncKeyword + 'function handler(event) {',
        '    return ' + hook + '(event.request) || stratOpsPreviousViewerRequest(event);',
        '}', ''].join('\n');
    new Script(code);
    if (Buffer.byteLength(code, 'utf8') > 10 * 1024) throw new Error('Merged function exceeds the CloudFront Functions size limit.');
    return code;
}

if (require.main === module) {
    const [mode, source, output] = process.argv.slice(2);
    if (!source || !output) throw new Error('Usage: node scripts/prepare-stratops-entry-edge.cjs <app-default|marketing> <live.js> <review.js>');
    writeFileSync(output, prepareEntryEdge(mode, readFileSync(source, 'utf8')), { flag: 'wx' });
}
module.exports = { prepareEntryEdge };
