function $(id){return document.getElementById(id);}

// Read the address before Supabase clears it: did we arrive from a reset email?
const fromEmail = new URLSearchParams(location.hash.slice(1));
let recovering = fromEmail.get('type') === 'recovery';

let me = null;      // logged-in user
let peer = null;    // open chat: a person, or a group (group: true)
let people = [];    // people and groups
let channel = null;
let pushOn = false;
const bubbles = new Map();   // message id -> element
const names = new Map();     // user id -> name
const messages = new Map();  // message id -> message in the open chat
const reacts = new Map();    // message id -> Map(user id -> emoji)
let replying = null;
const settings = new Map();  // chat key -> my pin / mute / archive / block settings
let showArchived = false;
const cleared = new Map();   // chat key -> time I deleted that chat
const isCleared = m => cleared.has(chatKey(m)) && Date.parse(m.created_at) <= cleared.get(chatKey(m));
let myAvatar = null;
const isVoice = p => /\.(webm|mp4|ogg)$/.test(p || '');
const summary = m => m.deleted ? '🚫 Deleted' : m.image_path ? (isVoice(m.image_path) ? '🎤 Voice' : '📷 Photo') : m.body;
function setAvatar(el, path, fallback){
  if(!path){ el.textContent = fallback; return; }
  const img = document.createElement('img');
  img.alt = '';
  img.src = supabaseClient.storage.from('avatars').getPublicUrl(path).data.publicUrl;
  el.replaceChildren(img);
}
// "key" names a chat: the other person's id, or g-<group id>
const chatKey = m => m.group_id ? 'g-' + m.group_id : (m.sender_id === me.id ? m.receiver_id : m.sender_id);
const clock = d => new Date(d).toLocaleTimeString([], { hour:'numeric', minute:'2-digit' });
function dayText(d){
  const date = new Date(d), yesterday = new Date(Date.now() - 864e5);
  if(date.toDateString() === new Date().toDateString()) return 'Today';
  if(date.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return date.toLocaleDateString([], { day:'numeric', month:'short', year:'numeric' });
}
// each person or group keeps its own avatar colour
const hue = key => [...String(key)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
const timeText = d => new Date(d).toLocaleString([], { day:'numeric', month:'short', hour:'numeric', minute:'2-digit' });
const isOnline = u => !!u.last_seen && Date.now() - new Date(u.last_seen) < 70000;

function screen(name){
  $('auth-screen').style.display = name==='auth' ? 'flex' : 'none';
  $('list-screen').hidden = name!=='list';
  $('chat-screen').hidden = name!=='chat';
}

function showTab(tab){
  $('login-view').style.display = tab==='login' ? 'block' : 'none';
  $('signup-view').style.display = tab==='signup' ? 'block' : 'none';
  $('tab-signup').style.display = tab==='login' ? 'block' : 'none';
  $('tab-login').style.display = tab==='signup' ? 'block' : 'none';
}

function validEmail(e){ return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e); }

function setLoading(btn, loading, label){
  btn.disabled = loading;
  btn.textContent = loading ? 'Please wait...' : label;
}

$('tab-login').addEventListener('click', () => showTab('login'));
$('tab-signup').addEventListener('click', () => showTab('signup'));

$('signup-btn').addEventListener('click', async function(){
  const name = $('su-name').value.trim();
  const email = $('su-email').value.trim().toLowerCase();
  const pass = $('su-pass').value;
  let ok = true;
  $('su-name-err').textContent='';
  $('su-email-err').textContent='';
  $('su-pass-err').textContent='';
  if(!name){ $('su-name-err').textContent='Enter your name'; ok=false; }
  if(!email){ $('su-email-err').textContent='Enter your email'; ok=false; }
  else if(!validEmail(email)){ $('su-email-err').textContent='Enter a valid email'; ok=false; }
  if(!pass || pass.length<6){ $('su-pass-err').textContent='Use at least 6 characters'; ok=false; }
  if(!ok) return;

  setLoading($('signup-btn'), true, 'Sign up');
  const { data, error } = await supabaseClient.auth.signUp({
    email,
    password: pass,
    options: { data: { name }, emailRedirectTo: location.origin + location.pathname }
  });
  setLoading($('signup-btn'), false, 'Sign up');

  if(error){
    $('su-email-err').textContent = error.message;
    return;
  }

  if(data.session){
    enter(data.session.user);
  } else {
    $('li-info').textContent = 'Check your email to confirm your account, then log in.';
    $('li-email').value = email;
    showTab('login');
  }
});

$('login-btn').addEventListener('click', async function(){
  const email = $('li-email').value.trim().toLowerCase();
  const pass = $('li-pass').value;
  let ok = true;
  $('li-email-err').textContent='';
  $('li-pass-err').textContent='';
  if(!email){ $('li-email-err').textContent='Enter your email'; ok=false; }
  if(!pass){ $('li-pass-err').textContent='Enter your password'; ok=false; }
  if(!ok) return;

  setLoading($('login-btn'), true, 'Log in');
  const { data, error } = await supabaseClient.auth.signInWithPassword({ email, password: pass });
  setLoading($('login-btn'), false, 'Log in');

  if(error){
    $('li-pass-err').textContent = error.message === 'Invalid login credentials' ? 'Wrong email or password' : error.message;
    return;
  }

  $('li-pass').value = '';
  enter(data.user);
});

// ---------- Forgot password ----------
function showReset(){
  recovering = true;
  screen('auth');
  $('tab-login').style.display = 'none';
  $('tab-signup').style.display = 'none';
  $('login-view').style.display = 'none';
  $('signup-view').style.display = 'none';
  $('reset-view').style.display = 'block';
}

$('forgot-btn').addEventListener('click', async function(){
  const email = $('li-email').value.trim().toLowerCase();
  $('li-email-err').textContent = '';
  $('li-info').textContent = '';
  if(!validEmail(email)){ $('li-email-err').textContent = 'Enter your email first'; return; }
  this.disabled = true;
  const { error } = await supabaseClient.auth.resetPasswordForEmail(email,
    { redirectTo: location.origin + location.pathname });
  this.disabled = false;
  if(error){ $('li-email-err').textContent = error.message; return; }
  $('li-info').textContent = 'If this email has an account, a reset link was sent. Check inbox and spam.';
});

$('reset-btn').addEventListener('click', async function(){
  const pass = $('new-pass').value;
  $('new-pass-err').textContent = '';
  if(pass.length < 6){ $('new-pass-err').textContent = 'Use at least 6 characters'; return; }
  setLoading(this, true, 'Save password');
  const { data, error } = await supabaseClient.auth.updateUser({ password: pass });
  setLoading(this, false, 'Save password');
  if(error){ $('new-pass-err').textContent = error.message; return; }
  recovering = false;
  $('new-pass').value = '';
  alert('Password changed');
  enter(data.user);
});

supabaseClient.auth.onAuthStateChange(event => {
  if(event === 'PASSWORD_RECOVERY') showReset();
});

// ---------- Chat list ----------
async function loadPeople(){
  const db = supabaseClient;
  const [p, g, mem, m, c, st] = await Promise.all([
    db.from('profiles').select('id, name, last_seen, avatar_path').order('name'),
    db.from('groups').select('id, name'),
    db.from('group_members').select('group_id, user_id, last_read_at'),
    db.from('messages').select('*').order('created_at', { ascending: false }).limit(300),   // RLS: only my chats
    db.from('cleared_chats').select('chat_key, cleared_at'),
    db.from('chat_settings').select('*')
  ]);
  const error = p.error || g.error || mem.error || m.error;
  if(error){ if(!people.length) listNote('Could not load chats: ' + error.message); return; }
  p.data.forEach(u => { u.key = u.id; names.set(u.id, u.name || 'User'); });
  const mine = p.data.find(u => u.id === me.id) || {};
  myAvatar = mine.avatar_path;
  setAvatar($('my-avatar'), myAvatar, (mine.name || 'Me').charAt(0).toUpperCase());
  const groups = g.data.map(x => {
    const members = mem.data.filter(r => r.group_id === x.id);
    return { ...x, key: 'g-' + x.id, group: true, memberIds: members.map(r => r.user_id),
      readAt: Date.parse((members.find(r => r.user_id === me.id) || {}).last_read_at || 0) };
  });
  people = [...p.data.filter(u => u.id !== me.id), ...groups];
  const byKey = new Map(people.map(u => [u.key, u]));
  cleared.clear();
  (c.data || []).forEach(r => cleared.set(r.chat_key, Date.parse(r.cleared_at)));
  for(const msg of m.data){   // newest first
    if(isCleared(msg)) continue;
    const u = byKey.get(chatKey(msg));
    if(!u) continue;
    if(!u.last) u.last = msg;
    const unread = msg.sender_id !== me.id && !msg.deleted &&
      (u.group ? Date.parse(msg.created_at) > u.readAt : !msg.read_at);
    if(unread) u.unread = (u.unread || 0) + 1;
  }
  settings.clear();
  (st.data || []).forEach(r => settings.set(r.chat_key, r));
  sortPeople();
  renderPeople();
  if(peer){ peer = byKey.get(peer.key) || peer; showStatus(); }
}

// Recent chats first, then by name
function sortPeople(){
  const pin = u => (settings.get(u.key) || {}).pinned ? 1 : 0;
  people.sort((a, b) =>
    pin(b) - pin(a) ||
    (b.last ? Date.parse(b.last.created_at) : 0) - (a.last ? Date.parse(a.last.created_at) : 0)
    || (a.name || '').localeCompare(b.name || ''));
}

function preview(m){
  const who = m.sender_id === me.id ? 'You: ' : (m.group_id ? (names.get(m.sender_id) || 'User') + ': ' : '');
  return who + summary(m);
}

function listNote(text){
  const p = document.createElement('p');
  p.className = 'empty';
  p.textContent = text;
  $('user-list').replaceChildren(p);
}

function renderPeople(){
  const q = $('search').value.trim().toLowerCase();
  // an archived chat comes back when a newer message arrives
  const archived = u => {
    const at = (settings.get(u.key) || {}).archived_at;
    return !!at && (!u.last || Date.parse(u.last.created_at) <= Date.parse(at));
  };
  const count = people.filter(archived).length;
  if(!count) showArchived = false;
  const found = people.filter(u => (u.name || 'User').toLowerCase().includes(q) && (q || archived(u) === showArchived));
  const top = [];
  if(count && !q){
    const toggle = document.createElement('button');
    toggle.className = 'archive-row';
    toggle.textContent = showArchived ? '← Back to chats' : `🗄️ Archived (${count})`;
    toggle.addEventListener('click', () => { showArchived = !showArchived; renderPeople(); });
    top.push(toggle);
  }
  if(!found.length){
    listNote(q ? 'No one found' : count ? 'No chats here' : 'No other users yet. Ask a friend to register.');
    $('user-list').prepend(...top);
    return;
  }
  $('user-list').replaceChildren(...top, ...found.map(u => {
    const set = settings.get(u.key) || {};
    const row = document.createElement('button');
    row.className = 'user';
    const av = document.createElement('span');
    av.className = 'avatar' + (!u.group && isOnline(u) ? ' online' : '');
    av.style.setProperty('--h', hue(u.key));
    setAvatar(av, u.avatar_path, (u.name || 'U').charAt(0).toUpperCase());
    const nm = document.createElement('span');
    nm.className = 'who';
    const title = document.createElement('span');
    title.textContent = (u.name || 'User') + (set.pinned ? ' 📌' : '') + (set.muted ? ' 🔕' : '') + (set.blocked ? ' 🚫' : '');
    nm.append(title);
    if(u.last){
      const last = document.createElement('span');
      last.className = 'preview';
      last.textContent = preview(u.last);
      nm.append(last);
    }
    row.append(av, nm);
    if(u.last || set.marked_unread){
      const meta = document.createElement('span');
      meta.className = 'meta';
      const when = document.createElement('span');
      const day = u.last ? dayText(u.last.created_at) : '';
      when.textContent = !u.last ? '' : day === 'Today' ? clock(u.last.created_at) : day === 'Yesterday' ? day
        : new Date(u.last.created_at).toLocaleDateString([], { day:'numeric', month:'short' });
      meta.append(when);
      if(u.unread || set.marked_unread){
        const dot = document.createElement('span');
        dot.className = 'dot';
        dot.textContent = u.unread || ' ';
        meta.append(dot);
      }
      row.append(meta);
    }
    row.addEventListener('click', () => openChat(u));
    row.addEventListener('contextmenu', e => { e.preventDefault(); chatMenu(u); });   // long press
    return row;
  }));
}

// ---------- New group ----------
$('new-group-btn').addEventListener('click', () => {
  const form = $('group-form');
  form.hidden = !form.hidden;
  if(form.hidden) return;
  $('group-name').value = '';
  $('group-people').replaceChildren(...people.filter(u => !u.group).map(u => {
    const label = document.createElement('label');
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.value = u.id;
    label.append(box, u.name || 'User');
    return label;
  }));
});

$('group-form').addEventListener('submit', async e => {
  e.preventDefault();
  const name = $('group-name').value.trim();
  const ids = [...$('group-people').querySelectorAll('input:checked')].map(b => b.value);
  if(!name || !ids.length){ alert('Enter a group name and choose at least one person'); return; }
  $('group-create').disabled = true;
  const { error } = await supabaseClient.rpc('create_group', { group_name: name, member_ids: ids });
  $('group-create').disabled = false;
  if(error){ alert('Could not create group: ' + error.message); return; }
  $('group-form').hidden = true;
  loadPeople();
});

$('leave-btn').addEventListener('click', async () => {
  if(!peer || !peer.group || !confirm('Leave this group?')) return;
  const { error } = await supabaseClient.from('group_members').delete()
    .eq('group_id', peer.id).eq('user_id', me.id);
  if(error){ alert(error.message); return; }
  history.back();
  loadPeople();
});

// ---------- Chat ----------
// Adds a message, or redraws it if it changed (seen or deleted)
function addMessage(m){
  messages.set(m.id, m);
  const rx = [...(reacts.get(m.id) || new Map()).values()].filter(Boolean);
  const state = `${!!m.deleted}|${m.read_at || ''}|${rx.join('')}`;
  const old = bubbles.get(m.id);
  if(old && old.dataset.state === state) return;
  const b = document.createElement('div');
  b.dataset.state = state;
  b.className = 'bubble ' + (m.sender_id === me.id ? 'mine' : 'theirs') + (m.deleted ? ' gone' : '');
  if(m.group_id && m.sender_id !== me.id){
    const from = document.createElement('span');
    from.className = 'from';
    from.textContent = names.get(m.sender_id) || 'User';
    b.append(from);
  }
  if(m.reply_to && !m.deleted){
    const quoted = messages.get(m.reply_to);
    const q = document.createElement('span');
    q.className = 'quote';
    q.textContent = quoted ? (names.get(quoted.sender_id) || 'User') + ': ' + summary(quoted) : 'Earlier message';
    b.append(q);
  }
  let t;
  if(m.image_path && isVoice(m.image_path)){
    t = document.createElement('audio');
    t.controls = true;
    supabaseClient.storage.from('chat-images').createSignedUrl(m.image_path, 3600)
      .then(({ data }) => { if(data) t.src = data.signedUrl; });
  } else if(m.image_path){
    t = document.createElement('img');
    t.alt = 'Photo';
    t.onload = () => { $('messages').scrollTop = $('messages').scrollHeight; };
    supabaseClient.storage.from('chat-images').createSignedUrl(m.image_path, 3600)
      .then(({ data }) => {
        if(!data){ t.alt = 'Could not load photo'; return; }
        t.src = data.signedUrl;
        t.onclick = () => window.open(data.signedUrl, '_blank');
      });
  } else {
    t = document.createElement('span');
    t.textContent = m.deleted ? '🚫 This message was deleted' : m.body;
  }
  const time = document.createElement('small');
  time.textContent = clock(m.created_at);
  if(m.sender_id === me.id && !m.group_id && !m.deleted){
    const tick = document.createElement('span');
    tick.textContent = m.read_at ? ' ✓✓' : ' ✓';
    if(m.read_at) tick.className = 'seen';
    time.append(tick);
  }
  b.append(t, time);
  if(rx.length && !m.deleted){
    const r = document.createElement('span');
    r.className = 'reacts';
    r.textContent = [...new Set(rx)].join('') + (rx.length > 1 ? ' ' + rx.length : '');
    b.append(r);
  }
  if(!m.deleted){
    // long press on a phone, right click on a computer
    b.addEventListener('contextmenu', e => { e.preventDefault(); messageMenu(m); });
  }
  bubbles.set(m.id, b);
  if(old){ b.dataset.day = old.dataset.day; old.replaceWith(b); return; }
  // date label when a new day starts
  b.dataset.day = new Date(m.created_at).toDateString();
  const previous = $('messages').lastElementChild;
  if(!previous || previous.dataset.day !== b.dataset.day){
    const label = document.createElement('div');
    label.className = 'day';
    label.textContent = dayText(m.created_at);
    $('messages').append(label);
  }
  $('messages').append(b);
  $('messages').scrollTop = $('messages').scrollHeight;
}

async function removeMessage(m){
  if(!confirm('Delete this message for everyone?')) return;
  if(m.image_path){
    const { error } = await supabaseClient.storage.from('chat-images').remove([m.image_path]);
    if(error){ alert('Could not delete photo: ' + error.message); return; }
  }
  const { error } = await supabaseClient.rpc('delete_message', { mid: m.id });
  if(error){ alert('Could not delete: ' + error.message); return; }
  updated({ ...m, deleted: true, body: '', image_path: null });
}

function updated(m){
  if(bubbles.has(m.id)) addMessage(m);
  const u = people.find(p => p.key === chatKey(m));
  if(u && u.last && u.last.id === m.id){ u.last = m; renderPeople(); }
}

async function loadMessages(){
  const other = peer;
  let query = supabaseClient.from('messages').select('*');
  query = other.group ? query.eq('group_id', other.id)
    : query.or(`and(sender_id.eq.${me.id},receiver_id.eq.${other.id}),and(sender_id.eq.${other.id},receiver_id.eq.${me.id})`);
  const { data, error } = await query.order('created_at', { ascending: false }).limit(100);
  if(!peer || peer.key !== other.key) return;
  if(error){ alert('Could not load messages: ' + error.message); return; }
  data.reverse();
  const visible = data.filter(x => !isCleared(x));
  data.length = 0;
  data.push(...visible);
  data.forEach(x => messages.set(x.id, x));   // so that replies can show the quoted text
  if(data.length){
    const r = await supabaseClient.from('reactions').select('*').in('message_id', data.map(x => x.id));
    if(!peer || peer.key !== other.key) return;
    (r.data || []).forEach(saveReaction);
  }
  data.forEach(addMessage);
  if(data.length) other.last = data[data.length - 1];
  markRead(other);
}

async function markRead(u){
  if(document.visibilityState !== 'visible') return;
  u.unread = 0;
  if(u.group && !u.last) return;
  const { error } = u.group
    ? await supabaseClient.from('group_members').update({ last_read_at: u.last.created_at })
        .eq('group_id', u.id).eq('user_id', me.id)
    : await supabaseClient.from('messages').update({ read_at: new Date().toISOString() })
        .eq('sender_id', u.id).eq('receiver_id', me.id).is('read_at', null);
  if(error) console.warn(error.message);
}

let typingText = '', typingTimer;
function showStatus(){
  let text = typingText;
  if(!text && peer && peer.group)
    text = ['You', ...peer.memberIds.filter(id => id !== me.id).map(id => names.get(id) || 'User')].join(', ');
  else if(!text && peer && isOnline(peer)) text = 'online';
  else if(!text && peer && peer.last_seen) text = 'last seen ' + timeText(peer.last_seen);
  $('chat-status').textContent = text;
  if(peer){
    const av = $('chat-avatar');
    av.className = 'avatar small' + (!peer.group && isOnline(peer) ? ' online' : '');
    av.style.setProperty('--h', hue(peer.key));
    setAvatar(av, peer.avatar_path, (peer.name || 'U').charAt(0).toUpperCase());
  }
}

function stopTyping(){
  typingText = '';
  clearTimeout(typingTimer);
  showStatus();
}

function openChat(user){
  peer = user;
  user.unread = 0;
  if((settings.get(user.key) || {}).marked_unread) saveSetting(user, { marked_unread: false });
  bubbles.clear();
  messages.clear();
  setReply(null);
  $('audio-call-btn').hidden = $('video-call-btn').hidden = !!user.group;
  $('add-btn').hidden = !user.group;
  $('messages').replaceChildren();
  $('msg-input').value = '';
  $('chat-name').textContent = user.name || 'User';
  $('leave-btn').hidden = !user.group;
  screen('chat');
  stopTyping();
  history.pushState({ chat: true }, '');   // phone back button returns to list
  loadMessages();
}

function closeChat(){
  if(!me) return;
  stopRecording(false);
  $('sheet').hidden = true;
  peer = null;
  screen('list');
  renderPeople();
}

window.addEventListener('popstate', closeChat);
$('back-btn').addEventListener('click', () => history.back());
$('search').addEventListener('input', renderPeople);

// Tell the other side I am typing, at most once every 2 seconds
let lastTyping = 0;
$('msg-input').addEventListener('input', async () => {
  if(!peer || Date.now() - lastTyping < 2000) return;
  lastTyping = Date.now();
  const { error } = await supabaseClient.from('typing')
    .upsert({ user_id: me.id, to_key: peer.key, at: new Date().toISOString() });
  if(error) console.warn(error.message);
});

// Insert a message row and show it
async function send(to, fields){
  const target = to.group ? { group_id: to.id } : { receiver_id: to.id };
  if(replying){ target.reply_to = replying.id; setReply(null); }
  const { data, error } = await supabaseClient
    .from('messages').insert({ sender_id: me.id, ...target, ...fields }).select().single();
  if(error){
    alert(error.code === '42501' && !to.group ? 'You cannot message this person' : 'Message not sent: ' + error.message);
    return false;
  }
  to.last = data;
  sortPeople();
  if(peer && peer.key === to.key) addMessage(data);
  // push notification; the message is already sent even if this fails
  supabaseClient.functions.invoke('push', { body: { id: data.id } })
    .then(({ error }) => { if(error) console.warn(error.message); });
  return true;
}

$('send-form').addEventListener('submit', async function(e){
  e.preventDefault();
  const body = $('msg-input').value.trim();
  if(!body || !peer) return;
  const to = peer;
  $('send-btn').disabled = true;
  const ok = await send(to, { body });
  $('send-btn').disabled = false;
  if(ok && peer && peer.key === to.key) $('msg-input').value = '';
  $('msg-input').focus();
});

// ---------- Long press menu, reply, reactions ----------
const ICONS = {
  pin: 'url("data:image/svg+xml,%3Csvg%20xmlns%3D%27http%3A//www.w3.org/2000/svg%27%20viewBox%3D%270%200%2024%2024%27%20fill%3D%27none%27%20stroke%3D%27black%27%20stroke-width%3D%272%27%20stroke-linecap%3D%27round%27%20stroke-linejoin%3D%27round%27%3E%3Cpath%20d%3D%27M8%203h8l-1%206%203%204H6l3-4zM12%2013v8%27/%3E%3C/svg%3E")',
  archive: 'url("data:image/svg+xml,%3Csvg%20xmlns%3D%27http%3A//www.w3.org/2000/svg%27%20viewBox%3D%270%200%2024%2024%27%20fill%3D%27none%27%20stroke%3D%27black%27%20stroke-width%3D%272%27%20stroke-linecap%3D%27round%27%20stroke-linejoin%3D%27round%27%3E%3Cpath%20d%3D%27M3%204h18v4H3zM5%208v12h14V8M9%2012h6%27/%3E%3C/svg%3E")',
  mute: 'url("data:image/svg+xml,%3Csvg%20xmlns%3D%27http%3A//www.w3.org/2000/svg%27%20viewBox%3D%270%200%2024%2024%27%20fill%3D%27none%27%20stroke%3D%27black%27%20stroke-width%3D%272%27%20stroke-linecap%3D%27round%27%20stroke-linejoin%3D%27round%27%3E%3Cpath%20d%3D%27M6%2016V11a6%206%200%200%201%2012%200v5l2%202H4zM10%2021h4M4%203l16%2018%27/%3E%3C/svg%3E")',
  bell: 'url("data:image/svg+xml,%3Csvg%20xmlns%3D%27http%3A//www.w3.org/2000/svg%27%20viewBox%3D%270%200%2024%2024%27%20fill%3D%27none%27%20stroke%3D%27black%27%20stroke-width%3D%272%27%20stroke-linecap%3D%27round%27%20stroke-linejoin%3D%27round%27%3E%3Cpath%20d%3D%27M6%2016V11a6%206%200%200%201%2012%200v5l2%202H4zM10%2021h4%27/%3E%3C/svg%3E")',
  group: 'url("data:image/svg+xml,%3Csvg%20xmlns%3D%27http%3A//www.w3.org/2000/svg%27%20viewBox%3D%270%200%2024%2024%27%20fill%3D%27none%27%20stroke%3D%27black%27%20stroke-width%3D%272%27%20stroke-linecap%3D%27round%27%20stroke-linejoin%3D%27round%27%3E%3Ccircle%20cx%3D%279%27%20cy%3D%278%27%20r%3D%273.500%27/%3E%3Cpath%20d%3D%27M3%2020a6%206%200%200%201%2012%200M16%205a3.500%203.500%200%200%201%200%206M18%2014a6%206%200%200%201%203%206%27/%3E%3C/svg%3E")',
  unread: 'url("data:image/svg+xml,%3Csvg%20xmlns%3D%27http%3A//www.w3.org/2000/svg%27%20viewBox%3D%270%200%2024%2024%27%20fill%3D%27none%27%20stroke%3D%27black%27%20stroke-width%3D%272%27%20stroke-linecap%3D%27round%27%20stroke-linejoin%3D%27round%27%3E%3Cpath%20d%3D%27M14%206H3v13h18v-8M3%207l9%207%204-3%27/%3E%3Ccircle%20cx%3D%2719%27%20cy%3D%275%27%20r%3D%272.500%27/%3E%3C/svg%3E")',
  block: 'url("data:image/svg+xml,%3Csvg%20xmlns%3D%27http%3A//www.w3.org/2000/svg%27%20viewBox%3D%270%200%2024%2024%27%20fill%3D%27none%27%20stroke%3D%27black%27%20stroke-width%3D%272%27%20stroke-linecap%3D%27round%27%20stroke-linejoin%3D%27round%27%3E%3Ccircle%20cx%3D%2712%27%20cy%3D%2712%27%20r%3D%279%27/%3E%3Cpath%20d%3D%27M7%2012h10%27/%3E%3C/svg%3E")',
  trash: 'url("data:image/svg+xml,%3Csvg%20xmlns%3D%27http%3A//www.w3.org/2000/svg%27%20viewBox%3D%270%200%2024%2024%27%20fill%3D%27none%27%20stroke%3D%27black%27%20stroke-width%3D%272%27%20stroke-linecap%3D%27round%27%20stroke-linejoin%3D%27round%27%3E%3Cpath%20d%3D%27M4%207h16M9%207V4h6v3M6%207l1%2013h10l1-13M10%2011v5M14%2011v5%27/%3E%3C/svg%3E")',
};
function item(text, run, icon){
  const b = document.createElement('button');
  b.className = 'item';
  b.textContent = text;
  if(icon){
    b.classList.add('with-icon');
    b.style.setProperty('--i', ICONS[icon]);
  }
  b.addEventListener('click', () => { $('sheet').hidden = true; run(); });
  return b;
}
function openSheet(...parts){
  $('sheet-body').replaceChildren(...parts);
  $('sheet').hidden = false;
}
$('sheet').addEventListener('click', e => { if(e.target === $('sheet')) $('sheet').hidden = true; });

function messageMenu(m){
  const row = document.createElement('div');
  row.className = 'emojis';
  const mine = (reacts.get(m.id) || new Map()).get(me.id);
  row.append(...['👍','❤️','😂','😮','😢','🙏'].map(e => {
    const b = item(e, () => react(m, mine === e ? '' : e));
    b.className = '';
    return b;
  }));
  const parts = [row, item('↩️ Reply', () => { setReply(m); $('msg-input').focus(); })];
  if(m.sender_id === me.id) parts.push(item('🗑️ Delete for everyone', () => removeMessage(m)));
  openSheet(...parts);
}

function setReply(m){
  replying = m;
  $('reply-bar').hidden = !m;
  if(m) $('reply-text').textContent = (names.get(m.sender_id) || 'User') + ': ' + summary(m);
}
$('reply-cancel').addEventListener('click', () => setReply(null));

function saveReaction(r){
  if(!reacts.has(r.message_id)) reacts.set(r.message_id, new Map());
  reacts.get(r.message_id).set(r.user_id, r.emoji);
}
function reacted(r){
  if(!r || !r.message_id) return;
  saveReaction(r);
  if(bubbles.has(r.message_id)) addMessage(messages.get(r.message_id));
}
async function react(m, emoji){
  const row = { message_id: m.id, user_id: me.id, emoji };
  const { error } = await supabaseClient.from('reactions').upsert(row);
  if(error){ alert('Could not react: ' + error.message); return; }
  reacted(row);
}

// ---------- Delete a chat ----------
async function saveSetting(u, change){
  const { error } = await supabaseClient.from('chat_settings')
    .upsert({ user_id: me.id, chat_key: u.key, ...change });
  if(error){ alert('Could not save: ' + error.message); return; }
  settings.set(u.key, { ...settings.get(u.key), ...change });
  sortPeople();
  renderPeople();
}

function newGroupWith(u){
  if(peer) history.back();
  $('group-form').hidden = true;
  $('new-group-btn').click();   // opens the form
  const box = $('group-people').querySelector(`input[value="${u.id}"]`);
  if(box) box.checked = true;
  $('group-name').focus();
}

function chatMenu(u){
  const set = settings.get(u.key) || {};
  const archived = !!set.archived_at && (!u.last || Date.parse(u.last.created_at) <= Date.parse(set.archived_at));
  const parts = [
    item(set.pinned ? 'Unpin' : 'Pin', () => saveSetting(u, { pinned: !set.pinned }), 'pin'),
    item(archived ? 'Unarchive' : 'Archive', () => saveSetting(u,
      { archived_at: archived ? null : (u.last ? u.last.created_at : new Date().toISOString()) }), 'archive'),
    item(set.muted ? 'Unmute' : 'Mute', () => saveSetting(u, { muted: !set.muted }), set.muted ? 'bell' : 'mute')
  ];
  if(!u.group) parts.push(item('Create group chat with ' + (u.name || 'User'), () => newGroupWith(u), 'group'));
  parts.push(item('Mark as unread', async () => {
    await saveSetting(u, { marked_unread: true });
    if(peer && peer.key === u.key) history.back();
  }, 'unread'));
  if(!u.group) parts.push(item(set.blocked ? 'Unblock' : 'Block', () => {
    if(set.blocked || confirm('Block ' + (u.name || 'this person') + '? You will not be able to message or call each other.'))
      saveSetting(u, { blocked: !set.blocked });
  }, 'block'));
  const del = item('Delete', () => clearChat(u), 'trash');
  del.classList.add('danger');
  openSheet(...parts, del);
}
async function clearChat(u){
  if(!confirm('Delete this chat for you? The others will still have it. This cannot be undone.')) return;
  const { error } = await supabaseClient.rpc('clear_chat', { p_key: u.key });
  if(error){ alert('Could not delete chat: ' + error.message); return; }
  if(peer && peer.key === u.key) history.back();
  u.last = null;
  u.unread = 0;
  await loadPeople();
}
$('menu-btn').addEventListener('click', () => { if(peer) chatMenu(peer); });

// ---------- Delete my account ----------
// Remove every file under a storage folder
async function removeFiles(bucket, folder){
  const store = supabaseClient.storage.from(bucket);
  for(;;){
    const { data, error } = await store.list(folder, { limit: 100 });
    if(error) throw error;
    const files = data.filter(x => x.id).map(x => `${folder}/${x.name}`);
    for(const sub of data.filter(x => !x.id)) await removeFiles(bucket, `${folder}/${sub.name}`);
    if(files.length){
      const r = await store.remove(files);
      if(r.error) throw r.error;
      if(!r.data.length) throw new Error('Could not remove files');
    }
    if(data.length < 100) return;
  }
}

async function deleteAccount(){
  const typed = prompt('Your account, messages, photos and voice messages will be deleted for everyone. This cannot be undone.\n\nType DELETE to confirm:');
  if(typed === null) return;
  if(typed.trim() !== 'DELETE'){ alert('Not deleted. Type DELETE in capital letters.'); return; }
  try{
    await removeFiles('chat-images', me.id);
    await removeFiles('avatars', me.id);
    const { error } = await supabaseClient.rpc('delete_account');
    if(error) throw error;
  } catch(err){ alert('Could not delete account: ' + err.message); return; }
  try{
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = reg && await reg.pushManager.getSubscription();
    if(sub) await sub.unsubscribe();
  } catch(err){ console.warn(err.message); }
  await supabaseClient.auth.signOut({ scope: 'local' });
  alert('Your account was deleted');
  location.reload();
}

// ---------- Add people to a group ----------
$('add-btn').addEventListener('click', () => {
  const group = peer;
  const others = people.filter(u => !u.group && !group.memberIds.includes(u.id));
  if(!others.length){ alert('Everyone is already in this group'); return; }
  const boxes = others.map(u => {
    const label = document.createElement('label');
    label.className = 'item';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.value = u.id;
    label.append(box, u.name || 'User');
    return label;
  });
  const ok = item('➕ Add selected', async () => {
    const ids = boxes.map(l => l.firstChild).filter(x => x.checked).map(x => x.value);
    if(!ids.length) return;
    const { error } = await supabaseClient.rpc('add_members', { gid: group.id, member_ids: ids });
    if(error) alert(error.message); else loadPeople();
  });
  openSheet(...boxes, ok);
});

// ---------- Profile picture ----------
$('my-avatar').addEventListener('click', () => openSheet(
  item('📷 Change profile picture', () => $('avatar-input').click()),
  item('🗑️ Delete my account', deleteAccount)));
$('avatar-input').addEventListener('change', async function(){
  const file = this.files[0];
  this.value = '';
  if(!file) return;
  try{
    const path = `${me.id}/${Date.now()}.jpg`;
    const up = await supabaseClient.storage.from('avatars').upload(path, await shrink(file, 400), { contentType: 'image/jpeg' });
    if(up.error) throw up.error;
    const { error } = await supabaseClient.from('profiles').update({ avatar_path: path }).eq('id', me.id);
    if(error) throw error;
    await loadPeople();
  } catch(err){ alert('Picture not saved: ' + err.message); }
});

// ---------- Voice messages ----------
let recorder = null;
function stopRecording(keep){
  if(!recorder) return;
  recorder.keep = keep;
  if(recorder.state !== 'inactive') recorder.stop();
  recorder = null;
}
$('mic-btn').addEventListener('click', async () => {
  if(recorder){ stopRecording(true); return; }   // second tap sends
  const to = peer;
  try{
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const type = ['audio/webm', 'audio/mp4', 'audio/ogg'].find(t => MediaRecorder.isTypeSupported(t));
    const rec = new MediaRecorder(stream, { mimeType: type });
    const chunks = [];
    const limit = setTimeout(() => stopRecording(true), 120000);
    rec.ondataavailable = e => chunks.push(e.data);
    rec.onstop = async () => {
      clearTimeout(limit);
      stream.getTracks().forEach(t => t.stop());
      $('mic-btn').textContent = '🎤';
      $('mic-btn').classList.remove('recording');
      if(!rec.keep) return;
      const path = `${me.id}/${to.key}/${Date.now()}.${type.split('/')[1]}`;
      const { error } = await supabaseClient.storage.from('chat-images')
        .upload(path, new Blob(chunks, { type }), { contentType: type });
      if(error){ alert('Voice not sent: ' + error.message); return; }
      await send(to, { body: '', image_path: path });
    };
    if(!peer || peer.key !== to.key){ stream.getTracks().forEach(t => t.stop()); return; }
    recorder = rec;
    rec.start();
    $('mic-btn').textContent = '⏹';
    $('mic-btn').classList.add('recording');
  } catch(err){ alert('Microphone not available: ' + err.message); }
});

// ---------- Photos ----------
// Shrink before upload to save mobile data
async function shrink(file, max = 1280){
  const img = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const scale = Math.min(1, max / Math.max(img.width, img.height));
  const c = document.createElement('canvas');
  c.width = Math.round(img.width * scale);
  c.height = Math.round(img.height * scale);
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(img, 0, 0, c.width, c.height);
  return new Promise((ok, fail) =>
    c.toBlob(b => b ? ok(b) : fail(new Error('Could not read photo')), 'image/jpeg', 0.8));
}

$('photo-btn').addEventListener('click', () => $('photo-input').click());
$('photo-input').addEventListener('change', async function(){
  const file = this.files[0];
  this.value = '';
  const to = peer;
  if(!file || !to) return;
  $('photo-btn').disabled = true;
  $('photo-btn').textContent = '⏳';
  try{
    const blob = await shrink(file);
    const path = `${me.id}/${to.key}/${Date.now()}-${Math.random().toString(36).slice(2)}.jpg`;
    const { error } = await supabaseClient.storage.from('chat-images')
      .upload(path, blob, { contentType: 'image/jpeg' });
    if(error) throw error;
    await send(to, { body: '', image_path: path });
  } catch(err){
    alert('Photo not sent: ' + err.message);
  }
  $('photo-btn').disabled = false;
  $('photo-btn').textContent = '📷';
});

// ---------- Notifications ----------
function showNotifyButton(){
  $('notify-btn').hidden = !('Notification' in window && 'serviceWorker' in navigator
    && Notification.permission === 'default');
}
$('notify-btn').addEventListener('click', async () => {
  await Notification.requestPermission();
  showNotifyButton();
  subscribePush();
});

// Register this browser so messages arrive even when ChatG is closed
async function subscribePush(){
  if(!('Notification' in window) || Notification.permission !== 'granted' || !('PushManager' in window)) return;
  try{
    const reg = await navigator.serviceWorker.ready;
    const key = Uint8Array.from(atob(VAPID_PUBLIC_KEY.replace(/-/g,'+').replace(/_/g,'/')), c => c.charCodeAt(0));
    const sub = await reg.pushManager.getSubscription()
      || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    const j = sub.toJSON();
    const { error } = await supabaseClient.rpc('save_subscription',
      { p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth });
    if(error) throw error;
    pushOn = true;
  } catch(err){ console.warn('Push not available: ' + err.message); }
}

async function notify(u, m){
  if((settings.get(u.key) || {}).muted) return;
  if(pushOn || !('Notification' in window) || Notification.permission !== 'granted') return;
  const reg = await navigator.serviceWorker.ready;
  reg.showNotification(u.name || 'User', {
    body: summary(m), icon: 'icon-192.png', tag: u.key, renotify: true
  });
}

// ---------- Session ----------
async function received(m){
  if(m.sender_id === me.id) return;
  let u = people.find(p => p.key === chatKey(m));
  const isNew = !u || !names.has(m.sender_id);
  if(isNew){ await loadPeople(); u = people.find(p => p.key === chatKey(m)); }
  if(!u) return;
  u.last = m;
  if(!u.group) u.last_seen = new Date().toISOString();
  const open = peer && peer.key === u.key;
  if(open){ addMessage(m); stopTyping(); markRead(u); }
  else if(!isNew) u.unread = (u.unread || 0) + 1;   // loadPeople already counted it
  sortPeople();
  renderPeople();
  if(!open || document.visibilityState !== 'visible') notify(u, m);
}

function typed({ new: t }){
  if(!t || !peer || t.user_id === me.id) return;
  const here = peer.group ? t.to_key === peer.key : (t.user_id === peer.id && t.to_key === me.id);
  if(!here) return;
  typingText = peer.group ? (names.get(t.user_id) || 'Someone') + ' is typing...' : 'typing...';
  showStatus();
  clearTimeout(typingTimer);
  typingTimer = setTimeout(stopTyping, 4000);
}

function listen(){
  channel = supabaseClient.channel('inbox')
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, ({ new: m }) => received(m))
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'messages' }, ({ new: m }) => updated(m))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'typing' }, typed)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'reactions' }, ({ new: r }) => reacted(r))
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'call_signals', filter: `to_id=eq.${me.id}` },
      ({ new: s }) => onSignal(s))
    .subscribe();
}

