const http = require('http'), net = require('net'), fs = require('fs'), path = require('path');
const { services } = require('./config.json');
const file = n => path.join(__dirname, n);
let db = {};
try { db = JSON.parse(fs.readFileSync(file('history.json'))); } catch {}
const beats = {};

function tcp(host, port) {
  return new Promise(done => {
    const s = net.connect(port, host);
    const end = ok => { s.destroy(); done(ok); };
    s.setTimeout(8000, () => end(false));
    s.on('connect', () => end(true)).on('error', () => end(false));
  });
}

async function check(s) {
  const start = Date.now();
  let ok = false;
  if (s.type === 'tcp') ok = await tcp(s.host, s.port);
  else if (s.type === 'http') {
    try { ok = (await fetch(s.url, { signal: AbortSignal.timeout(8000) })).ok; } catch {}
  } else {
    if (!beats[s.id]) return; // no heartbeat yet: show "No data", not a fake status
    ok = Date.now() - beats[s.id] < 150000;
  }
  const ms = Date.now() - start;
  const d = db[s.id] ||= { days: {}, times: [] };
  d.up = ok;
  const day = d.days[new Date().toISOString().slice(0, 10)] ||= [0, 0];
  day[0] += ok ? 1 : 0; day[1]++;
  Object.keys(d.days).sort().slice(0, -90).forEach(k => delete d.days[k]);
  if (s.graph && ok) d.times = [...d.times, [Date.now(), ms]].slice(-1440);
}

async function run() {
  await Promise.all(services.map(check));
  fs.writeFile(file('history.json'), JSON.stringify(db), () => {});
}
run(); setInterval(run, 60000);

http.createServer((req, res) => {
  const send = (code, type, body) => { res.writeHead(code, { 'Content-Type': type }); res.end(body); };
  const beat = req.url.match(/^\/heartbeat\/([\w-]+)$/);
  if (beat && req.method === 'POST') {
    const key = process.env.HEARTBEAT_KEY;
    if (!key || req.headers['x-key'] !== key) return send(401, 'text/plain', 'bad key');
    beats[beat[1]] = Date.now();
    return send(200, 'text/plain', 'ok');
  }
  if (req.url === '/status.json') {
    let incidents = [];
    try { incidents = JSON.parse(fs.readFileSync(file('incidents.json'))); } catch {}
    return send(200, 'application/json', JSON.stringify({
      incidents,
      services: services.map(s => ({ id: s.id, name: s.name, graph: s.graph, ...db[s.id] }))
    }));
  }
  if (req.url === '/') return send(200, 'text/html; charset=utf-8', fs.readFileSync(file('public/index.html')));
  send(404, 'text/plain', 'not found');
}).listen(process.env.PORT || 3000);
