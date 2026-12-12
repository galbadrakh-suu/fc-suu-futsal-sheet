import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { resolve, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const site = 'https://fixture.test';
const share = 'https://football.suu.mn';
const jpeg = await readFile(resolve(root, 'preview.jpg'));
const tailwind = await readFile(process.env.SUU_TEST_TAILWIND);
const articles = ['static', 'missing', 'stale', 'draft'].map(name => ({
    id:'news_'+name, title:name, summary:'Summary', body:'Body', revision:2, updatedAt:1234567890000,
    status:name==='draft'?'draft':'published', category:'League',
    images:[{id:'img_cover',name:name+' cover'}]
}));

test('validated static cover, API fallbacks, cache and public draft filtering', async t => {
    const browser = await chromium.launch({ executablePath:process.env.SUU_TEST_CHROMIUM || '/usr/bin/chromium', args:['--no-sandbox'] });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport:{width:1440,height:1100} });
    const calls = {};
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const mark = key => { calls[key] = (calls[key] ?? 0)+1; };
    const visible = name => page.locator('#tab-news img[alt="'+name+' cover"]:not([hidden])');
    await page.route('**/*', async route => {
        const req = route.request();
        const url = new URL(req.url());
        const cors = {'access-control-allow-origin':'*'};
        if(url.hostname==='cdn.tailwindcss.com') return route.fulfill({body:tailwind,contentType:'application/javascript'});
        if(url.hostname==='script.google.com') {
            if(url.searchParams.has('newsImage')){
                mark('api:'+url.searchParams.get('article'));
                return route.fulfill({json:{ok:true,mime:'image/jpeg',base64:jpeg.toString('base64')},headers:cors});
            }
            if(url.searchParams.has('news')) return route.fulfill({json:{ok:true,newsVersion:1,ready:true,entries:articles},headers:cors});
            return route.fulfill({json:{ok:true},headers:cors});
        }
        if(url.origin===share){
            const id = url.pathname.split('/')[2].replace('.html','');
            if(url.pathname.endsWith('.jpg')){
                mark('jpg:'+id);
                return id==='news_missing' ? route.fulfill({status:404}) : route.fulfill({body:jpeg,contentType:'image/jpeg'});
            }
            mark('meta:'+id);
            const version = id==='news_stale' ? '1-1234567890000' : '2-1234567890000';
            return route.fulfill({headers:cors,contentType:'text/html',body:`<head>
                <meta name="suu-news-version" content="${version}">
                <meta name="suu-share-format" content="1">
                <meta property="og:url" content="${share}/news/${id}.html">
                <meta property="og:image" content="${share}/news/${id}/cover-img_cover.jpg"></head>`});
        }
        if(url.origin===site){
            const filepath = resolve(root, '.'+(url.pathname==='/'?'/index.html':url.pathname));
            const mime = {'.js':'application/javascript','.css':'text/css','.html':'text/html'}[extname(filepath)];
            try { return await route.fulfill({body:await readFile(filepath),contentType:mime}); } catch (_) {}
        }
        return route.fulfill({status:404});
    });
    await page.goto(site+'/#news');
    for(const name of ['static','missing','stale']){
        const img = page.locator('#tab-news img[alt="'+name+' cover"]');
        await img.locator('..').scrollIntoViewIfNeeded();
        await visible(name).waitFor();
    }
    assert.match(await visible('static').getAttribute('src'), /^https:\/\/football\.suu\.mn\//);
    for (const name of ['missing','stale']) assert.match(await visible(name).getAttribute('src'), /^data:image\/jpeg/);
    assert.equal(await page.locator('#tab-news img[alt="draft cover"]').count(),0);
    assert.equal(calls['meta:news_static'],1);
    assert.equal(calls['api:news_static'],undefined);
    assert.equal(calls['jpg:news_missing'],1);
    assert.equal(calls['api:news_missing'],1);
    assert.equal(calls['jpg:news_stale'],undefined);
    assert.equal(calls['api:news_stale'],1);
    await page.locator('#tab-news [data-news-open="news_static"]').first().click();
    await visible('static').waitFor();
    assert.equal(calls['meta:news_static'],1);
    assert.equal(calls['api:news_static'],undefined);
    assert.deepEqual(errors,[]);
});
