import { CloseCode, Room, type Client } from "colyseus";
import { secureRng } from "@cardgame/engine";
import type { GameEvent, PlayerView, Seat } from "@cardgame/engine";
import {
  DEFAULT_TIMINGS,
  GAME_OVER_LINGER_MS,
  MAX_MESSAGES_PER_SECOND,
  type TimingConfig,
} from "./config";
import { GameSession } from "./gameSession";
import { errorMessageSchema, joinOptionsSchema, lobbyMessageSchema, playMessageSchema, startMessageSchema } from "./messages";
import { generateRoomCode, normalizeRoomCode, releaseRoomCode } from "./roomCode";

interface MessageBucket {
  startedAt: number;
  count: number;
}

export class GameRoom extends Room {
  static timingOverrides: TimingConfig = DEFAULT_TIMINGS;

  maxClients = 4;
  maxMessagesPerSecond = Number.POSITIVE_INFINITY;
  autoDispose = false;

  private session!: GameSession;
  private code = "";
  private readonly seatBySession = new Map<string, Seat>();
  private readonly clientsBySeat = new Map<Seat, Client>();
  private readonly messageBuckets = new Map<string, MessageBucket>();
  private readonly pendingReconnections = new Set<string>();
  private shuttingDown = false;
  private gameOverReady = false;
  private gameOverAwaitingReconnect = false;
  private gameOverDisposalTimer: ReturnType<typeof setTimeout> | null = null;

  onCreate(): void {
    this.code = generateRoomCode();
    this.roomId = this.code;

    this.session = new GameSession(
      {
        rng: secureRng(),
        sendView: (seat, view) => this.sendView(seat, view),
        sendEvents: (events) => this.sendEvents(events),
        sendLobby: () => this.sendLobby(),
        setTimer: (callback, milliseconds) => setTimeout(callback, milliseconds),
        clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
        onGameOverReady: () => {
          this.gameOverReady = true;
          this.gameOverAwaitingReconnect = this.pendingReconnections.size > 0;
          if (!this.gameOverAwaitingReconnect) this.scheduleGameOverDisposal(0);
        },
        onEmptyRoomTimeout: () => {
          this.shuttingDown = true;
          void this.disconnect();
        },
      },
      GameRoom.timingOverrides,
    );

    this.onMessage("start", (client, payload) => this.handleStartMessage(client, payload));
    this.onMessage("play", (client, payload) => this.handlePlayMessage(client, payload));
    this.onMessage("*", (client, type) => {
      if (!this.allowMessage(client)) return;
      this.sendError(client, "UNKNOWN_MESSAGE", `Unknown message type: ${String(type)}`);
    });
  }

  onJoin(client: Client, options: unknown): void {
    const parsed = joinOptionsSchema.safeParse(options);
    if (!parsed.success) throw new Error("Invalid join options");
    if (parsed.data.code !== undefined && parsed.data.code !== normalizeRoomCode(this.code)) {
      throw new Error("Room code does not match");
    }
    if (this.session.started) {
      throw new Error("This game has already started.");
    }

    const result = this.session.addPlayer(parsed.data.name);
    if (!result.ok) {
      if (result.error === "ALREADY_STARTED") throw new Error("This game has already started.");
      if (result.error === "NOT_ENOUGH_PLAYERS") throw new Error("This room is full.");
      throw new Error(result.error);
    }
    client.userData = { seat: result.value };
    this.seatBySession.set(client.sessionId, result.value);
    this.clientsBySeat.set(result.value, client);
    this.messageBuckets.set(client.sessionId, { startedAt: performance.now(), count: 0 });
    this.sendLobby();
  }

  async onDrop(client: Client): Promise<void> {
    const seat = this.seatBySession.get(client.sessionId);
    if (seat === undefined || !this.session.started || this.shuttingDown) return;

    this.session.seatDisconnected(seat);
    await this.reserveReconnection(client);
  }

  onReconnect(client: Client): void {
    const seat = this.seatBySession.get(client.sessionId);
    if (seat === undefined) return;
    this.clientsBySeat.set(seat, client);
    client.userData = { seat };
    this.session.seatReconnected(seat);
  }

  async onLeave(client: Client, code: number): Promise<void> {
    const seat = this.seatBySession.get(client.sessionId);
    if (seat === undefined) return;
    this.clientsBySeat.delete(seat);
    this.messageBuckets.delete(client.sessionId);

    if (!this.session.started) {
      this.seatBySession.delete(client.sessionId);
      this.session.removePlayer(seat);
      if (this.session.getSeatedHumanCount() === 0) {
        this.shuttingDown = true;
        await this.disconnect();
      }
      return;
    }

    if (code === CloseCode.CONSENTED && !this.shuttingDown) {
      this.session.seatDisconnected(seat);
      await this.reserveReconnection(client);
    }
  }

