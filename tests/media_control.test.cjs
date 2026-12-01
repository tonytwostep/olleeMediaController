const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const vm = require('node:vm');

const source = readFileSync(require('node:path').join(__dirname, '../mediaControllerFace.js'), 'utf8');

// Deterministic Forge host: four reusable slots, string callbacks, RTC events.
function watch(connected = true) {
  let now = 0;
  let nextClock = 1000;
  const timers = new Map();
  const sent = [];
  const draws = [];
  const logs = [];
  const host = { connected, sendOK: true, onSend: null, maxTimers: 0 };
  class Clock extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
  }
  const context = vm.createContext({
    Date: Clock, B_A: 0, B_L: 1, E_DOWN: 0, E_UP: 1,
    E_BUTTONS: 32, E_BLE_RX: 128, E_BLE_CONNECT: 1024,
    E_BLE_DISCONNECT: 2048, E_CLOCK_SECOND: 4096,
    log: message => logs.push(message),
    Ollee: {
      clear() {},
      drawMain: text => draws.push(text),
      connected: () => host.connected,
      send(data) {
        sent.push(data);
        if (host.onSend) host.onSend(data);
        return host.connected && host.sendOK;
      },
      setTimeout(code, ms) {
        for (let id = 0; id < 4; id++) {
          if (!timers.has(id)) {
            timers.set(id, { at: now + ms, code });
            host.maxTimers = Math.max(host.maxTimers, timers.size);
            return id;
          }
        }
        return -1;
      },
      clearTimeout(id) {
        assert.notEqual(id, undefined, 'must not clear every timer accidentally');
        assert.notEqual(id, null, 'must not clear every timer accidentally');
        timers.delete(id);
      },
    },
  });
  vm.runInContext(source, context);
  function advance(ms) {
    const end = now + ms;
    for (;;) {
      let at = nextClock;
      let timerId;
      for (const [id, timer] of timers) {
        if (timer.at <= at) { at = timer.at; timerId = id; }
      }
      if (at > end) break;
      now = at;
      if (timerId !== undefined) {
        const timer = timers.get(timerId);
        timers.delete(timerId);
        vm.runInContext(timer.code, context);
      } else {
        nextClock += 1000;
        context.clock_second();
      }
    }
    now = end;
  }
  return {
    host, context, sent, draws, logs, timers, advance,
    get screen() { return draws.at(-1); },
    boot() { context.enter(); advance(3000); },
    receive(data) { context.ble_rx(data); },
    connect() { host.connected = true; context.ble_connect(); },
    disconnect() { host.connected = false; context.ble_disconnect(); },
    press(button, ms = 50) {
      context.button(button, 0); advance(ms); context.button(button, 1);
    },
  };
}

test('source fits the firmware byte limit', () => {
  assert.ok(Buffer.byteLength(source) <= 8158);
});

test('splash, exact spacing, connection screen and state handshake', () => {
  const w = watch();
  w.context.enter();
  assert.equal(w.screen, 'nnedia');
  w.advance(1000);
  assert.equal(w.screen, 'ctrlr ');
  w.advance(1000);
  assert.equal(w.screen, 'Bt con');
  w.receive('ready');
  w.advance(1000);
  assert.deepEqual(w.sent, ['state']);
  w.receive('stop');
  assert.equal(w.screen, '  stop');
  assert.equal(w.context.phase, 'ready');
});

test('missing companion retries queries without falsely reporting no bt', () => {
  const w = watch();
  w.boot(); w.advance(40000);
  assert.ok(w.sent.length >= 5);
  assert.ok(w.sent.every(command => command === 'state'));
  assert.ok(!w.draws.includes('no bt '));
  assert.equal(w.timers.size, 0, 'waiting uses the RTC, not high-power timers');
  w.receive('play');
  assert.equal(w.screen, ' play ');
});

test('ready recovers a missed notification subscription and late replies work', () => {
  const w = watch(); w.boot(); w.advance(12000);
  const count = w.sent.length;
  w.receive('ready');
  assert.equal(w.sent.length, count + 1);
  w.receive('play');
  assert.equal(w.context.phase, 'ready');
  w.advance(20000);
  assert.equal(w.sent.length, count + 1);
});

test('disconnected startup animates, actual drop shows no bt, reconnect recovers', () => {
  const w = watch(false); w.boot();
  const frame = w.screen; w.advance(1000);
  assert.notEqual(w.screen, frame);
  w.connect(); assert.equal(w.screen, 'Bt con');
  w.advance(1000); w.receive('stop');
  w.disconnect(); assert.equal(w.screen, 'no bt ');
  w.connect(); w.advance(1000); w.receive('play');
  assert.equal(w.screen, ' play ');
});

