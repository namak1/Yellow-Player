import{test}from'node:test';import assert from'node:assert/strict';import{decodeSubtitleText,parseSubtitles,activeCues,timestamp,formatTime}from'../src/subtitles';
test('SRT BOM CRLF multiline and RTL',()=>{const cues=parseSubtitles('\uFEFF1\r\n00:00:01,250 --> 00:00:03,500\r\nسلام دنیا\r\nHello\r\n','a.srt');assert.deepEqual(cues,[{start:1.25,end:3.5,text:'سلام دنیا\nHello'}]);});
test('positive delay appears later; negative appears earlier',()=>{const cues=[{start:1,end:2,text:'x'}];assert.equal(activeCues(cues,1,500).length,0);assert.equal(activeCues(cues,1.5,500).length,1);assert.equal(activeCues(cues,2.5,500).length,0);assert.equal(activeCues(cues,.5,-500).length,1);});
test('seeking backwards and paused clock are deterministic',()=>{const c=[{start:1,end:2,text:'a'},{start:10,end:20,text:'b'}];assert.equal(activeCues(c,12,0)[0].text,'b');assert.equal(activeCues(c,1,0)[0].text,'a');assert.deepEqual(activeCues(c,1,0),activeCues(c,1,0));});
test('VTT settings and overlap, safe text',()=>{const c=parseSubtitles('WEBVTT\n\nNOTE ignore\n\nname\n00:01.000 --> 00:03.000 align:start\n<b>A</b>\n\n00:02.000 --> 00:04.000\n<script>alert(1)</script>','x.vtt');assert.equal(c.length,2);assert.equal(activeCues(c,2.5,0).length,2);assert.equal(c[1].text,'alert(1)');});
test('ASS respects event field order and commas',()=>{const c=parseSubtitles('[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01.00,0:00:02.50,Default,,0,0,0,,{\\b1}Hello, world\\Nسلام','a.ass');assert.deepEqual(c,[{start:1,end:2.5,text:'Hello, world\nسلام'}]);});
test('malformed cues rejected',()=>{assert.deepEqual(parseSubtitles('1\nBAD --> 00:02.000\nx\n\n00:03 --> 00:02\ny','x.srt'),[]);assert.ok(Number.isNaN(timestamp('hello')));});
test('time formatting handles invalid and hours',()=>{assert.equal(formatTime(NaN),'00:00');assert.equal(formatTime(3601),'1:00:01');});

test('subtitle import detects legacy Persian without replacing UTF-8 or Western accents', () => {
 const bytes = (hex: string) => Uint8Array.from(Buffer.from(hex, 'hex'));
 const persian = 'سلام دوستان!';
 const cp1256 = bytes('d3e1c7e320cfe6d3cac7e421');
 const western = bytes('abc7612076612064e96ae0206d696575782ebb');
 assert.equal(decodeSubtitleText(cp1256), persian);
 assert.equal(decodeSubtitleText(new TextEncoder().encode(persian)), persian);
 assert.equal(decodeSubtitleText(western), '«Ça va déjà mieux.»');
 assert.equal(decodeSubtitleText(cp1256, 'windows-1252'), 'ÓáÇã ÏæÓÊÇä!');
});

test('subtitle import recognizes Unicode byte-order marks', () => {
 assert.equal(decodeSubtitleText(Uint8Array.of(0xff, 0xfe, 0x33, 0x06)), 'س');
 assert.equal(decodeSubtitleText(Uint8Array.of(0xfe, 0xff, 0x06, 0x33)), 'س');
 assert.equal(decodeSubtitleText(Uint8Array.of(0xef, 0xbb, 0xbf, 0xd8, 0xb3)), 'س');
});
