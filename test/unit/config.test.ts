import { describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config.ts";

describe("loadConfig", () => {
  it("falls back to local development defaults", () => {
    expect(loadConfig({})).toEqual({
      DATABASE_URL: "postgres://ledger:ledger@localhost:5433/ledger",
      PORT: 3000,
    });
  });

  it("coerces PORT from a string", () => {
    expect(loadConfig({ PORT: "8080" }).PORT).toBe(8080);
  });

  it("rejects an invalid port", () => {
    expect(() => loadConfig({ PORT: "0" })).toThrow();
  });
});
