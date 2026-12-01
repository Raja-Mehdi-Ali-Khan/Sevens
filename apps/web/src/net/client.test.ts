import { Client, ErrorCode, MatchMakeError } from "@colyseus/sdk";
import type { Room } from "@colyseus/sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NetworkClient } from "./client";

function createStorage() {
  const entries = new Map<string, string>();
  return {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => entries.set(key, value),
    removeItem: (key: string) => entries.delete(key),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("reconnection token storage", () => {
  it("persists room tokens across browser sessions", async () => {
    const persistentStorage = createStorage();
    vi.stubGlobal("localStorage", persistentStorage);
    vi.stubGlobal("sessionStorage", createStorage());

    const room = {
      reconnectionToken: "room-id:token",
      onMessage: vi.fn(),
      onError: vi.fn(),
      onDrop: vi.fn(),
      onReconnect: vi.fn(),
      onLeave: vi.fn(),
    } as unknown as Room;
    vi.spyOn(Client.prototype, "create").mockResolvedValue(room);

    const network = new NetworkClient("ws://localhost:2567");
    await network.createRoom("Player");

    expect(persistentStorage.getItem("sevens:reconnectionToken")).toBe("room-id:token");
    expect(new NetworkClient("ws://localhost:2567").getReconnectionToken()).toBe("room-id:token");
  });

  it("migrates existing session tokens to persistent storage", () => {
    const persistentStorage = createStorage();
    const tabStorage = createStorage();
    tabStorage.setItem("sevens:reconnectionToken", "room-id:legacy");
    vi.stubGlobal("localStorage", persistentStorage);
    vi.stubGlobal("sessionStorage", tabStorage);

    expect(new NetworkClient("ws://localhost:2567").getReconnectionToken()).toBe("room-id:legacy");
    expect(persistentStorage.getItem("sevens:reconnectionToken")).toBe("room-id:legacy");
    expect(tabStorage.getItem("sevens:reconnectionToken")).toBeNull();
  });

  it("keeps the token after a temporary reconnect failure", async () => {
    const persistentStorage = createStorage();
    persistentStorage.setItem("sevens:reconnectionToken", "room-id:token");
    vi.stubGlobal("localStorage", persistentStorage);
    vi.spyOn(Client.prototype, "reconnect").mockRejectedValue(new TypeError("Network unavailable"));

    await new NetworkClient("ws://localhost:2567").tryReconnect();

    expect(persistentStorage.getItem("sevens:reconnectionToken")).toBe("room-id:token");
  });

  it.each([
    ["expired", ErrorCode.MATCHMAKE_EXPIRED],
    ["unknown room", ErrorCode.MATCHMAKE_INVALID_ROOM_ID],
  ])("clears the token when the server reports an %s reconnect", async (_reason, code) => {
    const persistentStorage = createStorage();
    persistentStorage.setItem("sevens:reconnectionToken", "room-id:expired");
    vi.stubGlobal("localStorage", persistentStorage);
    vi.spyOn(Client.prototype, "reconnect").mockRejectedValue(
      new MatchMakeError("reconnection token invalid or expired", code),
    );

    await new NetworkClient("ws://localhost:2567").tryReconnect();

    expect(persistentStorage.getItem("sevens:reconnectionToken")).toBeNull();
  });
});
