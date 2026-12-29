'use strict';
const { execFile } = require('node:child_process');
const path = require('node:path');

const sent = 10;
function summarize(output) {
  // Count echo replies only. A router's "unreachable" reply is not an echo.
  const replies = output.split(/\r?\n/).filter(line =>
    /\b1\.1\.1\.1\b/.test(line) && /\bttl\s*=\s*\d+/i.test(line));
  // A network may block ICMP entirely even when HTTPS works.
  if (!replies.length || replies.length > sent) return null;
  return { sent, received: replies.length };
}

function probe(signal) {
  const windows = process.platform === 'win32';
  const exe = windows ? path.join(process.env.SystemRoot, 'System32', 'PING.EXE') : '/sbin/ping';
  const args = windows ? ['-4','-n',String(sent),'-w','1000'] : ['-n','-c',String(sent),'-W','1000'];
  return new Promise(resolve => {
    execFile(exe, [...args,'1.1.1.1'], {windowsHide:true, timeout:16000, signal},
      (err,stdout) => resolve(err || signal.aborted ? null : summarize(stdout)));
  });
}
module.exports = { probe, summarize };