test('both single buttons preserve toggle command and 500 ms double window', () => {
  for (const button of [0, 1]) {
    const w = watch(); w.boot(); w.receive('stop');
    w.press(button); w.advance(499);
    assert.deepEqual(w.sent, ['state']);
    w.advance(1);
    assert.equal(w.sent.at(-1), 'playpause');
    assert.equal(w.screen, ' play ');
    w.receive('play');
    assert.equal(w.context.state, ' play');
    w.advance(4000); // Refresh runs on the next RTC tick after feedback.
    assert.equal(w.screen, ' play ');
    assert.equal(w.sent.at(-1), 'state');
    w.receive('play');
    w.press(button); w.advance(500);
    assert.equal(w.screen, '  stop');
  }
});

test('double buttons retain volume commands and feedback for one second', () => {
  for (const [button, command, display] of [[0, 'volume_up', ' VOL-+'], [1, 'volume_down', ' VOL -']]) {
    const w = watch(); w.boot(); w.receive('play');
    w.press(button); w.advance(100); w.press(button);
    assert.equal(w.sent.at(-1), command);
    assert.equal(w.screen, display);
    w.receive('stop');
    assert.equal(w.screen, display, 'state reply must not erase action feedback');
    w.advance(999); assert.equal(w.screen, display);
    w.advance(1); assert.equal(w.screen, '  stop');
    assert.equal(w.sent.filter(value => value === 'playpause').length, 0);
  }
});

test('each action sends immediately and uses its own feedback and refresh delay', () => {
  for (const [command, display, delay] of [
    ['playpause', '  stop', 3000],
    ['next', '  skip', 1000],
    ['previous', ' prev ', 1000],
    ['volume_up', ' VOL-+', 1000],
    ['volume_down', ' VOL -', 1000],
  ]) {
    const w = watch(); w.boot(); w.receive('play');
    w.context.sendAction(command, display);
    assert.equal(w.sent.at(-1), command, 'execution must not wait for feedback');
    w.receive('play');
    w.advance(delay - 1);
    assert.equal(w.screen, display);
    assert.equal(w.sent.filter(value => value === 'state').length, 1);
    w.advance(1);
    assert.equal(w.screen, command === 'playpause' ? display : ' play ');
    assert.equal(w.sent.at(-1), 'state');
    w.receive('play');
    assert.equal(w.screen, ' play ', 'fresh state still reports an ignored/unchanged action');
    assert.equal(w.sent.filter(value => value === command).length, 1);
  }
});

test('holds fire at 750 ms without release, once only, with unchanged strings', () => {
  for (const [button, command, display] of [[0, 'next', '  skip'], [1, 'previous', ' prev ']]) {
    const w = watch(); w.boot(); w.receive('play');
    w.context.button(button, 0);
    w.advance(749);
    assert.deepEqual(w.sent, ['state']);
    w.advance(1);
    assert.equal(w.sent.at(-1), command);
    assert.equal(w.screen, display);
    w.advance(3000);
    w.context.button(button, 1);
    w.advance(20000);
    assert.equal(w.sent.filter(value => value === command).length, 1);
    assert.equal(w.sent.filter(value => value === 'playpause').length, 0);
  }
});

test('releasing just before the hold threshold remains a single short press', () => {
  for (const button of [0, 1]) {
    const w = watch(); w.boot(); w.receive('play');
    w.press(button, 749);
    w.advance(499);
    assert.deepEqual(w.sent, ['state']);
    w.advance(1);
    assert.equal(w.sent.at(-1), 'playpause');
    w.advance(1000);
    assert.ok(!w.sent.includes('next') && !w.sent.includes('previous'));
  }
});

test('three-second feedback masks a slow pause without flashing the old state', () => {
  const w = watch(); w.boot(); w.receive('play');
  w.press(0); w.advance(500);
  assert.equal(w.screen, '  stop');
  w.receive('play'); // Immediate snapshot still reports the old state.
  w.advance(2200);
  assert.equal(w.screen, '  stop');
  w.receive('stop'); // Player confirms pause after the old two-second window.
  w.advance(799);
  assert.equal(w.screen, '  stop');
  assert.equal(w.sent.filter(value => value === 'state').length, 1);
  w.advance(1001);
  assert.equal(w.screen, '  stop');
  assert.equal(w.sent.at(-1), 'state');
});

