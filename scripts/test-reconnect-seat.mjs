import { io } from '../apps/web/node_modules/socket.io-client/build/esm/index.js';

const URL = 'http://localhost:4000';
const avatar = { color: '#F59E0B', eyes: 0, mouth: 0, accessory: 0 };
const wait = (ms) => new Promise((res) => setTimeout(res, ms));
const token = (letter) => letter.repeat(32);

async function connect(name) {
  const socket = io(URL, { forceNew: true, reconnection: false });
  socket.name = name;
  socket.on('room:state', (s) => (socket.room = s));
  await new Promise((res) => socket.on('connect', res));
  return socket;
}

const join = (socket, roomCode, sessionId) =>
  new Promise((res) =>
    socket.emit('room:join', { roomCode, sessionId, player: { nickname: socket.name, avatar } }, res)
  );

function check(label, passed) {
  if (!passed) throw new Error(label);
  console.log(`✓ ${label}`);
}

async function testReconnectSeat() {
  console.log('--- Testing that a refresh keeps your seat and score ---');
  const host = await connect('Host');
  const { roomCode } = await new Promise((res) =>
    host.emit(
      'room:create',
      {
        settings: { mode: 'word-blitz', difficulty: 'easy', timerSec: 30, rounds: 5, maxPlayers: 2, isPublic: false, password: 'pw' },
        player: { nickname: 'Host', avatar },
        sessionId: token('h')
      },
      res
    )
  );
  const guest = await connect('Guest');
  await new Promise((res) =>
    guest.emit('room:join', { roomCode, password: 'pw', sessionId: token('g'), player: { nickname: 'Guest', avatar } }, res)
  );

  host.emit('room:start');
  while (host.room?.status !== 'in-game') await wait(50);
  await new Promise((res) => host.emit('game:submit_word', host.room.currentWord, res));
  await wait(100);
  const score = guest.room.players[host.id].score;
  check('Host scored before refreshing', score > 0);
  check('Session tokens are never sent to players', !JSON.stringify(guest.room).includes(token('h')));

  const oldId = host.id;
  host.disconnect();
  await wait(200);
  check('Seat is held while disconnected', guest.room.players[oldId]?.disconnected === true);

  const stranger = await connect('Stranger');
  check('A stranger cannot take the seat', !(await join(stranger, roomCode, token('x'))).success);

  const back = await connect('Host');
  check('Host gets back in without retyping the password', (await join(back, roomCode, token('h'))).success);
  await wait(100);
  const seat = back.room.players[back.id];
  check('Score is kept', seat.score === score);
  check('Host role is kept', back.room.hostId === back.id && seat.isHost);
  check('No duplicate or leftover seat', Object.keys(back.room.players).length === 2 && !seat.disconnected);

  // Same seat claimed while the old connection still looks alive (e.g. Wi-Fi changed)
  const again = await connect('Host');
  await join(again, roomCode, token('h'));
  await wait(200);
  check('A live old connection is replaced', !back.connected && again.room.players[again.id].score === score);

  again.disconnect();
  await wait(31000);
  check('Seat is given up after 30 seconds', Object.keys(guest.room.players).length === 1);
  check('Host role moves to a remaining player', guest.room.hostId === guest.id);

  console.log('>>> RECONNECT TEST PASSED <<<');
  process.exit(0);
}

testReconnectSeat().catch((err) => {
  console.error('Test failed:', err);
  process.exit(1);
});
