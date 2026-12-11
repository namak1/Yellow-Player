import {chromium} from 'playwright';
import {spawn} from 'node:child_process';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','preview','--host','127.0.0.1','--port','4173'],{stdio:'inherit'});
let browser;
try{
 for(let i=0;i<100;i++){try{if((await fetch('http://127.0.0.1:4173/')).ok)break;}catch{}await new Promise(r=>setTimeout(r,100));}
 browser=await chromium.launch({headless:true});
 const page=await browser.newPage({viewport:{width:1400,height:1000}});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto('http://127.0.0.1:4173/');
 const prefs=()=>page.getByRole('button',{name:'Preferences',exact:true}).click();
 const dialog=page.getByRole('dialog');
 const drag=async(dx,dy)=>{const h=await page.locator('.dialog-drag-handle').boundingBox();await page.mouse.move(h.x+120,h.y+h.height/2);await page.mouse.down();await page.mouse.move(h.x+120+dx,h.y+h.height/2+dy,{steps:12});await page.mouse.up();};
 await prefs();await dialog.waitFor();const initial=await dialog.boundingBox();
 await drag(-160,60);const moved=await dialog.boundingBox();assert.ok(moved.x<initial.x-100);assert.ok(moved.y>initial.y+30);
 await page.getByRole('button',{name:'Close dialog',exact:true}).click();await prefs();let reopened=await dialog.boundingBox();assert.ok(Math.abs(moved.x-reopened.x)<2&&Math.abs(moved.y-reopened.y)<2);
 await page.reload();await prefs();reopened=await dialog.boundingBox();assert.ok(Math.abs(moved.x-reopened.x)<2&&Math.abs(moved.y-reopened.y)<2);
 await page.getByLabel('Subtitle text direction',{exact:true}).selectOption('rtl');assert.equal(await page.getByLabel('Subtitle text direction',{exact:true}).inputValue(),'rtl');
 await page.locator('.dialog-drag-handle').focus();await page.keyboard.press('ArrowRight');const keyboard=await dialog.boundingBox();assert.ok(Math.abs(keyboard.x-reopened.x-10)<2);
 await page.locator('.dialog-drag-handle h2').dblclick();const centered=await dialog.boundingBox();assert.ok(Math.abs(centered.x-(1400-centered.width)/2)<2);
 await page.getByRole('button',{name:'Close dialog',exact:true}).click();
 await page.locator('input[type=file]').nth(1).setInputFiles('tests/fixtures/test.srt');
 await page.getByRole('button',{name:'Yellow Player menu',exact:true}).click();await page.getByRole('menuitem',{name:'Subtitles',exact:true}).hover();await page.getByRole('menuitem',{name:'Subtitle browser / editor…',exact:true}).click();
 await page.getByRole('dialog',{name:'cues',exact:true}).waitFor();const subtitleInitial=await dialog.boundingBox();await drag(100,40);const subtitleMoved=await dialog.boundingBox();assert.ok(subtitleMoved.x>subtitleInitial.x+60);
 await page.getByRole('button',{name:'Close dialog',exact:true}).click();await prefs();const prefAgain=await dialog.boundingBox();assert.ok(Math.abs(prefAgain.x-centered.x)<2);
 await drag(5000,5000);let edge=await dialog.boundingBox();assert.ok(edge.x+edge.width<=1400&&edge.y+edge.height<=1000);
 await page.setViewportSize({width:600,height:420});await page.waitForTimeout(150);edge=await dialog.boundingBox();assert.ok(edge.x>=0&&edge.y>=0&&edge.x+edge.width<=601&&edge.y+edge.height<=421);
 await page.getByRole('button',{name:'Close dialog',exact:true}).click();
 await page.setViewportSize({width:1400,height:1000});await page.getByRole('button',{name:'Fullscreen',exact:true}).click();await page.keyboard.press('F5');await dialog.waitFor();edge=await dialog.boundingBox();assert.ok(edge.x>=0&&edge.y>=0&&edge.x+edge.width<=1401&&edge.y+edge.height<=1001);
 await mkdir('artifacts',{recursive:true});await page.screenshot({path:'artifacts/movable-preferences.png'});
 await page.evaluate(async () => { if (document.fullscreenElement) await document.exitFullscreen(); });
 await page.getByRole('button',{name:'Close dialog',exact:true}).click();
 await testSubtitleOpening(page);
 await testManualSubtitleEncoding(page);
 await testVolumeBoost(await browser.newPage({viewport:{width:1200,height:800}}));
 assert.deepEqual(errors,[]);console.log('PASS: Preferences and Subtitle Browser drag, persisted independent positions, controls, keyboard move, centering, edge bounds, resize and fullscreen');
}finally{await browser?.close();server.kill();}


