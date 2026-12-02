var splashTimer = -1;
var feedbackTimer = -1;
var holdTimer = -1;
var pressTimers = [-1, -1];
var phase = 'off';
var state = '  stop';
var connectFrame = 0;
var connectAt = -1;
var downAt = [-1, -1];
var pendingAt = [-1, -1];
var stateDue = 0;
var stateTries = 0;
var haveState = false;

var SPLASH_MS = 1000;
var STATE_TIMEOUT_MS = 3000;
var FEEDBACK_MS = 1000;
var DOUBLE_MS = 500;
var LONG_MS = 750;

var subscribe = E_BUTTONS + E_BLE_RX + E_BLE_CONNECT + E_BLE_DISCONNECT + E_CLOCK_SECOND;

function show(text) {
  Ollee.drawMain((text + '      ').slice(0, 6));
}

function clearTimer(id) {
  if (id !== -1) Ollee.clearTimeout(id);
}

function stopStateWait() {
  stateDue = 0;
  stateTries = 0;
}

function stopButtonTimers() {
  clearTimer(feedbackTimer);
  clearTimer(holdTimer);
  clearTimer(pressTimers[B_A]);
  clearTimer(pressTimers[B_L]);
  feedbackTimer = -1;
  holdTimer = -1;
  pressTimers[B_A] = -1;
  pressTimers[B_L] = -1;
  downAt[B_A] = -1;
  downAt[B_L] = -1;
  pendingAt[B_A] = -1;
  pendingAt[B_L] = -1;
}

function fail() {
  phase = 'failed';
  haveState = false;
  stopStateWait();
  stopButtonTimers();
  clearTimer(splashTimer);
  splashTimer = -1;
  show('no bt');
}

function animateConnection() {
  var now = new Date().getTime();
  if (connectAt >= 0 && now - connectAt < 1000) return;
  connectAt = now;
  show(connectFrame === 0 ? '-     ' : connectFrame === 1 ? '--    ' : connectFrame === 2 ? '---   ' : '----  ');
  connectFrame = (connectFrame + 1) % 4;
}

function requestState() {
  if (!Ollee.connected()) {
    fail();
    return;
  }
  if (!haveState && phase !== 'splash') phase = 'state';
  stateTries++;
  stateDue = new Date().getTime() + (stateTries < 4 ? STATE_TIMEOUT_MS : 10000);
  send('state');
}

function startStateFetch() {
  if (phase === 'off' || phase === 'splash' || !Ollee.connected()) return;
  if (haveState) {
    phase = 'ready';
    show(state);
    return;
  }
  phase = 'state';
  connectFrame = 0;
  connectAt = -1;
  animateConnection();
  if (!stateTries) requestState();
}

function send(data) {
  try {
    if (Ollee.send(data)) return true;
  } catch (e) {
    log('media BLE send error');
  }
  log('media send failed; action will not be replayed');
  return false;
}

function clock_second() {
  if (phase === 'off' || phase === 'splash') return;
  if (!Ollee.connected()) {
    if (phase !== 'failed') fail();
    return;
  }
  if (phase === 'failed') {
    startStateFetch();
    return;
  }
  if (feedbackTimer === -1 && stateDue && new Date().getTime() >= stateDue) {
    if (stateTries) log('media state reply missing; retrying query only');
    requestState();
  }
  if (phase === 'state' && feedbackTimer === -1) animateConnection();
}

function beginConnection() {
  splashTimer = -1;
  if (phase !== 'splash') return;
  if (!Ollee.connected()) {
    fail();
    return;
  }
  if (haveState) {
    phase = 'ready';
    show(state);
    return;
  }
  phase = 'state';
  connectFrame = 0;
  connectAt = -1;
  animateConnection();
  if (!stateTries) requestState();
}

function enter() {
  clearTimer(splashTimer);
  stopStateWait();
  stopButtonTimers();
  splashTimer = -1;
  haveState = false;
  phase = 'splash';
  connectAt = -1;
  state = '  stop';
  Ollee.clear();
  show('nnedia');
  splashTimer = Ollee.setTimeout("show('ctrlr'); splashTimer = Ollee.setTimeout('beginConnection()', SPLASH_MS);", SPLASH_MS);
  if (splashTimer === -1) fail();
  else if (Ollee.connected()) requestState();
}

function exit() {
  clearTimer(splashTimer);
  stopStateWait();
  stopButtonTimers();
  splashTimer = -1;
  haveState = false;
  phase = 'off';
}

function ble_connect() {
  startStateFetch();
}

function ble_disconnect() {
  if (phase !== 'failed' && phase !== 'off') fail();
}

