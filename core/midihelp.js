/* MIDI HELP: says in plain words where the connection to the LinnStrument stands, what to do when it fails,
 * and writes a report the user can copy and send. The states come from Host (core/linnstrument.js).
 * Nothing is sent anywhere: the report is only shown and copied.
 */
'use strict';
const MidiHelp = (() => {
  const UA = navigator.userAgent, uaData = navigator.userAgentData;
  const BRANDS = uaData ? uaData.brands.map(b => b.brand).join(' ') : '';
  const IOS = /iPhone|iPad|iPod/.test(UA) || (/Macintosh/.test(UA) && navigator.maxTouchPoints > 1);
  const MAC = /Macintosh/.test(UA) && !IOS, WINDOWS = /Windows/.test(UA);
  const CHROME = /Google Chrome/.test(BRANDS);
  const WAIT_MS = 1500, START_MS = 5000, NO_DEVICE_MS = 1500;    // how long before the advice shows
  const esc = t => String(t).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));

  // The WebMIDI line of the status screen: [text, class]
  const STATUS = {
    idle:        ['Not connected', ''],
    unsupported: ['Not supported in this browser', 'bad'],
    insecure:    ['Needs an https:// address', 'bad'],
    waiting:     ['Waiting for permission…', 'warn'],
    starting:    ['Starting MIDI…', 'warn'],
    blocked:     ['Blocked for this site', 'bad'],
    dismissed:   ['Permission not given', 'bad'],
    embedded:    ['Blocked: page inside another page', 'bad'],
    failed:      ['MIDI did not start', 'bad'],
    ready:       ['Ready', 'ok'],
  };
  const status = dev => STATUS[dev.midiState];

  const ALLOW = [
    'Click the icon to the left of the page address, open <b>Site settings</b>, set <b>MIDI devices</b> to <b>Allow</b>, then reload this page.',
    CHROME ? 'Still blocked? Open <code>chrome://settings/content/midiDevices</code> (copy it into the address bar). Sites must be allowed to ask, and this site must not be in the blocked list.'
           : "Still blocked? Look for <b>MIDI devices</b> in the browser's own site settings. Sites must be allowed to ask, and this site must not be in the blocked list.",
    'Try a private (Incognito) window: if it works there, an earlier choice or an extension blocks it in the normal one.',
    'On a work or school computer, MIDI may be blocked by its administrator.',
  ];
  const RESTART = 'Update the browser, quit it completely and open it again.';
  const MAC_CHECK = 'Open the Mac\'s <b>Audio MIDI Setup</b> app and choose Window › Show MIDI Studio. If the LinnStrument is missing there too, it is the cable, the USB port or the LinnStrument, not the browser.';

  // The advice for the present state: { key, title, note (optional), steps } or null when all is well (or too early to tell)
  function advice(host, now = performance.now()) {
    const dev = host.dev, waited = now - dev.since;
    switch (dev.midiState) {
      case 'unsupported': return { key: 'unsupported', title: 'This browser cannot reach MIDI devices', steps: IOS
        ? ['Browsers on the iPhone and iPad have no WebMIDI. Open this page on a computer or an Android device, in Chrome.']
        : ['Open this page in <b>Chrome</b> or <b>Edge</b>. Safari has no WebMIDI.',
           'If it opened inside another app (mail, chat), copy the address into Chrome.'] };
      case 'insecure': return { key: 'insecure', title: 'MIDI works only on a secure address', steps: [
        location.protocol === 'http:' ? `Open the page with <code>https://</code> instead of <code>http://</code>: <a href="${esc('https:' + location.href.slice(5))}">try it</a>.` : 'Open the page from an <code>https://</code> address.',
        'For your own copy, use <code>http://localhost</code>, not the computer\'s name or number.'] };
      case 'waiting': return waited < WAIT_MS ? null : { key: 'waiting', title: 'The browser is asking for permission', steps: [
        'Look for a question about <b>MIDI devices</b> near the page address, and choose <b>Allow</b>.',
        'No question there? Look for a small MIDI or bell icon in the address bar and click it.',
        'Still nothing? Reload this page and click <b>Connect LinnStrument</b> again.'] };
      case 'starting': return waited < START_MS ? null : { key: 'starting', title: 'The browser is taking long to start MIDI',
        note: 'Permission is given, but the computer\'s MIDI system does not answer.', steps: [RESTART,
        'If that does not help, restart the computer with the LinnStrument unplugged, then plug it in.'] };
      case 'blocked': return { key: 'blocked', title: 'MIDI is blocked for this site',
        note: 'The browser refuses without asking (again). That happens once <b>Block</b> was chosen, or for a while after its question was closed several times.', steps: ALLOW };
      case 'dismissed': return { key: 'dismissed', title: 'Permission was not given', steps: [
        'Click <b>Try again</b> and choose <b>Allow</b> when the browser asks about MIDI devices.', ...ALLOW.slice(0, 1)] };
      case 'embedded': return { key: 'embedded', title: 'The page is inside another page that does not allow MIDI', steps: [
        `<a href="${esc(location.href)}" target="_blank" rel="noopener">Open LINN64 on its own</a> and connect there.`,
        'If the outer page is yours, add <code>allow="midi"</code> to its iframe.'] };
      case 'failed': return { key: 'failed', title: 'The computer\'s MIDI system did not start',
        note: 'Permission is not the problem here.', steps: [RESTART, ...(MAC ? [MAC_CHECK] : []), 'If that does not help, restart the computer.'] };
      case 'ready': break;
      default: return null;
    }
    if (host.midi.out) {
      return dev.alive !== false ? null : { key: 'noreply', title: 'The LinnStrument does not answer', steps: [
        'On the LinnStrument, press GLOBAL SETTINGS and check that <b>MIDI I/O</b> is set to <b>USB</b>.',
        'At <b>Port</b> above, choose the LinnStrument, or Auto.',
        'Close other programs that use the LinnStrument, then unplug it and plug it in again.',
        'LINN64 needs LinnStrument firmware 2.3 or later.'] };
    }
    if (waited < NO_DEVICE_MS) return null;
    const outs = host.ports('outputs').map(p => p.name), ins = host.ports('inputs').map(p => p.name);
    const seen = [...new Set([...outs, ...ins])];
    return { key: 'nodevice ' + seen.join('|'), title: 'No LinnStrument found',
      note: seen.length ? `The browser sees: ${seen.map(n => `<b>${esc(n)}</b>`).join(', ')}.` : 'The browser sees no MIDI devices at all.', steps: seen.length
      ? ['If one of these is your LinnStrument under another name, choose it at <b>Port</b> above.',
         'If not, unplug the LinnStrument and plug it in again, straight into the computer (no hub), with a cable that carries data.',
         ...(MAC ? [MAC_CHECK] : []), RESTART]
      : ['Unplug the LinnStrument and plug it in again, straight into the computer (no hub), with a cable that carries data.',
         ...(MAC ? [MAC_CHECK, RESTART + ' This matters most on macOS 27: older browser versions may not see MIDI devices there.']
                 : WINDOWS ? ['Close other programs that use the LinnStrument.', RESTART] : [RESTART])] };
  }

  async function report(host, version) {
    const dev = host.dev, out = [], add = (k, v) => out.push(`${k}: ${v}`);
    let sys = navigator.platform, browser = '';
    if (uaData) try {
      const v = await uaData.getHighEntropyValues(['platformVersion', 'architecture', 'fullVersionList']);
      sys = `${v.platform} ${v.platformVersion} (${v.architecture})`;
      browser = (v.fullVersionList || []).filter(b => !/not.?a.?brand/i.test(b.brand.replace(/[^a-z]/gi, ' '))).map(b => `${b.brand} ${b.version}`).join(', ');
    } catch (e) {}
    const perm = await host.midiPermission(), tip = advice(host);
    out.push('LINN64 MIDI report');
    add('LINN64', `v${version}, ${location.origin}${location.pathname}`);
    add('Time', new Date().toString());
    add('System', sys); if (browser) add('Browser', browser);
    add('User agent', UA);
    out.push('');
    add('WebMIDI', status(dev)[0]); if (tip) add('Advice shown', tip.title);
    if (dev.error) add('Error', dev.error);
    add('Permission', perm || 'the browser does not tell');
    add('WebMIDI in browser', navigator.requestMIDIAccess ? 'yes' : 'no');
    add('Secure address', window.isSecureContext ? 'yes' : 'no');
    add('Inside another page', window.top !== window ? 'yes' : 'no');
    out.push('');
    for (const kind of ['outputs', 'inputs']) {
      const all = dev.access ? [...dev.access[kind].values()] : [];
      add(`MIDI ${kind}`, dev.access ? all.length || 'none' : 'not known');
      for (const p of all) out.push(`  "${p.name || ''}" by "${p.manufacturer || ''}", ${p.state}, ${p.connection}`);
    }
    add('Using', host.midi.out ? `out "${host.midi.out.name || ''}", in "${host.midi.in.name || ''}"` : 'no port');
    if (host.midi.out) {
      add('LinnStrument answers', dev.alive == null ? 'checking' : dev.alive ? 'yes' : 'no');
      add('Model', `${host.geom.model} (${dev.modelSource})`); add('Firmware', dev.fw == null ? 'not reported' : `${dev.fw}, build ${dev.build}`);
      add('User Firmware Mode', dev.modeOn ? 'on' : 'off');
    }
    add('MIDI messages received', dev.received);
    out.push('', 'What happened (seconds since the page opened):', ...(dev.events.length ? dev.events.map(e => '  ' + e) : ['  nothing yet: Connect was not clicked']));
    return out.join('\n');
  }
  return { status, advice, report };
})();