  onDispose(): void {
    if (this.gameOverDisposalTimer !== null) clearTimeout(this.gameOverDisposalTimer);
    this.session?.dispose();
    releaseRoomCode(this.code);
  }

  private async reserveReconnection(client: Client): Promise<void> {
    this.pendingReconnections.add(client.sessionId);
    if (this.gameOverDisposalTimer !== null) {
      clearTimeout(this.gameOverDisposalTimer);
      this.gameOverDisposalTimer = null;
      this.gameOverAwaitingReconnect = true;
    }

    try {
      await this.allowReconnection(client, GameRoom.timingOverrides.reconnectWindowMs / 1000);
    } catch {
      // The session timer performs bot takeover when the reconnect window expires.
    } finally {
      this.pendingReconnections.delete(client.sessionId);
      if (this.gameOverReady && this.pendingReconnections.size === 0) {
        const delay = this.gameOverAwaitingReconnect ? GAME_OVER_LINGER_MS : 0;
        this.gameOverAwaitingReconnect = false;
        this.scheduleGameOverDisposal(delay);
      }
    }
  }

  private scheduleGameOverDisposal(delayMs: number): void {
    if (
      this.shuttingDown ||
      this.pendingReconnections.size > 0 ||
      this.gameOverDisposalTimer !== null
    ) {
      return;
    }

    this.gameOverDisposalTimer = setTimeout(() => {
      this.gameOverDisposalTimer = null;
      if (this.shuttingDown || this.pendingReconnections.size > 0) return;
      this.shuttingDown = true;
      void this.disconnect();
    }, delayMs);
  }

  private handleStartMessage(client: Client, payload: unknown): void {
    if (!this.allowMessage(client)) return;
    const parsed = startMessageSchema.safeParse(payload);
    if (!parsed.success) {
      this.sendError(client, "INVALID_MESSAGE", "Start takes no payload");
      return;
    }

    const seat = this.seatBySession.get(client.sessionId);
    if (seat === undefined) {
      this.sendError(client, "PLAYER_NOT_FOUND", "Player is not seated");
      return;
    }
    const result = this.session.start(seat);
    if (!result.ok) {
      const message =
        result.error === "NOT_HOST"
          ? "Only the host can start the game"
          : result.error === "ALREADY_STARTED"
            ? "This game has already started."
            : "At least one player is required to start";
      this.sendError(client, result.error, message);
      return;
    }
    void this.lock();
  }

  private handlePlayMessage(client: Client, payload: unknown): void {
    if (!this.allowMessage(client)) return;
    const parsed = playMessageSchema.safeParse(payload);
    if (!parsed.success) {
      this.sendError(client, "INVALID_MESSAGE", "Play requires a valid card id");
      return;
    }

    const seat = this.seatBySession.get(client.sessionId);
    if (seat === undefined) {
      this.sendError(client, "PLAYER_NOT_FOUND", "Player is not seated");
      return;
    }
    const result = this.session.handlePlay(seat, parsed.data.card);
    if (!result.ok) this.sendError(client, result.error, "Play is not valid for the current turn");
  }

  private allowMessage(client: Client): boolean {
    const now = performance.now();
    const bucket = this.messageBuckets.get(client.sessionId) ?? { startedAt: now, count: 0 };
    if (now - bucket.startedAt >= 1000) {
      bucket.startedAt = now;
      bucket.count = 0;
    }
    bucket.count += 1;
    this.messageBuckets.set(client.sessionId, bucket);

    if (bucket.count <= MAX_MESSAGES_PER_SECOND) return true;
    this.sendError(client, "RATE_LIMIT", "Too many messages; try again shortly");
    return false;
  }

  private sendError(client: Client, code: string, message: string): void {
    const payload = errorMessageSchema.parse({ code, message });
    client.send("error", payload);
  }

  private sendLobby(): void {
    if (!this.session) return;
    const payload = lobbyMessageSchema.parse({
      code: this.code,
      hostSeat: this.session.hostSeat,
      players: this.session.getLobbyPlayers(),
    });
    for (const client of this.clients) client.send("lobby", payload);
  }

  private sendView(seat: Seat, view: PlayerView): void {
    this.clientsBySeat.get(seat)?.send("view", view);
  }

  private sendEvents(events: GameEvent[]): void {
    for (const event of events) {
      for (const client of this.clients) client.send("event", event);
    }
  }
}
