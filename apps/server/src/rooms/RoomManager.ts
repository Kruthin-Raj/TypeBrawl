import { Server, Socket } from 'socket.io';
import {
  RoomState,
  RoomSettings,
  Player,
  PublicRoomSummary,
  ChatMessage,
  ClientToServerEvents,
  ServerToClientEvents,
  AvatarConfig,
  GameMode
} from '@typefest/shared';
import { GameEngine } from '../engine/GameEngine.js';

const BOT_PRESETS = [
  {
    name: 'TurboBot',
    avatar: { color: '#06B6D4', eyes: 2, mouth: 1, accessory: 3 }
  },
  {
    name: 'PixelTyper',
    avatar: { color: '#EC4899', eyes: 1, mouth: 2, accessory: 2 }
  },
  {
    name: 'CyberSwift',
    avatar: { color: '#10B981', eyes: 4, mouth: 0, accessory: 1 }
  },
  {
    name: 'NeonRacer',
    avatar: { color: '#8B5CF6', eyes: 3, mouth: 3, accessory: 4 }
  }
];

// How long a dropped player's seat (score, lives, host role) is held for them to come back
const SEAT_HOLD_MS = 30_000;

export class RoomManager {
  private io: Server<ClientToServerEvents, ServerToClientEvents>;
  private rooms: Map<string, RoomState> = new Map();
  private engines: Map<string, GameEngine> = new Map();
  private socketToRoom: Map<string, string> = new Map();
  // Player id -> the private token their browser tab uses to reclaim the seat. Never sent to clients.
  private seatTokens: Map<string, string> = new Map();

  constructor(io: Server<ClientToServerEvents, ServerToClientEvents>) {
    this.io = io;
  }

