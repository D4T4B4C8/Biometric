// Netlify serverless function acting as the shared backend for the
// attendance app. Uses Netlify Blobs — a key/value store built into every
// Netlify site, no external database or account needed.
//
// GET  /.netlify/functions/data   -> returns { users, attendance, admin }
// POST /.netlify/functions/data   -> body: { users, attendance } -> saves it
//
// Salaries are only sent out, or changed, when the request carries the
// correct admin password in the X-Admin-Password header.

import { getStore } from '@netlify/blobs';
import { createHash } from 'node:crypto';

const EMPTY_STATE = { users: [], attendance: [] };

// SHA-512 of the admin password
const PASS_HASH = 'dda2f9a1d059f744b19181ef98f32909d8cddd769b5f25d8ac26c7d8715c82ddc78171296dd1258598094cce5cd5e744aa7ceff98350b6d121e25d0a4c2720bf';

function isAdminRequest(req) {
  const header = req.headers.get('x-admin-password');
  if (!header) return false;
  try {
    return createHash('sha512').update(decodeURIComponent(header)).digest('hex') === PASS_HASH;
  } catch {
    return false;
  }
}

const withoutSalary = ({ salary, ...rest }) => rest;
const sameUser = (a, b) => a.id === b.id && a.enrolledAt === b.enrolledAt;

export default async (req, context) => {
  const store = getStore({ name: 'ridge-attendance', consistency: 'strong' });

  const corsHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Admin-Password',
  };
  const json = (body, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...corsHeaders },
    });

  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  const admin = isAdminRequest(req);

  if (req.method === 'GET') {
    const state = (await store.get('state', { type: 'json' })) || EMPTY_STATE;
    const users = admin ? state.users : state.users.map(withoutSalary);
    return json({ users, attendance: state.attendance, admin });
  }

  if (req.method === 'POST') {
    try {
      const body = await req.json();
      const old = (await store.get('state', { type: 'json' })) || EMPTY_STATE;
      const users = (Array.isArray(body.users) ? body.users : []).map((u) => {
        if (admin && u.salary !== undefined) return u;
        // keep the stored salary
        const prev = old.users.find((p) => sameUser(p, u));
        const clean = withoutSalary(u);
        return prev && prev.salary !== undefined ? { ...clean, salary: prev.salary } : clean;
      });
      const state = {
        users,
        attendance: Array.isArray(body.attendance) ? body.attendance : [],
      };
      await store.setJSON('state', state);
      return json({ ok: true });
    } catch (err) {
      return json({ ok: false, error: String(err) }, 400);
    }
  }

  return new Response('Method not allowed', { status: 405, headers: corsHeaders });
};

export const config = {
  path: '/.netlify/functions/data',
};