async function testSubtitleOpening(page) {
 const video = page.locator('video');
 await page.locator('#yellow-player-media-input').setInputFiles('tests/fixtures/embedded.mkv');
 await page.waitForFunction(() => document.querySelector('video').readyState >= 2);
 const seek = async time => {
  await video.evaluate((element, time) => { element.pause(); element.currentTime = time; }, time);
  await page.waitForFunction(() => !document.querySelector('video').seeking);
 };
 const timestamp = ms => `00:00:${String(Math.floor(ms / 1000)).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`;
 const srt = Array.from({length: 650}, (_, index) => {
  const start = index * 4;
  return `${index + 1}\n${timestamp(start)} --> ${timestamp(start + 2)}\nTest cue ${index + 1}`;
 }).join('\n\n');
 await page.locator('input[type=file]').nth(1).setInputFiles({
  name: 'long-track.srt', mimeType: 'application/x-subrip', buffer: Buffer.from(srt),
 });
 await page.getByText('1 subtitle track loaded', {exact: true}).waitFor();
 await page.keyboard.press('.'); // Delay subtitles by 500 ms.

 const dialog = page.getByRole('dialog', {name: 'cues', exact: true});
 const openFromMenu = async () => {
  await page.getByRole('button', {name: 'Yellow Player menu', exact: true}).click();
  await page.getByRole('menuitem', {name: 'Subtitles', exact: true}).hover();
  await page.getByRole('menuitem', {name: 'Subtitle browser / editor…', exact: true}).click();
 };
 const selected = dialog.locator('tr[aria-selected="true"]');
 const assertSelected = async number => {
  const row = selected.filter({hasText: `Test cue ${number}`});
  await row.waitFor();
  assert.equal(await row.locator('td').first().textContent(), String(number));
  assert.ok(await row.evaluate(element => {
   const row = element.getBoundingClientRect();
   const table = element.closest('.cue-table');
   const header = table.querySelector('thead').getBoundingClientRect();
   return row.top >= header.bottom - 1 && row.bottom <= table.getBoundingClientRect().bottom + 1;
  }), `Cue ${number} should be visible inside the table`);
 };
 const close = () => dialog.getByRole('button', {name: 'Close dialog', exact: true}).click();

 await seek(3.001);
 await openFromMenu();
 await assertSelected(626);
 assert.equal(await video.evaluate(element => element.currentTime), 3.001);
 await seek(0.901);
 await assertSelected(626);
 await dialog.getByRole('button', {name: 'Previous lines', exact: true}).click();
 assert.equal(await dialog.locator('tbody tr').count(), 500);
 await dialog.getByRole('button', {name: 'Next lines', exact: true}).click();
 assert.equal(await dialog.locator('tbody tr').count(), 150);
 await dialog.getByRole('textbox', {name: 'Search subtitle text', exact: true}).fill('Test cue 649');
 assert.equal(await dialog.locator('tbody tr').count(), 1);
 await close();

 await page.getByRole('button', {name: 'Subtitle browser', exact: true}).click();
 await assertSelected(101);
 await close();

 await seek(3.003);
 await page.getByRole('button', {name: 'Subtitle controls', exact: true}).click();
 await page.getByRole('button', {name: 'Browse subtitle lines', exact: true}).click();
 await assertSelected(627);
 await close();
 console.log('PASS: Subtitle editor opens at playback in all three entry points, including a delayed track, a gap, and cues past 500');
}


