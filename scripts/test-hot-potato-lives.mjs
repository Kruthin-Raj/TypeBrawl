import { io } from '../apps/web/node_modules/socket.io-client/build/esm/index.js';

const URL = 'http://localhost:4000';
const avatar = { color: '#F59E0B', eyes: 0, mouth: 0, accessory: 0 };
const wait = (ms) => new Promise((res) => setTimeout(res, ms));

async function connect(name) {
  const socket = io(URL, { forceNew: true, reconnection: false });
  socket.name = name;
  socket.on('room:state', (s) => (socket.room = s));
  socket.on('game:game_over', (s) => (socket.standings = s));
  await new Promise((res) => socket.on('connect', res));
  return socket;
}

function check(label, passed) {
  if (!passed) throw new Error(label);
  console.log(`✓ ${label}`);
}

async function testLivesOnly() {
  console.log('--- Testing that Hot Potato is decided by lives, not score ---');
  const a = await connect('PlayerA');
  const b = await connect('PlayerB');
  const { roomCode } = await new Promise((res) =>
    a.emit(
      'room:create',
      {
        settings: { mode: 'bomb-pass', difficulty: 'easy', timerSec: 15, rounds: 1, maxPlayers: 2, isPublic: false },
        player: { nickname: 'PlayerA', avatar }
      },
      res
    )
  );
  await new Promise((res) => b.emit('room:join', { roomCode, player: { nickname: 'PlayerB', avatar } }, res));
  a.emit('room:start');
  while (a.room?.status !== 'in-game') await wait(50);

  // Pass the bomb back and forth, then let it go off on whoever is holding it
  for (let i = 0; i < 6; i++) {
    const holder = a.room.currentTurnPlayerId === a.id ? a : b;
    const res = await new Promise((r) => holder.emit('game:submit_word', a.room.currentWord, r));
    if (!res.correct || res.scoreDelta !== 0) throw new Error(`Unexpected pass result: ${JSON.stringify(res)}`);
    await wait(100);
  }
  check('Passing the bomb gives no points', Object.values(a.room.players).every((p) => p.score === 0));

  while (a.room.status === 'in-game') await wait(100);
  const loserId = a.room.lastRoundResult.explodedPlayerId;
  check('The bomb takes one life from its holder', a.room.players[loserId].lives === 2);

  while (!a.standings) await wait(100);
  check('The player with more lives wins', a.standings[0].id !== loserId && a.standings[0].lives === 3);

  console.log('>>> HOT POTATO LIVES TEST PASSED <<<');
  process.exit(0);
}

testLivesOnly().catch((err) => {
  console.error('Test failed:', err);
  process.exit(1);
});
