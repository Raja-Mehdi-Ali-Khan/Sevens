import {
  createGame,
  getPlayerView,
  getTurnPlan,
  parseCardId,
  passTurn,
  playCard,
  startNextRound,
} from "@cardgame/engine";
import type { Card, CardId, GameEvent, GameState, PlayerView, Rng, Seat } from "@cardgame/engine";
import { DEFAULT_TIMINGS } from "./config";
import type { TimingConfig } from "./config";
import { pickBotNames } from "./botNames";
import { chooseCardForTimeoutOrBot } from "./policy";

export interface SessionPlayer {
  seat: Seat;
  name: string;
  connected: boolean;
  isBot: boolean;
}

export interface LobbyPlayer {
  seat: Seat;
  name: string | null;
  connected: boolean;
  isBot: boolean;
}

export interface GameSessionDependencies {
  rng: Rng;
  sendView: (seat: Seat, view: PlayerView) => void;
  sendEvents: (events: GameEvent[]) => void;
  sendLobby: () => void;
  setTimer: (callback: () => void, milliseconds: number) => unknown;
  clearTimer: (handle: unknown) => void;
  onGameOverReady?: () => void;
  onEmptyRoomTimeout?: () => void;
}

export type SessionErrorCode =
  | "ALREADY_STARTED"
  | "NOT_HOST"
  | "NOT_ENOUGH_PLAYERS"
  | "PLAYER_NOT_FOUND"
  | "GAME_NOT_STARTED"
  | "NOT_YOUR_TURN"
  | "NOT_AWAITING_CHOICE"
  | "INVALID_CARD"
  | "WRONG_PHASE"
  | "CARD_NOT_IN_HAND"
  | "ILLEGAL_CARD"
  | "MUST_PLAY"
  | "CANNOT_PASS";

export type SessionResult<T> = { ok: true; value: T } | { ok: false; error: SessionErrorCode };

const SEATS: Seat[] = [0, 1, 2, 3];

export class GameSession {
  private readonly players: Array<SessionPlayer | null> = [null, null, null, null];
  private readonly timers = new Set<unknown>();
  private readonly reconnectTimers = new Map<Seat, unknown>();
  private readonly dependencies: GameSessionDependencies;
  private readonly timings: TimingConfig;
  private currentGame: GameState | null = null;
  private currentHost: Seat | null = null;
  private actionTimer: unknown | null = null;
  private roundStartPausePending = false;
  private emptyRoomTimer: unknown | null = null;
  private disposed = false;

  constructor(dependencies: GameSessionDependencies, timings: TimingConfig = DEFAULT_TIMINGS) {
    this.dependencies = dependencies;
    this.timings = timings;
  }

  get state(): GameState | null {
    return this.currentGame;
  }

  get started(): boolean {
    return this.currentGame !== null;
  }

  get hostSeat(): Seat | null {
    return this.currentHost;
  }

  getPlayer(seat: Seat): SessionPlayer | null {
    const player = this.players[seat];
    return player == null ? null : { ...player };
  }

  getLobbyPlayers(): LobbyPlayer[] {
    return SEATS.map((seat) => {
      const player = this.players[seat];
      if (player == null) {
        return { seat, name: null, connected: false, isBot: false };
      }
      return {
        seat: player.seat,
        name: player.name,
        connected: player.connected,
        isBot: player.isBot,
      };
    });
  }

  getSeatedHumanCount(): number {
    return this.players.filter((player) => player !== null && !player.isBot).length;
  }

  addPlayer(name: string): SessionResult<Seat> {
    if (this.started) return { ok: false, error: "ALREADY_STARTED" };
    const seat = SEATS.find((candidate) => this.players[candidate] === null);
    if (seat === undefined) return { ok: false, error: "NOT_ENOUGH_PLAYERS" };

    this.players[seat] = { seat, name, connected: true, isBot: false };
    this.recomputeHost();
    this.dependencies.sendLobby();
    return { ok: true, value: seat };
  }

  removePlayer(seat: Seat): void {
    if (this.started || this.players[seat] === null) return;
    this.players[seat] = null;
    this.recomputeHost();
    this.dependencies.sendLobby();
  }