  public generateRoomCode(): string {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code = '';
    for (let i = 0; i < 6; i++) {
      code += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return this.rooms.has(code) ? this.generateRoomCode() : code;
  }

  public createRoom(
    socket: Socket<ClientToServerEvents, ServerToClientEvents>,
    rawSettings: Omit<RoomSettings, 'roomCode'>,
    playerData: { nickname: string; avatar: AvatarConfig },
    sessionId?: string
  ): { success: boolean; roomCode?: string; error?: string } {
    // If socket is already in a room, leave it first to prevent ghost room bugs
    if (this.socketToRoom.has(socket.id)) {
      this.leaveRoom(socket);
    }

    const code = this.generateRoomCode();
    const playerId = socket.id;

    const hostPlayer: Player = {
      id: playerId,
      socketId: socket.id,
      nickname: playerData.nickname.trim().slice(0, 16) || 'Guest',
      avatar: playerData.avatar,
      score: 0,
      streak: 0,
      lives: 3,
      status: 'idle',
      isHost: true,
      isReady: true
    };

    const validModes: GameMode[] = ['keydash-race', 'bomb-pass', 'word-blitz', 'type-or-die'];
    const validatedMode: GameMode = validModes.includes(rawSettings.mode as GameMode)
      ? (rawSettings.mode as GameMode)
      : 'keydash-race';

    const roomSettings: RoomSettings = {
      ...rawSettings,
      mode: validatedMode,
      roomCode: code,
      timerSec: Math.max(3, Math.min(rawSettings.timerSec || 8, 30)),
      rounds: Math.max(1, Math.min(rawSettings.rounds || 10, 50)),
      maxPlayers: Math.max(2, Math.min(rawSettings.maxPlayers || 8, 12))
    };

    const roomState: RoomState = {
      code,
      settings: roomSettings,
      hostId: playerId,
      players: { [playerId]: hostPlayer },
      status: 'lobby',
      currentRound: 0,
      currentWord: '',
      roundStartTime: 0,
      roundEndTime: 0,
      history: []
    };

    this.rooms.set(code, roomState);
    this.socketToRoom.set(socket.id, code);
    this.rememberSeat(playerId, sessionId);
    socket.join(code);

    const engine = new GameEngine(this.io, roomState, () => {
      // Game over handling
    });
    this.engines.set(code, engine);

    socket.emit('room:state', roomState);
    return { success: true, roomCode: code };
  }

  public joinRoom(
    socket: Socket<ClientToServerEvents, ServerToClientEvents>,
    code: string,
    password: string | undefined,
    playerData: { nickname: string; avatar: AvatarConfig },
    sessionId?: string
  ): { success: boolean; error?: string } {
    const cleanCode = code.trim().toUpperCase();
    const room = this.rooms.get(cleanCode);

    if (!room) {
      return { success: false, error: 'Room does not exist' };
    }

    // If socket is already in THIS room (e.g. host who just created the room), do NOT destroy or leave the room!
    if (this.socketToRoom.get(socket.id) === cleanCode && room.players[socket.id]) {
      room.players[socket.id].nickname = playerData.nickname.trim().slice(0, 16) || room.players[socket.id].nickname;
      room.players[socket.id].avatar = playerData.avatar || room.players[socket.id].avatar;
      socket.emit('room:state', room);
      return { success: true };
    }

    // Back after a refresh or dropped connection: hand the same seat back
    const heldSeatId = sessionId && Object.keys(room.players).find((id) => this.seatTokens.get(id) === sessionId);
    if (heldSeatId) {
      this.leaveRoom(socket);
      this.reclaimSeat(socket, room, heldSeatId);
      return { success: true };
    }

    if (room.settings.password && room.settings.password !== password) {
      return { success: false, error: 'Incorrect room password' };
    }

    if (Object.keys(room.players).length >= room.settings.maxPlayers && !room.players[socket.id]) {
      return { success: false, error: 'Room is full' };
    }

    // If socket is in a DIFFERENT room, leave that old room first
    const currentRoomCode = this.socketToRoom.get(socket.id);
    if (currentRoomCode && currentRoomCode !== cleanCode) {
      this.leaveRoom(socket);
    }

    const playerId = socket.id;
    // Check if this player should be host
    const isFirstHuman = Object.values(room.players).filter((p) => !p.isBot).length === 0;
    if (isFirstHuman || room.hostId === playerId) {
      room.hostId = playerId;
    }

    const isHost = room.hostId === playerId;

    const newPlayer: Player = {
      id: playerId,
      socketId: socket.id,
      nickname: playerData.nickname.trim().slice(0, 16) || 'Guest',
      avatar: playerData.avatar,
      score: 0,
      streak: 0,
      lives: 3,
      status: 'idle',
      isHost: isHost,
      isReady: isHost
    };

    room.players[playerId] = newPlayer;
    this.socketToRoom.set(socket.id, cleanCode);
    this.rememberSeat(playerId, sessionId);
    socket.join(cleanCode);

    // Make sure engine exists for the room
    if (!this.engines.has(cleanCode)) {
      const engine = new GameEngine(this.io, room, () => {});
      this.engines.set(cleanCode, engine);
    }

    this.io.to(cleanCode).emit('room:player_joined', newPlayer);
    this.io.to(cleanCode).emit('room:state', room);

    // Announce player in chat
    const joinMessage: ChatMessage = {
      id: `sys-${Date.now()}`,
      senderId: 'system',
      senderName: 'TypeFest',
      text: `${newPlayer.nickname} joined the party! 🎉`,
      timestamp: Date.now(),
      isSystem: true
    };
    this.io.to(cleanCode).emit('chat:message', joinMessage);

    return { success: true };
  }

  public leaveRoom(socket: Socket<ClientToServerEvents, ServerToClientEvents>): void {
    const code = this.socketToRoom.get(socket.id);
    if (!code) return;

    socket.leave(code);
    this.removePlayer(socket.id, code);
  }

  public handleDisconnect(socketId: string): void {
    const code = this.socketToRoom.get(socketId);
    if (!code) return;

    this.socketToRoom.delete(socketId);
    const room = this.rooms.get(code);
    const player = room?.players[socketId];
    if (!room || !player) return;

    // Often just a refresh or a network blip, so hold the seat instead of dropping the player
    player.disconnected = true;
    this.engines.get(code)?.handlePlayerGone(socketId);
    this.io.to(code).emit('room:state', room);
    this.sendSystemMessage(code, `${player.nickname} lost connection. Holding their spot...`);

    setTimeout(() => {
      if (this.rooms.get(code) === room && room.players[socketId]?.disconnected) {
        this.removePlayer(socketId, code);
      }
    }, SEAT_HOLD_MS);
  }

  private rememberSeat(playerId: string, sessionId?: string): void {
    if (typeof sessionId === 'string' && sessionId.length >= 16 && sessionId.length <= 64) {
      this.seatTokens.set(playerId, sessionId);
    }
  }

  // Moves a player's seat from their old connection to their new one
  private reclaimSeat(
    socket: Socket<ClientToServerEvents, ServerToClientEvents>,
    room: RoomState,
    oldId: string
  ): void {
    const newId = socket.id;
    const { disconnected, ...seat } = room.players[oldId];

    // Rebuilt in place so the player keeps their position in lists and race lanes
    room.players = Object.fromEntries(
      Object.entries(room.players).map(([id, p]) =>
        id === oldId ? [newId, { ...seat, id: newId, socketId: newId }] : [id, p]
      )
    );
    if (room.hostId === oldId) room.hostId = newId;
    if (room.currentTurnPlayerId === oldId) room.currentTurnPlayerId = newId;

    this.seatTokens.set(newId, this.seatTokens.get(oldId)!);
    this.seatTokens.delete(oldId);
    this.socketToRoom.delete(oldId);
    this.socketToRoom.set(newId, room.code);
    // Still open if the server hadn't noticed the drop yet, or the tab was duplicated
    this.io.sockets.sockets.get(oldId)?.disconnect(true);

    socket.join(room.code);
    this.io.to(room.code).emit('room:state', room);
    if (disconnected) this.sendSystemMessage(room.code, `${seat.nickname} is back! 🎉`);
  }

  private sendSystemMessage(code: string, text: string): void {
    this.io.to(code).emit('chat:message', {
      id: `sys-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      senderId: 'system',
      senderName: 'TypeFest',
      text,
      timestamp: Date.now(),
      isSystem: true
    });
  }

  private removePlayer(socketId: string, code: string): void {
    this.socketToRoom.delete(socketId);
    this.seatTokens.delete(socketId);

    const room = this.rooms.get(code);
    if (!room) return;

    const leavingPlayer = room.players[socketId];
    delete room.players[socketId];

    const remainingHumans = Object.values(room.players).filter((p) => !p.isBot);

    if (remainingHumans.length === 0) {
      this.deleteRoom(code);
      return;
    }

    // If host left, elect new host from remaining humans
    if (room.hostId === socketId) {
      room.hostId = (remainingHumans.find((p) => !p.disconnected) || remainingHumans[0]).id;
      room.players[room.hostId].isHost = true;
      room.players[room.hostId].isReady = true;
    }

    this.engines.get(code)?.handlePlayerGone(socketId);

    this.io.to(code).emit('room:player_left', socketId);
    this.io.to(code).emit('room:state', room);

    if (leavingPlayer) this.sendSystemMessage(code, `${leavingPlayer.nickname} left the room.`);
  }

  private hasConnectedHumans(room: RoomState): boolean {
    return Object.values(room.players).some((p) => !p.isBot && !p.disconnected);
  }

  private deleteRoom(code: string): void {
    this.engines.get(code)?.stop();
    this.engines.delete(code);
    this.rooms.delete(code);
  }

  public toggleReady(socketId: string): void {
    const code = this.socketToRoom.get(socketId);
    if (!code) return;
    const room = this.rooms.get(code);
    if (!room || room.status !== 'lobby') return;

    const player = room.players[socketId];
    if (!player) return;

    player.isReady = !player.isReady;
    this.io.to(code).emit('room:state', room);
  }

  public addBot(socketId: string): void {
    const code = this.socketToRoom.get(socketId);
    if (!code) return;
    const room = this.rooms.get(code);
    if (!room || (room.status !== 'lobby' && room.status !== 'game-over')) return;
    if (room.hostId !== socketId && !room.players[socketId]?.isHost) return;

    if (Object.keys(room.players).length >= room.settings.maxPlayers) return;

    const currentBots = Object.values(room.players).filter((p) => p.isBot);
    const botIndex = currentBots.length;
    const preset = BOT_PRESETS[botIndex % BOT_PRESETS.length];
    const botId = `bot-${code}-${Date.now().toString(36)}-${Math.random().toString(36).substring(2, 6)}`;
    const botNickname = currentBots.some((b) => b.nickname === preset.name)
      ? `${preset.name} ${botIndex + 1}`
      : preset.name;

    const botPlayer: Player = {
      id: botId,
      socketId: botId,
      nickname: botNickname,
      avatar: preset.avatar,
      score: 0,
      streak: 0,
      lives: 3,
      status: 'idle',
      isHost: false,
      isReady: true,
      isBot: true
    };

    room.players[botId] = botPlayer;
    room.settings.withBots = true;
    this.io.to(code).emit('room:state', room);

    const joinMessage: ChatMessage = {
      id: `sys-${Date.now()}`,
      senderId: 'system',
      senderName: 'TypeFest',
      text: `🤖 ${botNickname} was added to the room.`,
      timestamp: Date.now(),
      isSystem: true
    };
    this.io.to(code).emit('chat:message', joinMessage);
  }

  public removeBot(socketId: string): void {
    const code = this.socketToRoom.get(socketId);
    if (!code) return;
    const room = this.rooms.get(code);
    if (!room || room.status !== 'lobby') return;
    if (room.hostId !== socketId && !room.players[socketId]?.isHost) return;

    const currentBots = Object.values(room.players).filter((p) => p.isBot);
    if (currentBots.length === 0) return;

    const botToRemove = currentBots[currentBots.length - 1];
    delete room.players[botToRemove.id];

    if (Object.values(room.players).filter((p) => p.isBot).length === 0) {
      room.settings.withBots = false;
    }

    this.io.to(code).emit('room:state', room);

    const leaveMessage: ChatMessage = {
      id: `sys-${Date.now()}`,
      senderId: 'system',
      senderName: 'TypeFest',
      text: `🤖 ${botToRemove.nickname} was removed from the room.`,
      timestamp: Date.now(),
      isSystem: true
    };
    this.io.to(code).emit('chat:message', leaveMessage);
  }

  public toggleBots(socketId: string): void {
    const code = this.socketToRoom.get(socketId);
    if (!code) return;
    const room = this.rooms.get(code);
    if (!room || room.status !== 'lobby') return;
    if (room.hostId !== socketId && !room.players[socketId]?.isHost) return;

    const existingBots = Object.values(room.players).filter((p) => p.isBot);
    if (existingBots.length > 0) {
      // Remove all bots
      existingBots.forEach((b) => {
        delete room.players[b.id];
      });
      room.settings.withBots = false;
    } else {
      // Add 4 bots
      BOT_PRESETS.forEach((botPreset, i) => {
        const botId = `bot-${code}-${i + 1}`;
        room.players[botId] = {
          id: botId,
          socketId: botId,
          nickname: botPreset.name,
          avatar: botPreset.avatar,
          score: 0,
          streak: 0,
          lives: 3,
          status: 'idle',
          isHost: false,
          isReady: true,
          isBot: true
        };
      });
      room.settings.withBots = true;
    }

    this.io.to(code).emit('room:state', room);
  }

  public startGame(socketId: string): void {
    const code = this.socketToRoom.get(socketId);
    if (!code) return;
    const room = this.rooms.get(code);
    if (!room || (room.status !== 'lobby' && room.status !== 'game-over')) return;

    // Check host authority
    const isHost = room.hostId === socketId || room.players[socketId]?.isHost;
    if (!isHost) return;

    // If starting with only 1 player in the lobby, automatically spawn a bot opponent so match can run!
    if (Object.keys(room.players).length < 2) {
      this.addBot(socketId);
    }

    let engine = this.engines.get(code);
    if (!engine) {
      engine = new GameEngine(this.io, room, () => {});
      this.engines.set(code, engine);
    }

    engine.startGame();
  }

  public returnToLobby(socketId: string): void {
    const code = this.socketToRoom.get(socketId);
    if (!code) return;
    const room = this.rooms.get(code);
    if (!room) return;

    // Allow return to lobby if room is in game-over, or if requested by host
    const isHost = room.hostId === socketId || room.players[socketId]?.isHost;
    if (room.status !== 'game-over' && !isHost) return;

    let engine = this.engines.get(code);
    if (engine) {
      engine.resetToLobby();
    } else {
      room.status = 'lobby';
      room.currentRound = 0;
      room.history = [];
      room.lastRoundResult = undefined;
      room.currentTurnPlayerId = undefined;
      Object.values(room.players).forEach((p) => {
        p.score = 0;
        p.streak = 0;
        p.lives = 3;
        p.status = 'idle';
        p.progressPercent = 0;
        p.wpm = 0;
        p.accuracy = 100;
        p.finishRank = undefined;
        p.lastSubmitTimeMs = undefined;
        p.isReady = !!(p.isHost || p.isBot);
      });
      this.io.to(code).emit('room:state', room);
    }

    const sysMsg: ChatMessage = {
      id: `sys-${Date.now()}`,
      senderId: 'system',
      senderName: 'TypeFest',
      text: `🏠 Room returned to lobby.`,
      timestamp: Date.now(),
      isSystem: true
    };
    this.io.to(code).emit('chat:message', sysMsg);
  }

  public updateRaceProgress(
    socketId: string,
    data: { progressPercent: number; wpm: number; accuracy: number }
  ): void {
    const code = this.socketToRoom.get(socketId);
    if (!code) return;
    const engine = this.engines.get(code);
    if (!engine) return;

    engine.handleRaceProgress(socketId, data.progressPercent, data.wpm, data.accuracy);
  }

  public submitWord(
    socketId: string,
    word: string
  ): { correct: boolean; scoreDelta: number; message?: string } {
    const code = this.socketToRoom.get(socketId);
    if (!code) return { correct: false, scoreDelta: 0, message: 'Not in a room' };

    const engine = this.engines.get(code);
    if (!engine) return { correct: false, scoreDelta: 0, message: 'No active game engine' };

    return engine.handleSubmit(socketId, word);
  }

  public setTypingStatus(socketId: string, isTyping: boolean): void {
    const code = this.socketToRoom.get(socketId);
    if (!code) return;
    const room = this.rooms.get(code);
    if (!room || room.status !== 'in-game') return;

    const player = room.players[socketId];
    if (player && player.status !== 'submitted' && player.lives > 0) {
      player.status = isTyping ? 'typing' : 'idle';
      this.io.to(code).emit('room:state', room);
    }
  }

  public sendChat(socketId: string, text: string): void {
    const code = this.socketToRoom.get(socketId);
    if (!code) return;
    const room = this.rooms.get(code);
    if (!room) return;

    const player = room.players[socketId];
    if (!player) return;

    const cleanText = text.trim().slice(0, 100);
    if (!cleanText) return;

    const chatMsg: ChatMessage = {
      id: `chat-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      senderId: player.id,
      senderName: player.nickname,
      senderAvatar: player.avatar,
      text: cleanText,
      timestamp: Date.now()
    };

    this.io.to(code).emit('chat:message', chatMsg);
  }

  public getPublicRooms(): PublicRoomSummary[] {
    const summaries: PublicRoomSummary[] = [];

    this.rooms.forEach((room) => {
      if (room.settings.isPublic && room.status === 'lobby' && this.hasConnectedHumans(room)) {
        const hostPlayer = room.players[room.hostId];
        summaries.push({
          code: room.code,
          hostName: hostPlayer ? hostPlayer.nickname : 'Host',
          playerCount: Object.keys(room.players).length,
          maxPlayers: room.settings.maxPlayers,
          mode: room.settings.mode,
          difficulty: room.settings.difficulty,
          timerSec: room.settings.timerSec,
          hasPassword: !!room.settings.password
        });
      }
    });

    return summaries;
  }
}
