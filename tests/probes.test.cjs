const test=require('node:test');
const assert=require('node:assert/strict');
const {summarize}=require('../app/probes.cjs');

test('counts Windows replies, excluding unreachable messages',()=>{
  const lines=Array(9).fill('Reply from 1.1.1.1: bytes=32 time=13ms TTL=56');
  lines.push('Reply from 192.168.0.1: Destination host unreachable.');
  assert.deepEqual(summarize(lines.join('\r\n')),{sent:10,received:9});
});
test('counts macOS replies without relying on localized summaries',()=>{
  const lines=Array(10).fill('64 bytes from 1.1.1.1: icmp_seq=1 ttl=56 time=9.1 ms');
  assert.deepEqual(summarize(lines.join('\n')),{sent:10,received:10});
});
test('no replies and malformed output are inconclusive',()=>{
  assert.equal(summarize('Request timed out.'),null);
  assert.equal(summarize(''),null);
});
