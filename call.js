// Audio and video calls between two people (WebRTC). Supabase only carries the setup messages.
const ICE = { iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }] };
let call = null;   // { id, other, video, pc, stream, pending, offer }

// Ringtone made in code, so no sound file is needed
let audio = null, ringTimer = null;
// phones only allow sound after the page has been touched once
document.addEventListener('pointerdown', () => {
  audio = audio || new AudioContext();
  audio.resume();
});
function beep(freq, start, length){
  const osc = audio.createOscillator(), gain = audio.createGain();
  osc.frequency.value = freq;
  gain.gain.value = 0.25;
  osc.connect(gain).connect(audio.destination);
  osc.start(audio.currentTime + start);
  osc.stop(audio.currentTime + start + length);
}
function startRing(incoming){
  stopRing();
  const play = () => {
    if(incoming && navigator.vibrate) navigator.vibrate([600, 300, 600]);
    if(!audio || audio.state !== 'running') return;
    if(incoming) [0, 0.2, 0.4, 0.8, 1.0, 1.2].forEach((t, i) => beep(i % 3 === 1 ? 1047 : 880, t, 0.15));
    else beep(425, 0, 1);   // caller hears "ringing"
  };
  play();
  ringTimer = setInterval(play, 2500);
}
function stopRing(){
  clearInterval(ringTimer);
  if(navigator.vibrate) navigator.vibrate(0);
}

// Ring the other phone's notification; "row" is the offer
const pushCall = row => supabaseClient.functions.invoke('push', { body: { call: row } });

async function signal(to, id, type, data){
  const res = await supabaseClient.from('call_signals')
    .insert({ call_id: id, from_id: me.id, to_id: to, type, data }).select().single();
  if(res.error) throw res.error;
  return res.data;
}

function callUI(status, incoming){
  $('call-screen').hidden = false;
  $('call-name').textContent = names.get(call.other) || 'User';
  $('call-status').textContent = status;
  $('call-accept').hidden = !incoming;
  $('call-mute').hidden = !!incoming;
  $('call-screen').classList.toggle('video', call.video);
}

function endCall(tell){
  if(!call) return;
  const c = call;
  call = null;
  clearTimeout(c.timer);
  clearInterval(c.pushTimer);
  stopRing();
  if(c.pc) c.pc.close();
  if(c.stream) c.stream.getTracks().forEach(t => t.stop());
  $('remote-video').srcObject = $('local-video').srcObject = null;
  $('call-mute').classList.remove('muted');
  $('call-screen').hidden = true;
  if(tell) signal(c.other, c.id, 'end')
    .then(() => { if(c.row && !c.answered) pushCall(c.row); })   // turns into "Missed call"
    .catch(e => console.warn(e.message));
}

async function connect(c){
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: c.video });
  if(call !== c){ stream.getTracks().forEach(t => t.stop()); return false; }
  c.stream = stream;
  $('local-video').srcObject = stream;
  c.pc = new RTCPeerConnection(ICE);
  stream.getTracks().forEach(t => c.pc.addTrack(t, stream));
  c.pc.ontrack = e => { $('remote-video').srcObject = e.streams[0]; };
  c.pc.onicecandidate = e => {
    if(e.candidate) signal(c.other, c.id, 'ice', e.candidate.toJSON()).catch(err => console.warn(err.message));
  };
  c.pc.onconnectionstatechange = () => {
    if(call !== c) return;
    if(c.pc.connectionState === 'connected'){ clearTimeout(c.timer); callUI('Connected'); }
    if(c.pc.connectionState === 'failed'){ endCall(true); alert('Could not connect. Try Wi-Fi.'); }
  };
  return true;
}

async function addPending(c){
  for(const x of c.pending.splice(0)) await c.pc.addIceCandidate(x).catch(e => console.warn(e.message));
}

async function startCall(video){
  if(call || !peer || peer.group) return;
  const c = call = { id: crypto.randomUUID(), other: peer.id, video, pending: [] };
  callUI('Calling...');
  try{
    await supabaseClient.from('call_signals').delete().eq('from_id', me.id);   // old calls
    if(!await connect(c)) return;
    await c.pc.setLocalDescription(await c.pc.createOffer());
    const row = await signal(c.other, c.id, 'offer', { sdp: c.pc.localDescription.sdp, video });
    if(call !== c) return;
    c.row = row.id;
    startRing(false);
    pushCall(row.id);
    c.pushTimer = setInterval(() => pushCall(row.id), 5000);   // keep the closed app ringing
    c.timer = setTimeout(() => { if(call === c){ endCall(true); alert('No answer'); } }, 45000);
  } catch(e){ endCall(false); alert('Call failed: ' + e.message); }
}

async function onSignal(s){
  if(s.from_id === me.id) return;
  if(s.type === 'offer'){
    if(call){ if(call.id !== s.call_id) signal(s.from_id, s.call_id, 'end').catch(() => {}); return; }
    if(!names.has(s.from_id)) await loadPeople();
    call = { id: s.call_id, other: s.from_id, video: s.data.video, offer: s.data.sdp, pending: [] };
    const c = call;
    c.timer = setTimeout(() => { if(call === c) endCall(false); }, 45000);
    callUI(s.data.video ? 'Incoming video call' : 'Incoming audio call', true);
    startRing(true);
    return;
  }
  if(!call || call.id !== s.call_id || s.from_id !== call.other) return;
  if(s.type === 'end'){ endCall(false); return; }
  if(s.type === 'answer'){
    call.answered = true;
    clearInterval(call.pushTimer);
    stopRing();
    await call.pc.setRemoteDescription({ type: 'answer', sdp: s.data.sdp });
    callUI('Connecting...');
    await addPending(call);
  }
  if(s.type === 'ice'){
    if(call.pc && call.pc.remoteDescription) await call.pc.addIceCandidate(s.data).catch(e => console.warn(e.message));
    else call.pending.push(s.data);
  }
}

$('call-accept').addEventListener('click', async () => {
  const c = call;
  if(!c) return;
  clearTimeout(c.timer);
  stopRing();
  callUI('Connecting...');
  try{
    if(!await connect(c)) return;
    await c.pc.setRemoteDescription({ type: 'offer', sdp: c.offer });
    await addPending(c);
    await c.pc.setLocalDescription(await c.pc.createAnswer());
    await signal(c.other, c.id, 'answer', { sdp: c.pc.localDescription.sdp });
  } catch(e){ endCall(true); alert('Call failed: ' + e.message); }
});
$('call-end').addEventListener('click', () => endCall(true));
$('call-mute').addEventListener('click', () => {
  if(!call || !call.stream) return;
  const track = call.stream.getAudioTracks()[0];
  track.enabled = !track.enabled;
  $('call-mute').classList.toggle('muted', !track.enabled);
});
$('audio-call-btn').addEventListener('click', () => startCall(false));
$('video-call-btn').addEventListener('click', () => startCall(true));

// Opened from a "incoming call" notification: is someone still ringing?
async function checkRinging(){
  const { data } = await supabaseClient.from('call_signals').select('*').eq('to_id', me.id)
    .gt('created_at', new Date(Date.now() - 45000).toISOString()).order('id');
  if(!data || call) return;
  const ended = new Set(data.filter(s => s.type === 'end').map(s => s.call_id));
  const offer = data.filter(s => s.type === 'offer' && !ended.has(s.call_id)).pop();
  if(!offer) return;
  await onSignal(offer);
  for(const s of data) if(s.type === 'ice' && s.call_id === offer.call_id) await onSignal(s);
}
