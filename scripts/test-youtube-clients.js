// Usage (Node 18+, from the repo root):
//   node scripts\test-youtube-clients.js "<youtube url>"
// Asks YouTube for the same video as several different clients and shows, for each one, whether it
// is playable, how many streams came with a direct link vs. a scrambled link that needs YouTube's
// JavaScript to unlock, and whether the first MB of a stream really downloads. Nothing is saved.
// Client details are copied from yt-dlp's current source (2026-11 nightly).

const WEB_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';

const CLIENTS = [
  { name: 'visionos (the app now)', id: 101, ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15',
    client: { clientName: 'VISIONOS', clientVersion: '1.02', deviceMake: 'Apple', deviceModel: 'RealityDevice17,1', osName: 'visionOS', osVersion: '26.5.23O471' } },
  { name: 'android_vr (the app fallback)', id: 28, ua: 'com.google.android.apps.youtube.vr.oculus/1.65.10 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip',
    client: { clientName: 'ANDROID_VR', clientVersion: '1.65.10', deviceMake: 'Oculus', deviceModel: 'Quest 3', androidSdkVersion: 32, osName: 'Android', osVersion: '12L' } },
  { name: 'web_embedded', id: 56, ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/15.5 Safari/605.1.15,gzip(gfe)',
    client: { clientName: 'WEB_EMBEDDED_PLAYER', clientVersion: '2.20260708.00.00' }, embed: true },
  { name: 'tv_samsung', id: 7, ua: 'Mozilla/5.0 (SMART-TV; Linux; Tizen 2.4.0) AppleWebKit/538.1 (KHTML, like Gecko) Version/2.4.0 TV Safari/538.1',
    client: { clientName: 'TVHTML5', clientVersion: '5.20260707', deviceMake: 'Samsung', deviceModel: 'UKS9800', osName: 'Tizen', osVersion: '2.4.0' } },
  { name: 'tv_downgraded', id: 7, ua: 'Mozilla/5.0 (ChromiumStylePlatform) Cobalt/Version',
    client: { clientName: 'TVHTML5', clientVersion: '5.20260707' } },
];

function videoId(input) {
  if (/^[A-Za-z0-9_-]{11}$/.test(input)) return input;
  const u = new URL(input);
  const parts = u.pathname.split('/').filter(Boolean);
  if (u.hostname.replace('www.', '') === 'youtu.be') return parts[0];
  if (parts[0] === 'watch') return u.searchParams.get('v');
  return parts[1];
}

async function ask(c, id, visitor) {
  const client = { ...c.client, hl: 'en' };
  if (visitor) client.visitorData = visitor;
  const context = { client };
  if (c.embed) context.thirdParty = { embedUrl: 'https://www.youtube.com/' };
  const headers = { 'Content-Type': 'application/json', 'User-Agent': c.ua, 'X-YouTube-Client-Name': String(c.id), 'X-YouTube-Client-Version': c.client.clientVersion, Origin: 'https://www.youtube.com' };
  if (visitor) headers['X-Goog-Visitor-Id'] = visitor;
  const res = await fetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
    method: 'POST', headers,
    body: JSON.stringify({ videoId: id, context, contentCheckOk: true, racyCheckOk: true }),
  });
  return res.json();
}

async function firstMB(url, ua) {
  try {
    const res = await fetch(`${url}${url.includes('?') ? '&' : '?'}range=0-1048575`, { headers: { 'User-Agent': ua } });
    if (!res.ok && res.status !== 206) return `HTTP ${res.status}`;
    return `OK ${((await res.arrayBuffer()).byteLength / 1024).toFixed(0)} KB`;
  } catch (e) { return 'network error'; }
}

(async () => {
  const input = process.argv[2];
  if (!input) { console.log('Usage: node scripts\\test-youtube-clients.js <youtube url>'); process.exit(1); }
  const id = videoId(input);
  console.log('Video ID:', id);

  let visitor;
  let kids = 'unknown';
  try {
    const html = await (await fetch(`https://www.youtube.com/watch?v=${id}`, { headers: { 'User-Agent': WEB_UA, 'Accept-Language': 'en-US,en;q=0.9' } })).text();
    const m = html.match(/"VISITOR_DATA":"([^"]+)"/) || html.match(/"visitorData":"([^"]+)"/);
    visitor = m && m[1];
    kids = html.toLowerCase().includes('made for kids') ? 'YES (page says "made for kids")' : 'not mentioned on the page';
  } catch (e) { /* optional */ }
  console.log('Made for kids:', kids);

  const rows = [];
  for (const c of CLIENTS) {
    console.log(`\n== ${c.name} ==`);
    try {
      const pr = await ask(c, id, visitor);
      const st = pr.playabilityStatus || {};
      console.log(`  playability: ${st.status}${st.reason ? ' - ' + st.reason : ''}`);
      const sd = pr.streamingData || {};
      const all = [...(sd.formats || []), ...(sd.adaptiveFormats || [])];
      const direct = all.filter((f) => f.url);
      const ciphered = all.filter((f) => f.signatureCipher || f.cipher);
      const withN = direct.filter((f) => /[?&]n=/.test(f.url)).length;
      console.log(`  formats: ${all.length} (direct link: ${direct.length}, scrambled link needing YouTube's JS: ${ciphered.length}, direct links carrying an 'n' challenge: ${withN})`);
      let dl = 'n/a';
      const sample = direct.find((f) => /audio\//.test(f.mimeType || '')) || direct[0];
      if (sample) { dl = await firstMB(sample.url, c.ua); console.log(`  first MB of a stream: ${dl}`); }
      rows.push(`${c.name}: ${st.status}, direct ${direct.length}, scrambled ${ciphered.length}, test download ${dl}`);
    } catch (e) {
      console.log('  error:', e.message);
      rows.push(`${c.name}: error ${e.message}`);
    }
  }
  console.log('\nSUMMARY (made for kids: ' + kids + ')');
  for (const r of rows) console.log('  ' + r);
  process.exit(0);
})().catch((e) => { console.log('Script error:', e.message); process.exit(1); });
