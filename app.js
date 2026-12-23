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
  $('w-name').textContent = 'Welcome, ' + (name || (email ? email.split('@')[0] : ''));
  $('w-email').textContent = email || '';
}

function validEmail(e){ return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e); }

function setLoading(btn, loading, label){
  btn.disabled = loading;
  btn.textContent = loading ? 'Please wait...' : label;
}

$('tab-login').addEventListener('click', showLogin);
$('tab-signup').addEventListener('click', showSignup);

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
    options: { data: { name } }
  });
  setLoading($('signup-btn'), false, 'Sign up');

  if(error){
    $('su-email-err').textContent = error.message;
    return;
  }

  if(data.session){
    showWelcome(name, email);
  } else {
    $('su-email-err').textContent = 'Check your email to confirm your account, then log in.';
    showLogin();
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
    $('li-pass-err').textContent = 'Wrong email or password';
    return;
  }

  const name = data.user.user_metadata && data.user.user_metadata.name;
  showWelcome(name, data.user.email);
});

$('logout-btn').addEventListener('click', async function(){
  await supabaseClient.auth.signOut();
  $('li-email').value=''; $('li-pass').value='';
  showLogin();
});

(async function init(){
  const { data } = await supabaseClient.auth.getSession();
  if(data.session){
    const name = data.session.user.user_metadata && data.session.user.user_metadata.name;
    showWelcome(name, data.session.user.email);
  } else {
    showLogin();
  }
})();
