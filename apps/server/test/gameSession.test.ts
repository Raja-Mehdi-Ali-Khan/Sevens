import { describe, expect, it } from "vitest";
import { cardId, getLegalMoves, getPlayerView, getTurnPlan, mulberry32 } from "@cardgame/engine";
import type { Card, GameState, GameEvent, PlayerView, Seat, Suit } from "@cardgame/engine";
import type { TimingConfig } from "../src/config";
import { GameSession } from "../src/gameSession";
import { chooseCardForTimeoutOrBot } from "../src/policy";

interface ScheduledTimer {
  id: number;
  due: number;
  callback: () => void;
  cancelled: boolean;
}

class FakeTimers {
  private now = 0;
  private nextId = 1;
  private readonly timers = new Map<number, ScheduledTimer>();

  setTimer = (callback: () => void, milliseconds: number): unknown => {
    const id = this.nextId++;
    this.timers.set(id, { id, due: this.now + milliseconds, callback, cancelled: false });
    return id;
  };

  clearTimer = (handle: unknown): void => {
    const timer = this.timers.get(handle as number);
    if (timer !== undefined) timer.cancelled = true;
    this.timers.delete(handle as number);
  };

  get activeTimerCount(): number {
    return [...this.timers.values()].filter((timer) => !timer.cancelled).length;
  }

  runNext(): void {
    const next = [...this.timers.values()]
      .filter((timer) => !timer.cancelled)
      .sort((left, right) => left.due - right.due || left.id - right.id)[0];
    if (next === undefined) throw new Error("No timer is scheduled");
    this.timers.delete(next.id);
    this.now = next.due;
    next.callback();
  }

  advanceBy(milliseconds: number, maxCallbacks = 50_000): void {
    const target = this.now + milliseconds;
    let callbacks = 0;
    while (true) {
      const next = [...this.timers.values()]
        .filter((timer) => !timer.cancelled && timer.due <= target)
        .sort((left, right) => left.due - right.due || left.id - right.id)[0];
      if (next === undefined) break;
      if (++callbacks > maxCallbacks) throw new Error("Fake timer callback limit exceeded");
      this.timers.delete(next.id);
      this.now = next.due;
      next.callback();
    }
    this.now = target;
  }
}

const FAST_TIMINGS: TimingConfig = {
  autoMoveDelayMs: 10,
  roundStartPauseMs: 0,
  botMoveMinMs: 20,
  botMoveMaxMs: 40,
  turnTimeoutMs: 50,
  reconnectWindowMs: 100,
  nextRoundDelayMs: 20,
  gameOverLingerMs: 30,
  emptyRoomDisposeMs: 80,
};

interface Harness {
  session: GameSession;
  timers: FakeTimers;
  views: Array<{ seat: Seat; view: PlayerView }>;
  events: GameEvent[][];
  deliveries: string[];
  lobbyUpdates: number;
  emptyRoomTimeouts: number;
}

function createHarness(seed = 1, timings = FAST_TIMINGS): Harness {
  const timers = new FakeTimers();
  const views: Array<{ seat: Seat; view: PlayerView }> = [];
  const events: GameEvent[][] = [];
  const deliveries: string[] = [];
  let lobbyUpdates = 0;
  let emptyRoomTimeouts = 0;
  const session = new GameSession(
    {
      rng: mulberry32(seed),
      sendView: (seat, view) => {
        views.push({ seat, view });
        deliveries.push("view");
      },
      sendEvents: (batch) => {
        events.push(batch);
        deliveries.push("events");
      },
      sendLobby: () => { lobbyUpdates += 1; },
      setTimer: timers.setTimer,
      clearTimer: timers.clearTimer,
      onEmptyRoomTimeout: () => { emptyRoomTimeouts += 1; },
    },
    timings,
  );
  return {
    session,
    timers,
    views,
    events,
    deliveries,
    get lobbyUpdates() { return lobbyUpdates; },
    get emptyRoomTimeouts() { return emptyRoomTimeouts; },
  };
}

function fillSeats(session: GameSession): void {
  for (let seat = 0; seat < 4; seat += 1) {
    const result = session.addPlayer(`Player ${seat}`);
    expect(result).toEqual({ ok: true, value: seat });
  }
}