test('play/pause waits for fresh state without restoring a stale snapshot at expiry', () => {
  for (const delay of [3000, 5000]) {
    for (const [initial, updated, display] of [['play', 'stop', '  stop'], ['stop', 'play', ' play ']]) {
      const w = watch(); w.boot(); w.receive(initial);
      w.context.PLAY_PAUSE_MS = delay;
      w.press(0); w.advance(500);
      const firstActionDraw = w.draws.length - 1;
      w.receive(initial);
      w.advance(delay);
      assert.equal(w.screen, display);
      assert.equal(w.sent.at(-1), 'state');
      w.advance(150); w.receive(updated);
      assert.ok(w.draws.slice(firstActionDraw).every(text => text === display));
      assert.equal(w.sent.filter(value => value === 'playpause').length, 1);
    }
  }
});

test('fresh playback query accepts an immediate reply without overwriting it', () => {
  const w = watch(); w.boot(); w.receive('play');
  w.context.sendAction('playpause', '  stop'); w.receive('play');
  w.host.onSend = command => { if (command === 'state') w.receive('stop'); };
  w.advance(3000);
  assert.equal(w.screen, '  stop');
  assert.equal(w.context.phase, 'ready');
  assert.equal(w.context.stateDue, 0);
  assert.equal(w.sent.filter(value => value === 'state').length, 2);
});

test('failed action is never replayed and is not confused with disconnection', () => {
  const w = watch(); w.boot(); w.receive('stop');
  w.host.sendOK = false;
  w.press(0); w.advance(500); w.advance(30000);
  assert.equal(w.sent.filter(value => value === 'playpause').length, 1);
  assert.notEqual(w.screen, 'no bt ');
  assert.ok(w.logs.some(line => line.includes('send failed')));
  w.host.sendOK = true; w.receive('stop');
  assert.equal(w.context.phase, 'ready');
});

test('phone error retains BLE connection, retries state, accepts recovery', () => {
  const w = watch(); w.boot(); w.receive('error');
  assert.notEqual(w.screen, 'no bt ');
  w.advance(10000); assert.equal(w.sent.at(-1), 'state');
  w.receive('stop'); assert.equal(w.screen, '  stop');
});

test('malformed/framed data does not become playback state', () => {
  const w = watch(); w.boot();
  for (const data of ['OW-0play', 'play\n', ' play', 'PLAY', '', null]) w.receive(data);
  assert.equal(w.context.haveState, false);
  w.receive('stop'); w.receive('play');
  assert.equal(w.screen, ' play ', 'unsolicited valid updates are accepted');
});

test('concurrent buttons/feedback fit four slots; exit clears all work', () => {
  const w = watch(); w.boot(); w.receive('stop');
  w.press(0); w.advance(500);
  w.press(0); w.press(1);
  w.context.button(0, 0);
  w.context.button(1, 0);
  assert.ok(w.host.maxTimers <= 4);
  assert.equal(w.timers.size, 4, 'one shared hold timer, two taps and feedback');
  w.context.exit();
  assert.equal(w.timers.size, 0);
  const count = w.sent.length;
  w.receive('play'); w.receive('ready'); w.advance(30000);
  assert.equal(w.sent.length, count);
  w.context.enter(); w.advance(3000); w.receive('play');
  assert.equal(w.screen, ' play ');
});

test('shared hold timer handles staggered simultaneous holds and timer pressure', () => {
  const w = watch(); w.boot(); w.receive('play');
  w.press(0); w.advance(500); // Feedback timer.
  w.press(0); w.press(1); // Two pending tap timers.
  w.context.button(0, 0);
  w.advance(100);
  w.context.button(1, 0);
  assert.equal(w.host.maxTimers, 4);
  w.advance(649);
  assert.ok(!w.sent.includes('next') && !w.sent.includes('previous'));
  w.advance(1);
  assert.equal(w.sent.filter(value => value === 'next').length, 1);
  assert.ok(!w.sent.includes('previous'));
  w.advance(100);
  assert.equal(w.sent.filter(value => value === 'previous').length, 1);
  const controls = w.sent.filter(value => value !== 'state');
  w.context.button(0, 1); w.context.button(1, 1);
  w.advance(2000);
  assert.deepEqual(w.sent.filter(value => value !== 'state'), controls);
  assert.ok(w.host.maxTimers <= 4);
});

test('disconnect cancels a hold so it cannot skip later on reconnect', () => {
  const w = watch(); w.boot(); w.receive('play');
  w.context.button(0, 0); w.advance(700);
  w.disconnect();
  assert.equal(w.timers.size, 0);
  w.connect(); w.advance(1000); w.receive('play');
  w.context.button(0, 1); w.advance(2000);
  assert.ok(!w.sent.includes('next') && !w.sent.includes('playpause'));
});
