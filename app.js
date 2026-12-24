function $(id){return document.getElementById(id);}

let me = null;      // logged-in user
let peer = null;    // person whose chat is open
let people = [];
let channel = null;
const shown = new Set();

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
  const { data, error } = await supabaseClient
    .from('profiles').select('id, name').neq('id', me.id).order('name');
  if(error){ listNote('Could not load people: ' + error.message); return; }
  people = data;
  renderPeople();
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
    av.className = 'avatar';
    av.textContent = (u.name || 'U').charAt(0).toUpperCase();
    const nm = document.createElement('span');
    nm.textContent = u.name || 'User';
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
  const t = document.createElement('span');
  t.textContent = m.body;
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
}

function openChat(user){
  peer = user;
  user.unread = 0;
  shown.clear();
  $('messages').replaceChildren();
  $('msg-input').value = '';
  $('chat-name').textContent = user.name || 'User';
  screen('chat');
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

$('send-form').addEventListener('submit', async function(e){
  e.preventDefault();
  const body = $('msg-input').value.trim();
  if(!body || !peer) return;
  const to = peer;
  $('send-btn').disabled = true;
  const { data, error } = await supabaseClient
    .from('messages').insert({ sender_id: me.id, receiver_id: to.id, body }).select().single();
  $('send-btn').disabled = false;
  if(error){ alert('Message not sent: ' + error.message); return; }
  if(peer === to){ $('msg-input').value = ''; addMessage(data); }
  $('msg-input').focus();
});

// ---------- Session ----------
function listen(){
  channel = supabaseClient.channel('inbox')
    .on('postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'messages', filter: `receiver_id=eq.${me.id}` },
      async ({ new: m }) => {
        if(peer && m.sender_id === peer.id){ addMessage(m); return; }
        let u = people.find(p => p.id === m.sender_id);
        if(!u){ await loadPeople(); u = people.find(p => p.id === m.sender_id); }
        if(u){ u.unread = (u.unread || 0) + 1; renderPeople(); }
      })
    .subscribe();
}

function enter(user){
  if(me) return;
  me = user;
  screen('list');
  listNote('Loading...');
  loadPeople();
  listen();
}

$('logout-btn').addEventListener('click', async function(){
  await supabaseClient.auth.signOut();
  location.reload();
});

// Catch up after the phone was locked or the app was in the background
document.addEventListener('visibilitychange', () => {
  if(document.visibilityState !== 'visible' || !me) return;
  peer ? loadMessages() : loadPeople();
});

if('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');

(async function init(){
  const { data } = await supabaseClient.auth.getSession();
  if(data.session) enter(data.session.user);
  else screen('auth');
})();
