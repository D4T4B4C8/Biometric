// Cloudflare backend. Netlify does not use this file.
import { DurableObject } from 'cloudflare:workers';

const PATHS = ['/.netlify/functions/data', '/api/data'];
const json = (body, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

export default {
  async fetch(request, env) {
    if (!PATHS.includes(new URL(request.url).pathname)) return env.ASSETS.fetch(request);
    const store = env.STORE.get(env.STORE.idFromName('ridge-attendance'));
    return store.fetch(request);
  }
};

// One Durable Object holds all data, so every device reads the latest copy.
export class AttendanceStore extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS state (part INTEGER PRIMARY KEY, data TEXT)');
  }

  read() {
    const text = this.sql.exec('SELECT data FROM state ORDER BY part').toArray().map(r => r.data).join('');
    return text ? JSON.parse(text) : { users: [], attendance: [] };
  }

  write(state) {
    // ASCII-only, then split into rows to stay under the per-row size limit
    const text = JSON.stringify(state).replace(/[\u007f-\uffff]/g,
      c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
    this.ctx.storage.transactionSync(() => {
      this.sql.exec('DELETE FROM state');
      for (let i = 0, part = 0; i < text.length; i += 500000, part++) {
        this.sql.exec('INSERT INTO state (part, data) VALUES (?, ?)', part, text.slice(i, i + 500000));
      }
    });
  }

  async fetch(request) {
    let password = request.headers.get('X-Admin-Password') || '';
    try { password = decodeURIComponent(password); } catch { password = ''; }
    const admin = !!this.env.ADMIN_PASSWORD && password === this.env.ADMIN_PASSWORD;

    if (request.method === 'GET') {
      const { users, attendance } = this.read();
      return json({
        users: admin ? users : users.map(({ salary, ...u }) => u),
        attendance,
        admin
      });
    }

    if (request.method === 'POST') {
      let body;
      try { body = await request.json(); } catch { return json({ error: 'Bad JSON' }, 400); }
      if (!Array.isArray(body?.users) || !Array.isArray(body?.attendance)) {
        return json({ error: 'users and attendance must be arrays' }, 400);
      }
      const next = admin
        ? { users: body.users, attendance: body.attendance }
        : mergePublic(this.read(), body, this.env.TIMEZONE || 'Asia/Kolkata');
      this.write(next);
      return json({ ok: true });
    }

    return json({ error: 'Method not allowed' }, 405);
  }
}

// Without the password: add users, scan in/out, and change today's mark only.
function mergePublic(old, body, timeZone) {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date());
  const safe = (s, max) => typeof s === 'string' && s.length <= max && !/[<>]/.test(s);
  const incoming = new Map(body.users.map(u => [u?.id, u]));

  const users = old.users.map(u => {
    const marks = { ...u.marks };
    const sent = incoming.get(u.id);
    if (sent) {
      const v = sent.marks?.[today];
      if ([0, 1, 2].includes(v)) marks[today] = v;
      else delete marks[today];
    }
    return { ...u, marks };
  });

  const ids = new Set(old.users.map(u => u.id));
  for (const u of body.users) {
    if (Number.isInteger(u?.id) && u.id >= 0 && u.id < 250 && !ids.has(u.id)
        && typeof u.name === 'string' && u.name.length <= 100 && safe(u.enrolledAt, 40)) {
      users.push({ id: u.id, name: u.name, enrolledAt: u.enrolledAt });
      ids.add(u.id);
    }
  }

  const key = r => `${r.id}|${r.date}|${r.timeIn}`;
  const sent = new Map(body.attendance.filter(Boolean).map(r => [key(r), r]));
  const known = new Set(old.attendance.map(key));
  const kept = old.attendance.map(r => {
    const out = sent.get(key(r))?.timeOut;
    return r.date === today && !r.timeOut && safe(out, 20) ? { ...r, timeOut: out } : r;
  });
  const added = [...sent.values()]
    .filter(r => r.date === today && ids.has(r.id) && !known.has(key(r)) && safe(r.timeIn, 20))
    .map(r => ({
      id: r.id,
      name: users.find(u => u.id === r.id).name,
      date: today,
      timeIn: r.timeIn,
      timeOut: safe(r.timeOut, 20) ? r.timeOut : null
    }));

  return { users, attendance: [...added, ...kept] };
}