async function testManualSubtitleEncoding(page) {
 const subtitle = Buffer.concat([
  Buffer.from('1\n00:00:00,000 --> 00:00:04,000\n'),
  Buffer.from('d3e1c7e320cfe6d3cac7e421', 'hex'),
 ]);
 await page.locator('input[type=file]').nth(1).setInputFiles({
  name: 'legacy-persian.srt', mimeType: 'application/x-subrip', buffer: subtitle,
 });
 const active = page.locator('.subtitle-text:not(.secondary)');
 await active.getByText('سلام دوستان!', {exact: true}).waitFor();
 const sidebar = page.locator('aside');
 const encoding = sidebar.getByRole('combobox', {name: 'Subtitle encoding', exact: true});
 const reload = sidebar.getByRole('button', {name: 'Reload current subtitle', exact: true});
 await encoding.selectOption('windows-1252');
 await reload.click();
 await active.getByText('ÓáÇã ÏæÓÊÇä!', {exact: true}).waitFor();
 await encoding.selectOption('windows-1256');
 await reload.click();
 await active.getByText('سلام دوستان!', {exact: true}).waitFor();
 console.log('PASS: Subtitles sidebar reloads the selected file using the chosen encoding');
}


async function testVolumeBoost(page) {
 await page.addInitScript(() => {
  const contexts = new WeakMap();
  const createGain = AudioContext.prototype.createGain;
  AudioContext.prototype.createGain = function () {
   const node = createGain.call(this);
   contexts.set(node.gain, this);
   return node;
  };
  const setTargetAtTime = AudioParam.prototype.setTargetAtTime;
  AudioParam.prototype.setTargetAtTime = function (target, time, constant) {
   const context = contexts.get(this);
   if (context) window.lastOutputGain = {target, state: context.state};
   return setTargetAtTime.call(this, target, time, constant);
  };
 });
 await page.goto('http://127.0.0.1:4173/');
 const volume = page.getByRole('slider', {name:'Volume',exact:true});
 assert.equal(await volume.getAttribute('aria-valuetext'), '100%');
 const waitForGain = target => page.waitForFunction(target =>
  window.lastOutputGain?.target === target && window.lastOutputGain.state === 'running', target);
 const stage = page.locator('.stage');
 const open = file => page.locator('#yellow-player-media-input').setInputFiles(file);
 await open('tests/fixtures/audio-tracks.m4a');
 await page.waitForFunction(() => document.querySelector('video').readyState >= 2);
 await volume.press('End');
 await waitForGain(10);
 assert.equal(await volume.getAttribute('aria-valuetext'), '1000%');
 assert.equal(await page.locator('video').evaluate(video => video.volume), 1);

 await stage.click({position:{x:10,y:10}});
 await page.keyboard.press('ArrowDown');
 await waitForGain(9.95);
 await page.getByRole('button',{name:'Yellow Player menu',exact:true}).click();
 await page.getByRole('menuitem',{name:'Audio',exact:true}).hover();
 await page.getByRole('menuitem',{name:/^Volume up/}).click();
 await waitForGain(10);
 await stage.dispatchEvent('wheel', {deltaY:100});
 await waitForGain(9.95);
 await stage.dispatchEvent('wheel', {deltaY:-100});
 await waitForGain(10);
 const mute = page.getByRole('button',{name:'Mute',exact:true});
 await mute.click();
 await waitForGain(0);
 await mute.click();
 await waitForGain(10);

 await open('tests/fixtures/audio-ac3.mkv');
 await page.getByText('Software audio decoder active · AC3', {exact:true}).waitFor();
 await waitForGain(10);
 await page.evaluate(() => {
  const prefs = JSON.parse(localStorage.getItem('yellow-settings'));
  localStorage.setItem('yellow-settings', JSON.stringify({...prefs, volume: 0.4}));
 });
 await page.reload();
 assert.equal(await volume.getAttribute('aria-valuetext'), '100%');
 await open('tests/fixtures/audio-tracks.m4a');
 await page.waitForFunction(() => document.querySelector('video').readyState >= 2);
 assert.equal(await page.locator('video').evaluate(video => video.volume), 1);
 await volume.press('End');
 await waitForGain(10);
 console.log('PASS: volume reaches 1000% with the slider, shortcuts, menu, wheel, and software-decoded audio');
}