  start(seat: Seat): SessionResult<void> {
    if (this.started) return { ok: false, error: "ALREADY_STARTED" };
    if (seat !== this.currentHost) return { ok: false, error: "NOT_HOST" };
    const humanCount = this.players.filter((player) => player !== null).length;
    if (humanCount < 1) {
      return { ok: false, error: "NOT_ENOUGH_PLAYERS" };
    }

    const vacantSeats = SEATS.filter((candidate) => this.players[candidate] === null);
    if (vacantSeats.length > 0) {
      const takenNames = this.players
        .filter((player): player is SessionPlayer => player !== null)
        .map((player) => player.name);
      const botNames = pickBotNames(vacantSeats.length, takenNames, this.dependencies.rng);
      vacantSeats.forEach((vacantSeat, index) => {
        this.players[vacantSeat] = {
          seat: vacantSeat,
          name: botNames[index]!,
          connected: false,
          isBot: true,
        };
      });
    }

    this.currentGame = createGame(this.dependencies.rng);
    this.roundStartPausePending = true;
    this.publishState([]);
    this.dependencies.sendLobby();
    this.scheduleNextAction();
    return { ok: true, value: undefined };
  }

  handlePlay(seat: Seat, id: string): SessionResult<void> {
    if (this.currentGame === null) return { ok: false, error: "GAME_NOT_STARTED" };
    if (seat !== this.currentGame.currentSeat) return { ok: false, error: "NOT_YOUR_TURN" };
    if (this.currentGame.phase !== "in_round" || getTurnPlan(this.currentGame).kind !== "await_choice") {
      return { ok: false, error: "NOT_AWAITING_CHOICE" };
    }

    const card = parseCardId(id);
    if (card === null) return { ok: false, error: "INVALID_CARD" };
    const result = playCard(this.currentGame, seat, card);
    if (!result.ok) return { ok: false, error: result.error };

    this.cancelActionTimer();
    this.acceptEngineResult(result.value.state, result.value.events);
    return { ok: true, value: undefined };
  }

  seatDisconnected(seat: Seat): void {
    const player = this.players[seat];
    if (!this.started || player === null || player === undefined || player.isBot) return;

    player.connected = false;
    this.clearReconnectTimer(seat);
    const handle = this.schedule(() => {
      this.reconnectTimers.delete(seat);
      const disconnectedPlayer = this.players[seat];
      if (disconnectedPlayer === null || disconnectedPlayer === undefined || disconnectedPlayer.connected) return;
      disconnectedPlayer.isBot = true;
      this.publishState([]);
      this.dependencies.sendLobby();
      this.checkEmptyRoomDispose();
      if (this.disposed) return;
      if (this.currentGame?.currentSeat === seat) this.cancelActionTimer();
      if (this.actionTimer === null) this.scheduleNextAction();
    }, this.timings.reconnectWindowMs);
    this.reconnectTimers.set(seat, handle);

    if (
      this.currentGame?.phase === "in_round" &&
      this.currentGame.currentSeat === seat &&
      getTurnPlan(this.currentGame).kind === "await_choice"
    ) {
      this.scheduleNextAction();
    }

    this.publishState([]);
    this.dependencies.sendLobby();
  }

