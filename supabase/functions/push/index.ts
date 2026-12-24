// Sends a push notification for a message that the caller has just sent.
import { createClient } from 'npm:@supabase/supabase-js@2';
import webpush from 'npm:web-push@3';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type'
};
const reply = (text: string, status = 200) => new Response(text, { status, headers: cors });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return reply('ok');
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const token = (req.headers.get('Authorization') ?? '').replace('Bearer ', '');
  const { data: { user } } = await db.auth.getUser(token);
  if (!user) return reply('Not logged in', 401);

  const { id } = await req.json();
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

  webpush.setVapidDetails('https://ajmir452.github.io/ChatG/',
    Deno.env.get('VAPID_PUBLIC_KEY')!, Deno.env.get('VAPID_PRIVATE_KEY')!);
  const payload = JSON.stringify({
    title,
    body: m.image_path ? '📷 Photo' : m.body.slice(0, 200),
    tag: m.group_id ? `g-${m.group_id}` : user.id
  });

  const { data: subs } = await db.from('push_subscriptions').select('*').in('user_id', to);
  await Promise.all((subs ?? []).map(async (s) => {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload);
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) await db.from('push_subscriptions').delete().eq('endpoint', s.endpoint);
      else console.error(e);
    }
  }));
  return reply('Sent');
});