function ble_rx(data) {
  if (phase === 'off' || !Ollee.connected()) return;
  if (data === 'ready') {
    requestState();
    return;
  }
  if (data === 'error') {
    log('media phone error: check Tasker notification access and media session');
    haveState = false;
    if (phase !== 'splash') phase = 'state';
    stateDue = new Date().getTime() + 10000;
    if (phase !== 'splash' && feedbackTimer === -1) animateConnection();
    return;
  }
  if (data !== 'play' && data !== 'stop') return;
  var refreshDue = feedbackTimer !== -1 && stateTries === 0 ? stateDue : 0;
  stopStateWait();
  stateDue = refreshDue;
  state = data === 'play' ? ' play' : '  stop';
  haveState = true;
  if (phase !== 'splash') {
    phase = 'ready';
    if (feedbackTimer === -1) show(state);
  }
}

function restoreState(fresh) {
  feedbackTimer = -1;
  if (phase === 'ready') {
    if (fresh) requestState();
    else show(state);
  } else if (phase === 'state') animateConnection();
}

function sendAction(command, display) {
  log('media action ' + command + ' phase=' + phase);
  if (!Ollee.connected()) {
    fail();
    return;
  }
  if (phase !== 'ready') {
    log('media controller not ready; action not sent');
    return;
  }
  show(display);
  var delay = FEEDBACK_MS;
  // Arm first so immediate replies cannot erase feedback.
  clearTimer(feedbackTimer);
  feedbackTimer = Ollee.setTimeout(command === 'playpause' ? 'restoreState(true)' : 'restoreState()', delay);
  stopStateWait();
  // Query after feedback; also a fallback if no timer slot was available.
  stateDue = new Date().getTime() + delay;
  if (!send(command)) {
    haveState = false;
    phase = 'state';
    if (!Ollee.connected()) fail();
  }
}

function singlePress(btn) {
  if (pendingAt[btn] < 0) return;
  pendingAt[btn] = -1;
  pressTimers[btn] = -1;
  sendAction('playpause', state === ' play' ? '  stop' : ' play');
}

function shortPress(btn, now) {
  // Delay singles briefly so a second tap can become volume control.
  if (pendingAt[btn] >= 0 && now - pendingAt[btn] <= DOUBLE_MS) {
    clearTimer(pressTimers[btn]);
    pressTimers[btn] = -1;
    pendingAt[btn] = -1;
    sendAction(btn === B_A ? 'volume_up' : 'volume_down', btn === B_A ? ' VOL-+' : ' VOL -');
    return;
  }
  clearTimer(pressTimers[btn]);
  pendingAt[btn] = now;
  pressTimers[btn] = Ollee.setTimeout(btn === B_A ? 'singlePress(B_A)' : 'singlePress(B_L)', DOUBLE_MS);
}

function longPress(btn) {
  // Mark consumed so release cannot trigger another action.
  downAt[btn] = -1;
  clearTimer(pressTimers[btn]);
  pressTimers[btn] = -1;
  pendingAt[btn] = -1;
  sendAction(btn === B_A ? 'next' : 'previous', btn === B_A ? '  skip' : ' prev');
}

// Share one hold timer to stay within four slots.
function armHold() {
  clearTimer(holdTimer);
  holdTimer = -1;
  var now = new Date().getTime();
  var wait = LONG_MS;
  var found = false;
  for (var i = 0; i < 2; i++) {
    if (downAt[i] < 0) continue;
    found = true;
    wait = Math.min(wait, Math.max(1, LONG_MS - (now - downAt[i])));
  }
  if (found) holdTimer = Ollee.setTimeout('holdButtons()', wait);
}

function holdButtons() {
  holdTimer = -1;
  var now = new Date().getTime();
  for (var i = 0; i < 2; i++) {
    if (downAt[i] >= 0 && now - downAt[i] >= LONG_MS) longPress(i);
  }
  armHold();
}

function button(btn, event) {
  var name = btn === B_A ? 'A' : btn === B_L ? 'L' : '?';
  var type = event === E_DOWN ? 'down' : event === E_UP ? 'up' : '?';
  log('button ' + name + ' ' + type + ' phase=' + phase);
  if ((btn !== B_A && btn !== B_L) || (event !== E_DOWN && event !== E_UP)) return;

  // Wall-clock time keeps working while the watch sleeps.
  var now = new Date().getTime();
  if (event === E_DOWN) {
    downAt[btn] = now;
    armHold();
    return;
  }
  if (downAt[btn] < 0) return;

  var held = now - downAt[btn];
  downAt[btn] = -1;
  armHold();
  if (held >= LONG_MS) longPress(btn);
  else shortPress(btn, now);
}