async function ping(){
  if(document.visibilityState !== 'visible') return;
  const { error } = await supabaseClient.rpc('ping');
  if(error) console.warn(error.message);
}

function enter(user){
  if(me) return;
  me = user;
  screen('list');
  listNote('Loading...');
  loadPeople().then(checkRinging);
  listen();
  showNotifyButton();
  subscribePush();
  ping();
  // Keep "online" fresh for me and for others
  setInterval(() => {
    if(document.visibilityState !== 'visible') return;
    ping();
    loadPeople();
    if(peer) loadMessages();
  }, 30000);
}

$('logout-btn').addEventListener('click', async function(){
  // stop notifications for this account on this phone
  try{
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = reg && await reg.pushManager.getSubscription();
    if(sub){
      await supabaseClient.from('push_subscriptions').delete().eq('endpoint', sub.endpoint);
      await sub.unsubscribe();
    }
  } catch(err){ console.warn(err.message); }
  await supabaseClient.auth.signOut();
  location.reload();
});

// Catch up after the phone was locked or the app was in the background
document.addEventListener('visibilitychange', () => {
  if(document.visibilityState !== 'visible' || !me) return;
  ping();
  loadPeople().then(checkRinging);
  if(peer) loadMessages();
});

if('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');

// wait until call.js has loaded too
document.addEventListener('DOMContentLoaded', async function init(){
  const { data } = await supabaseClient.auth.getSession();
  if(data.session && recovering) showReset();
  else if(data.session) enter(data.session.user);
  else {
    screen('auth');
    if(fromEmail.get('error_code'))
      $('li-info').textContent = 'That email link has expired. Ask for a new one.';
  }
});