function driveUntil(
  session: GameSession,
  timers: FakeTimers,
  predicate: (state: GameState) => boolean,
  limit = 5000,
  timings: TimingConfig = FAST_TIMINGS,
): GameState {
  for (let step = 0; step < limit; step += 1) {
    const state = session.state;
    if (state === null) throw new Error("Game has not started");
    if (predicate(state)) return state;

    if (state.phase === "in_round") {
      const plan = getTurnPlan(state);
      if (plan.kind === "await_choice") {
        const chosen = plan.options[0]!;
        const result = session.handlePlay(state.currentSeat, cardId(chosen));
        if (!result.ok) throw new Error(result.error);
      } else {
        timers.runNext();
      }
    } else {
      timers.advanceBy(timings.nextRoundDelayMs);
    }
  }
  throw new Error("Session did not reach the expected state");
}

describe("GameSession lobby", () => {
  it("enforces host start with 1-4 humans, host reassignment, and rejects duplicate or non-host starts", () => {
    const { session } = createHarness();
    expect(session.start(0)).toEqual({ ok: false, error: "NOT_HOST" });
    expect(session.addPlayer("First")).toEqual({ ok: true, value: 0 });
    expect(session.addPlayer("Second")).toEqual({ ok: true, value: 1 });

    session.removePlayer(0);
    expect(session.hostSeat).toBe(1);
    expect(session.start(0)).toEqual({ ok: false, error: "NOT_HOST" });
    expect(session.addPlayer("Third")).toEqual({ ok: true, value: 0 });
    expect(session.addPlayer("Fourth")).toEqual({ ok: true, value: 2 });
    expect(session.addPlayer("Fifth")).toEqual({ ok: true, value: 3 });
    expect(session.addPlayer("Sixth")).toEqual({ ok: false, error: "NOT_ENOUGH_PLAYERS" });
    expect(session.start(0)).toEqual({ ok: true, value: undefined });
    expect(session.start(0)).toEqual({ ok: false, error: "ALREADY_STARTED" });
    expect(session.addPlayer("Late")).toEqual({ ok: false, error: "ALREADY_STARTED" });
    session.dispose();
  });

  it("fills vacant seats with bots when starting with 1, 2, 3, or 4 humans", () => {
    for (const humanCount of [1, 2, 3, 4]) {
      const { session, views } = createHarness(humanCount + 10);
      const humanNames: string[] = [];
      for (let i = 0; i < humanCount; i += 1) {
        const name = `Human${i}`;
        humanNames.push(name);
        expect(session.addPlayer(name)).toEqual({ ok: true, value: i });
      }
      expect(session.start(0)).toEqual({ ok: true, value: undefined });

      const lobby = session.getLobbyPlayers();
      expect(lobby).toHaveLength(4);
      const bots = lobby.filter((p) => p.isBot);
      const humans = lobby.filter((p) => !p.isBot);
      expect(humans).toHaveLength(humanCount);
      expect(bots).toHaveLength(4 - humanCount);

      for (const bot of bots) {
        expect(bot.name).not.toBeNull();
        expect(bot.connected).toBe(false);
        expect(humanNames.map((n) => n.toLowerCase())).not.toContain(bot.name!.toLowerCase());
      }
      expect(new Set(bots.map((b) => b.name)).size).toBe(4 - humanCount);

      // Bot hands are never sent to anyone; only human seats receive views
      expect(views.every((v) => v.seat < humanCount)).toBe(true);
      session.dispose();
    }
  });
});

