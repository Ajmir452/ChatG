// Sends a push notification for a message that the caller has just sent.
import { createClient } from 'npm:@supabase/supabase-js@2';
import webpush from 'npm:web-push@3';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type'
};
const reply = (text: string, status = 200) => new Response(text, { status, headers: cors });

// deno-lint-ignore no-explicit-any
async function push(db: any, to: string[], data: { title: string; body: string; tag: string; ringing?: boolean }) {
  webpush.setVapidDetails('https://ajmir452.github.io/ChatG/',
    Deno.env.get('VAPID_PUBLIC_KEY')!, Deno.env.get('VAPID_PRIVATE_KEY')!);
  const payload = JSON.stringify(data);
  const { data: subs } = await db.from('push_subscriptions').select('*').in('user_id', to);
  // deno-lint-ignore no-explicit-any
  await Promise.all((subs ?? []).map(async (s: any) => {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload,
        { urgency: 'high', TTL: data.ringing ? 30 : 86400 });
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) await db.from('push_subscriptions').delete().eq('endpoint', s.endpoint);
      else console.error(e);
    }
  }));
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return reply('ok');
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const token = (req.headers.get('Authorization') ?? '').replace('Bearer ', '');
  const { data: { user } } = await db.auth.getUser(token);
  if (!user) return reply('Not logged in', 401);

  const { id, call } = await req.json();
  if (call) {   // someone is calling
    const { data: s } = await db.from('call_signals').select('*').eq('id', call).maybeSingle();
    if (!s || s.from_id !== user.id || s.type !== 'offer' || Date.now() - Date.parse(s.created_at) > 60000)
      return reply('Ignored');
    const { data: caller } = await db.from('profiles').select('name').eq('id', user.id).single();
    const { data: done } = await db.from('call_signals').select('type').eq('call_id', s.call_id)
      .in('type', ['answer', 'end']);
    if (done?.some((x) => x.type === 'answer')) return reply('Answered');
    const missed = !!done?.length;
    await push(db, [s.to_id], { title: caller?.name ?? 'ChatG', tag: 'call', ringing: !missed,
      body: missed ? '📵 Missed call' : s.data?.video ? '📹 Incoming video call' : '📞 Incoming audio call' });
    return reply('Sent');
  }
  const { data: m } = await db.from('messages').select('*').eq('id', id).maybeSingle();
  // only the sender, only for a fresh message
  if (!m || m.sender_id !== user.id || m.deleted || Date.now() - Date.parse(m.created_at) > 60000)
    return reply('Ignored');

  const { data: sender } = await db.from('profiles').select('name').eq('id', user.id).single();
  let title = sender?.name ?? 'ChatG';
  let to: string[] = [m.receiver_id];
  if (m.group_id) {
    const { data: group } = await db.from('groups').select('name').eq('id', m.group_id).single();
    const { data: members } = await db.from('group_members').select('user_id')
      .eq('group_id', m.group_id).neq('user_id', user.id);
    title = `${title} @ ${group?.name}`;
    to = (members ?? []).map((x) => x.user_id);
  }

  // people who muted this chat get no notification
  const key = m.group_id ? `g-${m.group_id}` : user.id;
  const { data: muted } = await db.from('chat_settings').select('user_id')
    .eq('chat_key', key).eq('muted', true).in('user_id', to);
  to = to.filter((id) => !muted?.some((x) => x.user_id === id));
  const voice = /\.(webm|mp4|ogg)$/.test(m.image_path ?? '');
  await push(db, to, {
    title,
    body: m.image_path ? (voice ? '🎤 Voice message' : '📷 Photo') : m.body.slice(0, 200),
    tag: m.group_id ? `g-${m.group_id}` : user.id
  });
  return reply('Sent');
});
