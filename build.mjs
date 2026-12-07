import {build} from 'esbuild';
import {mkdir,readFile} from 'node:fs/promises';
const {version}=JSON.parse(await readFile('package.json','utf8'));
await mkdir('dist',{recursive:true});
const banner=`// ==UserScript==
// @name         MOOC 弹题 AI 补充助手（校准预览版）
// @namespace    yahu.local.mooc-popup-helper
// @version      ${version}
// @description  支持自定义模型的中国大学 MOOC 视频弹题助手，兼容 OCS 单题联调。
// @match        https://icourse163.org/mooc/learn/*
// @match        https://www.icourse163.org/mooc/learn/*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @grant        GM_xmlhttpRequest
// @connect      generativelanguage.googleapis.com
// @connect      localhost
// @connect      icourse163.org
// @run-at       document-idle
// @noframes
// @license      MIT
// ==/UserScript==`;
const notice='\n\n/*! OCS protocol reference — original MIT notice:\n'+await readFile('OCS-LICENSE.txt','utf8')+'\n*/';
await build({entryPoints:['src/main.ts'],bundle:true,format:'iife',target:'chrome137',outfile:'dist/mooc-popup-helper.user.js',banner:{js:banner+notice},define:{__VERSION__:JSON.stringify(version)},legalComments:'inline'});
await build({entryPoints:['src/test-entry.ts'],bundle:true,format:'iife',globalName:'FixtureAPI',target:'chrome137',outfile:'dist/fixture-api.js'});
await build({entryPoints:['src/core.ts','src/transport.ts'],bundle:true,format:'esm',platform:'node',outdir:'dist/test'});
