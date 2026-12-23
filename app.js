function $(id){return document.getElementById(id);}

function showLogin(){
  $('login-view').style.display='block';
  $('signup-view').style.display='none';
  $('welcome-view').style.display='none';
  $('tabs').style.display='flex';
  $('footer-note').style.display='block';
  $('tab-login').classList.add('active');
  $('tab-signup').classList.remove('active');
}

function showSignup(){
  $('login-view').style.display='none';
  $('signup-view').style.display='block';
  $('welcome-view').style.display='none';
  $('tabs').style.display='flex';
  $('footer-note').style.display='block';
  $('tab-signup').classList.add('active');
  $('tab-login').classList.remove('active');
}

function showWelcome(name,email){
  $('login-view').style.display='none';
  $('signup-view').style.display='none';
  $('welcome-view').style.display='block';
  $('tabs').style.display='none';
  $('footer-note').style.display='none';
  $('w-initial').textContent = (name||email||'U').trim().charAt(0).toUpperCase();
  $('w-name').textContent = 'Welcome, ' + (name || email.split('@')[0]);
  $('w-email').textContent = email;
}

function getUsers(){
  try{
    const raw = localStorage.getItem('chatapp_users');
    return raw ? JSON.parse(raw) : {};
  }catch(e){ return {}; }
}

function saveUsers(u){
  try{ localStorage.setItem('chatapp_users', JSON.stringify(u)); }catch(e){}
}

function validEmail(e){ return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e); }

$('tab-login').addEventListener('click', showLogin);
$('tab-signup').addEventListener('click', showSignup);

$('signup-btn').addEventListener('click', function(){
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
  const users = getUsers();
  if(users[email]){
    $('su-email-err').textContent='Account already exists, please log in';
    return;
  }
  users[email] = { name, pass };
  saveUsers(users);
  try{ localStorage.setItem('chatapp_current', email); }catch(e){}
  showWelcome(name, email);
});

$('login-btn').addEventListener('click', function(){
  const email = $('li-email').value.trim().toLowerCase();
  const pass = $('li-pass').value;
  let ok = true;
  $('li-email-err').textContent='';
  $('li-pass-err').textContent='';
  if(!email){ $('li-email-err').textContent='Enter your email'; ok=false; }
  if(!pass){ $('li-pass-err').textContent='Enter your password'; ok=false; }
  if(!ok) return;
  const users = getUsers();
  const u = users[email];
  if(!u || u.pass !== pass){
    $('li-pass-err').textContent='Wrong email or password';
    return;
  }
  try{ localStorage.setItem('chatapp_current', email); }catch(e){}
  showWelcome(u.name, email);
});

$('logout-btn').addEventListener('click', function(){
  try{ localStorage.removeItem('chatapp_current'); }catch(e){}
  $('li-email').value=''; $('li-pass').value='';
  showLogin();
});

(function init(){
  try{
    const cur = localStorage.getItem('chatapp_current');
    if(cur){
      const users = getUsers();
      if(users[cur]){ showWelcome(users[cur].name, cur); return; }
    }
  }catch(e){}
  showLogin();
})();