describe("GameSession turn orchestration", () => {
  it("delays an automatic first play", () => {
    const { session, timers, events } = createHarness();
    fillSeats(session);
    expect(session.start(0).ok).toBe(true);
    const before = structuredClone(session.state);
    timers.advanceBy(FAST_TIMINGS.autoMoveDelayMs - 1);
    expect(session.state).toEqual(before);
    timers.advanceBy(1);
    expect(session.state?.table.H).toEqual({ low: 7, high: 7 });
    expect(events.flat()).toContainEqual({
      type: "card_played",
      seat: before!.currentSeat,
      card: { rank: 7, suit: "H" },
      auto: true,
    });
    session.dispose();
  });

  it("waits at least 1.5 seconds before the first move of every round", () => {
    const timings: TimingConfig = { ...FAST_TIMINGS, roundStartPauseMs: 1500 };
    const { session, timers } = createHarness(52, timings);
    fillSeats(session);
    session.start(0);

    timers.advanceBy(timings.roundStartPauseMs - 1);
    expect(session.state?.table.H).toBeNull();
    timers.advanceBy(1);
    expect(session.state?.table.H).toBeNull();
    timers.advanceBy(timings.autoMoveDelayMs);
    expect(session.state?.table.H).toEqual({ low: 7, high: 7 });

    const firstRoundOver = driveUntil(
      session,
      timers,
      (state) => state.phase === "round_over",
      5000,
      timings,
    );
    timers.advanceBy(timings.nextRoundDelayMs);
    expect(session.state?.round).toBe(firstRoundOver.round + 1);
    expect(session.state?.table.H).toBeNull();
    timers.advanceBy(timings.roundStartPauseMs - 1);
    expect(session.state?.table.H).toBeNull();
    timers.advanceBy(1 + timings.autoMoveDelayMs);
    expect(session.state?.table.H).toEqual({ low: 7, high: 7 });
    session.dispose();
  });

  it("delays auto-pass turns before advancing", () => {
    const { session, timers } = createHarness(5);
    fillSeats(session);
    session.start(0);
    const state = driveUntil(session, timers, (candidate) =>
      candidate.phase === "in_round" && getTurnPlan(candidate).kind === "auto_pass",
    );
    const currentSeat = state.currentSeat;
    const before = structuredClone(state);
    timers.advanceBy(FAST_TIMINGS.autoMoveDelayMs - 1);
    expect(session.state).toEqual(before);
    timers.advanceBy(1);
    expect(session.state?.currentSeat).toBe(((currentSeat + 1) % 4) as Seat);
    expect(session.state).not.toEqual(before);
    session.dispose();
  });

  it("uses the highest-ranked card when an await-choice turn times out", () => {
    const { session, timers, events, deliveries } = createHarness(42);
    fillSeats(session);
    session.start(0);
    const state = driveUntil(session, timers, (candidate) =>
      candidate.phase === "in_round" && getTurnPlan(candidate).kind === "await_choice",
    );
    const plan = getTurnPlan(state);
    if (plan.kind !== "await_choice") throw new Error("Expected a choice turn");
    const selected = chooseCardForTimeoutOrBot(plan.options);
    deliveries.length = 0;
    timers.runNext();
    expect(deliveries).toEqual(["events", "view", "view", "view", "view"]);
    expect(events.flat()).toContainEqual({ type: "card_played", seat: state.currentSeat, card: selected, auto: false });
    session.dispose();
  });

  it("returns errors for invalid play attempts without changing game state", () => {
    const { session, timers } = createHarness(19);
    expect(session.handlePlay(0, "7H")).toEqual({ ok: false, error: "GAME_NOT_STARTED" });
    fillSeats(session);
    session.start(0);
    const firstSeat = session.state!.currentSeat;
    expect(session.handlePlay(firstSeat, "7H")).toEqual({ ok: false, error: "NOT_AWAITING_CHOICE" });
    const state = driveUntil(session, timers, (candidate) =>
      candidate.phase === "in_round" && getTurnPlan(candidate).kind === "await_choice",
    );
    const seat = state.currentSeat;
    const before = structuredClone(state);
    expect(session.handlePlay(((seat + 1) % 4) as Seat, "invalid")).toEqual({ ok: false, error: "NOT_YOUR_TURN" });
    expect(session.handlePlay(seat, "invalid")).toEqual({ ok: false, error: "INVALID_CARD" });

    const held = state.hands[seat]!;
    const legal = getLegalMoves(state, seat);
    const illegal = held.find((candidate) => !legal.some((option) => cardId(option) === cardId(candidate)));
    if (illegal !== undefined) {
      expect(session.handlePlay(seat, cardId(illegal))).toEqual({ ok: false, error: "ILLEGAL_CARD" });
    }
    const absent = (Array.from({ length: 13 }, (_, index) => ({ rank: index + 1, suit: "S" as const })) as Card[])
      .find((candidate) => !held.some((card) => cardId(card) === cardId(candidate)));
    if (absent !== undefined) {
      expect(session.handlePlay(seat, cardId(absent))).toEqual({ ok: false, error: "CARD_NOT_IN_HAND" });
    }
    expect(session.state).toEqual(before);
    session.dispose();
  });

  it("converts a disconnected seat to a bot after the reconnect window", () => {
    const { session, timers } = createHarness();
    fillSeats(session);
    session.start(0);
    const seat = session.state!.currentSeat;
    session.seatDisconnected(seat);
    expect(session.getPlayer(seat)?.connected).toBe(false);
    expect(session.getPlayer(seat)?.isBot).toBe(false);
    timers.advanceBy(FAST_TIMINGS.reconnectWindowMs);
    expect(session.getPlayer(seat)?.isBot).toBe(true);
    expect(session.getPlayer(seat)?.connected).toBe(false);
    session.dispose();
  });

  it("restores a disconnected seat when it reconnects within the window", () => {
    const { session, timers, views } = createHarness();
    fillSeats(session);
    session.start(0);
    const seat = session.state!.currentSeat;
    session.seatDisconnected(seat);
    timers.advanceBy(FAST_TIMINGS.reconnectWindowMs / 2);
    const viewsBefore = views.length;
    expect(session.seatReconnected(seat)).toBe(true);
    expect(session.getPlayer(seat)?.connected).toBe(true);
    expect(session.getPlayer(seat)?.isBot).toBe(false);
    timers.advanceBy(0);
    expect(views.slice(viewsBefore)).toContainEqual({
      seat,
      view: getPlayerView(session.state!, seat),
    });
    timers.advanceBy(FAST_TIMINGS.reconnectWindowMs);
    expect(session.getPlayer(seat)?.isBot).toBe(false);
    session.dispose();
  });

  it("continues disconnected choice turns automatically", () => {
    const { session, timers } = createHarness();
    session.addPlayer("Solo");
    session.start(0);

    const state = driveUntil(
      session,
      timers,
      (candidate) =>
        candidate.currentSeat === 0 &&
        candidate.phase === "in_round" &&
        getTurnPlan(candidate).kind === "await_choice",
    );
    session.seatDisconnected(0);

    timers.advanceBy(FAST_TIMINGS.autoMoveDelayMs);

    expect(session.state).not.toBe(state);
    expect(session.state?.currentSeat).not.toBe(0);
    session.dispose();
  });

  it("waits for the round-summary delay before dealing the next round", () => {
    const { session, timers } = createHarness(52);
    fillSeats(session);
    session.start(0);
    const state = driveUntil(session, timers, (candidate) => candidate.phase === "round_over");
    const round = state.round;
    timers.advanceBy(FAST_TIMINGS.nextRoundDelayMs - 1);
    expect(session.state?.phase).toBe("round_over");
    expect(session.state?.round).toBe(round);
    timers.advanceBy(1);
    expect(session.state?.phase).toBe("in_round");
    expect(session.state?.round).toBe(round + 1);
    expect(session.state?.hands.map((hand) => hand.length)).toEqual([13, 13, 13, 13]);
    session.dispose();
  });

  it("finishes all seven rounds for four bots and maintains engine invariants", () => {
    const timings: TimingConfig = {
      autoMoveDelayMs: 0,
      roundStartPauseMs: 0,
      botMoveMinMs: 0,
      botMoveMaxMs: 0,
      turnTimeoutMs: 0,
      reconnectWindowMs: 0,
      nextRoundDelayMs: 0,
      gameOverLingerMs: 0,
      emptyRoomDisposeMs: 1000,
    };
    const timers = new FakeTimers();
    const events: GameEvent[] = [];
    let session!: GameSession;
    const checkState = () => {
      const state = session.state;
      if (state === null) return;
      const tableCards: Card[] = [];
      for (const suit of ["H", "D", "C", "S"] as Suit[]) {
        const run = state.table[suit];
        if (run !== null) {
          for (let rank = run.low; rank <= run.high; rank += 1) tableCards.push({ suit, rank: rank as Card["rank"] });
        }
      }
      const ids = [...state.hands.flat(), ...tableCards].map(cardId);
      if (ids.length !== 52 || new Set(ids).size !== 52) throw new Error("Card conservation failed");
      if (state.phase === "in_round" && ![0, 1, 2, 3].some((seat) => getLegalMoves(state, seat as Seat).length > 0)) {
        throw new Error("Game reached a deadlock");
      }
      if (state.phase === "round_over" || state.phase === "game_over") {
        const empties = state.hands.filter((hand) => hand.length === 0);
        if (empties.length !== 1 || state.roundScores?.[state.roundWinner!] !== 0) {
          throw new Error("Round end invariant failed");
        }
      }
    };

    session = new GameSession({
      rng: mulberry32(700),
      sendView: () => checkState(),
      sendEvents: (batch) => {
        events.push(...batch);
        checkState();
      },
      sendLobby: () => undefined,
      setTimer: timers.setTimer,
      clearTimer: timers.clearTimer,
    }, timings);
    fillSeats(session);
    expect(session.start(0).ok).toBe(true);
    for (const seat of [0, 1, 2, 3] as Seat[]) session.seatDisconnected(seat);
    timers.advanceBy(0);

    expect(session.state?.phase).toBe("game_over");
    expect(session.state?.round).toBe(7);
    expect(events.filter((event) => event.type === "round_won")).toHaveLength(7);
    expect(events.at(-1)?.type).toBe("game_over");
    expect([0, 1, 2, 3].every((seat) => session.getPlayer(seat as Seat)?.isBot)).toBe(true);
    session.dispose();
  });

  it("uses bot delay range for bot turns while keeping human timings unchanged", () => {
    const timings: TimingConfig = {
      autoMoveDelayMs: 100,
      roundStartPauseMs: 0,
      botMoveMinMs: 700,
      botMoveMaxMs: 1500,
      turnTimeoutMs: 3000,
      reconnectWindowMs: 5000,
      nextRoundDelayMs: 200,
      gameOverLingerMs: 300,
      emptyRoomDisposeMs: 5000,
    };

    // Find a seed where a bot holds 7H on the first move
    let seed = 1;
    while (seed < 100) {
      const probe = createHarness(seed, timings);
      probe.session.addPlayer("Human");
      probe.session.start(0);
      if (probe.session.state!.currentSeat !== 0) {
        const before = structuredClone(probe.session.state);
        // Must not fire before botMoveMinMs (700ms)
        probe.timers.advanceBy(timings.botMoveMinMs - 1);
        expect(probe.session.state).toEqual(before);
        // Must fire by botMoveMaxMs (1500ms)
        probe.timers.advanceBy(timings.botMoveMaxMs - timings.botMoveMinMs + 1);
        expect(probe.session.state?.table.H).toEqual({ low: 7, high: 7 });
        probe.session.dispose();
        break;
      }
      probe.session.dispose();
      seed += 1;
    }
    expect(seed).toBeLessThan(100);
  });

  it("completes 7 rounds with 1 human and 3 bots and never leaks other hands", () => {
    const { session, timers, views, events } = createHarness(77);
    expect(session.addPlayer("SoloHuman")).toEqual({ ok: true, value: 0 });
    expect(session.start(0)).toEqual({ ok: true, value: undefined });

    for (let step = 0; step < 5000; step += 1) {
      const state = session.state!;
      if (state.phase === "game_over") break;
      if (state.phase === "in_round" && state.currentSeat === 0 && getTurnPlan(state).kind === "await_choice") {
        const plan = getTurnPlan(state);
        if (plan.kind === "await_choice") {
          const res = session.handlePlay(0, cardId(plan.options[0]!));
          expect(res.ok).toBe(true);
          continue;
        }
      }
      timers.runNext();
    }

    expect(session.state?.phase).toBe("game_over");
    expect(session.state?.round).toBe(7);
    expect(events.flat().filter((e) => e.type === "round_won")).toHaveLength(7);
    // Only seat 0 (the human) ever received views
    expect(views.every((v) => v.seat === 0)).toBe(true);
    session.dispose();
  });

  it("disposes an empty room after emptyRoomDisposeMs and cancels if human reconnects", () => {
    const harness1 = createHarness(12);
    harness1.session.addPlayer("Solo");
    harness1.session.start(0);
    harness1.session.seatDisconnected(0);

    // Within reconnect window: not disposed
    harness1.timers.advanceBy(FAST_TIMINGS.reconnectWindowMs - 1);
    expect(harness1.emptyRoomTimeouts).toBe(0);

    // Reconnect before window expires
    expect(harness1.session.seatReconnected(0)).toBe(true);
    harness1.timers.advanceBy(FAST_TIMINGS.emptyRoomDisposeMs + FAST_TIMINGS.reconnectWindowMs);
    expect(harness1.emptyRoomTimeouts).toBe(0);
    harness1.session.dispose();

    // Now let reconnect window expire without reconnecting
    const harness2 = createHarness(13);
    harness2.session.addPlayer("Solo");
    harness2.session.start(0);
    harness2.session.seatDisconnected(0);
    harness2.timers.advanceBy(FAST_TIMINGS.reconnectWindowMs);
    expect(harness2.session.getPlayer(0)?.isBot).toBe(true);
    expect(harness2.emptyRoomTimeouts).toBe(0);

    harness2.timers.advanceBy(FAST_TIMINGS.emptyRoomDisposeMs - 1);
    expect(harness2.emptyRoomTimeouts).toBe(0);

    harness2.timers.advanceBy(1);
    expect(harness2.emptyRoomTimeouts).toBe(1);
    expect(harness2.timers.activeTimerCount).toBe(0);
  });
});