  seatReconnected(seat: Seat): boolean {
    const player = this.players[seat];
    if (!this.started || player === null || player === undefined) return false;

    this.clearReconnectTimer(seat);
    this.cancelEmptyRoomTimer();
    player.connected = true;
    player.isBot = false;

    if (
      this.currentGame?.phase === "in_round" &&
      this.currentGame.currentSeat === seat &&
      getTurnPlan(this.currentGame).kind === "await_choice"
    ) {
      this.scheduleNextAction();
    }

    this.schedule(() => {
      if (this.currentGame !== null && player.connected && !player.isBot) {
        this.dependencies.sendView(seat, getPlayerView(this.currentGame, seat));
      }
      this.dependencies.sendLobby();
    }, 0);
    return true;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const handle of this.timers) this.dependencies.clearTimer(handle);
    this.timers.clear();
    this.reconnectTimers.clear();
    this.actionTimer = null;
    this.emptyRoomTimer = null;
  }

  private recomputeHost(): void {
    this.currentHost = SEATS.find((seat) => this.players[seat] !== null) ?? null;
  }

  private publishState(events: GameEvent[]): void {
    if (events.length > 0) this.dependencies.sendEvents(events);
    if (this.currentGame !== null) {
      for (const seat of SEATS) {
        const player = this.players[seat];
        if (player != null && player.connected && !player.isBot) {
          this.dependencies.sendView(seat, getPlayerView(this.currentGame, seat));
        }
      }
    }
  }

  private acceptEngineResult(state: GameState, events: GameEvent[]): void {
    this.currentGame = state;
    if (events.some((event) => event.type === "round_started")) {
      this.roundStartPausePending = true;
    }
    this.publishState(events);
    this.scheduleNextAction();
  }

  private scheduleNextAction(): void {
    if (this.disposed || this.currentGame === null) return;
    this.cancelActionTimer();

    const state = this.currentGame;
    if (state.phase === "game_over") {
      this.actionTimer = this.schedule(() => {
        this.actionTimer = null;
        this.dependencies.onGameOverReady?.();
      }, this.timings.gameOverLingerMs);
      return;
    }

    if (state.phase === "round_over") {
      this.actionTimer = this.schedule(() => {
        this.actionTimer = null;
        if (this.currentGame === null || this.currentGame.phase !== "round_over") return;
        const result = startNextRound(this.currentGame, this.dependencies.rng);
        if (result.ok) this.acceptEngineResult(result.value.state, result.value.events);
      }, this.timings.nextRoundDelayMs);
      return;
    }

    if (this.roundStartPausePending) {
      this.roundStartPausePending = false;
      this.actionTimer = this.schedule(() => {
        this.actionTimer = null;
        this.scheduleNextAction();
      }, this.timings.roundStartPauseMs);
      return;
    }

    const plan = getTurnPlan(state);
    const seat = state.currentSeat;
    const currentPlayer = this.players[seat];
    const isBotSeat = currentPlayer?.isBot === true;

    if (plan.kind === "auto_play") {
      const delay = isBotSeat ? this.getBotDelayMs() : this.timings.autoMoveDelayMs;
      this.actionTimer = this.schedule(() => {
        this.actionTimer = null;
        if (this.currentGame !== state) return;
        const result = playCard(state, seat, plan.card);
        if (result.ok) this.acceptEngineResult(result.value.state, result.value.events);
      }, delay);
      return;
    }

    if (plan.kind === "auto_pass") {
      const delay = isBotSeat ? this.getBotDelayMs() : this.timings.autoMoveDelayMs;
      this.actionTimer = this.schedule(() => {
        this.actionTimer = null;
        if (this.currentGame !== state) return;
        const result = passTurn(state, seat);
        if (result.ok) this.acceptEngineResult(result.value.state, result.value.events);
      }, delay);
      return;
    }

    const delay = isBotSeat
      ? this.getBotDelayMs()
      : currentPlayer?.connected === false
        ? this.timings.autoMoveDelayMs
        : this.timings.turnTimeoutMs;
    this.actionTimer = this.schedule(() => {
      this.actionTimer = null;
      if (this.currentGame !== state || this.currentGame.phase !== "in_round") return;
      const choice = chooseCardForTimeoutOrBot(plan.options);
      const result = playCard(this.currentGame, seat, choice);
      if (result.ok) this.acceptEngineResult(result.value.state, result.value.events);
    }, delay);
  }

  private getBotDelayMs(): number {
    const min = this.timings.botMoveMinMs;
    const max = this.timings.botMoveMaxMs;
    if (max <= min) return min;
    return min + Math.floor(this.dependencies.rng() * (max - min + 1));
  }

  private checkEmptyRoomDispose(): void {
    if (this.disposed || !this.started) return;
    const hasConnectedHuman = this.players.some((player) => player !== null && !player.isBot && player.connected);
    if (hasConnectedHuman || this.reconnectTimers.size > 0 || this.emptyRoomTimer !== null) return;

    this.emptyRoomTimer = this.schedule(() => {
      this.emptyRoomTimer = null;
      this.dispose();
      this.dependencies.onEmptyRoomTimeout?.();
    }, this.timings.emptyRoomDisposeMs);
  }

  private cancelEmptyRoomTimer(): void {
    if (this.emptyRoomTimer === null) return;
    this.cancelTimer(this.emptyRoomTimer);
    this.emptyRoomTimer = null;
  }

  private schedule(callback: () => void, milliseconds: number): unknown {
    let handle: unknown;
    handle = this.dependencies.setTimer(() => {
      this.timers.delete(handle);
      if (!this.disposed) callback();
    }, milliseconds);
    this.timers.add(handle);
    return handle;
  }

  private cancelActionTimer(): void {
    if (this.actionTimer === null) return;
    this.cancelTimer(this.actionTimer);
    this.actionTimer = null;
  }

  private clearReconnectTimer(seat: Seat): void {
    const handle = this.reconnectTimers.get(seat);
    if (handle === undefined) return;
    this.reconnectTimers.delete(seat);
    this.cancelTimer(handle);
  }

  private cancelTimer(handle: unknown): void {
    this.timers.delete(handle);
    this.dependencies.clearTimer(handle);
  }
}
