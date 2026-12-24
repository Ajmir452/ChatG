function $(id){return document.getElementById(id);}

let me = null;      // logged-in user
let peer = null;    // person whose chat is open
let people = [];
let channel = null;
const shown = new Set();
const isOnline = u => !!u.last_seen && Date.now() - new Date(u.last_seen) < 70000;

function screen(name){
  $('auth-header').style.display = name==='auth' ? 'flex' : 'none';
  $('auth-screen').style.display = name==='auth' ? 'flex' : 'none';
  $('list-screen').hidden = name!=='list';
  $('chat-screen').hidden = name!=='chat';
}

function showTab(tab){
  $('login-view').style.display = tab==='login' ? 'block' : 'none';
  $('signup-view').style.display = tab==='signup' ? 'block' : 'none';
  $('tab-login').classList.toggle('active', tab==='login');
  $('tab-signup').classList.toggle('active', tab==='signup');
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

// ---------- People list ----------
async function loadPeople(){
  const [p, m] = await Promise.all([
    supabaseClient.from('profiles').select('id, name, last_seen').neq('id', me.id).order('name'),
    supabaseClient.from('messages').select('*')
      .or(`sender_id.eq.${me.id},receiver_id.eq.${me.id}`)
      .order('created_at', { ascending: false }).limit(200)
  ]);
  const error = p.error || m.error;
  if(error){ if(!people.length) listNote('Could not load people: ' + error.message); return; }
  people = p.data;
  const byId = new Map(people.map(u => [u.id, u]));
  for(const msg of m.data){   // newest first
    const u = byId.get(msg.sender_id === me.id ? msg.receiver_id : msg.sender_id);
    if(!u) continue;
    if(!u.last) u.last = msg;
    if(msg.receiver_id === me.id && !msg.read_at) u.unread = (u.unread || 0) + 1;
  }
  sortPeople();
  renderPeople();
  if(peer){ peer = byId.get(peer.id) || peer; showStatus(); }
}

// Recent chats first, then by name
function sortPeople(){
  people.sort((a, b) =>
    (b.last ? Date.parse(b.last.created_at) : 0) - (a.last ? Date.parse(a.last.created_at) : 0)
    || (a.name || '').localeCompare(b.name || ''));
}

function preview(m){
  return (m.sender_id === me.id ? 'You: ' : '') + (m.image_path ? '📷 Photo' : m.body);
}

function listNote(text){
  const p = document.createElement('p');
  p.className = 'empty';
  p.textContent = text;
  $('user-list').replaceChildren(p);
}

function renderPeople(){
  const q = $('search').value.trim().toLowerCase();
  const found = people.filter(u => (u.name || 'User').toLowerCase().includes(q));
  if(!found.length){ listNote(q ? 'No one found' : 'No other users yet. Ask a friend to register.'); return; }
  $('user-list').replaceChildren(...found.map(u => {
    const row = document.createElement('button');
    row.className = 'user';
    const av = document.createElement('span');
    av.className = 'avatar' + (isOnline(u) ? ' online' : '');
    av.textContent = (u.name || 'U').charAt(0).toUpperCase();
    const nm = document.createElement('span');
    nm.className = 'who';
    const title = document.createElement('span');
    title.textContent = u.name || 'User';
    nm.append(title);
    if(u.last){
      const last = document.createElement('span');
      last.className = 'preview';
      last.textContent = preview(u.last);
      nm.append(last);
    }
    row.append(av, nm);
    if(u.unread){
      const dot = document.createElement('span');
      dot.className = 'dot';
      dot.textContent = u.unread;
      row.append(dot);
    }
    row.addEventListener('click', () => openChat(u));
    return row;
  }));
}

// ---------- Chat ----------
function addMessage(m){
  if(shown.has(m.id)) return;
  shown.add(m.id);
  const b = document.createElement('div');
  b.className = 'bubble ' + (m.sender_id === me.id ? 'mine' : 'theirs');
  let t;
  if(m.image_path){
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
    t.textContent = m.body;
  }
  const time = document.createElement('small');
  time.textContent = new Date(m.created_at).toLocaleString([], { day:'numeric', month:'short', hour:'numeric', minute:'2-digit' });
  b.append(t, time);
  $('messages').append(b);
  $('messages').scrollTop = $('messages').scrollHeight;
}

async function loadMessages(){
  const other = peer;
  const { data, error } = await supabaseClient
    .from('messages').select('*')
    .or(`and(sender_id.eq.${me.id},receiver_id.eq.${other.id}),and(sender_id.eq.${other.id},receiver_id.eq.${me.id})`)
    .order('created_at', { ascending: false }).limit(100);
  if(peer !== other) return;
  if(error){ alert('Could not load messages: ' + error.message); return; }
  data.reverse().forEach(addMessage);
  markRead(other);
}

async function markRead(u){
  if(document.visibilityState !== 'visible') return;
  u.unread = 0;
  const { error } = await supabaseClient.from('messages')
    .update({ read_at: new Date().toISOString() })
    .eq('sender_id', u.id).eq('receiver_id', me.id).is('read_at', null);
  if(error) console.warn(error.message);
}

function showStatus(){
  let text = '';
  if(peer && isOnline(peer)) text = 'online';
  else if(peer && peer.last_seen) text = 'last seen ' + new Date(peer.last_seen)
    .toLocaleString([], { day:'numeric', month:'short', hour:'numeric', minute:'2-digit' });
  $('chat-status').textContent = text;
}

function openChat(user){
  peer = user;
  user.unread = 0;
  shown.clear();
  $('messages').replaceChildren();
  $('msg-input').value = '';
  $('chat-name').textContent = user.name || 'User';
  screen('chat');
  showStatus();
  history.pushState({ chat: true }, '');   // phone back button returns to list
  loadMessages();
}

function closeChat(){
  if(!me) return;
  peer = null;
  screen('list');
  renderPeople();
}

window.addEventListener('popstate', closeChat);
$('back-btn').addEventListener('click', () => history.back());
$('search').addEventListener('input', renderPeople);

// Insert a message row and show it
async function send(to, fields){
  const { data, error } = await supabaseClient
    .from('messages').insert({ sender_id: me.id, receiver_id: to.id, ...fields }).select().single();
  if(error){ alert('Message not sent: ' + error.message); return false; }
  to.last = data;
  sortPeople();
  if(peer && peer.id === to.id) addMessage(data);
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
  if(ok && peer && peer.id === to.id) $('msg-input').value = '';
  $('msg-input').focus();
});

// ---------- Photos ----------
// Shrink before upload to save mobile data
async function shrink(file){
  const img = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const scale = Math.min(1, 1280 / Math.max(img.width, img.height));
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
    const path = `${me.id}/${to.id}/${Date.now()}-${Math.random().toString(36).slice(2)}.jpg`;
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
// These work while ChatG is open or in the background, not after it is closed.
function showNotifyButton(){
  $('notify-btn').hidden = !('Notification' in window && 'serviceWorker' in navigator
    && Notification.permission === 'default');
}
$('notify-btn').addEventListener('click', async () => {
  await Notification.requestPermission();
  showNotifyButton();
});

async function notify(u, m){
  if(!('Notification' in window) || Notification.permission !== 'granted') return;
  const reg = await navigator.serviceWorker.ready;
  reg.showNotification(u.name || 'User', {
    body: m.image_path ? '📷 Photo' : m.body, icon: 'icon-192.png', tag: m.sender_id, renotify: true
  });
}

// ---------- Session ----------
function listen(){
  channel = supabaseClient.channel('inbox')
    .on('postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'messages', filter: `receiver_id=eq.${me.id}` },
      async ({ new: m }) => {
        let u = people.find(p => p.id === m.sender_id);
        const isNew = !u;
        if(isNew){ await loadPeople(); u = people.find(p => p.id === m.sender_id); }
        if(!u) return;
        u.last = m;
        u.last_seen = new Date().toISOString();
        const open = peer && peer.id === u.id;
        if(open){ addMessage(m); showStatus(); markRead(u); }
        else if(!isNew) u.unread = (u.unread || 0) + 1;   // loadPeople already counted it
        sortPeople();
        renderPeople();
        if(!open || document.visibilityState !== 'visible') notify(u, m);
      })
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
  loadPeople();
  listen();
  showNotifyButton();
  ping();
  // Keep "online" fresh for me and for others
  setInterval(() => {
    if(document.visibilityState !== 'visible') return;
    ping();
    loadPeople();
  }, 30000);
}

$('logout-btn').addEventListener('click', async function(){
  await supabaseClient.auth.signOut();
  location.reload();
});

// Catch up after the phone was locked or the app was in the background
document.addEventListener('visibilitychange', () => {
  if(document.visibilityState !== 'visible' || !me) return;
  ping();
  loadPeople();
  if(peer) loadMessages();
});

if('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');

(async function init(){
  const { data } = await supabaseClient.auth.getSession();
  if(data.session) enter(data.session.user);
  else screen('auth');
})();
